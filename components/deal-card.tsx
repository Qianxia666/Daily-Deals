'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  Clock3,
  Sparkles,
} from 'lucide-react';
import { formatPublishedAt, getExpiryInfo } from '@/lib/format';
import type { DealItem } from '@/lib/types';
import { cn, truncateText } from '@/lib/utils';

interface DealCardProps {
  item: DealItem;
  highlight?: string;
  onToggleFavorite: () => void;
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
  onToggleFavorite,
  onTagClick,
}: DealCardProps) {
  const expiry = getExpiryInfo(item.expiresAt);
  const displayTitle = item.aiTitle || item.title;
  const titleChanged = Boolean(item.aiTitle && item.aiTitle !== item.title);
  const shortTitle = truncateText(displayTitle, 40);
  const hasAi = Boolean(item.aiSummary);
  const [bodyOpen, setBodyOpen] = useState(false);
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
        <p className="break-words text-[13px] leading-relaxed text-slate-500">
          原标题：{item.title}
        </p>
      )}
      {item.description && (
        <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-slate-500">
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
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-slate-500">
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
        <button
          type="button"
          aria-label={
            item.favorite ? `取消收藏：${shortTitle}` : `收藏：${shortTitle}`
          }
          aria-pressed={item.favorite}
          onClick={onToggleFavorite}
          className="-mr-2.5 -mt-1.5 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-slate-100 sm:-mr-2 sm:-mt-1 sm:h-8 sm:w-8"
        >
          <Bookmark
            className={cn('h-[18px] w-[18px]', item.favorite && 'fill-gold text-gold')}
            aria-hidden="true"
          />
        </button>
      </div>

      <a
        id={`deal-title-${item.id}`}
        href={item.link}
        target="_blank"
        rel="noopener noreferrer"
        className="group mt-1.5 block break-words text-[17px] font-semibold leading-snug text-ink underline-offset-4 decoration-slate-300 hover:underline"
      >
        <Highlighted text={displayTitle} query={highlight} />
        <ArrowUpRight
          className="ml-0.5 inline-block h-4 w-4 text-slate-400 transition-colors group-hover:text-ink"
          aria-hidden="true"
        />
      </a>

      {hasAi ? (
        <div className="relative mt-2.5 border-l-2 border-violet-200 pl-3 dark:border-violet-500/40">
          <p className="text-[15px] leading-relaxed text-slate-700">
            <Sparkles
              className="mr-1 inline-block h-3.5 w-3.5 align-[-2px] text-violet-500"
              aria-label="AI 摘要"
            />
            <Highlighted text={item.aiSummary ?? ''} query={highlight} />
          </p>

          {hasOriginal && (
            <details className="group">
              <summary
                aria-label="查看原文"
                title="查看原文"
                className="-ml-3.5 flex min-h-8 cursor-pointer list-none items-center gap-0.5 rounded-full px-1 text-[13px] font-medium text-slate-500 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden"
              >
                查看原文
                <ChevronDown
                  className="h-3.5 w-3.5 transition-transform duration-200 group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="mt-2 border-t border-line pt-2">
                {originalContent}
              </div>
            </details>
          )}
        </div>
      ) : (
        hasBody && (
          <div className="relative mt-2.5">
            <p
              ref={bodyRef}
              className={cn(
                'whitespace-pre-line break-words text-[15px] leading-relaxed text-slate-700',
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
                className="-ml-2 flex min-h-8 cursor-pointer items-center gap-0.5 rounded-full px-2 text-[13px] font-medium text-slate-500 transition-colors hover:text-ink"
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
          hasAi ? 'mt-1.5' : bodyToggle ? 'mt-3' : 'mt-2',
        )}
      >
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
                className="inline-flex min-h-8 cursor-pointer items-center rounded-full bg-slate-100 px-3 text-[13px] font-medium leading-5 text-slate-600 transition-colors hover:bg-slate-200 hover:text-ink"
              >
                {tag}
              </button>
            ) : (
              <span
                key={tag}
                className="inline-flex items-center rounded-full bg-slate-100 px-3 text-[13px] font-medium leading-5 text-slate-600"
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
                ? 'bg-red-50 text-red-600'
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
