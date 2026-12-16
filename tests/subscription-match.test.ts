/**
 * 行为特征测试（characterization test）—— lib/db.ts 的 matchDealToSubscriptions
 *
 * 目的：在 Q-02 / Q-10 重构之前，把「一条 deal 如何匹配到订阅并生成 deliveries」
 * 的**现有**行为钉死（分层权重、阈值、同用户去重、渠道约束、过期判定）。
 *
 * 环境隔离：临时目录 + 独立 sqlite 文件；seed 全部写在测试内部。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type DbModule = typeof import('@/lib/db');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-sub-match-'));
const databasePath = path.join(tempDir, 'match.db');

// 必须在动态 import('@/lib/db') 之前设置。
process.env.DATABASE_PATH = databasePath;

let db: DbModule;
let raw: Database.Database;
/** 有启用渠道的用户（命中后能真正产出 deliveries） */
let userWithChannel: number;
/** 没有任何渠道的用户（即使命中也返回 0） */
let userWithoutChannel: number;

const NOW = new Date().toISOString();

function insertChannel(userId: number, name: string): number {
  const info = raw
    .prepare(
      `INSERT INTO channels
         (user_id, kind, name, webhook, secret, channel_key, enabled, created_at, updated_at)
       VALUES (?, 'webhook', ?, '', '', '', 1, ?, ?)`,
    )
    .run(userId, name, NOW, NOW);
  return Number(info.lastInsertRowid);
}

function seedDeal(input: {
  link: string;
  title: string;
  description?: string;
  expiresAt?: string | null;
}): number {
  const inserted = db.upsertDeals([
    {
      title: input.title,
      link: input.link,
      description: input.description ?? '',
      publishedAt: NOW,
      expiresAt: input.expiresAt ?? null,
      source: 'linuxdo',
    },
  ]);
  expect(inserted).toBe(1);
  const row = raw.prepare('SELECT id FROM deals WHERE link = ?').get(input.link) as
    | { id: number }
    | undefined;
  if (!row) throw new Error(`seed 失败：未找到 deal ${input.link}`);
  return row.id;
}

function deliveriesOf(dealId: number): { subscription_id: number }[] {
  return raw
    .prepare('SELECT subscription_id FROM deliveries WHERE deal_id = ?')
    .all(dealId) as { subscription_id: number }[];
}

function subscribe(keyword: string, userId = userWithChannel): number {
  const subscription = db.addSubscription(userId, keyword);
  if (!subscription) throw new Error(`seed 失败：无法创建订阅 ${keyword}`);
  return subscription.id;
}

beforeAll(async () => {
  db = await import('@/lib/db');
  db.listSources(); // 触发 schema 初始化
  raw = new Database(databasePath);

  const withChannel = db.createUser('match-a@example.com', 'hash', 'salt');
  if (!withChannel) throw new Error('seed 失败：createUser match-a');
  userWithChannel = withChannel.id;
  insertChannel(userWithChannel, 'match-a 渠道');

  const withoutChannel = db.createUser('match-b@example.com', 'hash', 'salt');
  if (!withoutChannel) throw new Error('seed 失败：createUser match-b');
  userWithoutChannel = withoutChannel.id;
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('matchDealToSubscriptions 行为特征', () => {
  it('(a) 关键词命中标题：产出 1 条 delivery', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/a1',
      title: 'ZPinnedSneaker 限量户外跑鞋开箱',
    });
    subscribe('zpinnedsneaker');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(1);
    expect(deliveriesOf(dealId)).toHaveLength(1);
  });

  it('(b) 关键词只命中 tags（标题/描述都没有）：权重 3 仍可命中', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/b1',
      title: '折叠露营桌椅套装开箱',
      description: '户外野餐桌椅组合',
    });
    db.saveDealTags(dealId, ['ZTagHeadphone'], [], []);
    subscribe('ztagheadphone');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(1);
  });

  it('(c) 所有层都不含关键词：返回 0 且不写 deliveries', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/c1',
      title: '厨房收纳置物架五层',
    });
    subscribe('znosuchkeyword');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
    expect(deliveriesOf(dealId)).toHaveLength(0);
  });

  it('(d) 仅 description 命中（权重 1）低于默认 minScore=2：返回 0；minScore=1 才命中', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/d1',
      title: '厨房刀具砧板组合装',
      description: 'zweaksignal 出现在正文里',
    });
    subscribe('zweaksignal');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
    expect(db.matchDealToSubscriptions(dealId, { expand: false, minScore: 1 })).toBe(
      1,
    );
  });

  it('(e) 不传 options 时默认 expand=true、minScore=2：标题命中即成立', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/e1',
      title: 'ZPinDefault 车载吸尘器试用',
    });
    subscribe('zpindefault');

    expect(db.matchDealToSubscriptions(dealId)).toBe(1);
  });

  it('(f) 默认 expand=true 时品类词扩展生效（奶茶 → 品牌喜茶）', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/f1',
      title: '喜茶多肉葡萄新品券限时',
    });
    subscribe('奶茶');

    // 关掉扩展后，字面关键词「奶茶」不在任何一层里 → 不命中
    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
    // 默认 expand=true：品类词扩展到品牌「喜茶」→ 命中
    expect(db.matchDealToSubscriptions(dealId)).toBe(1);
  });

  it('(g) 同用户多条订阅都命中：只建 1 条 delivery，归属 id 更小的订阅', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/g1',
      title: 'ZMultiHit 加湿器大容量静音',
    });
    const firstId = subscribe('zmultihit');
    const secondId = subscribe('加湿器大容量静音');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(1);

    const rows = deliveriesOf(dealId);
    expect(rows).toHaveLength(1);
    expect(rows[0].subscription_id).toBe(Math.min(firstId, secondId));
  });

  it('(h) 重复对同一条 deal 调用：幂等，第二次返回 0', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/h1',
      title: 'ZIdemPower 充电宝两万毫安',
    });
    subscribe('zidempower');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(1);
    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
    expect(deliveriesOf(dealId)).toHaveLength(1);
  });

  it('(i) 已过期的 deal：直接返回 0', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/i1',
      title: 'ZExpiredFan 落地电风扇静音',
      expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });
    subscribe('zexpiredfan');

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
  });

  it('(j) 命中但用户没有启用渠道：返回 0', () => {
    const dealId = seedDeal({
      link: 'https://example.com/match/j1',
      title: 'ZNoChannel 运动水杯大容量',
    });
    subscribe('znochannel', userWithoutChannel);

    expect(db.matchDealToSubscriptions(dealId, { expand: false })).toBe(0);
  });
});
