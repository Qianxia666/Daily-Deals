import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { SOURCE_NAMES } from '@/lib/constants';
import { ensurePublicDigest, isValidDigestDate } from '@/lib/digest';
import { getSiteSettings } from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';

// generateMetadata 与页面在同一请求内各调用一次，用 cache() 合并为一次构建。
const getDigest = cache((date: string) => ensurePublicDigest(date));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ date: string }>;
}): Promise<Metadata> {
  const { date } = await params;
  if (!isValidDigestDate(date)) return { title: '优惠汇总' };
  const digest = getDigest(date);
  const site = getSiteSettings();
  return {
    title: `${digest.title} · ${site.title}`,
    description: digest.stats[0] ?? '每日优惠汇总',
    alternates: { canonical: `/digest/${date}` },
  };
}

export default async function DigestDatePage({
  params,
}: {
  params: Promise<{ date: string }>;
}) {
  const { date } = await params;
  if (!isValidDigestDate(date)) notFound();

  const digest = getDigest(date);
  const site = getSiteSettings();

  return (
    <div className="min-h-dvh px-4 pb-16 pt-6 sm:px-6 md:pb-20 md:pt-8">
      <div className="mx-auto w-full max-w-6xl">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/"
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-slate-100 px-4 text-[15px] font-medium text-ink transition-colors hover:bg-slate-200"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            首页
          </Link>
          <span className="text-[15px] text-slate-500">{site.label}</span>
        </div>

        <header className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-gold">
              {site.label} · 每日汇总
            </p>
            <h1 className="large-title mt-1">{digest.title}</h1>
          </div>
          <div className="text-[13px] leading-6 text-slate-500 sm:text-right">
            {digest.stats.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </header>

        <div className="mt-6 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-8">
          {digest.tags.length > 0 ? (
            <aside className="lg:sticky lg:top-6 lg:self-start">
              <nav aria-label="今日热词" className="card p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-[13px] font-semibold tracking-wide text-slate-500">
                    今日热词
                  </h2>
                  <span className="text-[13px] text-slate-400">提及</span>
                </div>
                <ul className="mt-2 divide-y divide-line">
                  {digest.tags.map((tag, index) => (
                    <li key={tag.tag}>
                      <a
                        href={`#tag-${index + 1}`}
                        className="group flex min-h-11 items-center gap-3 rounded-lg py-1.5 text-[15px] text-ink transition-colors hover:text-gold"
                      >
                        <span className="w-5 text-[13px] font-medium tabular-nums text-slate-400">
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {tag.tag}
                        </span>
                        <span className="text-[13px] tabular-nums text-slate-400 group-hover:text-gold">
                          {tag.count}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </aside>
          ) : null}

          <div className="grid content-start gap-5 md:grid-cols-2">
            {digest.groups.map((group, groupIndex) => {
              const rank = digest.tags.findIndex((tag) => tag.tag === group.tag);
              return (
                <section
                  key={`${group.tag}-${groupIndex}`}
                  id={rank >= 0 ? `tag-${rank + 1}` : undefined}
                  className="card scroll-mt-6 p-4 sm:p-5"
                >
                  <div className="flex items-baseline gap-2.5 pb-3">
                    <span className="text-[13px] font-medium tabular-nums text-gold">
                      {String(groupIndex + 1).padStart(2, '0')}
                    </span>
                    <h2 className="text-[17px] font-semibold tracking-tight text-ink">
                      {group.tag}
                    </h2>
                    <span className="text-[13px] text-slate-400">
                      {group.count} 条提及
                    </span>
                  </div>

                  <ul className="divide-y divide-line">
                    {group.items.map((item) => {
                      const sourceName =
                        SOURCE_NAMES[item.source as keyof typeof SOURCE_NAMES] ??
                        item.source;
                      return (
                        <li key={item.dealId}>
                          <Link
                            href={`/deal/${item.dealId}`}
                            className="group flex items-start gap-3 py-3 transition-colors"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block break-words text-[15px] font-medium leading-[1.45] text-ink transition-colors group-hover:text-gold">
                                {item.title}
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
                                <span>{sourceName}</span>
                                {item.tags.slice(0, 2).map((tag) => (
                                  <span key={tag} className="rounded-full bg-slate-100 px-2 py-0.5">
                                    {tag}
                                  </span>
                                ))}
                                {item.expired ? (
                                  <span className="text-amber-600">已过期</span>
                                ) : null}
                              </span>
                            </span>
                            <ArrowUpRight
                              className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition-colors group-hover:text-gold"
                              aria-hidden
                            />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>

        {digest.groups.length === 0 ? (
          <div className="card mt-6 p-8 text-[15px] text-slate-500">
            这一天还没有收录优惠，去首页看看最新内容吧。
          </div>
        ) : null}
      </div>
    </div>
  );
}
