/**
 * 行为特征测试（characterization test）—— lib/db.ts 的 upsertDeals
 *
 * 目的：在 Q-02 / Q-10 重构之前，把 upsertDeals 的**现有**行为钉死。
 * 这些断言描述的是"现在实际发生什么"，不是"应该发生什么"；
 * 若重构后行为发生改变，本文件失败即视为行为变更，需要人工确认。
 *
 * 环境隔离：使用 mkdtempSync 生成临时目录承载 sqlite 文件，
 * 全部用例不访问网络、不依赖外部服务。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RawDeal } from '@/lib/fetchers/types';

type DbModule = typeof import('@/lib/db');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-deal-upsert-'));
const databasePath = path.join(tempDir, 'characterization.db');

// 必须在动态 import('@/lib/db') 之前设置：lib/db 在首次 getDb() 时读取该变量。
process.env.DATABASE_PATH = databasePath;

let db: DbModule;
let raw: Database.Database;

const NOW = new Date().toISOString();

interface DealRow {
  id: number;
  title: string;
  description: string;
  source: string;
  ai_title: string | null;
  ai_summary: string | null;
  ai_model: string | null;
  tags: string;
  proposed_tags: string;
  entities: string;
  ai_attempts: number;
  first_seen_at: string;
  last_seen_at: string;
  link_key: string;
  title_key: string;
  body_fetched_at: string | null;
}

function makeDeal(overrides: Partial<RawDeal>): RawDeal {
  return {
    title: '占位标题用于行为特征测试',
    link: 'https://example.com/deal/placeholder',
    description: '占位描述',
    publishedAt: NOW,
    expiresAt: null,
    source: 'linuxdo',
    ...overrides,
  };
}

function countDeals(): number {
  const row = raw.prepare('SELECT COUNT(*) AS n FROM deals').get() as {
    n: number;
  };
  return row.n;
}

function findDeal(link: string): DealRow {
  const row = raw.prepare('SELECT * FROM deals WHERE link = ?').get(link) as
    | DealRow
    | undefined;
  if (!row) throw new Error(`期望存在的 deal 未找到：${link}`);
  return row;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeAll(async () => {
  db = await import('@/lib/db');
  // 先触发一次 schema 初始化（getDb 是懒加载），再用裸连接读同一文件。
  db.listSources();
  raw = new Database(databasePath);
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('upsertDeals 行为特征', () => {
  it('(a) 全新 deal 插入后可按 id 查回', () => {
    const link = 'https://example.com/deal/a1';
    const inserted = db.upsertDeals([
      makeDeal({
        link,
        title: '超值机械键盘特价抢购活动',
        description: '柜台价 399 元',
      }),
    ]);

    expect(inserted).toBe(1);

    const row = findDeal(link);
    expect(row.title).toBe('超值机械键盘特价抢购活动');
    expect(row.description).toBe('柜台价 399 元');
    expect(row.source).toBe('linuxdo');
    expect(row.ai_title).toBeNull();

    const detail = db.getDealById(row.id);
    expect(detail).not.toBeNull();
    expect(detail?.id).toBe(row.id);
    expect(detail?.title).toBe('超值机械键盘特价抢购活动');
    expect(detail?.link).toBe(link);
    expect(detail?.source).toBe('linuxdo');
  });

  it('(b1) 同 link 同内容二次 upsert：条数不增长，只刷新 last_seen_at，AI 字段保留', async () => {
    const link = 'https://example.com/deal/b1';
    const base = makeDeal({
      link,
      title: '便携折叠水壶户外旅行装',
      description: '券后 59 元包邮',
    });

    expect(db.upsertDeals([base])).toBe(1);
    const first = findDeal(link);

    // 写入 AI 富化结果，用于验证"内容不变时不清理 AI 字段"
    db.saveAiEnrichment(
      first.id,
      {
        title: 'AI 标题：便携折叠水壶',
        summary: 'AI 摘要：适合户外使用',
        tags: ['居家', '户外'],
        proposedTags: ['水具'],
        entities: ['水壶'],
      },
      'characterization-model',
    );

    const beforeCount = countDeals();
    await delay(5);

    const inserted = db.upsertDeals([
      { ...base, title: base.title, description: base.description },
    ]);

    expect(inserted).toBe(0);
    expect(countDeals()).toBe(beforeCount);

    const after = findDeal(link);
    expect(after.id).toBe(first.id);
    expect(after.title).toBe('便携折叠水壶户外旅行装');
    expect(after.description).toBe('券后 59 元包邮');
    expect(after.ai_title).toBe('AI 标题：便携折叠水壶');
    expect(after.ai_summary).toBe('AI 摘要：适合户外使用');
    expect(after.tags).toBe(JSON.stringify(['居家', '户外']));
    expect(after.last_seen_at > first.last_seen_at).toBe(true);
    expect(after.first_seen_at).toBe(first.first_seen_at);
  });

  it('(b2) 同 link 内容变化：字段被覆盖，AI 结果与标签被清空、ai_attempts 归零', () => {
    const link = 'https://example.com/deal/b2';
    const base = makeDeal({
      link,
      title: '静音无线鼠标办公款',
      description: '原价 129 元',
    });

    expect(db.upsertDeals([base])).toBe(1);
    const id = findDeal(link).id;

    db.saveAiEnrichment(
      id,
      {
        title: 'AI 标题：静音鼠标',
        summary: 'AI 摘要：办公静音',
        tags: ['外设'],
        proposedTags: ['办公'],
        entities: ['鼠标'],
      },
      'characterization-model',
    );
    db.saveDealTags(id, ['外设'], ['办公'], ['鼠标']);
    db.incrementAiAttempts([id]);
    expect(findDeal(link).ai_attempts).toBe(1);

    const beforeCount = countDeals();
    const inserted = db.upsertDeals([
      {
        ...base,
        title: '静音无线鼠标办公款升级版',
        description: '活动价 99 元',
      },
    ]);

    expect(inserted).toBe(0);
    expect(countDeals()).toBe(beforeCount);

    const after = findDeal(link);
    expect(after.id).toBe(id);
    expect(after.title).toBe('静音无线鼠标办公款升级版');
    expect(after.description).toBe('活动价 99 元');
    // 内容变化 -> AI 派生数据全部失效
    expect(after.ai_title).toBeNull();
    expect(after.ai_summary).toBeNull();
    expect(after.ai_model).toBeNull();
    expect(after.tags).toBe('[]');
    expect(after.proposed_tags).toBe('[]');
    expect(after.entities).toBe('[]');
    expect(after.ai_attempts).toBe(0);
  });

  it('(c) 传入空数组返回 0 且不改变条数', () => {
    const beforeCount = countDeals();
    expect(db.upsertDeals([])).toBe(0);
    expect(countDeals()).toBe(beforeCount);
  });

  // 实测行为（不是设计意图）：better-sqlite3 把 undefined 绑定为 NULL，
  // 于是插入撞上 deals.description 的 NOT NULL 约束并抛 SqliteError，
  // 整个事务回滚、条数不变。
  it('(d1) 缺 description 字段：抛 SqliteError(NOT NULL deals.description)，整批回滚、条数不变', () => {
    const beforeCount = countDeals();
    const broken = {
      title: '缺少描述字段的优惠条目',
      link: 'https://example.com/deal/d1',
      description: undefined,
      publishedAt: NOW,
      expiresAt: null,
      source: 'linuxdo',
    } as unknown as RawDeal;

    let caught: unknown = null;
    try {
      db.upsertDeals([broken]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('SqliteError');
    expect((caught as Error).message).toMatch(
      /NOT NULL constraint failed: deals\.description/,
    );
    expect(countDeals()).toBe(beforeCount);
  });

  it('(d2) 未知 source 值：不校验来源是否存在，照常插入', () => {
    const link = 'https://example.com/deal/d2';
    const inserted = db.upsertDeals([
      makeDeal({ link, title: '来源不存在的优惠条目测试', source: 'ghost-source' }),
    ]);

    expect(inserted).toBe(1);
    expect(findDeal(link).source).toBe('ghost-source');
  });

  it('(d3) 空标题：不校验，照常插入（title_key 落库为空字符串）', () => {
    const link = 'https://example.com/deal/d3';
    const inserted = db.upsertDeals([makeDeal({ link, title: '' })]);

    expect(inserted).toBe(1);
    const row = findDeal(link);
    expect(row.title).toBe('');
    expect(row.title_key).toBe('');
  });

  it('(e) 同 link 的追踪参数/锚点变体不新增行，且不覆盖原标题', () => {
    const canonical = 'https://example.com/deal/e1';
    expect(
      db.upsertDeals([
        makeDeal({ link: canonical, title: '夏季防晒外套清仓促销' }),
      ]),
    ).toBe(1);

    const beforeCount = countDeals();
    const inserted = db.upsertDeals([
      makeDeal({
        link: `${canonical}?utm_source=weibo&utm_medium=social#reply2`,
        title: '夏季防晒外套清仓促销返场',
      }),
    ]);

    expect(inserted).toBe(0);
    expect(countDeals()).toBe(beforeCount);
    // 变体只刷新 last_seen_at，不写库到新 link、也不改标题
    expect(findDeal(canonical).title).toBe('夏季防晒外套清仓促销');
    const variantRow = raw
      .prepare('SELECT COUNT(*) AS n FROM deals WHERE link LIKE ?')
      .get('https://example.com/deal/e1?%') as { n: number };
    expect(variantRow.n).toBe(0);
  });
});
