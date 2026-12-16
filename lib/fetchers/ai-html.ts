import { fetchText } from '../http';
import { extractPageItems } from '../source-ai';
import type { RawDeal } from './types';

export interface AiHtmlSourceConfig {
  id: string;
  url: string;
  /** 创建时保存的抽取配置（JSON），目前只有 { mode: 'ai' }。 */
  config?: string | null;
}

/**
 * 没有 RSS 的站点：抓列表页 → 抽链接 → 交给模型筛出优惠条目。
 * 每次刷新最多一次模型调用，失败时不返回空数组，让来源标记异常而不是静默丢数据。
 */
export async function fetchAiHtmlSource(
  source: AiHtmlSourceConfig,
): Promise<RawDeal[]> {
  const html = await fetchText(source.url, {}, 30_000);
  const items = await extractPageItems(source.url, html);
  if (items.length === 0) {
    throw new Error('AI 没有从页面抽到条目（页面结构可能已变，或模型暂时不可用）');
  }

  const seen = new Set<string>();
  const deals: RawDeal[] = [];
  for (const item of items) {
    if (seen.has(item.link)) continue;
    seen.add(item.link);
    deals.push({
      title: item.title,
      link: item.link,
      description: '',
      publishedAt: item.publishedAt,
      expiresAt: null,
      source: source.id,
    });
  }
  return deals;
}
