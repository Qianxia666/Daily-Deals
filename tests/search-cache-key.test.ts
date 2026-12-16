/**
 * 行为测试 —— lib/search/pipeline.ts 的 AI 缓存键派生
 *
 * 背景：pipeline.ts 原先自己拼一份缓存键字段表（query / activeOnly|days / recallLimit /
 * rerankLimit / useSummary / synonyms / rerankEnabled / maxPerSource / lastFetchedAt /
 * candidates.length），与 plan.ts:145-160 的 quotaFreeCacheKey 是同一批字段的两份实现，
 * 且本地表已经漏掉 suggestTagLimit —— 一旦两表继续漂移，同一份配置会算出两个键，
 * 缓存命中率与「命中不扣配额」的去重路径都会失真。
 *
 * 现在键统一由 `buildAiCacheKey(plan, candidateCount)` 从 plan.quotaFreeCacheKey 派生，
 * 本文件把这四条契约钉死：
 *  (a) 同一 plan、候选数不同 → 键不同（候选集变了，命中就是错的）
 *  (b) 同一 plan、候选数相同 → 键相同（否则永远不命中）
 *  (c) 键以 plan.quotaFreeCacheKey 为前缀（配置维度仍来自单一来源，不再本地复刻）
 *  (d) candidateCount = 0 与 3 互不相等（空召回也会写缓存，不能与有召回共用一条）
 *
 * 环境隔离与 tests/search-route.test.ts 一致：import pipeline 会拉起 better-sqlite3，
 * 因此先指向临时目录下的 sqlite 文件，再动态 import。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SearchPlan } from '@/lib/search/types';

type PipelineModule = typeof import('@/lib/search/pipeline');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-search-cache-key-'));
const databasePath = path.join(tempDir, 'cache-key.db');

// 必须在动态 import('@/lib/search/pipeline') 之前设置。
process.env.DATABASE_PATH = databasePath;
process.env.RATE_LIMIT_ENABLED = '0';

type PlanModule = typeof import('@/lib/search/plan');
type DbModule = typeof import('@/lib/db');

let buildAiCacheKey: PipelineModule['buildAiCacheKey'];
let parseSearchQuery: PlanModule['parseSearchQuery'];
let db: DbModule;

/** 一份字段齐全的 SearchPlan，避免用类型断言绕过边界。 */
function makePlan(overrides: Partial<SearchPlan> = {}): SearchPlan {
  const base: SearchPlan = {
    query: '机械键盘',
    requestedMode: 'ai',
    mode: 'ai',
    selectedTag: '',
    activeOnly: false,
    days: 30,
    windowDays: 30,
    keywordMax: 50,
    recallLimit: 120,
    rerankLimit: 20,
    useSummary: true,
    ftsEnabled: true,
    synonyms: false,
    cacheEnabled: true,
    rerankEnabled: true,
    rewriteOnEmptyRerank: true,
    maxPerSource: 3,
    lastFetchedAt: '2026-12-13T00:00:00.000Z',
    scopeOptions: {
      activeOnly: false,
      days: 30,
      visibleSources: [],
      limit: 120,
    },
    // plan.ts 用 '\u0000' 拼接各字段，这里保持同样形状。
    quotaFreeCacheKey: '机械键盘\u0000days:30\u0000120\u000020',
  };

  return { ...base, ...overrides };
}

beforeAll(async () => {
  const mod = await import('@/lib/search/pipeline');
  buildAiCacheKey = mod.buildAiCacheKey;
  const planMod = await import('@/lib/search/plan');
  parseSearchQuery = planMod.parseSearchQuery;
  db = await import('@/lib/db');
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('buildAiCacheKey 缓存键派生', () => {
  it('(a) 同一 plan、候选数不同 → 键不同', () => {
    const plan = makePlan();
    expect(buildAiCacheKey(plan, 5)).not.toBe(buildAiCacheKey(plan, 6));
  });

  it('(b) 同一 plan、候选数相同 → 键相同（可稳定命中）', () => {
    const plan = makePlan();
    expect(buildAiCacheKey(plan, 7)).toBe(buildAiCacheKey(makePlan(), 7));
  });

  it('(c) 键以 plan.quotaFreeCacheKey 为前缀', () => {
    const plan = makePlan();
    const key = buildAiCacheKey(plan, 2);
    expect(key.startsWith(plan.quotaFreeCacheKey)).toBe(true);
    expect(key.length).toBeGreaterThan(plan.quotaFreeCacheKey.length);
  });

  it('(d) candidateCount = 0 与 3 互不相等', () => {
    const plan = makePlan();
    expect(buildAiCacheKey(plan, 0)).not.toBe(buildAiCacheKey(plan, 3));
  });
});

/**
 * 缓存键必须覆盖「可见来源集合」与「FTS 开关」（交叉复核轮 2 的 N1 / N2）。
 *
 * N1：visibleSources 不在 quotaFreeCacheKey 里 —— 后台关闭某个来源后，TTL 内
 *     仍会把该来源的 deal 返回给前端（route.ts 按 ids 取数，不重做可见性过滤）。
 * N2：ftsEnabled 不在键里 —— pipeline.ts:295 的降级分支把「无在架优惠」写进
 *     查询级键，FTS 恢复后 173 处命中同一键，TTL 内继续返回空结果。
 *
 * 这里走真实 DB + 真实 parseSearchQuery，只断言键的相等性（不 mock 配置读取），
 * 因为缺陷本身就是「键没有跟着配置变」。
 */
function keyOf(query: string): string {
  const plan = parseSearchQuery({ query });
  expect(plan, `parseSearchQuery(${query}) 不应返回 null`).not.toBeNull();
  return (plan as SearchPlan).quotaFreeCacheKey;
}

function settingsFor(ids: string[]) {
  return ids.map((id) => ({ id, state: 'active' as const, refreshMinutes: null }));
}

describe('quotaFreeCacheKey 随可见来源集合与 FTS 开关变化', () => {
  it('可见来源「集合相同、顺序不同」→ 键相同（顺序无关）', () => {
    db.saveSourceSettings(settingsFor(db.getVisibleSourceIds()));
    const forward = db.getVisibleSourceIds();
    expect(forward.length).toBeGreaterThan(0);
    const keyForward = keyOf('机械键盘');

    db.saveSourceSettings(settingsFor([...forward].reverse()));
    expect(db.getVisibleSourceIds()).toEqual([...forward].reverse());
    expect(keyOf('机械键盘')).toBe(keyForward);

    // 复原原顺序，避免影响后续用例的期望值。
    db.saveSourceSettings(settingsFor(forward));
    expect(db.getVisibleSourceIds()).toEqual(forward);
  });

  it('可见来源集合变化 → 键变化（N1：后台关闭/启用来源后不得复用旧键）', () => {
    const before = db.getVisibleSourceIds();
    const keyBefore = keyOf('机械键盘');

    expect(
      db.createSource({
        id: 'n1-audit-src',
        name: 'n1-audit-src',
        url: 'https://n1.invalid/feed.xml',
        kind: 'rss',
        refreshMinutes: null,
        state: 'active',
      }),
    ).not.toBeNull();
    try {
      expect(db.getVisibleSourceIds()).toEqual([...before, 'n1-audit-src']);
      expect(keyOf('机械键盘')).not.toBe(keyBefore);
    } finally {
      db.deleteSource('n1-audit-src');
    }

    // 关闭来源后又回到原集合：键必须回到原值（否则缓存永久分裂）。
    expect(db.getVisibleSourceIds()).toEqual(before);
    expect(keyOf('机械键盘')).toBe(keyBefore);
  });

  it('ftsEnabled 翻转 → 键变化（N2：FTS 恢复后不得复用空结果键）', () => {
    db.setSetting('env:AI_SEARCH_FTS_ENABLED', 'true');
    const keyOn = keyOf('机械键盘');

    try {
      db.setSetting('env:AI_SEARCH_FTS_ENABLED', 'false');
      expect(keyOf('机械键盘')).not.toBe(keyOn);
    } finally {
      db.setSetting('env:AI_SEARCH_FTS_ENABLED', 'true');
    }

    expect(keyOf('机械键盘')).toBe(keyOn);
  });
});
