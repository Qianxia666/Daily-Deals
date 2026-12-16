/**
 * 回归测试：被判重隐藏的条目（`deals.dup_of` 非空）不得再出现在任何面向访客的surface。
 *
 * 背景：去重时为了不打破老汇总链接，重复条目并不删行，只打上 `dup_of` 标记。
 * 因此「隐藏」完全靠各查询自己带上 `dup_of IS NULL`。第 6 轮只修了详情页的
 * 「相关优惠」，第 7 轮复核发现 RSS、sitemap、标签落地页、热门标签统计与首页
 * 统计计数都还漏着，本文件把这条不变量钉死。
 *
 * 同时验证「老链接不失效」：`getDealById` 对被隐藏的条目仍然返回详情。
 *
 * 环境隔离：mkdtempSync 建临时目录承载 sqlite，不访问网络。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RawDeal } from '@/lib/fetchers/types';

type DbModule = typeof import('@/lib/db');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-dup-visibility-'));
const databasePath = path.join(tempDir, 'visibility.db');

// 必须在动态 import('@/lib/db') 之前设置：lib/db 在首次 getDb() 时读取该变量。
process.env.DATABASE_PATH = databasePath;

let db: DbModule;
let raw: Database.Database;

const NOW = new Date().toISOString();
const TAG = '露营';

function makeDeal(overrides: Partial<RawDeal>): RawDeal {
  return {
    title: '占位标题用于判重可见性测试',
    link: 'https://example.com/dup/placeholder',
    description: '占位描述',
    publishedAt: NOW,
    expiresAt: null,
    source: 'linuxdo',
    ...overrides,
  };
}

let mainId = 0;
let dupId = 0;

beforeAll(async () => {
  db = await import('@/lib/db');
  // 触发 schema 初始化，再开一个裸连接做「标记重复」这类测试专用写入。
  db.listSources();
  raw = new Database(databasePath);

  db.createSource({
    id: 'linuxdo',
    name: 'Linux.do',
    url: 'https://linux.do/latest.rss',
    kind: 'rss',
    refreshMinutes: null,
    state: 'active',
    proxy: 'inherit',
  });

  db.upsertDeals([
    makeDeal({ link: 'https://example.com/dup/main', title: '露营天幕六折清仓主记录' }),
    makeDeal({ link: 'https://example.com/dup/second', title: '露营天幕六折清仓重复记录' }),
  ]);

  mainId = (
    raw
      .prepare('SELECT id FROM deals WHERE link = ?')
      .get('https://example.com/dup/main') as { id: number }
  ).id;
  dupId = (
    raw
      .prepare('SELECT id FROM deals WHERE link = ?')
      .get('https://example.com/dup/second') as { id: number }
  ).id;

  for (const id of [mainId, dupId]) {
    db.saveDealTags(id, [TAG], [], []);
  }

  // 与 dedupeMigration 同样的隐藏方式：只打标记，不删行。
  raw.prepare('UPDATE deals SET dup_of = ? WHERE id = ?').run(mainId, dupId);
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('判重隐藏条目的可见性', () => {
  it('listLatestDeals（RSS）只返回主记录', () => {
    const items = db.listLatestDeals(10);
    expect(items.map((item) => item.id)).toEqual([mainId]);
  });

  it('listSitemapDeals 只返回主记录', () => {
    const ids = db.listSitemapDeals().map((row) => row.id);
    expect(ids).toEqual([mainId]);
  });

  it('listSitemapTags 的计数不含隐藏条目', () => {
    const tags = db.listSitemapTags(1);
    const camping = tags.find((entry) => entry.tag === TAG);
    expect(camping?.count).toBe(1);
  });

  it('getPopularTags 的计数不含隐藏条目', () => {
    const popular = db.getPopularTags();
    expect(popular.find((entry) => entry.tag === TAG)?.count).toBe(1);
  });

  it('listDealsByTag（标签落地页）的总数与列表都不含隐藏条目', () => {
    const result = db.listDealsByTag(TAG, { limit: 60 });
    expect(result.total).toBe(1);
    expect(result.items.map((item) => item.id)).toEqual([mainId]);
  });

  it('getDealsList（首页/API 列表）的总数与列表都不含隐藏条目', () => {
    const result = db.getDealsList({
      limit: 10,
      cursor: null,
      sources: null,
      onlyNew: false,
      ids: null,
    });
    expect(result.total).toBe(1);
    expect(result.items.map((item) => item.id)).toEqual([mainId]);
  });

  it('getDealsSnapshot 的来源计数与条目不虚高', () => {
    const snapshot = db.getDealsSnapshot();
    const source = snapshot.sources.find((entry) => entry.id === 'linuxdo');
    expect(source?.count).toBe(1);
    expect(snapshot.stats.activeCount).toBe(1);
    expect(snapshot.items.map((item) => item.id)).toEqual([mainId]);
  });

  it('getDealsMeta 的 activeCount 与列表口径一致', () => {
    const meta = db.getDealsMeta();
    expect(meta.stats.activeCount).toBe(1);
    expect(meta.sources.find((entry) => entry.id === 'linuxdo')?.count).toBe(1);
  });

  it('被隐藏的条目仍可按 id 打开详情页（老汇总链接不失效）', () => {
    const detail = db.getDealById(dupId);
    expect(detail).not.toBeNull();
    expect(detail?.id).toBe(dupId);
  });

  it('详情页「相关优惠」不再列出隐藏条目', () => {
    const related = db.getRelatedDeals(mainId, [TAG], 5);
    expect(related.map((item) => item.id)).not.toContain(dupId);
  });
});
