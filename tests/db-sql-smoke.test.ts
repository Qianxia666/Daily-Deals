/**
 * SQL 可执行性冒烟：把 `lib/db.ts` 里所有对外的读接口在真实 sqlite 上跑一遍。
 *
 * 起因：第 7 轮把 `dup_of IS NULL` 补进了二十多个查询，其中不少是拼接常量或
 * 复用带别名（`d`）的片段。TypeScript 对此毫无感知——`d.dup_of` 写成
 * `d.dup_of` 而查询里其实是裸 `deals` 表时，编译期完全正常，只有运行时
 * 第一次调用才会抛 `no such column`。所以这里用「调用即断言」的方式兜底：
 * 每个函数跑一遍，只要有一条 SQL 拼错就红。
 *
 * 数据是刻意铺开的：在架/已过期/未来过期、主记录/判重隐藏、正式标签/提议标签、
 * 用户/订阅/渠道/待投递，保证 WHERE、GROUP BY、子查询各分支都被执行到。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RawDeal } from '@/lib/fetchers/types';
import type { SearchScopeOptions } from '@/lib/search-index';

type DbModule = typeof import('@/lib/db');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-sql-smoke-'));
const databasePath = path.join(tempDir, 'smoke.db');

// 必须在动态 import('@/lib/db') 之前设置：lib/db 在首次 getDb() 时读取该变量。
process.env.DATABASE_PATH = databasePath;

let db: DbModule;
let raw: Database.Database;

const NOW = new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;
const TAG = '露营';
const PROPOSED = '天幕';
const KEYWORD = '露营';

let userId = 0;
let mainId = 0;
let dupId = 0;
let expiredId = 0;
let futureId = 0;
let channelId = 0;
let subscriptionId = 0;

const scope: SearchScopeOptions = {
  activeOnly: true,
  days: null,
  visibleSources: ['linuxdo'],
  limit: 20,
};

function makeDeal(overrides: Partial<RawDeal>): RawDeal {
  return {
    title: '占位标题用于 SQL 冒烟测试',
    link: 'https://example.com/smoke/placeholder',
    description: '占位描述',
    publishedAt: NOW,
    expiresAt: null,
    source: 'linuxdo',
    ...overrides,
  };
}

beforeAll(async () => {
  db = await import('@/lib/db');
  // 触发 schema 初始化，再开一个裸连接做测试专属写入。
  db.listSources();
  raw = new Database(databasePath);

  // 建表时已种入内置来源（linuxdo 等），这里不再重复创建，直接复用。
  const user = db.createUser('smoke@example.com', 'hash', 'salt');
  if (!user) throw new Error('创建测试用户失败');
  userId = user.id;

  db.upsertDeals([
    makeDeal({ link: 'https://example.com/smoke/main', title: '露营天幕五折清仓主记录' }),
    makeDeal({ link: 'https://example.com/smoke/dup', title: '露营天幕五折清仓重复记录' }),
    makeDeal({
      link: 'https://example.com/smoke/expired',
      title: '已过期的露营灯优惠记录',
      expiresAt: new Date(Date.now() - DAY).toISOString(),
    }),
    makeDeal({
      link: 'https://example.com/smoke/future',
      title: '下月才生效的露营椅优惠记录',
      publishedAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + DAY).toISOString(),
    }),
  ]);

  const idOf = (link: string) =>
    (
      raw.prepare('SELECT id FROM deals WHERE link = ?').get(link) as {
        id: number;
      }
    ).id;

  mainId = idOf('https://example.com/smoke/main');
  dupId = idOf('https://example.com/smoke/dup');
  expiredId = idOf('https://example.com/smoke/expired');
  futureId = idOf('https://example.com/smoke/future');

  // 注意顺序：saveDealBody 会清空标签（正文变了要让 AI 重新打标），必须放在打标之前。
  db.saveDealBody(mainId, null, '正文：露营天幕五折清仓。');
  db.saveDealTags(mainId, [TAG], [PROPOSED], []);
  db.saveDealTags(dupId, [TAG], [], []);

  // 与去重迁移一致：只打标记，不删行。
  raw.prepare('UPDATE deals SET dup_of = ? WHERE id = ?').run(mainId, dupId);

  const subscription = db.addSubscription(userId, KEYWORD);
  if (!subscription) throw new Error('创建测试订阅失败');
  subscriptionId = subscription.id;
  const channel = db.addChannel(userId, {
    kind: 'wecom',
    name: '测试渠道',
    webhook: 'https://example.com/hook',
    secret: 'secret',
    key: '',
  });
  if (!channel) throw new Error('创建测试渠道失败');
  channelId = channel.id;
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('来源与快照查询', () => {
  it('listSources / getSource / getVisibleSourceIds / isSourceVisible', () => {
    expect(db.listSources().map((row) => row.id)).toContain('linuxdo');
    expect(db.getSource('linuxdo')?.state).toBe('active');
    expect(db.getVisibleSourceIds()).toContain('linuxdo');
    expect(db.isSourceVisible('linuxdo')).toBe(true);
  });

  it('getLastFetchedAt / listSourceStatus', () => {
    expect(db.getLastFetchedAt()).toBeNull();
    expect(Array.isArray(db.listSourceStatus())).toBe(true);
  });

  it('getDealsSnapshot / getDealsMeta 不含判重隐藏与已过期条目', () => {
    const snapshot = db.getDealsSnapshot();
    const ids = snapshot.items.map((item) => item.id);
    expect(ids).toContain(mainId);
    expect(ids).toContain(futureId);
    expect(ids).not.toContain(dupId);
    expect(ids).not.toContain(expiredId);
    expect(snapshot.sources.find((row) => row.id === 'linuxdo')?.count).toBe(2);
    expect(db.getDealsMeta().stats.activeCount).toBe(2);
  });
});

describe('列表与标签查询', () => {
  it('getPopularTags / listSitemapDeals / listLatestDeals / listSitemapTags', () => {
    expect(db.getPopularTags().find((row) => row.tag === TAG)?.count).toBe(1);
    const sitemapIds = db.listSitemapDeals().map((row) => row.id);
    expect(sitemapIds).toContain(mainId);
    expect(sitemapIds).toContain(futureId);
    expect(sitemapIds).not.toContain(dupId);
    expect(sitemapIds).not.toContain(expiredId);
    const latestIds = db.listLatestDeals(10).map((row) => row.id);
    expect(latestIds).toContain(mainId);
    expect(latestIds).not.toContain(dupId);
    expect(latestIds).not.toContain(expiredId);
    expect(db.listSitemapTags(1).find((row) => row.tag === TAG)?.count).toBe(1);
  });

  it('listDealsByTag / getDealsList（含 ids 与 preferTags 分支）', () => {
    expect(db.listDealsByTag(TAG, { limit: 60 }).total).toBe(1);
    // 在架（未过期）且未被判重隐藏的两条：main 与 future。
    expect(
      db.getDealsList({
        limit: 10,
        cursor: null,
        sources: null,
        onlyNew: false,
        ids: null,
      }).total,
    ).toBe(2);
    expect(
      db.getDealsList({
        limit: 10,
        cursor: null,
        sources: ['linuxdo'],
        onlyNew: true,
        ids: [mainId],
        preferTags: [TAG],
      }).items.map((item) => item.id),
    ).toEqual([mainId]);
  });

  it('getTagStatus / getTagCoverage / getPromotedTags / getTagCandidates', () => {
    expect(db.getTagStatus().total).toBeGreaterThan(0);
    expect(db.getTagCoverage().total).toBeGreaterThan(0);
    expect(Array.isArray(db.getPromotedTags())).toBe(true);
    expect(Array.isArray(db.getTagCandidates())).toBe(true);
  });
});

describe('检索面（buildScopeWhere 的四个入口）', () => {
  it('searchDealsForTag / listFormalTagCounts / getTagSuggestions', () => {
    expect(db.searchDealsForTag(TAG, scope).map((row) => row.id)).toEqual([mainId]);
    expect(db.listFormalTagCounts(scope).find((row) => row.tag === TAG)?.count).toBe(1);
    expect(db.getTagSuggestions([KEYWORD], scope, 5).length).toBeGreaterThan(0);
  });
});

describe('后台与 AI 队列', () => {
  it('getAdminData / listPendingBodyDeals / listDealsForAi / listDealsMissingTags', () => {
    expect(
      db.getAdminData().sources.find((row) => row.id === 'linuxdo')
        ?.activeCount,
    ).toBe(2);
    expect(Array.isArray(db.listPendingBodyDeals())).toBe(true);
    expect(Array.isArray(db.listDealsForAi(5, 3))).toBe(true);
    expect(Array.isArray(db.listDealsMissingTags(5))).toBe(true);
  });

  it('listKeywordsMissingExpansion / readKeywordExpansions', () => {
    expect(Array.isArray(db.listKeywordsMissingExpansion(5))).toBe(true);
    expect(db.readKeywordExpansions([KEYWORD]).size).toBeGreaterThanOrEqual(0);
  });
});

describe('账号、订阅与渠道', () => {
  it('用户查询', () => {
    expect(db.getUserAuthByEmail('smoke@example.com')?.user.id).toBe(userId);
    expect(db.getUserById(userId)?.email).toBe('smoke@example.com');
    expect(db.getUserBySession('不存在的令牌哈希')).toBeNull();
    expect(db.listAdminUsers().length).toBe(1);
    expect(
      db.searchAdminUsers({ query: 'smoke', status: 'all', limit: 10, offset: 0 })
        .users,
    ).toHaveLength(1);
  });

  it('订阅与渠道统计', () => {
    expect(db.listSubscriptions(userId).length).toBe(1);
    expect(db.countSubscriptions(userId)).toBe(1);
    expect(db.listChannels(userId).length).toBe(1);
    expect(db.countChannelsByKind(userId, 'wecom')).toBe(1);
    expect(db.getAiQuota(userId, 10).used).toBeGreaterThanOrEqual(0);
  });

  it('邀请码查询', () => {
    expect(Array.isArray(db.listInviteCodes())).toBe(true);
    expect(db.checkInviteUsable('不存在的邀请码')).not.toBeNull();
  });
});

describe('投递与摘要', () => {
  it('matchDealToSubscriptions 之后 listPendingDeliveries / listUserDeliveries 可执行', () => {
    expect(db.matchDealToSubscriptions(mainId)).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(db.listPendingDeliveries(10))).toBe(true);
    expect(Array.isArray(db.listUserDeliveries(userId, 10))).toBe(true);
    expect(db.countUserPushesToday(userId)).toBeGreaterThanOrEqual(0);
  });

  it('backfillRecentDeals / skipDeliveriesForFailedAi / getRelatedDeals', () => {
    expect(db.backfillRecentDeals(7)).toBeGreaterThanOrEqual(0);
    expect(db.skipDeliveriesForFailedAi()).toBeGreaterThanOrEqual(0);
    expect(db.getRelatedDeals(mainId, [TAG], 5).map((row) => row.id)).not.toContain(dupId);
  });

  it('skipStalePendingDeliveries 的「判重隐藏」分支会拦下待投递', () => {
    raw
      .prepare(
        `INSERT INTO deliveries
           (user_id, channel_id, subscription_id, deal_id, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
      )
      .run(userId, channelId, subscriptionId, dupId, new Date().toISOString());

    db.skipStalePendingDeliveries();

    const row = raw
      .prepare(
        `SELECT status FROM deliveries
         WHERE user_id = ? AND deal_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(userId, dupId) as { status: string } | undefined;
    expect(row?.status).toBe('skipped');
  });

  it('热度、摘要与统计', () => {
    const today = db.todayKey();
    expect(db.getDealHeatForDay(today).size).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(db.listDigestRecipients())).toBe(true);
    expect(Array.isArray(db.listPendingDigests(10))).toBe(true);
    expect(db.getDigestLastRun('site')).toBeNull();
    expect(db.getSiteDigestStats().topTags.length).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(db.listTodayDealsForDigest(10))).toBe(true);
    expect(Array.isArray(db.listDealsForPublicDigest(today))).toBe(true);
    expect(db.getPublicDigest(today)).toBeNull();
  });

  it('候选池与最近标题', () => {
    expect(db.listRecentDealTitles(20).length).toBeGreaterThan(0);
    expect(db.pickExistingLinks(['https://example.com/smoke/main']).size).toBe(1);
    expect(Array.isArray(db.pickDealsByTitle(['露营天幕五折清仓主记录']))).toBe(true);
    expect(Array.isArray(db.listRecentDeliveredTitles(userId, 20))).toBe(true);
  });

  it('清理类：pruneRuntimeRecords / pruneDailyDigests / pruneExpiredSessions', () => {
    expect(() => db.pruneRuntimeRecords()).not.toThrow();
    expect(() => db.pruneDailyDigests(30)).not.toThrow();
    expect(() => db.pruneExpiredSessions()).not.toThrow();
  });
});

describe('详情页', () => {
  it('getDealById 对主记录与隐藏记录都可用（老链接不失效）', () => {
    expect(db.getDealById(mainId)?.id).toBe(mainId);
    expect(db.getDealById(dupId)?.id).toBe(dupId);
  });
});
