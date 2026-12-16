import { describe, expect, it } from 'vitest';

import {
  FTS_SYNONYMS,
  QUERY_REWRITE_LEXICON,
} from '@/lib/brand-aliases';
import { expandKeyword } from '@/lib/keyword-expand';
import { buildFtsQuery } from '@/lib/search-text';

describe('brand-aliases 词表边界', () => {
  it('① 查询改写仍把品类词扩展到品牌：奶茶 → 喜茶', () => {
    const forms = expandKeyword('奶茶');

    expect(forms).toContain('奶茶');
    expect(forms).toContain('喜茶');
    // 品牌自带的别名组也跟着进来（喜茶 → heytea）
    expect(forms).toContain('heytea');
  });

  it('② 查询改写不做 FTS 同义词：vps → 云服务器 不存在', () => {
    const forms = expandKeyword('vps');

    expect(forms).toEqual(['vps']);
    expect(forms).not.toContain('云服务器');

    // 同一组同义词在 FTS 表里确实存在，说明「没扩展」是表边界而不是表丢了。
    expect(FTS_SYNONYMS.vps).toContain('云服务器');
    const fts = buildFtsQuery('vps');
    expect(fts).not.toBeNull();
    // 二元切分后以「云服」形式进入 MATCH 查询。
    expect(fts).toContain('云服');
  });

  it('③ 两张表的 key 交集为空', () => {
    const rewriteKeys = [
      ...Object.keys(QUERY_REWRITE_LEXICON.categoryBrands),
      ...QUERY_REWRITE_LEXICON.aliasGroups.flat(),
    ];
    const ftsKeys = Object.keys(FTS_SYNONYMS);

    // 两表都非空，避免「空集恒为空」的假绿。
    expect(rewriteKeys.length).toBeGreaterThan(0);
    expect(ftsKeys.length).toBeGreaterThan(0);

    const ftsSet = new Set(ftsKeys);
    const overlap = rewriteKeys.filter((key) => ftsSet.has(key));

    const ftsLower = new Set(ftsKeys.map((key) => key.toLowerCase()));
    const overlapCaseInsensitive = rewriteKeys.filter((key) =>
      ftsLower.has(key.toLowerCase()),
    );

    console.log(
      `rewrite keys=${rewriteKeys.length}, fts keys=${ftsKeys.length}, ` +
        `overlap=${overlap.length}, overlap(ci)=${overlapCaseInsensitive.length}`,
    );

    expect(overlap).toEqual([]);
    expect(overlapCaseInsensitive).toEqual([]);
  });
});
