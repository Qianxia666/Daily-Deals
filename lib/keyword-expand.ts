/**
 * 订阅关键词扩展与归一化。
 *
 * 方向是单向的，两类词分开处理：
 * - 品类词（奶茶、咖啡）→ 额外覆盖该品类下的常见品牌，让只订品类的人也能收到具体品牌
 * - 品牌词（喜茶、瑞幸）→ 只覆盖同品牌的别名，不会扩散到整个品类
 *
 * 品牌列表只放掉头明确的专有品牌，避免「皇家小虎」「渴望炸鸡」这类同名撞车。
 *
 * 词表本身在 lib/brand-aliases.ts（与 FTS 同义词表同处、但零交集），这里只做索引与扩展。
 */

import { QUERY_REWRITE_LEXICON } from '@/lib/brand-aliases';

function normalize(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (char) =>
      String.fromCharCode(char.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .trim();
}

const categoryIndex = new Map<string, string[]>();
for (const [category, brands] of Object.entries(
  QUERY_REWRITE_LEXICON.categoryBrands,
)) {
  categoryIndex.set(normalize(category), brands.map(normalize));
}

const aliasIndex = new Map<string, string[]>();
for (const group of QUERY_REWRITE_LEXICON.aliasGroups) {
  const words = group.map(normalize);
  for (const word of words) {
    aliasIndex.set(
      word,
      words.filter((other) => other !== word),
    );
  }
}

/**
 * 返回关键词的全部匹配形式：自身 + 品类下的品牌 + 品牌别名。
 * 品牌词不会反向扩展到品类，避免「订喜茶收到所有奶茶」。
 */
export function expandKeyword(keyword: string): string[] {
  const key = normalize(keyword);
  if (!key) return [];

  const forms = new Set<string>([key]);

  for (const alias of aliasIndex.get(key) ?? []) forms.add(alias);

  for (const brand of categoryIndex.get(key) ?? []) {
    forms.add(brand);
    for (const alias of aliasIndex.get(brand) ?? []) forms.add(alias);
  }

  return [...forms];
}

/** 该关键词是否配置了扩展（品类词或别名组），用于后台提示。 */
export function hasExpansion(keyword: string): boolean {
  const key = normalize(keyword);
  return categoryIndex.has(key) || aliasIndex.has(key);
}
