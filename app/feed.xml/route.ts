import { listLatestDeals } from '@/lib/db';
import { getSiteSettings } from '@/lib/runtime-settings';
import { getSiteOrigin } from '@/lib/site-origin';

export const dynamic = 'force-dynamic';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export async function GET(): Promise<Response> {
  // origin 只会是「已配置且为 http(s)」的地址，非法/未配置时为 null；
  // 校验逻辑只有 site-origin.resolveSiteUrl 一处实现，此处不再重复解析。
  const origin = await getSiteOrigin();
  // 未配置站点公开地址时只输出相对链接，避免把请求 Host 写进订阅源。
  const base = origin ?? '';
  const site = getSiteSettings();
  const deals = listLatestDeals(50);

  const items = deals
    .map((deal) => {
      const url = `${base}/deal/${deal.id}`;
      const summary = (deal.summary || deal.title).slice(0, 300);
      return `    <item>
      <title>${escapeXml(deal.title)}</title>
      <link>${escapeXml(url)}</link>
      <guid isPermaLink="true">${escapeXml(url)}</guid>
      <description>${escapeXml(summary)}</description>
${
  deal.publishedAt
    ? `      <pubDate>${new Date(deal.publishedAt).toUTCString()}</pubDate>\n`
    : ''
}      <category>${escapeXml(deal.source)}</category>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(site.title)}</title>
    <link>${escapeXml(origin ?? '/')}</link>
    <description>${escapeXml(site.tagline)}</description>
    <language>zh-CN</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;

  // 站点地址非法或未配置时链接是相对路径，不能进公共缓存：
  // 既是避免坏链被缓存放大，也保留了「改配置后立刻生效」的行为。
  const cacheControl = origin ? 'public, max-age=600' : 'no-store';

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}
