import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SOURCE_NAMES } from '@/lib/constants';
import { getPopularTags, listDealsByTag } from '@/lib/db';
import { getSiteSettings } from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 60;

function normalizeTag(raw: string): string {
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    value = raw;
  }
  return value.trim().slice(0, 20);
}

function formatDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tag: string }>;
}): Promise<Metadata> {
  const tag = normalizeTag((await params).tag);
  const site = getSiteSettings();
  const { total } = listDealsByTag(tag, { limit: 1 });
  if (total === 0) return { title: `分类 · ${site.title}` };

  return {
    title: `${tag}优惠 · ${site.title}`,
    description: `共 ${total} 条「${tag}」相关优惠，来自真实来源，${site.tagline}`,
    alternates: { canonical: `/tag/${encodeURIComponent(tag)}` },
    robots: { index: true, follow: true },
  };
}

export default async function TagPage({
  params,
  searchParams,
}: {
  params: Promise<{ tag: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const tag = normalizeTag((await params).tag);
  if (!tag) notFound();

  const rawPage = (await searchParams).page;
  const page = Math.max(
    1,
    Number(Array.isArray(rawPage) ? rawPage[0] : rawPage) || 1,
  );
  const { items, total } = listDealsByTag(tag, {
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  if (total === 0 || items.length === 0) notFound();

  const site = getSiteSettings();
  const relatedTags = getPopularTags(120)
    .filter((item) => item.tag !== tag)
    .slice(0, 12);
  const pageCount = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="min-h-dvh px-4 py-6 md:py-10">
      <div className="mx-auto w-full max-w-4xl">
        <nav className="flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
          <Link
            href="/"
            className="rounded-full px-2 py-1 transition-colors hover:bg-slate-100 hover:text-ink"
          >
            首页
          </Link>
          <span aria-hidden="true">/</span>
          <span>分类</span>
          <span aria-hidden="true">/</span>
          <span className="text-slate-600">{tag}</span>
        </nav>

        <header className="mt-4">
          <h1 className="large-title break-words text-ink md:text-[2.25rem]">
            {tag}优惠
          </h1>
          <p className="mt-2 text-[15px] leading-relaxed text-slate-500">
            共 {total} 条，按发布时间倒序
            {page > 1 ? `，第 ${page} 页` : ''}。
          </p>
        </header>

        <ul className="mt-6 space-y-3">
          {items.map((deal) => (
            <li key={deal.id} className="card px-5 py-4 transition-shadow hover:shadow-md">
              <Link
                href={`/deal/${deal.id}`}
                className="text-[17px] font-semibold leading-7 text-ink underline-offset-4 decoration-slate-300 hover:underline"
              >
                {deal.title}
              </Link>
              {deal.summary ? (
                <p className="mt-1.5 line-clamp-2 text-[15px] leading-6 text-slate-500">
                  {deal.summary}
                </p>
              ) : null}
              <p className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
                  {SOURCE_NAMES[deal.source as keyof typeof SOURCE_NAMES] ??
                    deal.source}
                </span>
                {deal.publishedAt ? (
                  <span className="tabular-nums">
                    {formatDate(deal.publishedAt)}
                  </span>
                ) : null}
              </p>
            </li>
          ))}
        </ul>

        {pageCount > 1 ? (
          <nav
            aria-label="分页"
            className="mt-6 flex items-center justify-between text-sm"
          >
            {page > 1 ? (
              <Link
                href={`/tag/${encodeURIComponent(tag)}${page > 2 ? `?page=${page - 1}` : ''}`}
                className="rounded-full bg-slate-100 px-4 py-2 font-medium text-ink transition-colors hover:bg-slate-200"
              >
                ← 上一页
              </Link>
            ) : (
              <span />
            )}
            <span className="text-[13px] tabular-nums text-slate-500">
              {page} / {pageCount}
            </span>
            {page < pageCount ? (
              <Link
                href={`/tag/${encodeURIComponent(tag)}?page=${page + 1}`}
                className="rounded-full bg-slate-100 px-4 py-2 font-medium text-ink transition-colors hover:bg-slate-200"
              >
                下一页 →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}

        {relatedTags.length > 0 ? (
          <section className="mt-10 border-t border-line pt-6">
            <h2 className="text-[22px] font-bold text-ink">其他分类</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {relatedTags.map((item) => (
                <Link
                  key={item.tag}
                  href={`/tag/${encodeURIComponent(item.tag)}`}
                  className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm text-slate-600 transition-colors hover:bg-slate-200 hover:text-ink"
                >
                  {item.tag}
                  <span className="ml-1.5 text-slate-400 tabular-nums">
                    {item.count}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
