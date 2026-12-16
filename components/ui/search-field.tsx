'use client';

import { useId } from 'react';
import { LoaderCircle, Search, Sparkles, X } from 'lucide-react';
import type { SearchMode } from '@/lib/use-deal-search';
import { cn } from '@/lib/utils';

interface SearchFieldProps {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  loading?: boolean;
  mode: SearchMode;
  placeholder: string;
  /** 紧凑模式（结果页顶部）只保留输入框，不显示提交按钮。 */
  submitLabel?: boolean;
}

/** iOS 搜索栏：浅灰填充、放大镜、清除按钮；AI 模式用星标提示会走语义搜索。 */
export function SearchField({
  inputRef,
  value,
  onChange,
  onSubmit,
  onClear,
  loading = false,
  mode,
  placeholder,
  submitLabel = true,
}: SearchFieldProps) {
  const searchInputId = useId();

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex items-center gap-2"
    >
      <div className="relative min-w-0 flex-1">
        {mode === 'ai' ? (
          <Sparkles
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-violet-500"
            aria-hidden="true"
          />
        ) : (
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
        )}
        <label htmlFor={searchInputId} className="sr-only">
          {mode === 'ai' ? 'AI 搜索优惠' : '搜索优惠'}
        </label>
        <input
          id={searchInputId}
          ref={inputRef}
          type="search"
          inputMode="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={mode === 'ai' ? 'AI 搜索优惠' : '普通搜索优惠'}
          className="field h-11 w-full pl-10 pr-11 text-[16px] text-ink transition-colors placeholder:text-slate-600 hover:bg-slate-100 focus:bg-slate-100 sm:pr-10 md:text-body"
        />
        {value && (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={onClear}
            className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-slate-600 transition-colors hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {submitLabel && (
        <button
          type="submit"
          disabled={!value.trim() || loading}
          aria-label={mode === 'ai' ? '开始 AI 搜索' : '开始普通搜索'}
          className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-ink transition-colors hover:bg-slate-200 disabled:pointer-events-none disabled:opacity-40 sm:w-auto sm:gap-1.5 sm:px-4"
        >
          {loading ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <>
              {mode === 'ai' ? (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Search className="h-4 w-4" aria-hidden="true" />
              )}
              <span className="hidden text-body font-medium sm:inline">
                {mode === 'ai' ? 'AI 搜索' : '搜索'}
              </span>
            </>
          )}
        </button>
      )}
    </form>
  );
}

interface ChipProps {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  label?: string;
}

/** 筛选胶囊：选中时反色，不占用品牌色。 */
export function Chip({ active, onClick, children, className, label }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors duration-200',
        active
          ? 'bg-ink text-paper'
          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * iOS 分段控制（Segmented）曾在此实现，但「全部 / 猜你喜欢」切换最终用了
 * 抽屉里的按钮组，该组件全仓零引用，故删除——留着会让下一个人误以为它是
 * 现役控件并去照抄它的 44px 触控尺寸和 aria 写法。
 */
