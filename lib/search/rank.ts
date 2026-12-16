/**
 * 第三段：排序、分页与响应组装工具。
 *
 * 负责新鲜度打分、来源配额、AI 送审条目的裁剪，以及各种响应
 * （空结果、标签建议、no-store 包装）。全部与 next/server 解耦：
 * 返回 SearchOutcome，由 route.ts 交给 NextResponse。
 */
import {
  getTagSuggestions,
  listFormalTagCounts,
} from '@/lib/db';
import type { AiSearchDeal } from '@/lib/llm';
import { suggestTagsForQuery } from '@/lib/llm';
import { checkRateLimit } from '@/lib/rate-limit';
import {
  getAiSearchRewritePerMinute,
  getAiSearchTagSuggestTimeoutMs,
  getSearchSuggestTags,
} from '@/lib/runtime-settings';
import type { SearchCandidate, SearchScopeOptions } from '@/lib/search-index';
import type { DealItem, TagSuggestion } from '@/lib/types';

import { scopeCacheKey, tagSuggestCache } from './cache';
import { searchableTitle } from './recall';
import type {
  ErrorPayload,
  SearchOutcome,
  SearchResponse,
} from './types';

/** 标签建议/改写结果的进程内缓存时长。 */
const SUGGEST_CACHE_TTL_MS = 10 * 60_000;

export function freshnessScore(row: SearchCandidate): number {
  const timestamp = Date.parse(row.publishedAt ?? row.firstSeenAt);
  if (Number.isNaN(timestamp)) return 0;
  const ageDays = Math.max(0, (Date.now() - timestamp) / 86_400_000);
  return Math.max(0, 1 - ageDays / 30);
}

/** 在全文召回结果上叠加新鲜度，并按来源配额做二次排序。 */
export function rankCandidates(
  items: SearchCandidate[],
  maxPerSource: number,
  limit: number,
): SearchCandidate[] {
  const scored = items
    .map((item) => ({
      item,
      score: -item.rank + freshnessScore(item) * 0.8,
    }))
    .sort((left, right) => right.score - left.score);

  const selected: SearchCandidate[] = [];
  const selectedIds = new Set<number>();
  const sourceCounts = new Map<string, number>();

  for (const { item } of scored) {
    if (
      maxPerSource > 0 &&
      (sourceCounts.get(item.source) ?? 0) >= maxPerSource
    ) {
      continue;
    }
    selected.push(item);
    selectedIds.add(item.id);
    sourceCounts.set(item.source, (sourceCounts.get(item.source) ?? 0) + 1);
    if (selected.length >= limit) break;
  }

  // 有单来源上限时不补足：补足会把刚被上限裁掉的同源条目重新加回来。
  if (maxPerSource <= 0 && selected.length < limit) {
    for (const { item } of scored) {
      if (selectedIds.has(item.id)) continue;
      selected.push(item);
      selectedIds.add(item.id);
      if (selected.length >= limit) break;
    }
  }

  return selected;
}

export function candidateToSearchDeal(
  row: SearchCandidate,
  useSummary: boolean,
): AiSearchDeal {
  const title = row.aiTitle?.trim()
    ? `${row.aiTitle} ${row.title}`.trim()
    : row.title;

  return {
    id: row.id,
    title,
    summary: useSummary
      ? row.aiSummary ?? row.description.slice(0, 120)
      : '',
    source: row.sourceName,
    expiresAt: row.expiresAt,
  };
}

export function dealToSearchDeal(
  item: DealItem,
  useSummary: boolean,
): AiSearchDeal {
  return {
    id: item.id,
    title: searchableTitle(item),
    summary: useSummary
      ? item.aiSummary ?? item.description.slice(0, 120)
      : '',
    source: item.sourceName,
    expiresAt: item.expiresAt,
  };
}

/** 零结果标签建议：只推荐有结果可点的正式标签与高热度提议标签。 */
export function buildSuggestions(
  keywords: string[],
  options: SearchScopeOptions,
): TagSuggestion[] {
  const limit = getSearchSuggestTags();
  if (limit <= 0) return [];
  try {
    return getTagSuggestions(keywords, options, limit);
  } catch (error) {
    console.warn('[search] tag suggestion failed', error);
    return [];
  }
}

/**
 * 两次召回都为空时，直接让模型从正式标签里挑相关的作为建议。
 * 调用失败才退回字面匹配；模型明确返回空数组时不做建议。
 */
export async function buildSemanticSuggestions(
  query: string,
  keywords: string[],
  options: SearchScopeOptions,
  limitKey: string,
): Promise<TagSuggestion[]> {
  const limit = getSearchSuggestTags();
  if (limit <= 0) return [];

  // 键里必须带 scopeOptions：来源可见性/时间窗变了，旧建议就作废。
  const cacheKey = `${limit}:${query.trim().toLowerCase()}:${scopeCacheKey(options)}`;
  const cached = tagSuggestCache.get(cacheKey);
  if (cached) return cached.tags;

  try {
    const counts: TagSuggestion[] = listFormalTagCounts(options);
    if (counts.length === 0) return [];

    if (
      !checkRateLimit(`search-tag-suggest:${limitKey}`, getAiSearchRewritePerMinute()).ok
    ) {
      return buildSuggestions([query, ...keywords], options);
    }

    const countByTag = new Map(counts.map((row) => [row.tag, row.count]));
    const picked = await suggestTagsForQuery(
      query,
      keywords,
      counts.map((row) => row.tag),
      limit,
      getAiSearchTagSuggestTimeoutMs(),
    );

    if (picked === null) {
      return buildSuggestions([query, ...keywords], options);
    }

    const tags = picked
      .map((tag) => ({ tag, count: countByTag.get(tag) ?? 0 }))
      .filter((item) => item.count > 0);

    tagSuggestCache.set(cacheKey, {
      expiresAt: Date.now() + SUGGEST_CACHE_TTL_MS,
      tags,
    });
    return tags;
  } catch (error) {
    console.warn('[search] ai tag suggestion failed', error);
    return buildSuggestions([query, ...keywords], options);
  }
}

export function buildEmptyPayload(
  query: string,
  reason: string,
  windowDays: number,
  suggestedTags: TagSuggestion[] = [],
): SearchResponse {
  return {
    query,
    mode: 'keyword',
    ids: [],
    reason,
    windowDays,
    ...(suggestedTags.length > 0 ? { suggestedTags } : {}),
  };
}

/** 所有 200 响应统一禁止缓存（结果是请求相关的实时数据）。 */
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export function noStoreOutcome(
  payload: SearchResponse,
  headers: Record<string, string> = {},
): SearchOutcome {
  return {
    status: 200,
    payload,
    headers: { ...NO_STORE, ...headers },
  };
}

export function emptyOutcome(
  query: string,
  reason: string,
  windowDays: number,
  suggestedTags: TagSuggestion[] = [],
): SearchOutcome {
  return noStoreOutcome(
    buildEmptyPayload(query, reason, windowDays, suggestedTags),
  );
}

export function errorOutcome(
  status: number,
  payload: ErrorPayload,
  headers: Record<string, string> = {},
): SearchOutcome {
  return { status, payload, headers: { ...NO_STORE, ...headers } };
}
