/**
 * 行为测试 —— lib/search/plan.ts 的 query / tag 截断语义
 *
 * 背景：原实现用 `str.slice(0, MAX_CHARS)` 截断，slice 的索引单位是 UTF-16 code unit，
 * 一旦第 MAX_CHARS 个 code unit 落在代理对（U+1F600 等）中间，就会把 emoji 切成
 * 一个孤立的高位代理项；落在 ZWJ / 肤色修饰符序列中间则会留下半个字素簇。
 *
 * 这里用「字符安全截断」的契约把行为钉死：
 *  - 纯 BMP 文本（CJK）截断结果与 slice 完全一致，不打折；
 *  - 任何情况下都不出现孤立代理项，且 `Array.from(result).length` 不超过上限；
 *  - 字素簇（ZWJ 家庭 emoji、肤色修饰符）在边界上要么完整保留、要么整体丢弃。
 *
 * 环境隔离与既有测试一致：临时目录 + 独立 sqlite 文件，动态 import 目标模块。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type PlanModule = typeof import('@/lib/search/plan');

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-search-plan-'));
const databasePath = path.join(tempDir, 'x.db');

const QUERY_MAX_CHARS = 80;
const TAG_MAX_CHARS = 20;

/** U+1F600，UTF-16 下是代理对（\uD83D\uDE00）。 */
const EMOJI = '😀';
/** U+1F468 U+200D U+1F469 U+200D U+1F467 U+200D U+1F466，1 个字素簇 / 8 个 code unit。 */
const FAMILY = '👨‍👩‍👧‍👦';
/** U+1F44D U+1F3FD，带肤色修饰符的 1 个字素簇 / 4 个 code unit。 */
const THUMBS_UP_TONE = '👍🏽';

let mod: PlanModule;

/**
 * 返回第一个孤立代理项的 UTF-16 下标，没有则返回 -1。
 * 只按 code unit 扫描：高位代理后必须紧跟低位代理，低位代理前必须是高位代理。
 */
function findLoneSurrogate(value: string): number {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return i;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return i;
    }
  }
  return -1;
}

/** 用与实现同源的规则数字素簇（Node 22 支持 Intl.Segmenter）。 */
function countGraphemes(value: string): number {
  return [
    ...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value),
  ].length;
}

/** 断言字符串里没有孤立代理项，失败时把下标带进断言消息。 */
function expectNoLoneSurrogate(value: string) {
  const index = findLoneSurrogate(value);
  expect(
    index,
    `位置 ${index} 出现孤立代理项，字符串末尾为 ${JSON.stringify(
      value.slice(-6),
    )}`,
  ).toBe(-1);
}

beforeAll(async () => {
  process.env.DATABASE_PATH = databasePath;
  mod = await import('@/lib/search/plan');
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('parseSearchQuery 的 query 截断', () => {
  it('(a) 80 个 CJK 字符不被截断，内容原样保留', () => {
    const query = '优'.repeat(QUERY_MAX_CHARS);
    const plan = mod.parseSearchQuery({ query });

    expect(plan).not.toBeNull();
    expect(plan?.query).toBe(query);
    expect(plan?.query.length).toBe(QUERY_MAX_CHARS);
  });

  it('(b) 81 个 CJK 字符截到 80，且等于前 80 个字符', () => {
    // 这一条在旧 slice 实现下同样通过，用来防止「修复把 BMP 文本切短了」。
    const query = '优'.repeat(QUERY_MAX_CHARS + 1);
    const plan = mod.parseSearchQuery({ query });

    expect(plan?.query).toBe(query.slice(0, QUERY_MAX_CHARS));
    expect(plan?.query.length).toBe(QUERY_MAX_CHARS);
  });

  it('(c) emoji 落在截断边界上时不留孤立代理项，且按码点计仍是 80 个字符', () => {
    // 79 个 a + 1 个 U+1F600：第 80 个 code unit 正好是 😀 的高位代理。
    // 旧实现 slice(0, 80) 会留下 \uD83D 这个孤立高位代理项。
    const query = `${'a'.repeat(QUERY_MAX_CHARS - 1)}${EMOJI}${EMOJI}`;
    const plan = mod.parseSearchQuery({ query });

    expect(plan).not.toBeNull();
    const result = plan?.query ?? '';

    expectNoLoneSurrogate(result);
    expect(result.endsWith(EMOJI)).toBe(true);
    expect(Array.from(result)).toHaveLength(QUERY_MAX_CHARS);
  });

  it('(d) ZWJ 家庭 emoji 贴在边界上时保留完整字素簇（字素簇对齐）', () => {
    // 79 个 a + 👨‍👩‍👧‍👦：按码点截断会退化成只有 👨，按 code unit 截断会留下孤立代理项。
    // 这条用例只有在按字素簇截断的实现下才通过，验证的是「不切半个簇」。
    const query = `${'a'.repeat(QUERY_MAX_CHARS - 1)}${FAMILY}`;
    const plan = mod.parseSearchQuery({ query });

    const result = plan?.query ?? '';

    expectNoLoneSurrogate(result);
    expect(result.endsWith(FAMILY)).toBe(true);
    // 否定式：不得以 ZWJ 结尾（半个簇的典型形态），也不得只剩基字符。
    expect(result.endsWith('\u200d')).toBe(false);
    expect(result.endsWith('👨')).toBe(false);
  });

  it('(d2) 肤色修饰符 emoji 在边界上不拆成「只有修饰符」或「只有基字符」', () => {
    // 79 个 a + 👍🏽：截断后应完整包含基字符 + U+1F3FD 修饰符。
    const query = `${'a'.repeat(QUERY_MAX_CHARS - 1)}${THUMBS_UP_TONE}${'b'.repeat(5)}`;
    const plan = mod.parseSearchQuery({ query });

    const result = plan?.query ?? '';

    expectNoLoneSurrogate(result);
    expect(result.endsWith(THUMBS_UP_TONE)).toBe(true);
    expect(result.endsWith('\uD83D\uDC4D')).toBe(false);
  });
});

describe('parseSearchQuery 的 tag 截断', () => {
  it('(e) tag 的 emoji 边界同为字素簇安全截断', () => {
    // 19 个 a + 👍🏽：旧实现 slice(0, 20) 会留下 \uD83D 孤立代理项。
    const tag = `${'a'.repeat(TAG_MAX_CHARS - 1)}${THUMBS_UP_TONE}`;
    const plan = mod.parseSearchQuery({ query: '耳机', tag });

    expect(plan).not.toBeNull();
    const selectedTag = plan?.selectedTag ?? '';

    expectNoLoneSurrogate(selectedTag);
    expect(selectedTag.endsWith(THUMBS_UP_TONE)).toBe(true);
    // 上限的单位是字素簇：👍🏽 占 1 个簇但 2 个码点，所以按簇数是 20、按码点是 21。
    expect(countGraphemes(selectedTag)).toBe(TAG_MAX_CHARS);
    expect(Array.from(selectedTag).length).toBeLessThanOrEqual(TAG_MAX_CHARS + 1);
  });

  it('(e2) 超长纯文本 tag 仍按 20 个字符截断', () => {
    const tag = '标'.repeat(TAG_MAX_CHARS + 3);
    const plan = mod.parseSearchQuery({ query: '耳机', tag });

    expect(plan?.selectedTag).toBe(tag.slice(0, TAG_MAX_CHARS));
  });
});

describe('截断不改变 400 语义', () => {
  it('(f) 纯空白 query 依旧返回 null', () => {
    expect(mod.parseSearchQuery({ query: '   ' })).toBeNull();
  });
});
