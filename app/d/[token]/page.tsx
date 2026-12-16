import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { getDigestByToken } from '@/lib/db';
import { getSiteSettings } from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const digest = getDigestByToken(token);
  const site = getSiteSettings();
  return {
    title: digest ? `${digest.title} · ${site.title}` : '优惠汇总',
    description: digest?.lines[0] ?? '每日优惠汇总',
    // 个人汇总链接只发给本人，不参与搜索收录。
    robots: { index: false, follow: false },
  };
}

export default async function DigestTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const digest = getDigestByToken(token);
  if (!digest) notFound();

  const site = getSiteSettings();
  const heading =
    digest.kind === 'follow'
      ? '今日关注汇总'
      : digest.kind === 'site'
        ? '全站优惠汇总'
        : '超量合并摘要';

  return (
    <div className="min-h-dvh px-4 pb-16 pt-6 sm:px-6 md:pb-20 md:pt-8">
      <div className="mx-auto w-full max-w-3xl">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/"
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-slate-100 px-4 text-body font-medium text-ink transition-colors hover:bg-slate-200"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            首页
          </Link>
          <span className="text-body text-slate-500">{site.label}</span>
        </div>

        <header className="mt-6">
          <p className="text-caption font-semibold uppercase tracking-wide text-gold">
            {site.label} · {heading}
          </p>
          <h1 className="large-title mt-1">{digest.title}</h1>
          <div className="mt-2 text-caption leading-6 text-slate-500">
            {digest.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </header>

        <ol className="mt-6 space-y-2">
          {digest.items.map((item, index) => (
            <li key={`${item.dealId}-${index}`}>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="card flex items-start gap-3 p-3.5 transition-colors hover:bg-slate-50"
              >
                <span className="mt-0.5 w-5 shrink-0 text-caption tabular-nums text-slate-500">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 text-body font-medium leading-relaxed text-ink">
                  {item.title}
                </span>
                <ArrowUpRight
                  className="mt-0.5 h-4 w-4 shrink-0 text-slate-500"
                  aria-hidden
                />
              </a>
            </li>
          ))}
        </ol>

        {digest.items.length === 0 && (
          <p className="mt-6 text-body text-slate-500">这份汇总没有条目。</p>
        )}

        <footer className="mt-8 text-caption text-slate-500">
          共 {digest.itemCount} 条 · {digest.digestDate}
        </footer>
      </div>
    </div>
  );
}
