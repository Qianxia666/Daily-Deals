import { getPopularTags } from '@/lib/db';
import { getAiTagVocabulary } from '@/lib/runtime-settings';

export interface PreferenceOption {
  tag: string;
  count: number;
}

/**
 * 「猜你喜欢」可选品类：统一由后台词表推导，页面与接口共用同一份实现，
 * 避免前台自己维护一套列表和后台对不上。
 */
export function getPreferenceOptions(): PreferenceOption[] {
  const vocabulary = getAiTagVocabulary();
  const countMap = new Map(
    getPopularTags(1000).map((item) => [item.tag, item.count]),
  );
  // 按库内实际条数排序；0 条的新词按词表顺序，后台刚加的品类不会被字典序挤到最后。
  const vocabularyIndex = new Map(vocabulary.map((tag, index) => [tag, index]));

  return vocabulary
    .map((tag) => ({ tag, count: countMap.get(tag) ?? 0 }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        (vocabularyIndex.get(a.tag) ?? 0) -
          (vocabularyIndex.get(b.tag) ?? 0),
    );
}
