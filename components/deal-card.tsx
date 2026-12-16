'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock3,
  Sparkles,
} from 'lucide-react';
import { formatPublishedAt, getExpiryInfo } from '@/lib/format';
import { safeHttpHref } from '@/lib/safe-href';
import type { DealItem } from '@/lib/types';
import { cn } from '@/lib/utils';

interface DealCardProps {
  item: DealItem;
  highlight?: string;
  onTagClick?: (tag: string) => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 把命中的搜索词包成高亮，未命中时原样输出。 */
function Highlighted({ text, query }: { text: string; query?: string }) {
  const tokens = (query ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  if (tokens.length === 0) return <>{text}</>;

  const pattern = new RegExp(
    `(${tokens.map(escapeRegExp).join('|')})`,
    'gi',
  );
  const matched = new Set(tokens.map((token) => token.toLowerCase()));

  return (
    <>
      {text.split(pattern).map((part, index) =>
        matched.has(part.toLowerCase()) ? (
          <mark key={`${part}-${index}`}>{part}</mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function DealCard({
  item,
  highlight,
  onTagClick,
}: DealCardProps) {
  const expiry = getExpiryInfo(item.expiresAt);
  // 外部 link 只有通过协议白名单才落成 href；
  // 否则不输出 href（无 href 的 <a> 不参与 tab 序，等价降级为纯文本）。
  const safeLink = safeHttpHref(item.link);
  const displayTitle = item.aiTitle || item.title;
  const titleChanged = Boolean(item.aiTitle && item.aiTitle !== item.title);
  const hasAi = Boolean(item.aiSummary);
  const [bodyOpen, setBodyOpen] = useState(false);
  const [originalOpen, setOriginalOpen] = useState(false);
  const [bodyClamped, setBodyClamped] = useState(false);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const hasBody = Boolean(item.description);
  const bodyToggle = !hasAi && hasBody && bodyClamped;

  // 折叠高度小于内容高度时才需要「展开全文」。等一帧再量，避免样式未生效时误判。
  useEffect(() => {
    if (bodyOpen) return;
    const element = bodyRef.current;
    if (!element) return;

    const check = () => {
      setBodyClamped(element.scrollHeight > element.clientHeight + 1);
    };

    check();
    const frame = requestAnimationFrame(check);
    window.addEventListener('resize', check);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', check);
    };
  }, [bodyOpen, item.description]);
  const publishedAt = formatPublishedAt(item.publishedAt);
  const hasOriginal = Boolean(item.description || titleChanged);
  const originalContent = (
    <div className="space-y-1.5">
      {titleChanged && (
        <p className="break-words text-caption leading-relaxed text-slate-500">
          原标题：{item.title}
        </p>
      )}
      {item.description && (
        <p className="whitespace-pre-line break-words text-[14px] leading-7 text-slate-600">
          {item.description}
        </p>
      )}
    </div>
  );

  return (
    <article
      aria-labelledby={`deal-title-${item.id}`}
      className="card p-4 transition-shadow duration-300 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-1.5 text-caption text-slate-500">
          <span className="truncate font-medium text-slate-600">
            {item.sourceName}
          </span>
          {publishedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span className="shrink-0 tabular-nums">{publishedAt}</span>
            </>
          )}
        </p>
      </div>

      <a
        id={`deal-title-${item.id}`}
        href={safeLink ?? undefined}
        target={safeLink ? '_blank' : undefined}
        rel="noopener noreferrer"
        className="group mt-1.5 block break-words text-title font-semibold leading-snug text-ink underline-offset-4 decoration-slate-300 hover:underline"
      >
        <Highlighted text={displayTitle} query={highlight} />
        <ArrowUpRight
          className="ml-0.5 inline-block h-4 w-4 text-slate-400 transition-colors group-hover:text-ink"
          aria-hidden="true"
        />
        <span className="sr-only">（在新窗口打开）</span>
      </a>

      {hasAi ? (
        <>
          {/* AI 结论用浅紫底块单独承载，和下面的来源原文在视觉上分层。 */}
          <div className="mt-3 rounded-xl bg-violet-50 px-3 py-2.5">
            <p className="flex items-center gap-1 text-[12px] font-semibold text-violet-800">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              AI 总结
            </p>
            <p className="mt-1 break-words text-body leading-relaxed text-slate-700">
              <Highlighted text={item.aiSummary ?? ''} query={highlight} />
            </p>
          </div>

          {hasOriginal && originalOpen && (
            <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2.5">
              {originalContent}
            </div>
          )}
        </>
      ) : (
        hasBody && (
          <div className="relative mt-2.5">
            <p
              ref={bodyRef}
              className={cn(
                'whitespace-pre-line break-words text-body leading-relaxed text-slate-700',
                !bodyOpen && 'line-clamp-3',
              )}
            >
              <Highlighted text={item.description ?? ''} query={highlight} />
            </p>
            {bodyClamped && (
              <button
                type="button"
                aria-label={bodyOpen ? '收起原文' : '展开原文'}
                aria-expanded={bodyOpen}
                onClick={() => setBodyOpen((open) => !open)}
                className="-ml-2 flex min-h-11 cursor-pointer items-center gap-0.5 rounded-full px-2 text-caption font-medium text-slate-500 transition-colors hover:text-ink"
              >
                {bodyOpen ? '收起' : '展开全文'}
                <ChevronDown
                  className={cn(
                    'h-3.5 w-3.5 transition-transform duration-200',
                    bodyOpen && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        )
      )}

      <div
        className={cn(
          'flex flex-wrap items-center gap-1.5',
          hasAi ? 'mt-2' : bodyToggle ? 'mt-3' : 'mt-2',
        )}
      >
        {hasAi && hasOriginal && (
          <button
            type="button"
            aria-label={originalOpen ? '收起来源原文' : '查看来源原文'}
            aria-expanded={originalOpen}
            onClick={() => setOriginalOpen((open) => !open)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-0.5 rounded-full bg-slate-100 px-3 text-caption font-medium leading-5 text-slate-600 transition-colors hover:bg-slate-200 hover:text-ink"
          >
            {originalOpen ? '收起原文' : '查看原文'}
            <ChevronDown
              className={cn(
                'h-3.5 w-3.5 transition-transform duration-200',
                originalOpen && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>
        )}

        {item.tags
          .filter((tag) => tag !== item.sourceName)
          .slice(0, 3)
          .map((tag) =>
            onTagClick ? (
              <button
                key={tag}
                type="button"
                aria-label={`查看标签：${tag}`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onTagClick(tag);
                }}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-slate-100 px-3 text-caption font-medium leading-5 text-slate-600 transition-colors hover:bg-slate-200 hover:text-ink"
              >
                {tag}
              </button>
            ) : (
              <span
                key={tag}
                className="inline-flex items-center rounded-full bg-slate-100 px-3 text-caption font-medium leading-5 text-slate-600"
              >
                {tag}
              </span>
            ),
          )}

        {expiry && !expiry.expired && (
          <span
            className={cn(
              'ticket ml-auto inline-flex items-center gap-2 rounded-full py-1 pl-3 pr-3 text-xs font-medium tabular-nums',
              expiry.urgent
                ? 'bg-red-50 text-danger'
                : 'bg-amber-50 text-amber-600',
            )}
          >
            {expiry.urgent ? (
              <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span
              aria-hidden="true"
              className={cn(
                'h-3 w-px border-l border-dashed',
                expiry.urgent ? 'border-red-200' : 'border-amber-300',
              )}
            />
            {expiry.text}
          </span>
        )}
      </div>
    </article>
  );
}
