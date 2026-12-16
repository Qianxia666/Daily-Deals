/**
 * 搜索流水线共享类型。
 *
 * 分层目标（Q-02）：把原先全部挤在 `app/api/search/route.ts` 里的逻辑拆成
 * 「解析配置 → 召回 → 排序/分页」三段，每段都能脱离 HTTP 单独测试。
 * 本文件只放类型，不含任何运行时代码，避免各层互相 import 形成环。
 */
import type { SearchCandidate, SearchScopeOptions } from '@/lib/search-index';
import type { TagSuggestion } from '@/lib/types';

export type SearchMode = 'ai' | 'keyword';

/** 请求体：字段全部 unknown，解析放在 parseSearchQuery 内完成。 */
export interface SearchBody {
  query?: unknown;
  mode?: unknown;
  tag?: unknown;
}

/** 搜索成功响应的稳定契约（tests/search-route.test.ts 逐字段钉死）。 */
export interface SearchResponse {
  query: string;
  mode: SearchMode;
  ids: number[];
  reason: string;
  windowDays: number;
  suggestedTags?: TagSuggestion[];
  truncated?: boolean;
}

/** 失败响应：400 / 401 / 429 共用。 */
export interface ErrorPayload {
  error: string;
  code?: string;
}

/**
 * parseSearchQuery 的产物：一次请求内用到的全部配置快照。
 *
 * 全部字段在请求开始时读一次，后续阶段只读不写，避免三段之间
 * 再重复读取运行期配置（读两次可能拿到不同值）。
 */
export interface SearchPlan {
  query: string;
  /** 用户在 body 里声明的模式，可能被管理员开关降级。 */
  requestedMode: SearchMode;
  /** 实际生效的模式。 */
  mode: SearchMode;
  /** 非空时走精确标签过滤，跳过 AI 与关键词召回。 */
  selectedTag: string;
  activeOnly: boolean;
  /** activeOnly 为 true 时无窗口（=null）。 */
  days: number | null;
  windowDays: number;
  keywordMax: number;
  recallLimit: number;
  rerankLimit: number;
  useSummary: boolean;
  ftsEnabled: boolean;
  synonyms: boolean;
  cacheEnabled: boolean;
  rerankEnabled: boolean;
  rewriteOnEmptyRerank: boolean;
  maxPerSource: number;
  lastFetchedAt: string;
  scopeOptions: SearchScopeOptions;
  /** 仅含查询与配置的缓存键，命中时无需扣减 AI 配额。 */
  quotaFreeCacheKey: string;
}

/** recallCandidates 的产物，供 rankAndPaginate 使用。 */
export interface RecallResult {
  candidates: SearchCandidate[] | null;
  ftsUsed: boolean;
  rewriteKeywords: string[];
}

/**
 * 与框架无关的响应描述：route.ts 只负责把它交给 NextResponse。
 * 这样 lib/search 全层不依赖 next/server，可直接单测。
 */
export interface SearchOutcome {
  status: number;
  payload: SearchResponse | ErrorPayload;
  headers?: Record<string, string>;
}
