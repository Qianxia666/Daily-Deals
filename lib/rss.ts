import { XMLParser } from 'fast-xml-parser';
import { decodeHtmlEntities } from './html-entities';
import { truncateText } from './utils';

export interface ParsedFeedItem {
  title: string;
  link: string;
  description: string;
  publishedAt: string | null;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
  parseTagValue: false,
  parseAttributeValue: false,
});

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function nodeText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => nodeText(item)).find(Boolean) ?? '';
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record['#text'] === 'string') return record['#text'];
    if (typeof record.__cdata === 'string') return record.__cdata;
    if (typeof record['@_href'] === 'string') return record['@_href'];
  }
  return '';
}

function extractLink(entry: Record<string, unknown>): string {
  const link = entry.link;

  if (typeof link === 'string') return link.trim();

  if (Array.isArray(link)) {
    const candidates = link as Record<string, unknown>[];
    const alternate =
      candidates.find(
        (item) =>
          item?.['@_rel'] === 'alternate' || item?.['@_rel'] == null,
      ) ?? candidates[0];
    return nodeText(alternate).trim();
  }

  if (link && typeof link === 'object') {
    return nodeText(link).trim();
  }

  return nodeText(entry.guid ?? entry.id).trim();
}

/**
 * 解码 HTML 实体。
 *
 * 解码器只有一份：实现在 `lib/html-entities.ts`（命名实体 28 项、单次扫描、
 * 数字/十六进制实体含代理区拒绝）。此前本文件另有一份 13 项命名实体表 + 三段
 * 链式 `.replace`，与 fetchers 走的是两套语义（`&amp;lt;` 会被解两次、
 * `&#X2019;` / 无分号实体不解），同一段文案从 RSS 与网页进来会得到不同结果。
 * 现在统一委托，签名与导出保持不变。
 */
export function decodeEntities(input: string): string {
  return decodeHtmlEntities(input);
}

export function stripHtml(input: string): string {
  const withoutBlocks = input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const withoutTags = withoutBlocks.replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

export function normalizeDate(value: unknown): string | null {
  const text = nodeText(value).trim();
  if (!text) return null;

  // 中文源常见 "2026-11-11 17:12:00" 这类没有时区的写法，
  // 按站点默认时区（东八区）解释，避免跟随进程时区偏移。
  const hasZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(text) || /\b(?:GMT|UTC)\b/i.test(text);
  const isoLocal = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(text);
  const normalized =
    !hasZone && isoLocal ? `${text.replace(' ', 'T')}+08:00` : text;

  const timestamp = Date.parse(normalized);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp).toISOString();
}

function absoluteUrl(raw: string, baseUrl: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function parseRssFeed(xml: string, feedUrl: string): ParsedFeedItem[] {
  const parsed = parser.parse(xml) as Record<string, unknown>;
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const channel = rss?.channel as Record<string, unknown> | undefined;
  const atom = parsed.feed as Record<string, unknown> | undefined;

  const entries = asArray(
    (channel?.item ?? atom?.entry ?? []) as Record<string, unknown>[],
  );
  const items: ParsedFeedItem[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    // 个别源会返回异常长的标题，入库前统一截断。
    const title = stripHtml(nodeText(entry.title)).slice(0, 200);
    const link = absoluteUrl(extractLink(entry), feedUrl);
    if (!title || !link) continue;

    const rawDescription = nodeText(
      entry.description ??
        entry['content:encoded'] ??
        entry.summary ??
        entry.content,
    );
    const description = truncateText(stripHtml(rawDescription), 220);

    const publishedAt = normalizeDate(
      entry.pubDate ??
        entry['dc:date'] ??
        entry.published ??
        entry.updated ??
        entry.date,
    );

    items.push({ title, link, description, publishedAt });
  }

  return items;
}
