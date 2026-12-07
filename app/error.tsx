'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="relative isolate flex min-h-dvh flex-col items-center justify-center px-5 py-16">
      <div className="w-full max-w-md text-center">
        <p className="text-[13px] font-semibold tracking-[0.18em] text-slate-500">
          出错了
        </p>
        <h1 className="large-title mt-2 text-ink">页面没能加载出来</h1>
        <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-slate-500">
          可能是服务正在更新，稍等一下再试。
        </p>

        <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-11 cursor-pointer items-center justify-center rounded-full bg-ink px-6 text-[15px] font-semibold text-paper transition-opacity hover:opacity-90"
          >
            重新加载
          </button>
          <a
            href="/"
            className="inline-flex h-11 items-center justify-center rounded-full bg-slate-100 px-6 text-[15px] font-semibold text-ink transition-colors hover:bg-slate-200"
          >
            返回首页
          </a>
        </div>
      </div>
    </div>
  );
}
