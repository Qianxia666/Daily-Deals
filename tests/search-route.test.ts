/**
 * 行为特征测试（characterization test）—— app/api/search/route.ts
 *
 * 为什么用 HTTP 契约而不是直接测函数：
 * route.ts 里的纯逻辑（coarseSelect / keywordMatches / rankCandidates / buildSuggestions …）
 * 全部是**模块级未导出**的函数（见 route.ts:92-374），外部无法 import；
 * 本轮禁止改源码，因此改为对导出的 `POST` handler 做请求/响应契约测试，
 * 用响应体把召回、排序、文案、参数截断等行为钉死。重构后只要契约不变即视为等价。
 *
 * 环境隔离：临时目录 + 独立 sqlite 文件，RATE_LIMIT_ENABLED=0 关掉限流。
 * 已知限制：`mode:'ai'` 分支依赖 next/headers 的 cookies()，无请求上下文必抛错，
 * 见用例 (h)。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type DbModule = typeof import('@/lib/db');
type RouteModule = typeof import('@/app/api/search/route');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-search-route-'));
const databasePath = path.join(tempDir, 'search.db');

// 必须在动态 import('@/lib/db') 之前设置。
process.env.DATABASE_PATH = databasePath;
process.env.RATE_LIMIT_ENABLED = '0';

let db: DbModule;
let raw: Database.Database;
let postSearch: RouteModule['POST'];

/** 命中「机械键盘」的条目 */
let keyboardId: number;
/** 命中「交换机」的条目（英文词干用来验证大小写不敏感） */
let switchId: number;
/** 只命中「耳机」的条目 */
let headphoneId: number;

interface SearchPayload {
  query: string;
  mode: string;
  ids: number[];
  reason?: string;
  windowDays?: number;
  truncated?: boolean;
  suggestedTags?: string[];
  error?: string;
}

const NOW = new Date().toISOString();

function seedDeal(input: {
  link: string;
  title: string;
  description: string;
}): number {
  const inserted = db.upsertDeals([
    {
      title: input.title,
      link: input.link,
      description: input.description,
      publishedAt: NOW,
      expiresAt: null,
      source: 'linuxdo',
    },
  ]);
  expect(inserted).toBe(1);
  const row = raw
    .prepare('SELECT id FROM deals WHERE link = ?')
    .get(input.link) as { id: number } | undefined;
  if (!row) throw new Error(`seed 失败：未找到 deal ${input.link}`);
  return row.id;
}

async function callSearch(
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; payload: SearchPayload; headers: Headers }> {
  const request = new NextRequest('http://localhost/api/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const response = await postSearch(request);
  const payload = (await response.json()) as SearchPayload;
  return { status: response.status, payload, headers: response.headers };
}

beforeAll(async () => {
  db = await import('@/lib/db');
  db.listSources(); // 触发 schema 初始化

  db.upsertDeals([]);
  raw = new Database(databasePath);

  keyboardId = seedDeal({
    link: 'https://example.com/search/kb',
    title: '罗技静音机械键盘 K855 特惠',
    description: '券后 299 元，静音轴体',
  });
  switchId = seedDeal({
    link: 'https://example.com/search/sw',
    title: 'TP-LINK 千兆交换机 8 口',
    description: '企业级网络交换设备特价',
  });
  headphoneId = seedDeal({
    link: 'https://example.com/search/hp',
    title: '无线蓝牙降噪耳机 清仓甩卖',
    description: '库存尾货耳机低价出',
  });

  db.saveDealTags(keyboardId, ['数码'], [], []);
  db.saveDealTags(headphoneId, ['数码'], [], []);
  db.saveDealTags(switchId, ['网络'], [], []);

  const route = await import('@/app/api/search/route');
  postSearch = route.POST;
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('POST /api/search 行为特征', () => {
  it('(a) 空 query 返回 400 与固定错误文案', async () => {
    const { status, payload, headers } = await callSearch({ query: '' });
    expect(status).toBe(400);
    expect(payload).toEqual({ error: '请输入搜索内容' });
    // 错误响应同样是请求相关结果，必须禁缓存
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('(b) 纯空白 query 同样返回 400', async () => {
    const { status, payload, headers } = await callSearch({ query: '   ' });
    expect(status).toBe(400);
    expect(payload.error).toBe('请输入搜索内容');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('(c) 非法 JSON body 被当作空 query：返回 400 而不是 500', async () => {
    const { status, payload, headers } = await callSearch('not-json');
    expect(status).toBe(400);
    expect(payload.error).toBe('请输入搜索内容');
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('(d) keyword 模式命中单条：返回 id、keyword 模式与窗口文案', async () => {
    const { status, payload } = await callSearch({
      query: '机械键盘',
      mode: 'keyword',
    });

    expect(status).toBe(200);
    expect(payload.mode).toBe('keyword');
    expect(payload.ids).toEqual([keyboardId]);
    expect(payload.query).toBe('机械键盘');
    expect(payload.windowDays).toBe(30);
    expect(payload.reason).toBe('普通搜索匹配最近 30 天的标题与摘要');
  });

  it('(e) 多关键词是 AND 语义：分散在不同 deal 时不命中', async () => {
    const { payload } = await callSearch({ query: '罗技 耳机', mode: 'keyword' });
    expect(payload.ids).toEqual([]);
  });

  it('(f) 零结果：ids 为空且 reason 为窗口文案', async () => {
    const { status, payload } = await callSearch({
      query: 'zzz不存在商品',
      mode: 'keyword',
    });

    expect(status).toBe(200);
    expect(payload.ids).toEqual([]);
    expect(payload.mode).toBe('keyword');
    expect(payload.reason).toBe(`最近 ${payload.windowDays} 天没有找到相关优惠`);
  });

  it('(g) 查询大小写不敏感：小写 tp-link 命中文中大写的条目', async () => {
    const { payload } = await callSearch({ query: 'tp-link', mode: 'keyword' });
    expect(payload.ids).toEqual([switchId]);
  });

  it('(h) 超长 query 被截断到 80 字符', async () => {
    const { status, payload } = await callSearch({
      query: 'x'.repeat(120),
      mode: 'keyword',
    });

    expect(status).toBe(200);
    expect(payload.query).toHaveLength(80);
    expect(payload.ids).toEqual([]);
  });

  it('(i) 标签分支：命中该标签的在架优惠，reason 为标签文案', async () => {
    const { status, payload } = await callSearch({ query: '数码', tag: '数码' });

    expect(status).toBe(200);
    expect([...payload.ids].sort((a, b) => a - b)).toEqual(
      [keyboardId, headphoneId].sort((a, b) => a - b),
    );
    expect(payload.reason).toBe('已按标签「数码」筛选');
  });

  it('(j) 标签分支零结果：ids 为空且 reason 为标签空态文案', async () => {
    const { payload } = await callSearch({ query: 'x', tag: '不存在的标签' });

    expect(payload.ids).toEqual([]);
    expect(payload.reason).toBe('标签「不存在的标签」下暂时没有在架优惠');
  });

  it('(k) AI 模式且无请求上下文：当前直接抛出 cookies() 作用域错误（已知限制）', async () => {
    await expect(
      callSearch({ query: '机械键盘', mode: 'ai' }),
    ).rejects.toThrow(/cookies/);
  });

  // 无体积上限时，未认证请求可以用超大 body 让服务端先整包读入内存。
  // 两条路径都要覆盖：带 content-length 的常规请求（可提前拒绝），
  // 以及不带 content-length 的 chunked 请求（只能边读边计数）。
  it('(l) 超过 16KB 的请求体：返回 413 且禁缓存（含无 content-length 路径）', async () => {
    const oversized = JSON.stringify({
      query: 'x'.repeat(100 * 1024),
      mode: 'keyword',
    });
    const declaredLength = new TextEncoder().encode(oversized).length;

    const withLength = await callSearch(oversized, {
      'content-length': String(declaredLength),
    });
    expect(withLength.status).toBe(413);
    expect(withLength.payload.error).toBe('请求体过大');
    expect(withLength.headers.get('cache-control')).toBe('no-store');

    const withoutLength = await callSearch(oversized);
    expect(withoutLength.status).toBe(413);
    expect(withoutLength.payload.error).toBe('请求体过大');
    expect(withoutLength.headers.get('cache-control')).toBe('no-store');
  });
});
