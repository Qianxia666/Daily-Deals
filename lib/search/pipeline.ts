/**
 * 搜索流水线编排层。
 *
 *   ① parseSearchQuery   —— 请求解析 + 配置快照（lib/search/plan.ts）
 *   ② recallCandidates   —— 全文召回 / 改写召回（lib/search/recall.ts）
 *   ③ rankAndPaginate    —— 排序、配额扣减、缓存、响应组装（本文件 + rank.ts）
 *
 * route.ts 只负责：限流 → 解析 body → 调这三段 → 把 SearchOutcome 交给 NextResponse。
 * 本层不 import next/server，因此每个阶段都可以脱离 HTTP 直接单测。
 */
import { getCurrentUser } from '@/lib/auth';
import {
  consumeAiQuota,
  searchDealsForTag,
} from '@/lib/db';
import { searchDealsWithAi, type AiSearchDeal } from '@/lib/llm';
import { checkGlobalRateLimit, checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  getAiSearchCoarseStrategy,
  getAiSearchDailyLimit,
  getAiSearchMaxItems,
  getRuntimeBool,
  getRuntimeEnvNumber,
} from '@/lib/runtime-settings';
import type { SearchCandidate } from '@/lib/search-index';

import { aiCache, cacheAiPayload } from './cache';
import {
  candidateToSearchDeal,
  dealToSearchDeal,
  buildEmptyPayload,
  buildSemanticSuggestions,
  buildSuggestions,
  emptyOutcome,
  errorOutcome,
  noStoreOutcome,
  rankCandidates,
} from './rank';
import {
  coarseSelect,
  keywordMatches,
  rewriteRecall,
  scopedSnapshot,
} from './recall';
import type {
  RecallResult,
  SearchOutcome,
  SearchPlan,
  SearchResponse,
} from './types';

export { parseSearchQuery } from './plan';
export { recallCandidates } from './recall';
/**
 * 重新导出错误包装器：route.ts 只从本层 import，
 * 避免它为了一个 400 响应去直接依赖 rank.ts 的实现细节。
 */
export { errorOutcome } from './rank';

/** 标签筛选与 AI 精排无关，最多展示 100 条。 */
const TAG_RESULT_LIMIT = 100;

/**
 * 限流需要的请求形状，直接从 `getClientIp` 的入参推导，
 * 避免本层为了一个类型去 import next/server（那会让「本层不依赖 next」的约束形同虚设）。
 */
type RateLimitRequest = Parameters<typeof getClientIp>[0];

/** 分享给 route.ts 的请求体类型。 */
export type { SearchBody, SearchOutcome } from './types';

/**
 * 第一段之前的守卫：全站兜底桶 + 指纹桶双重限流。
 * @returns 命中限流时返回 429；放行返回 null。
 */
export function enforceSearchRateLimit(
  request: RateLimitRequest,
): SearchOutcome | null {
  if (!getRuntimeBool('RATE_LIMIT_ENABLED', true)) return null;

  const limit = getRuntimeEnvNumber(
    'SEARCH_RATE_LIMIT_PER_MINUTE',
    60,
    1,
    300,
  );
  // 指纹可被轮换请求头绕过，全站兜底桶保证总量仍受控。
  const global = checkGlobalRateLimit('search', Math.max(limit * 10, 600));
  if (!global.ok) {
    return errorOutcome(
      429,
      { error: '请求过于频繁，请稍后再试' },
      { 'Retry-After': String(global.retryAfter) },
    );
  }

  const result = checkRateLimit(`search:${getClientIp(request)}`, limit);
  if (!result.ok) {
    return errorOutcome(
      429,
      { error: '请求过于频繁，请稍后再试' },
      { 'Retry-After': String(result.retryAfter) },
    );
  }

  return null;
}

/**
 * 标签分支：用户点击标签后走精确标签过滤，不调用 AI，也不做关键词召回。
 * @returns 未选择标签时返回 null，交给后续召回流程。
 */
export function runTagSearch(plan: SearchPlan): SearchOutcome | null {
  const tag = plan.selectedTag;
  if (!tag) return null;

  // 多查一条用于判断是否被截断。
  const tagCandidates = searchDealsForTag(tag, {
    ...plan.scopeOptions,
    limit: TAG_RESULT_LIMIT + 1,
  });
  const truncated = tagCandidates.length > TAG_RESULT_LIMIT;
  const limited = truncated
    ? tagCandidates.slice(0, TAG_RESULT_LIMIT)
    : tagCandidates;
  const ids = rankCandidates(limited, 0, TAG_RESULT_LIMIT).map(
    (row) => row.id,
  );

  if (ids.length > 0) {
    return noStoreOutcome({
      query: tag,
      mode: plan.mode,
      ids,
      reason: `已按标签「${tag}」筛选`,
      windowDays: plan.windowDays,
      ...(truncated ? { truncated: true } : {}),
    });
  }

  // 标签模式下不再推荐其他标签，避免循环推荐。
  return emptyOutcome(
    tag,
    `标签「${tag}」下暂时没有在架优惠`,
    plan.windowDays,
  );
}

/**
 * AI 搜索仅对登录用户开放，并按日扣减配额；关键词搜索无需登录。
 * @returns `outcome` 非空时直接返回该响应；否则 `actor` 用于后续标签建议限流。
 */
export async function authorizeAiSearch(
  plan: SearchPlan,
): Promise<{ outcome?: SearchOutcome; actor: string }> {
  if (plan.mode !== 'ai') return { actor: '' };

  const user = await getCurrentUser();
  if (!user) {
    return {
      outcome: errorOutcome(401, {
        error: '登录后即可使用 AI 搜索',
        code: 'AI_REQUIRES_LOGIN',
      }),
      actor: '',
    };
  }

  const actor = String(user.id);

  // 缓存命中不消耗配额，也不触发任何 AI 调用。
  if (plan.cacheEnabled) {
    const hit = aiCache.get(plan.quotaFreeCacheKey);
    if (hit) {
      return {
        outcome: noStoreOutcome(hit.payload, { 'X-Search-Cache': 'hit' }),
        actor,
      };
    }
  }

  const quota = consumeAiQuota(user.id, getAiSearchDailyLimit());
  if (!quota.ok) {
    return {
      outcome: errorOutcome(429, {
        error:
          quota.quota.limit > 0
            ? `今日 AI 搜索次数已用完（每天 ${quota.quota.limit} 次），明天再来或改用普通搜索`
            : '今日 AI 搜索次数已用完',
        code: 'AI_QUOTA_EXCEEDED',
      }),
      actor,
    };
  }

  return { actor };
}

/** 缓存键分隔符：用 NUL 拼接，取值里出现的任何可见字符都不会造出歧义键。 */
const CACHE_KEY_SEPARATOR = '\u0000';

/**
 * AI 缓存键：`plan.quotaFreeCacheKey`（查询 + 全部配置，已在 plan.ts 统一算好）
 * 再加本次召回候选数。
 *
 * 为什么不再在本文件里重复一份字段表：字段表一旦与 plan.ts 漂移，同一份配置会算出
 * 两个不同的键，缓存命中率与「命中不扣配额」的去重路径都会失真（此前本地表就漏了
 * suggestTagLimit）。派生单一来源后，新增配置项只需改 plan.ts 一处。
 */
export function buildAiCacheKey(
  plan: SearchPlan,
  candidateCount: number,
): string {
  return `${plan.quotaFreeCacheKey}${CACHE_KEY_SEPARATOR}n:${candidateCount}`;
}

/**
 * 第三段：把召回结果排序、按模式组装响应，并写入进程内缓存。
 *
 * 关键行为（测试钉死，改动前请先看 tests/search-route.test.ts）：
 * - 关键词模式零结果且全文索引不可用时，退回快照 + 字面匹配；
 * - AI 模式召回为空时即便没走到模型也已扣配额，空结果要写缓存避免重复扣费；
 * - 精排返回空时允许再改写一次搜索词重排。
 */
export async function rankAndPaginate(
  plan: SearchPlan,
  recall: RecallResult,
  actor: string,
): Promise<SearchOutcome> {
  const { candidates, ftsUsed } = recall;
  let rewriteKeywords = recall.rewriteKeywords;

  const cacheKey = buildAiCacheKey(plan, candidates?.length ?? 0);

  /**
   * AI 模式在召回为空时也已经扣减了配额；把空结果写进缓存，
   * 相同查询重复请求可直接命中，不再重复扣费。
   */
  const cacheEmptyAi = (payload: SearchResponse): SearchOutcome => {
    cacheAiPayload(plan.cacheEnabled, cacheKey, payload);
    cacheAiPayload(plan.cacheEnabled, plan.quotaFreeCacheKey, payload);
    return noStoreOutcome(payload);
  };

  if (plan.mode === 'keyword') {
    if (candidates && candidates.length > 0) {
      const ids = rankCandidates(candidates, 0, plan.keywordMax).map(
        (row) => row.id,
      );
      return noStoreOutcome({
        query: plan.query,
        mode: 'keyword',
        ids,
        reason: plan.activeOnly
          ? '普通搜索匹配所有在架优惠'
          : `普通搜索匹配最近 ${plan.windowDays} 天的标题与摘要`,
        windowDays: plan.windowDays,
      });
    }

    if (!plan.ftsEnabled || candidates === null) {
      const scoped = scopedSnapshot(plan);
      return noStoreOutcome({
        query: plan.query,
        mode: 'keyword',
        ids: keywordMatches(scoped, plan.query, false).slice(0, plan.keywordMax),
        reason:
          plan.requestedMode === 'ai'
            ? 'AI 搜索已被管理员关闭，已按关键词匹配'
            : plan.activeOnly
              ? '普通搜索匹配所有在架优惠'
              : `普通搜索匹配最近 ${plan.windowDays} 天的标题与摘要`,
        windowDays: plan.windowDays,
      });
    }

    return emptyOutcome(
      plan.query,
      plan.activeOnly
        ? '在架优惠中没有找到相关结果'
        : `最近 ${plan.windowDays} 天没有找到相关优惠`,
      plan.windowDays,
      buildSuggestions([plan.query], plan.scopeOptions),
    );
  }

  let searchable: AiSearchDeal[] = [];
  let ranked: SearchCandidate[] = [];

  if (candidates && candidates.length > 0) {
    ranked = rankCandidates(candidates, plan.maxPerSource, plan.recallLimit);
    searchable = ranked.map((row) =>
      candidateToSearchDeal(row, plan.useSummary),
    );
  } else if (!plan.ftsEnabled || candidates === null) {
    const scoped = scopedSnapshot(plan);
    if (scoped.length === 0) {
      return cacheEmptyAi(
        buildEmptyPayload(
          plan.query,
          plan.activeOnly
            ? '当前没有可搜索的在架优惠'
            : `最近 ${plan.windowDays} 天没有可搜索的优惠`,
          plan.windowDays,
        ),
      );
    }

    const selected = coarseSelect(
      scoped,
      getAiSearchMaxItems(),
      getAiSearchCoarseStrategy(),
      plan.maxPerSource,
    );
    searchable = selected.map((item) =>
      dealToSearchDeal(item, plan.useSummary),
    );
  } else {
    return cacheEmptyAi(
      buildEmptyPayload(
        plan.query,
        rewriteKeywords.length > 0
          ? plan.activeOnly
            ? `在架优惠中没有找到相关结果，已尝试近义改写：${rewriteKeywords.join('、')}`
            : `最近 ${plan.windowDays} 天没有找到相关优惠，已尝试近义改写：${rewriteKeywords.join('、')}`
          : plan.activeOnly
            ? '在架优惠中没有找到相关结果，试试换个说法'
            : `最近 ${plan.windowDays} 天没有找到相关优惠`,
        plan.windowDays,
        await buildSemanticSuggestions(
          plan.query,
          rewriteKeywords,
          plan.scopeOptions,
          actor,
        ),
      ),
    );
  }

  if (searchable.length === 0) {
    return cacheEmptyAi(
      buildEmptyPayload(
        plan.query,
        '没有找到相关优惠',
        plan.windowDays,
        await buildSemanticSuggestions(
          plan.query,
          rewriteKeywords,
          plan.scopeOptions,
          actor,
        ),
      ),
    );
  }

  let rewritePrefix =
    rewriteKeywords.length > 0
      ? `已将搜索理解为「${rewriteKeywords.join('、')}」。`
      : '';

  if (plan.cacheEnabled) {
    const hit = aiCache.get(cacheKey);
    if (hit) {
      return noStoreOutcome(hit.payload, { 'X-Search-Cache': 'hit' });
    }
  }

  /** 未走精排时的兜底顺序：有全文召回就用排序结果，否则按送审顺序。 */
  const fallbackIds = (): number[] => {
    const rows: Array<{ id: number }> = ftsUsed
      ? ranked
      : searchable.map((item) => ({ id: item.id }));
    return rows.slice(0, plan.rerankLimit).map((row) => row.id);
  };

  if (!plan.rerankEnabled) {
    const payload: SearchResponse = {
      query: plan.query,
      mode: 'ai',
      ids: fallbackIds(),
      reason: `${rewritePrefix}已按全文索引与新鲜度排序（AI 精排已关闭）`,
      windowDays: plan.windowDays,
    };
    // 该分支虽然不调用 AI，但已扣减配额；写入缓存让相同查询直接命中，避免重复扣费。
    cacheAiPayload(plan.cacheEnabled, cacheKey, payload);
    cacheAiPayload(plan.cacheEnabled, plan.quotaFreeCacheKey, payload);
    return noStoreOutcome(payload);
  }

  const selection = await searchDealsWithAi(
    plan.query,
    searchable,
    plan.rerankLimit,
  );

  // 召回有候选但 AI 精排全部过滤时，再改写一次搜索词重新精排。
  let finalSelection = selection;
  if (
    selection &&
    selection.ids.length === 0 &&
    rewriteKeywords.length === 0 &&
    plan.rewriteOnEmptyRerank
  ) {
    const recalled = await rewriteRecall(
      plan.query,
      plan.scopeOptions,
      plan.synonyms,
    );
    rewriteKeywords = recalled.keywords;
    if (recalled.candidates && recalled.candidates.length > 0) {
      const retryRanked = rankCandidates(
        recalled.candidates,
        plan.maxPerSource,
        plan.recallLimit,
      );
      const retrySearchable = retryRanked.map((row) =>
        candidateToSearchDeal(row, plan.useSummary),
      );
      if (retrySearchable.length > 0) {
        const retried = await searchDealsWithAi(
          plan.query,
          retrySearchable,
          plan.rerankLimit,
        );
        if (retried) finalSelection = retried;
      }
    }
  }

  rewritePrefix =
    rewriteKeywords.length > 0
      ? `已将搜索理解为「${rewriteKeywords.join('、')}」。`
      : '';

  if (finalSelection) {
    const ids = finalSelection.ids;
    const suggestedTags =
      ids.length === 0
        ? await buildSemanticSuggestions(
            plan.query,
            rewriteKeywords,
            plan.scopeOptions,
            actor,
          )
        : [];
    const payload: SearchResponse = {
      query: plan.query,
      mode: 'ai',
      ids,
      reason:
        rewritePrefix +
        (finalSelection.reason || '已按全文索引召回并结合标题与摘要精排'),
      windowDays: plan.windowDays,
      ...(ids.length === 0 ? { suggestedTags } : {}),
    };

    cacheAiPayload(plan.cacheEnabled, cacheKey, payload);
    // 同时写入查询级键，供配额检查前直接命中。
    cacheAiPayload(plan.cacheEnabled, plan.quotaFreeCacheKey, payload);

    return noStoreOutcome(payload);
  }

  return noStoreOutcome({
    query: plan.query,
    mode: 'keyword',
    ids: fallbackIds(),
    reason: `${rewritePrefix}AI 暂不可用，已按全文索引与摘要匹配`,
    windowDays: plan.windowDays,
  });
}
