/**
 * 第二段：召回候选。
 *
 * 全部是纯函数（除了 rewriteRecall 里的缓存/限流/模型调用），
 * 输入 SearchPlan、输出 RecallResult，不碰 HTTP，也不组装响应。
 * 这里同时承载关键词模式的本地过滤工具（withinDays / isActive / keywordMatches …），
 * 供排序段复用。
 */
import { getDealsSnapshot, listFormalTagCounts, searchDealsForQuery } from '@/lib/db';
import { rewriteSearchQuery } from '@/lib/llm';
import { checkRateLimit } from '@/lib/rate-limit';
import {
  getAiSearchRewriteEnabled,
  getAiSearchRewritePerMinute,
  getAiSearchRewriteTimeoutMs,
} from '@/lib/runtime-settings';
import type { SearchCandidate, SearchScopeOptions } from '@/lib/search-index';
import { buildFtsQuery } from '@/lib/search-text';
import type { DealItem } from '@/lib/types';

import { rewriteCache, scopeCacheKey } from './cache';
import type { RecallResult, SearchPlan } from './types';

/** 旧回退路径：超出提交上限时按策略粗筛，避免只截取最新的一段。 */
export function coarseSelect(
  items: DealItem[],
  max: number,
  strategy: 'balanced' | 'recent',
  maxPerSource = 0,
): DealItem[] {
  if (maxPerSource <= 0 && items.length <= max) return items;

  if (strategy === 'recent') {
    if (maxPerSource <= 0) return items.slice(0, max);
    const counts = new Map<string, number>();
    const selected: DealItem[] = [];
    for (const item of items) {
      if ((counts.get(item.source) ?? 0) >= maxPerSource) continue;
      selected.push(item);
      counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
      if (selected.length >= max) break;
    }
    return selected;
  }

  const groups = new Map<string, DealItem[]>();
  for (const item of items) {
    const list = groups.get(item.source) ?? [];
    if (maxPerSource > 0 && list.length >= maxPerSource) continue;
    list.push(item);
    groups.set(item.source, list);
  }

  const lists = [...groups.values()];
  const selected: DealItem[] = [];
  for (let round = 0; selected.length < max; round += 1) {
    let added = false;
    for (const list of lists) {
      const item = list[round];
      if (!item) continue;
      selected.push(item);
      added = true;
      if (selected.length >= max) break;
    }
    if (!added) break;
  }
  return selected;
}

/** 优先展示 AI 标题，同时保留原标题以补足关键词。 */
export function searchableTitle(item: DealItem): string {
  const displayTitle = item.aiTitle?.trim() || item.title;
  if (item.aiTitle && item.aiTitle !== item.title) {
    return `${displayTitle} ${item.title}`.trim();
  }
  return displayTitle;
}

export function withinDays(item: DealItem, days: number): boolean {
  const timestamp = Date.parse(item.publishedAt ?? item.firstSeenAt);
  if (Number.isNaN(timestamp)) return true;
  return timestamp >= Date.now() - days * 24 * 60 * 60 * 1000;
}

export function isActive(item: DealItem): boolean {
  if (!item.expiresAt) return true;
  const timestamp = Date.parse(item.expiresAt);
  return Number.isNaN(timestamp) || timestamp > Date.now();
}

export function keywordMatches(
  items: DealItem[],
  query: string,
  titleOnly: boolean,
): number[] {
  const needle = query.toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);

  return items
    .filter((item) => {
      const haystack = (
        titleOnly
          ? searchableTitle(item)
          : [
              item.title,
              item.aiTitle ?? '',
              item.aiSummary ?? '',
              item.description,
              item.sourceName,
            ].join(' ')
      ).toLowerCase();

      if (haystack.includes(needle)) return true;
      return tokens.length > 1 && tokens.every((token) => haystack.includes(token));
    })
    .map((item) => item.id);
}

/** 全文索引不可用时的兜底召回：取快照后按「在架 / 时间窗」过滤。 */
export function scopedSnapshot(plan: SearchPlan): DealItem[] {
  const snapshot = getDealsSnapshot();
  return snapshot.items.filter((item) =>
    plan.activeOnly ? isActive(item) : withinDays(item, plan.windowDays),
  );
}

/**
 * 改写搜索词并做第二次召回，复用于「首次召回为空」与「精排为空」两种情况。
 * 缓存与全站限流都在这里处理，调用方无需关心。
 */
export async function rewriteRecall(
  query: string,
  scopeOptions: SearchScopeOptions,
  synonyms: boolean,
): Promise<{ keywords: string[]; candidates: SearchCandidate[] | null }> {
  // 键里必须带 scopeOptions：改写结果依赖 listFormalTagCounts(scope) 的词表，
  // 只按 query 缓存会把已关闭来源的标签一直召回出来。
  const cacheKey = `${query.toLowerCase()}:${scopeCacheKey(scopeOptions)}`;
  let keywords: string[] = [];

  const cached = rewriteCache.get(cacheKey);
  if (cached) {
    keywords = cached.keywords;
  } else if (checkRateLimit('search-rewrite', getAiSearchRewritePerMinute()).ok) {
    // 把站内正式标签一并交给模型，让它优先改写成真实存在的标签。
    let vocabulary: string[] = [];
    try {
      vocabulary = listFormalTagCounts(scopeOptions)
        .slice(0, 60)
        .map((row) => row.tag)
        .filter((tag) => tag !== '其他' && tag !== '其它');
    } catch (error) {
      console.warn('[search] rewrite vocabulary failed', error);
    }

    keywords = await rewriteSearchQuery(
      query,
      getAiSearchRewriteTimeoutMs(),
      vocabulary,
    );
    if (keywords.length > 0) {
      rewriteCache.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60_000,
        keywords,
      });
    }
  }

  let candidates: SearchCandidate[] | null = null;
  if (keywords.length > 0) {
    const match = keywords
      .map((keyword) => buildFtsQuery(keyword, { synonyms }))
      .filter((value): value is string => Boolean(value))
      .join(' OR ');

    if (match) {
      const rewritten = searchDealsForQuery(match, scopeOptions);
      if (rewritten && rewritten.length > 0) candidates = rewritten;
    }
  }

  return { keywords, candidates };
}

/**
 * 首次召回：全文索引 → 零结果时由模型改写再召回一次。
 * 改写只影响 AI 模式且未命中的请求，关键词模式永远不触发。
 */
export async function recallCandidates(plan: SearchPlan): Promise<RecallResult> {
  let candidates: SearchCandidate[] | null = null;
  let ftsUsed = false;
  let rewriteKeywords: string[] = [];

  if (plan.ftsEnabled) {
    const match = buildFtsQuery(plan.query, { synonyms: plan.synonyms });
    if (match) {
      candidates = searchDealsForQuery(match, plan.scopeOptions);
      ftsUsed = candidates !== null;
    }
  }

  if (
    plan.mode === 'ai' &&
    plan.ftsEnabled &&
    (!candidates || candidates.length === 0) &&
    plan.query.length >= 2 &&
    getAiSearchRewriteEnabled()
  ) {
    const recalled = await rewriteRecall(
      plan.query,
      plan.scopeOptions,
      plan.synonyms,
    );
    rewriteKeywords = recalled.keywords;
    if (recalled.candidates) candidates = recalled.candidates;
  }

  return { candidates, ftsUsed, rewriteKeywords };
}
