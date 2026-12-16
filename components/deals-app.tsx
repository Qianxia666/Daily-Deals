'use client';

import {
  Inbox,
  LoaderCircle,
  SearchX,
  Sparkles,
  Tag,
  UserRound,
  WifiOff,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  DealsListResponse,
  SiteSettings,
  SourceId,
} from '@/lib/types';
import { useRouter } from 'next/navigation';
import { useDealSearch, PENDING_SEARCH_KEY } from '@/lib/use-deal-search';
import { DealMasonry } from './deal-masonry';
import { FilterBar } from './filter-bar';
import { PreferenceDialog, type PreferenceOption } from './preference-dialog';
import { AnnouncementBanner, StatsBar } from './stats-bar';
import { Button } from './ui/button';
import { SearchField } from './ui/search-field';
import type { SearchMode } from '@/lib/use-deal-search';
import { useLocalDealStates } from './use-local-deal-states';
import { cn } from '@/lib/utils';

const EMPTY_STATS = {
  activeCount: 0,
  newCount: 0,
};

const EMPTY_ANNOUNCEMENT = {
  enabled: false,
  text: '',
};

const FILTERS_KEY = 'daily-deals.filters.v1';
const PREFERENCES_KEY = 'daily-deals.preferences.v1';
const MAX_PREFERENCES = 5;
const PAGE_SIZE = 30;

function GithubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
      className={className}
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function DealsApp({
  initialSite,
  placeholderTag,
  tagOptions,
  currentUserEmail = null,
}: {
  initialSite: SiteSettings;
  placeholderTag: string;
  tagOptions: PreferenceOption[];
  currentUserEmail?: string | null;
}) {
  const [data, setData] = useState<DealsListResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const router = useRouter();

  const [searchInput, setSearchInput] = useState('');
  const [aiQuery, setAiQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [filtersLoaded, setFiltersLoaded] = useState(false);

  const {
    statesRef: localStatesRef,
    ready: localStatesReady,
  } = useLocalDealStates();
  const {
    result: aiResult,
    searching: aiSearching,
    error: searchError,
    search,
    clear: clearSearchResult,
  } = useDealSearch();

  const filtersReady = filtersLoaded && localStatesReady;

  const [selectedSources, setSelectedSources] = useState<Set<SourceId>>(
    new Set(),
  );
  const [preferenceTags, setPreferenceTags] = useState<string[]>([]);
  const [preferencesOnly, setPreferencesOnly] = useState(false);
  const [preferenceDialogOpen, setPreferenceDialogOpen] = useState(false);
  // 打开面板时现取一次后台词表，后台改了品类不用重启、也不用刷新首页。
  const [liveTagOptions, setLiveTagOptions] = useState<PreferenceOption[] | null>(
    null,
  );
  const availableTagOptions = liveTagOptions ?? tagOptions;
  // 大标题随滚动收起：顶栏用负 top 粘住，标题自然滑出视口，不产生跳动。
  const [largeTitleHeight, setLargeTitleHeight] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const largeTitleRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const dataRef = useRef<DealsListResponse | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const hasStoredPreferencesRef = useRef(false);
  // 请求序号：并发请求时只应用最新一次响应，避免旧数据覆盖新数据。
  const requestSeqRef = useRef(0);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    const node = largeTitleRef.current;
    if (!node) return;
    // contentRect 不含 padding，这里需要 border-box 高度才能把大标题完整推出视口。
    const observer = new ResizeObserver(([entry]) => {
      setLargeTitleHeight(Math.round(entry.target.getBoundingClientRect().height));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // 大标题随滚动同步滑出（与 iOS 大标题行为一致），到顶后只留紧凑栏 + 搜索框。
  useEffect(() => {
    const header = headerRef.current;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const y = window.scrollY;
      if (header) header.style.top = `${-Math.min(y, largeTitleHeight)}px`;
      const next = y > Math.max(0, largeTitleHeight - 8);
      setCollapsed((previous) => (previous === next ? previous : next));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [largeTitleHeight]);

  // 按 / 快速聚焦搜索框（输入框内不拦截）。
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
      searchInputRef.current?.focus();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // 筛选条件与兴趣偏好只保存在当前浏览器，刷新或重新访问后恢复。
  useEffect(() => {
    let restoredTags: string[] = [];

    try {
      const rawPreferences = localStorage.getItem(PREFERENCES_KEY);
      if (rawPreferences !== null) {
        hasStoredPreferencesRef.current = true;

        const parsedPreferences = JSON.parse(rawPreferences) as unknown;
        if (parsedPreferences && typeof parsedPreferences === 'object') {
          const record = parsedPreferences as Record<string, unknown>;
          if (Array.isArray(record.tags)) {
            restoredTags = record.tags
              .filter((value): value is string => typeof value === 'string')
              .slice(0, MAX_PREFERENCES);
          }
        }
      }
    } catch {
      // 忽略损坏的偏好缓存。
    }

    if (restoredTags.length > 0) setPreferenceTags(restoredTags);

    try {
      const raw = localStorage.getItem(FILTERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object') {
          const record = parsed as Record<string, unknown>;

          if (Array.isArray(record.sources)) {
            setSelectedSources(
              new Set(
                record.sources
                  .filter(
                    (value): value is string => typeof value === 'string',
                  )
                  .slice(0, 50),
              ),
            );
          }

          if (
            record.preferencesOnly === true &&
            restoredTags.length > 0
          ) {
            setPreferencesOnly(true);
          }
        }
      }
    } catch {
      // 忽略损坏的本地缓存。
    }

    setFiltersLoaded(true);
  }, []);

  useEffect(() => {
    if (!preferenceDialogOpen) return;

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/preferences/options', {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const payload = (await response.json()) as {
          options?: PreferenceOption[];
        };
        if (cancelled || !Array.isArray(payload.options)) return;
        setLiveTagOptions(payload.options);
      } catch {
        // 取不到就继续用服务端渲染时下发的列表。
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [preferenceDialogOpen]);

  useEffect(() => {
    if (!filtersReady) return;

    try {
      localStorage.setItem(
        FILTERS_KEY,
        JSON.stringify({
          sources: [...selectedSources],
          preferencesOnly,
        }),
      );
    } catch {
      // 浏览器禁用存储时静默降级为仅当前页面生效。
    }
  }, [filtersReady, selectedSources, preferencesOnly]);

  // 首屏数据到达后丢弃本地缓存里已不存在的来源，避免筛选永远为空。
  useEffect(() => {
    if (!data) return;
    const known = new Set<SourceId>(data.sources.map((source) => source.id));
    setSelectedSources((previous) => {
      const next = new Set([...previous].filter((id) => known.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [data]);

  // 首次进入且从未选择过偏好时，等首屏数据到位后再弹窗。
  const preferencePromptedRef = useRef(false);
  useEffect(() => {
    if (!filtersReady || !data || hasStoredPreferencesRef.current) return;
    if (preferencePromptedRef.current) return;
    preferencePromptedRef.current = true;

    const timer = window.setTimeout(() => setPreferenceDialogOpen(true), 400);
    return () => window.clearTimeout(timer);
  }, [filtersReady, data]);

  const fetchPage = useCallback(
    async (
      options: {
        cursor?: string | null;
        append?: boolean;
        metaOnly?: boolean;
        silent?: boolean;
        signal?: AbortSignal;
      } = {},
    ): Promise<DealsListResponse | null> => {
      // 轮询属于后台刷新，不抢占用户手动请求的序号。
      const seq = options.silent
        ? requestSeqRef.current
        : ++requestSeqRef.current;
      const params = new URLSearchParams();
      params.set('limit', String(PAGE_SIZE));

      if (selectedSources.size > 0) {
        params.set('sources', [...selectedSources].join(','));
      }
      if (preferencesOnly && preferenceTags.length > 0) {
        params.set('preferTags', preferenceTags.slice(0, MAX_PREFERENCES).join(','));
      }
      if (options.metaOnly) params.set('metaOnly', '1');
      if (options.cursor) params.set('cursor', options.cursor);

      let ids: number[] | null = null;
      if (aiResult) {
        ids = aiResult.ids;
      }

      const emptyIds = Boolean(ids && ids.length === 0);
      if (ids) {
        if (emptyIds) {
          params.set('metaOnly', '1');
        } else {
          params.delete('cursor');
        }
      }

      try {
        let payload: DealsListResponse;
        if (ids && !emptyIds && ids.length > 500) {
          // AI 结果可能超过单次 500 条上限，按块请求后合并，避免静默丢条目。
          const chunks: number[][] = [];
          for (let index = 0; index < ids.length; index += 500) {
            chunks.push(ids.slice(index, index + 500));
          }
          const pages = await Promise.all(
            chunks.map(async (chunk) => {
              const chunkParams = new URLSearchParams(params);
              chunkParams.set('ids', chunk.join(','));
              const response = await fetch(
                `/api/deals?${chunkParams.toString()}`,
                { cache: 'no-store', signal: options.signal },
              );
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              return (await response.json()) as DealsListResponse;
            }),
          );
          payload = {
            ...pages[0],
            items: pages.flatMap((page) => page.items),
            total: pages.reduce((sum, page) => sum + page.items.length, 0),
            hasMore: false,
            nextCursor: null,
          };
        } else {
          if (ids && !emptyIds) params.set('ids', ids.join(','));
          const response = await fetch(`/api/deals?${params.toString()}`, {
            cache: 'no-store',
            signal: options.signal,
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          payload = (await response.json()) as DealsListResponse;
        }

        const items = payload.items.map((item) => {
          const override = localStatesRef.current[item.id];
          return override ? { ...item, ...override } : item;
        });

        if (seq !== requestSeqRef.current) return null;
        setData((previous) => {
          if (!previous) return { ...payload, items };

          const meta = {
            fetchedAt: payload.fetchedAt,
            fetching: payload.fetching,
            sources: payload.sources,
            stats: payload.stats,
            announcement: payload.announcement,
            site: payload.site,
            aiSearchEnabled: payload.aiSearchEnabled,
            searchWindows: payload.searchWindows,
          };

          if (options.metaOnly) {
            return emptyIds
              ? {
                  ...previous,
                  ...meta,
                  items: [],
                  total: 0,
                  hasMore: false,
                  nextCursor: null,
                }
              : { ...previous, ...meta };
          }

          if (options.append) {
            const existing = new Set(previous.items.map((item) => item.id));
            return {
              ...previous,
              ...meta,
              items: [
                ...previous.items,
                ...items.filter((item) => !existing.has(item.id)),
              ],
              total: payload.total,
              hasMore: payload.hasMore,
              nextCursor: payload.nextCursor,
            };
          }

          return { ...payload, items };
        });

        setLoadError(null);
        return { ...payload, items };
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return null;
        if (seq !== requestSeqRef.current) return null;
        setLoadError(error instanceof Error ? error.message : '网络请求失败');
        return null;
      }
    },
    [selectedSources, aiResult, preferencesOnly, preferenceTags, localStatesRef],
  );

  useEffect(() => {
    if (!filtersReady) return;
    // 卸载或依赖变化时中止在途请求，避免向已卸载组件写状态。
    const controller = new AbortController();
    void fetchPage({ signal: controller.signal });
    return () => controller.abort();
  }, [filtersReady, fetchPage]);

  useEffect(() => {
    if (!filtersReady) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      const current = dataRef.current;
      const payload = await fetchPage({
        metaOnly: Boolean(current && current.items.length > PAGE_SIZE),
        silent: true,
      });
      if (stopped) return;

      const delay = !payload
        ? 10_000
        : !payload.fetchedAt || payload.fetching
          ? 4_000
          : 60_000;
      timer = setTimeout(tick, delay);
    };

    timer = setTimeout(tick, 20_000);

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [filtersReady, fetchPage]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !data?.nextCursor || !data.hasMore) return;
    if (aiResult) return;

    setLoadingMore(true);
    try {
      await fetchPage({ cursor: data.nextCursor, append: true });
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, data, fetchPage, aiResult]);

  const toggleSource = useCallback((source: SourceId) => {
    setSelectedSources((previous) => {
      const next = new Set(previous);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  }, []);

  const aiSearchEnabled = data?.aiSearchEnabled ?? true;
  // AI 可用时自动用 AI 搜索，不可用时自动降级为普通搜索。
  const searchMode: SearchMode = aiSearchEnabled ? 'ai' : 'keyword';

  /** 把当前标签同步到地址栏，支持刷新、分享与前进后退。 */
  const syncTagToUrl = useCallback(
    (tag: string | null, mode: 'push' | 'replace' = 'push') => {
      if (typeof window === 'undefined') return;

      const url = new URL(window.location.href);
      if (tag) url.searchParams.set('tag', tag);
      else url.searchParams.delete('tag');

      const next = `${url.pathname}${url.search}${url.hash}`;
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (next === current) return;

      if (mode === 'replace') {
        window.history.replaceState({ tag }, '', next);
      } else {
        window.history.pushState({ tag }, '', next);
      }
    },
    [],
  );

  const clearSearch = useCallback(() => {
    setSearchInput('');
    setAiQuery('');
    clearSearchResult();
    setActiveTag(null);
    syncTagToUrl(null, 'push');
  }, [clearSearchResult, syncTagToUrl]);

  const clearTag = useCallback(
    (options: { fromHistory?: boolean } = {}) => {
      setActiveTag(null);
      setAiQuery('');
      clearSearchResult();
      if (!options.fromHistory) syncTagToUrl(null, 'push');
    },
    [clearSearchResult, syncTagToUrl],
  );

  const clearFilters = useCallback(() => {
    clearSearch();
    setSelectedSources(new Set());
    setPreferencesOnly(false);
  }, [clearSearch]);

  // 后台词表变了以后，本地保存的偏好里可能留下已删除的词，
  // 这些词会让「猜你喜欢」一直筛不到内容，这里按当前词表自动清掉。
  useEffect(() => {
    if (availableTagOptions.length === 0 || preferenceTags.length === 0) return;

    const allowed = new Set(availableTagOptions.map((option) => option.tag));
    const kept = preferenceTags.filter((tag) => allowed.has(tag));
    if (kept.length === preferenceTags.length) return;

    setPreferenceTags(kept);
    try {
      localStorage.setItem(
        PREFERENCES_KEY,
        JSON.stringify({ tags: kept, chosenAt: new Date().toISOString() }),
      );
    } catch {
      // 浏览器禁用存储时只影响当前页面。
    }
  }, [availableTagOptions, preferenceTags]);

  /** 保存兴趣偏好；保存后自动切到「猜你喜欢」。 */
  const savePreferences = useCallback((tags: string[]) => {
    const unique = [...new Set(tags)].slice(0, MAX_PREFERENCES);

    try {
      localStorage.setItem(
        PREFERENCES_KEY,
        JSON.stringify({ tags: unique, chosenAt: new Date().toISOString() }),
      );
    } catch {
      // 浏览器禁用存储时仅当前页面生效。
    }

    hasStoredPreferencesRef.current = true;
    setPreferenceTags(unique);
    setPreferenceDialogOpen(false);
    setPreferencesOnly(unique.length > 0);
  }, []);

  /** 首次弹窗点「跳过」也写入空偏好，避免每次访问重复打扰。 */
  const cancelPreferences = useCallback(() => {
    if (!hasStoredPreferencesRef.current) {
      try {
        localStorage.setItem(
          PREFERENCES_KEY,
          JSON.stringify({ tags: [], chosenAt: new Date().toISOString() }),
        );
      } catch {
        // 忽略存储失败。
      }
      hasStoredPreferencesRef.current = true;
    }
    setPreferenceDialogOpen(false);
  }, []);

  const togglePreferences = useCallback(() => {
    if (preferenceTags.length === 0) {
      setPreferenceDialogOpen(true);
      return;
    }
    setPreferencesOnly((value) => !value);
  }, [preferenceTags.length]);

  const handleAiSearch = useCallback(
    async (
      tagOverride?: string,
      options: { fromHistory?: boolean } = {},
    ) => {
      const query = (tagOverride ?? searchInput).trim();
      if (!query) return;

      const next = await search(
        query,
        searchMode,
        tagOverride ? query : undefined,
      );
      if (!next) return;

      if (tagOverride) {
        setActiveTag(tagOverride);
        setAiQuery('');
        if (!options.fromHistory) syncTagToUrl(tagOverride, 'push');
      } else {
        setActiveTag(null);
        setAiQuery(query);
        if (!options.fromHistory) syncTagToUrl(null, 'push');
      }
    },
    [searchInput, searchMode, search, syncTagToUrl],
  );

  /** 首页搜索统一跳到 /search 的结果页，与独立搜索页保持同一套流程。 */
  const handleHomeSearch = useCallback(() => {
    const query = searchInput.trim();
    if (!query) return;

    try {
      sessionStorage.setItem(PENDING_SEARCH_KEY, query);
    } catch {
      // 浏览器禁用存储时退化为直接带参跳转。
      router.push(`/search?q=${encodeURIComponent(query)}`);
      return;
    }
    router.push('/search');
  }, [router, searchInput]);

  /** 标签点击：同标签已有结果时不重复请求。 */
  const handleTagClick = useCallback(
    (tag: string) => {
      if (aiSearching) return;
      if (activeTag === tag && aiResult) return;
      void handleAiSearch(tag);
    },
    [aiSearching, activeTag, aiResult, handleAiSearch],
  );

  // 用 ref 保存最新实现，供 popstate 与首屏 URL 还原使用，避免反复重绑。
  const handleAiSearchRef = useRef(handleAiSearch);
  const clearTagRef = useRef(clearTag);
  useEffect(() => {
    handleAiSearchRef.current = handleAiSearch;
    clearTagRef.current = clearTag;
  }, [handleAiSearch, clearTag]);

  useEffect(() => {
    const onPopState = () => {
      const tag =
        new URLSearchParams(window.location.search).get('tag')?.trim() ?? '';
      if (tag) {
        void handleAiSearchRef.current(tag, { fromHistory: true });
      } else {
        clearTagRef.current({ fromHistory: true });
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // 首次加载若地址栏带 ?tag=，直接还原标签筛选结果。
  const initialTagAppliedRef = useRef(false);
  useEffect(() => {
    if (initialTagAppliedRef.current) return;
    initialTagAppliedRef.current = true;

    const tag =
      new URLSearchParams(window.location.search).get('tag')?.trim() ?? '';
    if (tag) void handleAiSearchRef.current(tag, { fromHistory: true });
  }, []);

  const hasFilters =
    Boolean(aiQuery) ||
    Boolean(activeTag) ||
    selectedSources.size > 0 ||
    preferencesOnly;

  const aiOrder = useMemo(() => {
    if (!aiResult) return null;
    const order = new Map<number, number>();
    aiResult.ids.forEach((id, index) => order.set(id, index));
    return order;
  }, [aiResult]);

  const filteredItems = useMemo(() => {
    if (!data) return [];

    const now = Date.now();

    const items = data.items.filter((item) => {
      if (item.expiresAt && Date.parse(item.expiresAt) <= now) return false;
      if (selectedSources.size > 0 && !selectedSources.has(item.source)) {
        return false;
      }
      if (aiOrder && !aiOrder.has(item.id)) return false;
      return true;
    });

    if (aiOrder) {
      return items.sort(
        (a, b) => (aiOrder.get(a.id) ?? 0) - (aiOrder.get(b.id) ?? 0),
      );
    }

    return items.sort((a, b) => {
      const aTime = Date.parse(a.publishedAt ?? a.firstSeenAt) || 0;
      const bTime = Date.parse(b.publishedAt ?? b.firstSeenAt) || 0;
      if (aTime !== bTime) return bTime - aTime;
      return b.id - a.id;
    });
  }, [data, selectedSources, aiOrder]);

  const hasMore = Boolean(data?.hasMore) && !aiOrder;
  const visibleItems = filteredItems;

  // 触底自动加载下一页；同时保留手动按钮作为兜底。
  useEffect(() => {
    if (!hasMore) return;

    const node = loadMoreRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: '600px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore, data?.nextCursor]);

  const displayTotal = aiOrder ? filteredItems.length : data?.total ?? 0;
  const site = data?.site ?? initialSite;

  let content: ReactNode;

  if (!data) {
    if (loadError) {
      content = (
        <EmptyState
          icon={<WifiOff className="h-6 w-6" aria-hidden="true" />}
          title="无法加载数据"
          description={`请确认服务已启动并稍后重试。（${loadError}）`}
          action={
            <Button variant="outline" onClick={() => void fetchPage({})}>
              重试
            </Button>
          }
        />
      );
    } else {
      content = <SkeletonCards />;
    }
  } else if (filteredItems.length === 0) {
    if (activeTag) {
      content = (
        <EmptyState
          icon={<SearchX className="h-6 w-6" aria-hidden="true" />}
          title="该标签暂无在架优惠"
          description={`标签「${activeTag}」下暂时没有可展示的优惠，可以关闭标签筛选查看全部。`}
          action={<Button onClick={clearFilters}>查看全部优惠</Button>}
        />
      );
    } else if (aiQuery && aiResult) {
      content = (
        <EmptyState
          icon={<SearchX className="h-6 w-6" aria-hidden="true" />}
          title={
            aiResult?.mode === 'ai'
              ? 'AI 没有找到相关优惠'
              : '没有找到相关优惠'
          }
          description={
            aiResult.reason || '换一种说法再试试，或清空筛选查看全部优惠。'
          }
          action={
            <div className="flex flex-col items-center gap-3">
              {(aiResult.suggestedTags?.length ?? 0) > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {aiResult.suggestedTags?.map((item) => (
                    <Button
                      key={item.tag}
                      variant="secondary"
                      size="sm"
                      disabled={aiSearching}
                      onClick={() => void handleAiSearch(item.tag)}
                    >
                      {item.tag}
                      <span className="tabular-nums text-slate-600">
                        {item.count}
                      </span>
                    </Button>
                  ))}
                </div>
              )}
              <Button onClick={clearFilters}>查看全部优惠</Button>
            </div>
          }
        />
      );
    } else if (preferencesOnly) {
      content = (
        <EmptyState
          icon={<Sparkles className="h-6 w-6" aria-hidden="true" />}
          title="所选品类暂时没有在架优惠"
          description={`你关注的「${preferenceTags.join('、')}」暂时没有可展示内容，可以调整偏好或查看全部优惠。`}
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button
                variant="outline"
                onClick={() => setPreferenceDialogOpen(true)}
              >
                调整偏好
              </Button>
              <Button onClick={clearFilters}>查看全部优惠</Button>
            </div>
          }
        />
      );
    } else if (data.items.length === 0) {
      if (!data.fetchedAt && data.fetching) {
        content = (
          <EmptyState
            icon={
              <LoaderCircle className="h-6 w-6 animate-spin" aria-hidden="true" />
            }
            title="正在抓取首批优惠"
            description="服务已启动，正在从各来源并行抓取。完成后内容会自动出现，无需刷新页面。"
          />
        );
      } else if (!data.fetchedAt) {
        content = (
          <EmptyState
            icon={<Inbox className="h-6 w-6" aria-hidden="true" />}
            title="尚未完成首轮抓取"
            description="请等待定时任务自动执行，或让管理员在后台手动触发抓取。"
          />
        );
      } else {
        content = (
          <EmptyState
            icon={<Inbox className="h-6 w-6" aria-hidden="true" />}
            title="当前暂无在架优惠"
            description="各来源暂未返回符合条件的条目。下一轮抓取会自动更新。"
          />
        );
      }
    } else if (hasFilters) {
      content = (
        <EmptyState
          icon={<SearchX className="h-6 w-6" aria-hidden="true" />}
          title="没有符合条件的优惠"
          description="试试减少筛选条件，或换一个搜索关键词。"
          action={<Button onClick={clearFilters}>清空筛选</Button>}
        />
      );
    } else {
      content = (
        <EmptyState
          icon={<Inbox className="h-6 w-6" aria-hidden="true" />}
          title="暂无在架优惠"
          description="下一轮抓取会自动更新。"
        />
      );
    }
  } else {
    content = (
      <div>
        <DealMasonry
          items={visibleItems}
          highlight={aiQuery || undefined}
          onTagClick={handleTagClick}
        />

        {hasMore ? (
          <div
            ref={loadMoreRef}
            className="mt-5 flex flex-col items-center gap-2"
          >
            <Button
              variant="outline"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore
                ? '加载中…'
                : `加载更多（还有 ${Math.max(
                    0,
                    displayTotal - visibleItems.length,
                  )} 条）`}
            </Button>
            <p className="tabular-nums text-caption text-slate-500">
              已加载 {visibleItems.length} / {displayTotal} 条
            </p>
          </div>
        ) : (
          visibleItems.length > PAGE_SIZE && (
            <p className="mt-5 text-center text-caption tabular-nums text-slate-500">
              已显示全部 {visibleItems.length} 条
            </p>
          )
        )}
      </div>
    );
  }

  const accountHref = currentUserEmail ? '/account' : '/login';
  const sortHint = activeTag
    ? '按标签筛选'
    : aiQuery
      ? aiResult?.mode === 'ai'
        ? '按 AI 相关度排序'
        : '按关键词匹配排序'
      : '按发布时间从新到旧';

  return (
    <>
      {/* 功能层：玻璃顶栏。用负 top 粘住，大标题随滚动自然滑出。 */}
      <header ref={headerRef} className="sticky top-0 z-40">
        <div className="glass scroll-edge">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
            <div ref={largeTitleRef} className="pb-3 pt-2 sm:pb-4 sm:pt-4">
              <p className="truncate text-caption font-semibold text-gold">
                {site.label}
              </p>
              <div className="mt-0.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="large-title text-ink">{site.title}</h1>
                  {site.tagline && (
                    <p className="mt-1.5 text-body text-slate-500">
                      {site.tagline}
                    </p>
                  )}
                </div>
                {/* 移动端账号入口：与大标题同行右侧，和桌面端动作位保持同一套语汇 */}
                <a
                  href={accountHref}
                  aria-label={currentUserEmail ? '我的账号' : '登录'}
                  className="mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-ink transition-colors hover:bg-slate-200 md:hidden"
                >
                  <UserRound className="h-5 w-5" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="flex h-14 items-center gap-3">
              {/*
                紧凑栏二选一：折叠态是标题，展开态是状态条。
                用条件渲染（而非 aria-hidden + opacity 交叉淡入）切换，
                保证任一时刻只有一个节点表达「当前栏内容」，
                不会再出现「视觉上看得见、可访问树里没有」或反之的节点。
              */}
              {collapsed && (
                <p className="min-w-0 flex-1 truncate text-title font-semibold text-ink">
                  {site.title}
                </p>
              )}
              {/*
                状态条常驻挂载，并且放在叠层容器（原 grid 叠层）之外：
                stats-bar.tsx 里的 aria-live="polite" 与 role="status" 因此永不卸载，
                折叠态只做视觉隐藏（sr-only），任何视觉状态下 live region 都在。
              */}
              <div className={cn('min-w-0 flex-1', collapsed && 'sr-only')}>
                <StatsBar
                  fetchedAt={data?.fetchedAt ?? null}
                  fetching={data?.fetching ?? false}
                  stats={data?.stats ?? EMPTY_STATS}
                />
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-2">
                <a
                  href={accountHref}
                  className="hidden h-11 items-center gap-1.5 rounded-full bg-slate-100 px-3.5 text-sm font-medium text-ink transition-colors hover:bg-slate-200 md:inline-flex"
                >
                  <UserRound className="h-4 w-4" aria-hidden="true" />
                  <span>{currentUserEmail ? '我的账号' : '登录'}</span>
                </a>
              </div>
            </div>

            <div className="pb-3">
              <SearchField
                inputRef={searchInputRef}
                value={searchInput}
                onChange={setSearchInput}
                onSubmit={handleHomeSearch}
                onClear={clearSearch}
                mode={searchMode}
                placeholder={
                  searchMode === 'ai'
                    ? `AI 搜索：${placeholderTag || '免费云服务器、视频会员、游戏…'}`
                    : '搜索标题、摘要或来源…'
                }
              />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pb-16 md:pt-5">
        <AnnouncementBanner
          announcement={data?.announcement ?? EMPTY_ANNOUNCEMENT}
        />
        <FilterBar
          sources={data?.sources ?? []}
          totalActive={data?.stats.activeCount ?? 0}
          selectedSources={selectedSources}
          onToggleSource={toggleSource}
          onClearSources={() => setSelectedSources(new Set())}
          preferencesOnly={preferencesOnly}
          onTogglePreferences={togglePreferences}
          onEditPreferences={() => setPreferenceDialogOpen(true)}
          hasFilters={hasFilters}
          onClearFilters={clearFilters}
        />

        {loadError && data && (
          <p
            role="status"
            className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-caption leading-relaxed text-danger"
          >
            数据刷新失败，正在自动重试（{loadError}）
          </p>
        )}

        {searchError && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-caption leading-relaxed text-danger"
          >
            {searchError}
          </p>
        )}

        <div className="mt-5 flex items-center justify-between gap-3">
          <p className="text-sm text-slate-500" aria-live="polite">
            共{' '}
            <span className="font-semibold tabular-nums text-ink">
              {displayTotal}
            </span>{' '}
            条
            <span aria-hidden="true" className="mx-1.5 text-slate-300">
              ·
            </span>
            <a
              href="https://github.com/Qianxia666/Daily-Deals"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 align-[-2px] text-slate-500 transition-colors hover:text-ink"
              aria-label="在 GitHub 查看源码：github.com/Qianxia666/Daily-Deals"
            >
              <GithubMark className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">github.com/Qianxia666/Daily-Deals</span>
              <span className="sm:hidden">GitHub</span>
            </a>
            {aiQuery && (
              <span className="text-violet-800">
                {' '}
                · {aiResult?.mode === 'ai' ? 'AI 搜索' : '普通搜索'}「{aiQuery}」
              </span>
            )}
            {activeTag && (
              <span className="text-sky-800"> · 标签「{activeTag}」</span>
            )}
            {preferencesOnly && (
              <>
                <span className="text-violet-800"> · 猜你喜欢</span>
                <span aria-hidden="true" className="mx-1.5 text-slate-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => setPreferenceDialogOpen(true)}
                  className="font-semibold text-violet-800 underline-offset-2 hover:underline"
                >
                  调整推荐
                </button>
              </>
            )}
            {hasFilters && !aiQuery && !activeTag && !preferencesOnly && (
              <span> · 已筛选</span>
            )}
          </p>
          <span className="hidden text-caption text-slate-500 sm:inline">
            {sortHint}
          </span>
        </div>

        {activeTag && (
          <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-sky-50 px-3.5 py-2.5 text-caption leading-relaxed text-sky-800">
            <Tag className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              标签：<span className="font-semibold">{activeTag}</span> ·{' '}
              {displayTotal} 条
              {aiResult?.truncated && <span>（仅显示前 100 条）</span>}
            </p>
            <button
              type="button"
              onClick={() => clearTag()}
              className="shrink-0 rounded-full px-2 font-semibold text-sky-800 hover:underline"
            >
              关闭
            </button>
          </div>
        )}

        {aiQuery && aiResult && (
          <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-violet-50 px-3.5 py-2.5 text-caption leading-relaxed text-violet-800">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <span className="font-semibold">
                {aiResult.mode === 'ai' ? 'AI 筛选' : '关键词匹配'}
                {aiResult.windowDays ? `（近 ${aiResult.windowDays} 天）` : ''}
              </span>
              {aiResult.reason ? `：${aiResult.reason}` : '：已完成筛选'}
            </p>
            <button
              type="button"
              onClick={clearSearch}
              className="shrink-0 rounded-full px-2 font-semibold text-violet-800 hover:underline"
            >
              清除
            </button>
          </div>
        )}

        <div className="mt-4">{content}</div>
      </main>

      <PreferenceDialog
        open={preferenceDialogOpen}
        options={availableTagOptions}
        // 后台词表删掉的词不该继续占着偏好位：只保留仍在词表里的。
        initialTags={preferenceTags.filter((tag) =>
          availableTagOptions.some((option) => option.tag === tag),
        )}
        onSave={savePreferences}
        onCancel={cancelPreferences}
      />
    </>
  );
}


function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="card px-6 py-14 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 [&>svg]:h-6 [&>svg]:w-6">
        {icon}
      </div>
      <p className="mt-5 text-title font-semibold text-ink">{title}</p>
      <p className="mx-auto mt-1.5 max-w-sm text-body leading-relaxed text-slate-500">
        {description}
      </p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

/** 首屏数据未到时用骨架占位：结构与真实卡片一致，不另做全屏启动画面。 */
function SkeletonCards() {
  return (
    <div aria-hidden="true" className="flex items-start gap-4">
      {[0, 1].map((column) => (
        <div
          key={column}
          className={column === 1 ? 'hidden min-w-0 flex-1 flex-col gap-4 md:flex' : 'flex min-w-0 flex-1 flex-col gap-4'}
        >
          {[0, 1, 2].map((index) => (
            <div key={index} className="card p-4 sm:p-5">
              <div className="h-3.5 w-28 animate-pulse rounded-full bg-slate-100" />
              <div className="mt-3.5 h-4 w-11/12 animate-pulse rounded-full bg-slate-100" />
              <div className="mt-2 h-4 w-3/4 animate-pulse rounded-full bg-slate-100" />
              <div className="mt-3.5 h-24 animate-pulse rounded-xl bg-slate-50" />
              <div className="mt-3.5 flex gap-2">
                <div className="h-8 w-16 animate-pulse rounded-full bg-slate-100" />
                <div className="h-8 w-12 animate-pulse rounded-full bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
