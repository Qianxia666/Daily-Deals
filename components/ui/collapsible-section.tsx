'use client';

import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface Props {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * 后台可折叠板块。折叠状态按 id 存在 localStorage，刷新后保持。
 * 内容始终挂载，仅隐藏，避免折叠时丢失表单状态。
 */
export function CollapsibleSection({
  id,
  title,
  description,
  actions,
  defaultOpen = true,
  className,
  children,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  // 内容容器常驻挂载（折叠时仅 hidden），因此 id 始终存在，aria-controls 可常态指向。
  const contentId = useId();
  // 标题 id 单独派生，供内容 region 的标题关联属性指向，与 contentId 不同值。
  const titleId = useId();

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(`admin:section:${id}`);
      if (saved === '1') setOpen(true);
      else if (saved === '0') setOpen(false);
    } catch {
      // localStorage 不可用时按默认状态展示。
    }
  }, [id]);

  const toggle = () => {
    setOpen((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(
          `admin:section:${id}`,
          next ? '1' : '0',
        );
      } catch {
        // 忽略写入失败。
      }
      return next;
    });
  };

  return (
    <section className={cn('card p-4 sm:p-5', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold text-ink">
            {title}
          </h2>
          {description ? (
            <div className="mt-1 text-caption leading-relaxed text-label-2">
              {description}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={contentId}
            aria-label={open ? '折叠' : '展开'}
            className="flex h-11 w-11 -my-1.5 -mr-1.5 cursor-pointer items-center justify-center rounded-full bg-surface-3 text-label-2 transition-colors hover:bg-slate-200 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            <ChevronDown
              className={cn(
                'h-4 w-4 transition-transform',
                !open && '-rotate-90',
              )}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <div
        id={contentId}
        role="region"
        aria-labelledby={titleId}
        className={open ? 'mt-3' : 'hidden'}
      >
        {children}
      </div>
    </section>
  );
}
