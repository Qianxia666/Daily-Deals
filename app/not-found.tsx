import Link from 'next/link';

export const metadata = {
  title: '页面没找到 · 404',
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className="relative isolate flex min-h-dvh flex-col items-center justify-center px-5 py-16">
      <div className="w-full max-w-md text-center">
        <p className="text-[12px] font-semibold tracking-[0.22em] text-slate-600">
          404
        </p>
        <h1 className="large-title mt-2 text-ink">页面走丢了</h1>
        <p className="mx-auto mt-3 max-w-sm text-body leading-relaxed text-slate-500">
          这条优惠可能已经下架，或者地址输错了。回到首页看看今天的新优惠吧。
        </p>

        <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <Link
            href="/"
            className="inline-flex h-11 items-center justify-center rounded-full bg-ink px-6 text-body font-semibold text-paper transition-opacity hover:opacity-90"
          >
            返回首页
          </Link>
          <Link
            href="/search"
            className="inline-flex h-11 items-center justify-center rounded-full bg-slate-100 px-6 text-body font-semibold text-ink transition-colors hover:bg-slate-200"
          >
            搜索优惠
          </Link>
        </div>
      </div>
    </div>
  );
}
