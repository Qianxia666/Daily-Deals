import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { SOURCE_NAMES } from '@/lib/constants';
import { getDealById, getRelatedDeals, isSourceVisible } from '@/lib/db';
import { getSiteSettings } from '@/lib/runtime-settings';
import { safeHttpHref } from '@/lib/safe-href';

export const dynamic = 'force-dynamic';

function formatDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const site = getSiteSettings();
  const deal = getDealById(Number(id));
  if (!deal || !isSourceVisible(deal.source)) {
    return { title: `优惠详情 · ${site.title}` };
  }
  const expired = deal.expiresAt
    ? Date.parse(deal.expiresAt) <= Date.now()
    : false;
  return {
    title: `${deal.title} · ${site.title}`,
    description: (deal.summary || deal.description).slice(0, 120),
    alternates: { canonical: `/deal/${deal.id}` },
    robots: expired
      ? { index: false, follow: true }
      : { index: true, follow: true },
  };
}

/** 分组列表里的一格：标签在上、值在下，格子之间用发丝线分隔。 */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white px-4 py-3">
      <dt className="text-caption text-slate-500">{label}</dt>
      <dd className="mt-0.5 truncate text-body font-medium text-ink">
        {value}
      </dd>
    </div>
  );
}

export default async function DealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const deal = getDealById(Number(id));
  if (!deal || !isSourceVisible(deal.source)) notFound();

  const sourceName =
    SOURCE_NAMES[deal.source as keyof typeof SOURCE_NAMES] ?? deal.source;
  const expired = deal.expiresAt
    ? new Date(deal.expiresAt).getTime() <= Date.now()
    : false;
  const summary = deal.summary.trim();
  const description = deal.description.trim();
  const body = summary || description;
  const related = getRelatedDeals(deal.id, deal.tags, 4);
  // 库里可能残留历史脏数据（javascript:/data:），
  // 直出前再过滤一次；不通过则不输出 href，按钮降级为不可跳转。
  const safeLink = safeHttpHref(deal.link);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40">
        <div className="glass scroll-edge">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
            <Link
              href="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              返回
            </Link>
            <p className="truncate text-body font-semibold text-ink">
              优惠详情
            </p>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-5 md:pt-8 sm:px-6">
        <nav className="hidden flex-wrap items-center gap-1.5 text-caption text-slate-500 sm:flex">
          <span>{sourceName}</span>
          <span aria-hidden="true">/</span>
          <span className="max-w-[18rem] truncate">{deal.title}</span>
        </nav>

        <div className="mt-4">
          <h1 className="large-title break-words text-ink md:text-[2.75rem]">
            {deal.title}
          </h1>

          {deal.tags.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {deal.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm text-slate-600"
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : null}

          {expired ? (
            <p className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-body leading-relaxed text-amber-800">
              该优惠已过期，以下信息仅供参考，请以原链接页面为准。
            </p>
          ) : null}
        </div>

        <dl className="mt-6 grid grid-cols-2 overflow-hidden rounded-card bg-white shadow-[var(--shadow-card)] sm:grid-cols-4">
          <Fact label="来源" value={sourceName} />
          <Fact
            label="发布"
            value={deal.publishedAt ? formatDate(deal.publishedAt) : '—'}
          />
          <Fact
            label="有效期"
            value={
              deal.expiresAt ? formatDate(deal.expiresAt) : '长期有效'
            }
          />
          <Fact label="状态" value={expired ? '已过期' : '进行中'} />
        </dl>

        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <main className="min-w-0 space-y-6">
            <article className="card px-5 py-5 md:px-8 md:py-7">
              <h2 className="text-caption font-semibold text-slate-500">
                优惠说明
              </h2>
              {body ? (
                <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-title leading-[1.7] text-ink">
                  {body}
                </p>
              ) : (
                <p className="mt-2 text-body text-slate-500">
                  暂无详细说明，可前往原链接查看完整活动内容。
                </p>
              )}

              {summary && description && description !== summary ? (
                <details className="group mt-5 border-t border-line pt-4">
                  <summary className="flex cursor-pointer list-none items-center gap-1 text-body font-medium text-slate-500 transition-colors hover:text-ink">
                    查看来源原文
                    <span className="inline-block transition-transform group-open:rotate-90">
                      ›
                    </span>
                  </summary>
                  <p className="mt-3 whitespace-pre-wrap [overflow-wrap:anywhere] text-body leading-7 text-slate-500">
                    {description}
                  </p>
                </details>
              ) : null}
            </article>

            {deal.value || deal.action ? (
              <div className="grid gap-6 md:grid-cols-2">
                {deal.value ? (
                  <section className="card px-5 py-5">
                    <h2 className="text-caption font-semibold text-slate-500">
                      优惠力度
                    </h2>
                    <p className="mt-2 text-body leading-7 text-ink">
                      {deal.value}
                    </p>
                  </section>
                ) : null}
                {deal.action ? (
                  <section className="card px-5 py-5">
                    <h2 className="text-caption font-semibold text-slate-500">
                      参与方式
                    </h2>
                    <p className="mt-2 text-body leading-7 text-ink">
                      {deal.action}
                    </p>
                  </section>
                ) : null}
              </div>
            ) : null}
          </main>

          <aside className="lg:sticky lg:top-6">
            <div className="card p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-sm font-semibold text-gold">
                  {sourceName.slice(0, 1)}
                </span>
                <div className="min-w-0">
                  <p className="text-caption text-slate-500">优惠来源</p>
                  <p className="truncate text-body font-medium text-ink">
                    {sourceName}
                  </p>
                </div>
              </div>

              <a
                href={safeLink ?? undefined}
                target={safeLink ? '_blank' : undefined}
                rel="noopener noreferrer nofollow"
                className="mt-5 inline-flex w-full items-center justify-center rounded-full bg-ink px-4 py-3 text-body font-medium text-paper transition-opacity hover:opacity-90"
              >
                前往原链接 ↗
              </a>
              <p className="mt-3 text-caption leading-relaxed text-slate-500">
                优惠来自第三方来源，请在打开后自行核实价格与有效期。
              </p>
            </div>
          </aside>
        </div>

        {related.length > 0 ? (
          <section className="mt-10">
            <h2 className="text-[22px] font-bold text-ink">同类优惠</h2>
            <p className="mt-0.5 text-caption text-slate-500">
              根据标签推荐
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {related.map((item) => {
                const name =
                  SOURCE_NAMES[item.source as keyof typeof SOURCE_NAMES] ??
                  item.source;
                return (
                  <Link
                    key={item.id}
                    href={`/deal/${item.id}`}
                    className="group flex min-h-24 flex-col justify-between rounded-card bg-white p-4 shadow-[var(--shadow-card)] transition-shadow hover:shadow-md"
                  >
                    <p className="text-body font-medium leading-6 text-ink">
                      {item.title}
                    </p>
                    <p className="mt-3 flex items-center justify-between text-caption text-slate-500">
                      <span>{name}</span>
                      <span className="transition-transform group-hover:translate-x-0.5">
                        →
                      </span>
                    </p>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
