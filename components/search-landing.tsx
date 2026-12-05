'use client';

import { ArrowLeft, LoaderCircle, Search, Sparkles, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DealItem, DealsListResponse, SiteSettings } from '@/lib/types';
import { useDealSearch, PENDING_SEARCH_KEY, type SearchMode } from '@/lib/use-deal-search';
import { cn } from '@/lib/utils';
import { DealMasonry } from './deal-masonry';
import { Button, buttonVariants } from './ui/button';
import { SearchField } from './ui/search-field';
import { useLocalDealStates } from './use-local-deal-states';

export function SearchLanding({
  initialSite,
  placeholderTag,
  activeCount,
  sourceCount,
  aiSearchEnabled,
  aiUnlocked,
  initialQuery,
  currentUserEmail = null,
}: {
  initialSite: SiteSettings;
  placeholderTag: string;
  activeCount: number;
  sourceCount: number;
  aiSearchEnabled: boolean;
  aiUnlocked: boolean;
  initialQuery: string;
  currentUserEmail?: string | null;
}) {
  const aiActive = aiSearchEnabled && aiUnlocked;
  const mode: SearchMode = aiActive ? 'ai' : 'keyword';
  const showLoginHint = aiSearchEnabled && !aiUnlocked;
  const loginHref = `/login?next=${encodeURIComponent(
    initialQuery ? `/search?q=${encodeURIComponent(initialQuery)}` : '/search',
  )}`;

  const [input, setInput] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [items, setItems] = useState<DealItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);
  const initialAppliedRef = useRef(false);

  const { statesRef, ready, setFavorite } = useLocalDealStates();
  const {
    result,
    searching,
    error: searchError,
    search,
    clear,
  } = useDealSearch();

  const hasSearched = Boolean(submittedQuery);
  const loading = searching || loadingItems;
  const placeholder = aiActive
    ? placeholderTag
      ? `AI 搜索：${placeholderTag}`
      : 'AI 搜索：免费云服务器、视频会员、游戏…'
    : '搜索标题、摘要或来源…';

  const runSearch = useCallback(
    async (raw: string, options: { tag?: boolean; syncUrl?: boolean } = {}) => {
      const query = raw.trim();
      if (!query) return;

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;

      setInput(query);
      setSubmittedQuery(query);
      setActiveTag(options.tag ? query : null);
      setItems([]);
      setFetchError(null);
      setLoadingItems(true);

      const next = await search(
        query,
        mode,
        options.tag ? query : undefined,
      );
      if (!next || requestId !== requestIdRef.current) {
        if (requestId === requestIdRef.current) setLoadingItems(false);
        return;
      }

      if (options.syncUrl !== false) {
        window.history.replaceState(
          null,
          '',
          `/search?q=${encodeURIComponent(query)}`,
        );
      }

      if (next.ids.length === 0) {
        setLoadingItems(false);
        return;
      }

      try {
        const params = new URLSearchParams();
        params.set('ids', next.ids.slice(0, 500).join(','));
        params.set('limit', '120');

        const response = await fetch(`/api/deals?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const payload = (await response.json()) as DealsListResponse;
        if (requestId !== requestIdRef.current) return;

        const order = new Map(next.ids.map((id, index) => [id, index]));
        setItems(
          payload.items
            .map((item) => {
              const override = statesRef.current[item.id];
              return override ? { ...item, ...override } : item;
            })
            .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
        );
      } catch (cause) {
        if (requestId === requestIdRef.current) {
          setFetchError(
            cause instanceof Error ? cause.message : '结果加载失败',
          );
        }
      } finally {
        if (requestId === requestIdRef.current) setLoadingItems(false);
      }
    },
    [mode, search, statesRef],
  );

  // 地址栏带 ?q=，或从首页跳转时带过来的关键词，自动还原搜索结果。
  useEffect(() => {
    if (initialAppliedRef.current || !ready) return;
    initialAppliedRef.current = true;

    if (initialQuery) {
      void runSearch(initialQuery, { syncUrl: false });
      return;
    }

    try {
      const pending = sessionStorage.getItem(PENDING_SEARCH_KEY)?.trim();
      if (pending) {
        sessionStorage.removeItem(PENDING_SEARCH_KEY);
        void runSearch(pending, { syncUrl: false });
      }
    } catch {
      // 忽略浏览器禁用存储的情况。
    }
  }, [initialQuery, ready, runSearch]);

  // 按 / 聚焦搜索框。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const reset = useCallback(() => {
    requestIdRef.current += 1;
    clear();
    setInput('');
    setSubmittedQuery('');
    setActiveTag(null);
    setItems([]);
    setFetchError(null);
    setLoadingItems(false);
    window.history.replaceState(null, '', '/search');
  }, [clear]);

  const toggleFavorite = useCallback(
    (id: number) => {
      const item = items.find((candidate) => candidate.id === id);
      if (!item) return;

      const nextValue = !item.favorite;
      setFavorite(id, nextValue);
      setItems((previous) =>
        previous.map((candidate) =>
          candidate.id === id
            ? { ...candidate, favorite: nextValue }
            : candidate,
        ),
      );
    },
    [items, setFavorite],
  );

  const handleTagClick = useCallback(
    (tag: string) => {
      if (searching) return;
      void runSearch(tag, { tag: true });
    },
    [searching, runSearch],
  );

  return (
    <div className="relative isolate min-h-dvh overflow-hidden">
      <header className="sticky top-0 z-40">
        <div className="glass scroll-edge">
          <div className="mx-auto w-full max-w-6xl px-4 pb-3 sm:px-6">
            <div className="flex h-14 items-center gap-3">
              <a
                href="/"
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                首页
              </a>
              <p
                className={cn(
                  'truncate text-[17px] font-semibold text-ink transition-opacity duration-200',
                  hasSearched ? 'opacity-100' : 'opacity-0',
                )}
                aria-hidden="true"
              >
                搜索
              </p>
              <a
                href={currentUserEmail ? '/account' : loginHref}
                className="ml-auto inline-flex h-9 shrink-0 items-center rounded-full bg-slate-100 px-3.5 text-sm font-medium text-ink transition-colors hover:bg-slate-200"
              >
                {currentUserEmail ? '我的账号' : '登录'}
              </a>
            </div>
            <SearchField
              value={input}
              onChange={setInput}
              onSubmit={() => void runSearch(input)}
              onClear={() => {
                setInput('');
                inputRef.current?.focus();
              }}
              loading={loading}
              placeholder={placeholder}
              inputRef={inputRef}
              mode={mode}
              submitLabel={!hasSearched}
            />
          </div>
        </div>
      </header>

      {!hasSearched ? (
        <main className="mx-auto w-full max-w-3xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
          <h1 className="large-title text-ink">{initialSite.title}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-slate-500 sm:text-[17px]">
            描述你想要的优惠，AI 会从全站 {activeCount.toLocaleString('zh-CN')}{' '}
            条优惠里挑出来。
          </p>

          {showLoginHint && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl bg-violet-50 px-3.5 py-3 text-[14px] leading-relaxed text-violet-800">
              <Sparkles className="mt-[5px] h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                登录后解锁 AI 搜索，还能设置关键词订阅，命中后推送到你自己的机器人。
              </p>
              <a
                href={loginHref}
                className="shrink-0 font-semibold text-violet-700 underline-offset-4 hover:underline"
              >
                去登录
              </a>
            </div>
          )}

          <dl className="mt-8 grid grid-cols-2 gap-3">
            {[
              {
                label: '在架优惠',
                value: activeCount.toLocaleString('zh-CN'),
              },
              { label: '收录来源', value: String(sourceCount) },
            ].map((item) => (
              <div key={item.label} className="card px-4 py-3.5">
                <dd className="text-[22px] font-bold leading-tight tabular-nums text-ink">
                  {item.value}
                </dd>
                <dt className="mt-0.5 text-[13px] text-slate-500">
                  {item.label}
                </dt>
              </div>
            ))}
          </dl>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 sm:px-6 md:pt-5">
          {showLoginHint && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-violet-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-violet-800">
              <span>当前为关键词匹配，登录后可使用 AI 搜索。</span>
              <a
                href={loginHref}
                className="font-semibold text-violet-700 underline-offset-4 hover:underline"
              >
                去登录
              </a>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-500" aria-live="polite">
              找到{' '}
              <span className="font-semibold tabular-nums text-ink">
                {items.length}
              </span>{' '}
              条
              <span className="text-violet-700">
                {' '}
                · {result?.mode === 'ai' ? 'AI 语义筛选' : '关键词匹配'}「
                {submittedQuery}」
              </span>
              {activeTag && <span className="text-sky-700"> · 标签</span>}
            </p>
            <button
              type="button"
              onClick={reset}
              className="rounded-full px-3 py-1.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
            >
              重新搜索
            </button>
          </div>

          {result?.reason && !searchError && (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-violet-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-violet-800">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">{result.reason}</p>
            </div>
          )}

          <div className="mt-4">
            {searchError ? (
              <div className="card px-6 py-14 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600">
                  <WifiOff className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-5 text-[17px] font-semibold text-ink">
                  搜索失败
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-[15px] leading-relaxed text-slate-500">
                  {searchError}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <Button
                    variant="outline"
                    onClick={() => void runSearch(input)}
                  >
                    重试
                  </Button>
                  {searchError.includes('登录') && (
                    <a href={loginHref} className={buttonVariants()}>
                      去登录
                    </a>
                  )}
                  {searchError.includes('次数已用完') && (
                    <a
                      href="/account"
                      className={buttonVariants({ variant: 'outline' })}
                    >
                      查看账号
                    </a>
                  )}
                </div>
              </div>
            ) : fetchError ? (
              <div className="card px-6 py-14 text-center">
                <p className="text-[17px] font-semibold text-ink">
                  结果加载失败
                </p>
                <p className="mt-1.5 text-[15px] text-slate-500">{fetchError}</p>
                <div className="mt-5 flex justify-center">
                  <Button
                    variant="outline"
                    onClick={() => void runSearch(input)}
                  >
                    重试
                  </Button>
                </div>
              </div>
            ) : loading ? (
              <div
                className="flex flex-col items-center gap-3 py-16 text-slate-500"
                role="status"
              >
                <LoaderCircle
                  className="h-6 w-6 animate-spin text-gold"
                  aria-hidden="true"
                />
                <p className="text-sm">正在筛选优惠…</p>
              </div>
            ) : items.length === 0 ? (
              <div className="card px-6 py-14 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                  <Search className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-5 text-[17px] font-semibold text-ink">
                  {result?.mode === 'ai'
                    ? 'AI 没有找到相关优惠'
                    : '没有找到相关优惠'}
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-[15px] leading-relaxed text-slate-500">
                  {result?.reason || '换一种说法再试试。'}
                </p>
                {(result?.suggestedTags?.length ?? 0) > 0 && (
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    {result?.suggestedTags?.map((item) => (
                      <Button
                        key={item.tag}
                        variant="secondary"
                        size="sm"
                        disabled={searching}
                        onClick={() => void runSearch(item.tag, { tag: true })}
                      >
                        {item.tag}
                        <span className="tabular-nums text-slate-400">
                          {item.count}
                        </span>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <DealMasonry
                items={items}
                highlight={submittedQuery}
                onToggleFavorite={toggleFavorite}
                onTagClick={handleTagClick}
              />
            )}
          </div>
        </main>
      )}
    </div>
  );
}
