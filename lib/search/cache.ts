/**
 * 搜索流水线的进程内缓存。
 *
 * 单独成层（叶子模块）的原因：AI 结果、改写结果、标签建议三处缓存
 * 同时被「召回」和「排序」两段使用。如果把缓存放在 pipeline 里，
 * 就会形成 pipeline → recall → pipeline 的循环依赖。
 */
import { TtlLruCache } from '@/lib/lru-cache';
import { getRuntimeEnvNumber } from '@/lib/runtime-settings';
import type { SearchScopeOptions } from '@/lib/search-index';
import type { TagSuggestion } from '@/lib/types';

import type { SearchResponse } from './types';

export interface AiCacheEntry {
  expiresAt: number;
  payload: SearchResponse;
}

export interface RewriteCacheEntry {
  expiresAt: number;
  keywords: string[];
}

export interface TagSuggestCacheEntry {
  expiresAt: number;
  tags: TagSuggestion[];
}

const CACHE_MAX_ENTRIES = 500;

export const aiCache = new TtlLruCache<AiCacheEntry>(CACHE_MAX_ENTRIES);

export const rewriteCache = new TtlLruCache<RewriteCacheEntry>(CACHE_MAX_ENTRIES);

export const tagSuggestCache = new TtlLruCache<TagSuggestCacheEntry>(
  CACHE_MAX_ENTRIES,
);

/**
 * 稳定序列化：对象键按字典序输出，数组保持原序。
 *
 * 缓存键里拼对象时不能直接用 `JSON.stringify`——`{a:1,b:2}` 与 `{b:2,a:1}`
 * 内容等价却会得到两个不同的键，缓存命中率被调用点的书写顺序绑架。
 */
export function stableKey(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableKey(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableKey(item)}`)
      .join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

/**
 * 把搜索作用域序列化成缓存键片段。
 *
 * C06 的根因：标签建议 / 改写结果的缓存键只用了 query（+limit），
 * 用户关掉某个来源后 scopeOptions 变了、键没变，于是继续命中旧结果，
 * 把已关闭来源的标签召回出来。`visibleSources` 只是过滤集合，顺序不参与语义，
 * 排序后再入键，避免同一集合因顺序不同而裂成多个键。
 */
export function scopeCacheKey(options: SearchScopeOptions): string {
  return stableKey({
    activeOnly: options.activeOnly,
    days: options.days,
    visibleSources: [...options.visibleSources].sort(),
    limit: options.limit,
  });
}

/**
 * 写入进程内 AI 结果缓存；命中后无需再次扣减配额。
 * `enabled` 由调用方的配置快照决定，这里不再读运行期开关。
 */
export function cacheAiPayload(
  enabled: boolean,
  key: string,
  payload: SearchResponse,
): void {
  if (!enabled) return;
  aiCache.set(key, {
    expiresAt:
      Date.now() +
      getRuntimeEnvNumber('AI_SEARCH_CACHE_MINUTES', 5, 1, 120) * 60_000,
    payload,
  });
}
