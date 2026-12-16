import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { getSiteSettings } from '@/lib/runtime-settings';
import { getSiteOrigin } from '@/lib/site-origin';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const site = getSiteSettings();
  const origin = await getSiteOrigin();
  const title =
    site.label && site.label !== site.title
      ? `${site.title} · ${site.label}`
      : site.title;

  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title,
    description: site.tagline,
    applicationName: site.title,
    keywords: [
      '优惠',
      '促销',
      '折扣',
      '每日优惠',
      'AI 工具',
      '开发者工具',
      '免费额度',
    ],
    authors: [{ name: site.title }],
    creator: site.title,
    publisher: site.title,
    category: 'technology',
    alternates: {
      ...(origin ? { canonical: '/' } : {}),
      types: { 'application/rss+xml': '/feed.xml' },
    },
    openGraph: {
      title,
      description: site.tagline,
      ...(origin ? { url: '/' } : {}),
      siteName: site.title,
      locale: 'zh_CN',
      type: 'website',
      // 未配置站点公开地址时省略图片：否则 Next 会退回 localhost 拼出的绝对链接。
      ...(origin
        ? {
            images: [
              {
                url: '/og.png',
                width: 1200,
                height: 630,
                alt: `${site.title} · ${site.tagline}`,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: site.tagline,
      ...(origin ? { images: ['/og.png'] } : {}),
    },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2f2f7' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
