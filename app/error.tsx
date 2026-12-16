'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    console.error(error);
  }, [error]);

  // 出错瞬间把焦点送到标题：读屏用户立刻听到发生了什么，键盘用户也不必从头 Tab。
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div
      role="alert"
      aria-labelledby="error-heading"
      className="relative isolate flex min-h-dvh flex-col items-center justify-center px-5 py-16"
    >
      <div className="w-full max-w-md text-center">
        <p className="text-caption font-semibold tracking-[0.18em] text-slate-500">
          出错了
        </p>
        <h1
          id="error-heading"
          ref={headingRef}
          tabIndex={-1}
          className="large-title mt-2 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        >
          页面没能加载出来
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-body leading-relaxed text-slate-500">
          可能是服务正在更新，稍等一下再试。
        </p>

        <div className="mt-7 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-11 cursor-pointer items-center justify-center rounded-full bg-ink px-6 text-body font-semibold text-paper transition-opacity hover:opacity-90"
          >
            重新加载
          </button>
          <Link
            href="/"
            className="inline-flex h-11 items-center justify-center rounded-full bg-slate-100 px-6 text-body font-semibold text-ink transition-colors hover:bg-slate-200"
          >
            返回首页
          </Link>
        </div>
      </div>
    </div>
  );
}
