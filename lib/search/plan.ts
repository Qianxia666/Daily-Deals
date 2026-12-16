/**
 * 第一段：解析请求 + 读取配置。
 *
 * 这里把「一个搜索请求需要知道的所有事」一次性算成 SearchPlan，
 * 后续召回与排序只读这份快照，不再重复读取运行期配置。
 * 空/纯空白 query 返回 null，由 route 转成 400。
 */
import {
  getAiSearchDays,
  getAiSearchFtsEnabled,
  getAiSearchMaxPerSource,
  getAiSearchRecallLimit,
  getAiSearchRerankEnabled,
  getAiSearchRerankLimit,
  getAiSearchRewriteOnEmptyRerank,
  getAiSearchScope,
  getAiSearchSynonymEnabled,
  getAiSearchUseSummary,
  getKeywordSearchDays,
  getKeywordSearchMaxResults,
  getRuntimeBool,
  getSearchSuggestTags,
} from '@/lib/runtime-settings';
import {
  getAiSearchEnabled,
  getDataRetentionDays,
  getLastFetchedAt,
  getVisibleSourceIds,
} from '@/lib/db';

import type { SearchBody, SearchMode, SearchPlan } from './types';

/** 与 /api/deals 的单页上限保持一致，避免搜索结果比列表接口还能多出数倍。 */
export const KEYWORD_RESULT_CAP = 120;

/** query 与 tag 的入库上限：超长输入直接截断，不进缓存键。 */
const QUERY_MAX_CHARS = 80;
const TAG_MAX_CHARS = 20;

/**
 * 按字素簇切分的分段器；运行环境不支持 Intl.Segmenter 时为 null。
 * 放在模块级避免每次请求重复构造。
 */
const graphemeSegmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * 截断到 maxChars 个「字符」，不切断代理对与字素簇。
 *
 * 为什么不能用 `value.slice(0, maxChars)`：slice 的下标单位是 UTF-16 code unit。
 * 切点落在代理对（如 U+1F600 `😀` = `\uD83D\uDE00`）中间会留下孤立高位代理项，
 * 落在 ZWJ 序列（如 `👨‍👩‍👧‍👦`）或肤色修饰符（`👍🏽`）中间会留下半个 emoji；
 * 这类坏字符串会被写进缓存键、SQL 参数与日志，事后无法还原。
 *
 * 优先按字素簇截断（1 个 emoji / 组合序列算 1 个字符）；
 * 没有 Intl.Segmenter 时退化为按码点（Array.from）截断，至少不会切开代理对，
 * 代价是可能把「基字符 + 修饰符」拆成两部分。
 *
 * 调用约定：先 `trim()` 再截断，顺序不可颠倒，否则前导空白会占用额度。
 */
function truncateChars(value: string, maxChars: number): string {
  // UTF-16 长度不超过上限时，字素簇数量必然也不超过上限，无需遍历。
  if (value.length <= maxChars) return value;

  if (!graphemeSegmenter) {
    return Array.from(value).slice(0, maxChars).join('');
  }

  let result = '';
  let count = 0;
  for (const { segment } of graphemeSegmenter.segment(value)) {
    if (count >= maxChars) break;
    result += segment;
    count += 1;
  }
  return result;
}

/**
 * @returns 解析成功返回配置快照；query 为空（含 body 非法/JSON 解析失败）返回 null。
 */
export function parseSearchQuery(input: unknown): SearchPlan | null {
  const body = (input ?? null) as SearchBody | null;
  const query =
    typeof body?.query === 'string'
      ? truncateChars(body.query.trim(), QUERY_MAX_CHARS)
      : '';

  if (!query) return null;

  const requestedMode: SearchMode = body?.mode === 'keyword' ? 'keyword' : 'ai';
  const aiEnabled = getAiSearchEnabled();
  const mode: SearchMode =
    requestedMode === 'ai' && aiEnabled ? 'ai' : 'keyword';

  const retention = Math.max(1, getDataRetentionDays());
  const scope = mode === 'ai' ? getAiSearchScope() : 'days';
  const activeOnly = scope === 'active';

  const baseDays = mode === 'ai' ? getAiSearchDays() : getKeywordSearchDays();
  const days = activeOnly ? null : Math.max(1, Math.min(baseDays, retention));
  const windowDays = Math.max(1, Math.min(retention, days ?? retention));

  const keywordMax = Math.min(
    getKeywordSearchMaxResults(),
    KEYWORD_RESULT_CAP,
  );
  const recallLimit = getAiSearchRecallLimit();
  const rerankLimit = getAiSearchRerankLimit();
  const useSummary = getAiSearchUseSummary();
  const ftsEnabled = getAiSearchFtsEnabled();
  const synonyms = getAiSearchSynonymEnabled();

  const fetchLimit =
    mode === 'ai'
      ? Math.min(Math.max(recallLimit * 2, 120), 400)
      : Math.min(Math.max(keywordMax * 2, 100), KEYWORD_RESULT_CAP);

  // 可见来源集合既是查询作用域，也是缓存键的一个维度（N1）：后台关闭某来源后
  // 若键不变，TTL（默认 5min / 上限 120min）内新旧请求共用同一条缓存，
  // app/api/deals/route.ts 只是按 ids 取数、不再做可见性过滤，已关闭来源的
  // deal 会继续返回前端。这里只取一次，作用域仍用 DB 顺序（影响建议排序）。
  const visibleSources = getVisibleSourceIds();
  // 键里用「排序后的副本」序列化：集合相同、仅 sort_order 调整时不应缓存失效；
  // JSON 序列化避免 id 内含分隔符时把两个不同集合拼成同一个键。
  const visibleSourcesKey = JSON.stringify([...visibleSources].sort());

  const scopeOptions = {
    activeOnly,
    days,
    visibleSources,
    limit: fetchLimit,
  };

  const cacheEnabled = getRuntimeBool('AI_SEARCH_CACHE_ENABLED', true);
  const rerankEnabled = getAiSearchRerankEnabled();
  const rewriteOnEmptyRerank = getAiSearchRewriteOnEmptyRerank();
  const maxPerSource = getAiSearchMaxPerSource();
  const suggestTagLimit = getSearchSuggestTags();
  const lastFetchedAt = getLastFetchedAt() ?? '';

  // 仅包含查询与配置的缓存键：命中时可直接返回，不再扣减 AI 配额。
  const quotaFreeCacheKey = [
    query,
    activeOnly ? 'active' : `days:${days}`,
    recallLimit,
    rerankLimit,
    useSummary ? 'summary' : 'title',
    synonyms ? 'syn' : 'plain',
    rerankEnabled ? 'rerank' : 'plain',
    maxPerSource,
    suggestTagLimit,
    // N2：FTS 关闭时召回降级，pipeline.ts 会把「无在架优惠」写进查询级键；
    // 开关不并入键，FTS 恢复后 TTL 内仍会命中那条空结果。
    ftsEnabled ? 'fts:on' : 'fts:off',
    `srcs:${visibleSourcesKey}`,
    lastFetchedAt,
  ].join('\u0000');

  // 用户点击标签后走精确标签过滤，不调用 AI，也不做关键词召回。
  const selectedTag =
    typeof body?.tag === 'string'
      ? truncateChars(body.tag.trim(), TAG_MAX_CHARS)
      : '';

  return {
    query,
    requestedMode,
    mode,
    selectedTag,
    activeOnly,
    days,
    windowDays,
    keywordMax,
    recallLimit,
    rerankLimit,
    useSummary,
    ftsEnabled,
    synonyms,
    cacheEnabled,
    rerankEnabled,
    rewriteOnEmptyRerank,
    maxPerSource,
    lastFetchedAt,
    scopeOptions,
    quotaFreeCacheKey,
  };
}
