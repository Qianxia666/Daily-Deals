'use client';

import { Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useModalFocus } from '@/hooks/use-modal-focus';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';

export interface PreferenceOption {
  tag: string;
  count: number;
}

const MAX_SELECTION = 5;


interface PreferenceDialogProps {
  open: boolean;
  options: PreferenceOption[];
  initialTags: string[];
  onSave: (tags: string[]) => void;
  onCancel: () => void;
}

/**
 * 兴趣偏好选择：移动端是从底部升起的 sheet（带抓手），桌面端是居中的面板。
 * 背景、底部安全区与圆角都按 iOS sheet 处理。
 */
export function PreferenceDialog({
  open,
  options,
  initialTags,
  onSave,
  onCancel,
}: PreferenceDialogProps) {
  const [selected, setSelected] = useState<string[]>(initialTags);
  const [query, setQuery] = useState('');
  const [limitHit, setLimitHit] = useState(false);
  // 开关面板的焦点移入 / Tab 回绕 / ESC 关闭 / 背景滚动锁 / 关闭后焦点归还，
  // 与账号详情弹窗共用同一套实现（hooks/use-modal-focus.ts）。
  const panelRef = useModalFocus<HTMLDivElement>(open, onCancel);

  // 父组件每次渲染都会传新数组（filter 的结果），不能直接进依赖数组，
  // 否则用户在弹窗里勾选的标签与关键词会被轮询触发的重渲染清空。
  // 这里只把最新值存进 ref，真正同步发生在「弹窗打开」这一刻。
  const initialTagsRef = useRef(initialTags);
  useEffect(() => {
    initialTagsRef.current = initialTags;
  }, [initialTags]);

  useEffect(() => {
    if (!open) return;
    setSelected(initialTagsRef.current);
    setQuery('');
    setLimitHit(false);
  }, [open]);

  const filtered = useMemo(() => {
    const keyword = query.trim();
    if (!keyword) return options;
    return options.filter((option) => option.tag.includes(keyword));
  }, [options, query]);

  if (!open) return null;

  const toggle = (tag: string) => {
    const alreadySelected = selected.includes(tag);
    // 上限判断在 updater 之外做：StrictMode 下 updater 会执行两次，
    // 把 setLimitHit 写进 updater 会得到不稳定结果。
    if (!alreadySelected && selected.length >= MAX_SELECTION) {
      setLimitHit(true);
      return;
    }
    setLimitHit(false);
    setSelected((previous) =>
      previous.includes(tag)
        ? previous.filter((item) => item !== tag)
        : [...previous, tag],
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="preference-title"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-sheet bg-white shadow-[var(--shadow-sheet)] sm:max-h-[80dvh] sm:rounded-[24px]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* 抓手：告诉用户这是可以下拉关闭的 sheet。 */}
        <div className="flex justify-center pt-2 sm:hidden" aria-hidden="true">
          <span className="h-1.5 w-9 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3 sm:pt-5">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-caption font-semibold text-violet-800">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              猜你喜欢
            </p>
            <h2
              id="preference-title"
              className="mt-1 text-xl font-bold text-ink"
            >
              选择感兴趣的品类
            </h2>
            <p className="mt-1 text-body leading-relaxed text-slate-500">
              最多选 {MAX_SELECTION} 个，之后可以在「猜你喜欢」里随时调整。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onCancel}
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-500 transition-colors hover:bg-slate-200 hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 pt-1">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索品类，如：日用、零食"
              aria-label="搜索品类"
              className="field h-11 w-full pl-10 pr-4 text-[16px] text-ink transition-colors placeholder:text-slate-600 hover:bg-slate-100 focus:bg-slate-100 md:text-body"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-body text-slate-500">
              没有匹配的品类，换个关键词试试。
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {filtered.map((option) => {
                const active = selected.includes(option.tag);
                // 还没有内容的品类可以看得到，但不能选：选了只会得到空列表。
                const empty = option.count === 0 && !active;
                return (
                  <button
                    key={option.tag}
                    type="button"
                    aria-pressed={active}
                    aria-disabled={empty || undefined}
                    disabled={empty}
                    title={empty ? '这个品类还没有内容，先看看别的' : undefined}
                    onClick={() => toggle(option.tag)}
                    className={cn(
                      'flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 text-left text-sm font-medium transition-colors duration-200',
                      empty
                        ? 'cursor-not-allowed bg-slate-50 text-slate-400'
                        : 'cursor-pointer',
                      !empty &&
                        (active
                          ? 'bg-ink text-paper'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-ink'),
                    )}
                  >
                    <span className="truncate">
                      {option.tag}
                      {empty && (
                        <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                          暂无内容
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 text-caption tabular-nums',
                        empty
                          ? 'text-slate-400'
                          : active
                            ? 'text-paper/70'
                            : 'text-slate-600',
                      )}
                    >
                      {option.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <p className="text-sm text-slate-500">
            已选{' '}
            <span className="font-semibold tabular-nums text-ink">
              {selected.length}
            </span>
            /{MAX_SELECTION}
            {limitHit && (
              <span className="ml-1.5 text-amber-700">已达上限</span>
            )}
          </p>
          <div className="flex items-center gap-2.5">
            <Button variant="plain" size="sm" onClick={onCancel}>
              跳过
            </Button>
            <Button
              size="sm"
              disabled={selected.length === 0}
              onClick={() => onSave(selected)}
            >
              保存并查看
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
