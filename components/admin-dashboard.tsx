'use client';

import Link from 'next/link';

import {
  LoaderCircle,
  LogOut,
  Megaphone,
  RefreshCw,
  Save,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNotice } from '@/hooks/use-notice';
import { formatUpdatedAt } from '@/lib/format';
import type {
  AdminData,
  AdminSource,
  RuntimeSettingView,
  SourceKind,
  SourceState,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { AdminInviteCodes } from './admin-invite-codes';
import { AdminUserManager } from './admin-user-manager';
import { SearchIndexPanel } from './admin/sections/SearchIndexPanel';
import { RuntimePanel } from './admin/sections/RuntimePanel';
import { TagCandidatesPanel } from './admin/sections/TagCandidatesPanel';
import { TagsPanel } from './admin/sections/TagsPanel';
import {
  SourcesPanel,
  STATE_LABELS,
  mergeServerSources,
  type AiImportJob,
  type NewSourceDraft,
  type SourceKindFilter,
  type SourceStatusFilter,
} from './admin/sections/SourcesPanel';
import { Button } from './ui/button';
import { CollapsibleSection } from './ui/collapsible-section';
import { Switch } from './ui/switch';

const CANDIDATE_PAGE_SIZE = 50;
const BULK_TAG_CHUNK_SIZE = 100;

function buildRuntimeValues(
  fields: RuntimeSettingView[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) values[field.key] = field.value;
  return values;
}

/**
 * Q-10：统一解析响应体。body 为空、不是 JSON、或读到一半断开时回落 null，
 * 由调用方抛带业务语义的错误并提示用户。
 * 原先是裸 `(await response.json()) as AdminData`：类型层通过、运行时没人兜底，
 * 服务端返回空 body / HTML 错误页时前端只会炸出 SyntaxError。
 */
async function readJson<T>(response: Response): Promise<T | null> {
  return (await response.json().catch(() => null)) as T | null;
}

/**
 * Q-26：来源类型全集，与 lib/types.ts 的 SourceKind 同源。
 * `satisfies readonly SourceKind[]` 让 tsc 兜住拼写错误与失效成员，
 * 但只存枚举值、不存文案，避免再抄一份带 label 的表（Q-13 的教训）。
 */
const SOURCE_KINDS = [
  'rss',
  'epic',
  'linuxdo',
  'xianbao',
  'sina_weibo',
  'ai_html',
] as const satisfies readonly SourceKind[];

const SOURCE_KIND_SET: ReadonlySet<string> = new Set(SOURCE_KINDS);

/** Q-26：把任意输入收窄成 SourceKind，用来替掉 state 初值上的 `as SourceKind` 裸断言。 */
function isSourceKind(value: unknown): value is SourceKind {
  return typeof value === 'string' && SOURCE_KIND_SET.has(value);
}

/**
 * Q-01：数据未就绪时的分区骨架。
 * 整页只剩一个 spinner 时，用户既不知道在等哪块、也没法用其余区块；
 * 这里只给数据面板占位，页面骨架（header / 用户管理 / 邀请码）照常可用。
 */
function PanelSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="space-y-3"
    >
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].slice(0, rows).map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="animate-pulse rounded-2xl border border-line bg-white p-4"
        >
          <div className="h-4 w-32 rounded bg-slate-100" />
          <div className="mt-3 h-3 w-full rounded bg-slate-100" />
          <div className="mt-2 h-3 w-2/3 rounded bg-slate-100" />
        </div>
      ))}
    </div>
  );
}

export function AdminDashboard() {
  const [data, setData] = useState<AdminData | null>(null);
  const [sources, setSources] = useState<AdminSource[]>([]);
  /**
   * Q-28：已被用户就地编辑、但还没随「保存全部设置」落库的来源 id。
   * 轮询/重新加载时按 id 保留草稿字段，避免服务端快照整体覆盖。
   */
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const [announcementEnabled, setAnnouncementEnabled] = useState(false);
  const [announcementText, setAnnouncementText] = useState('');
  const [runtimeValues, setRuntimeValues] = useState<Record<string, string>>(
    {},
  );
  // Q-26：初值直接声明成 NewSourceDraft，用类型而不是 `'rss' as SourceKind` 裸断言收窄。
  const [newSource, setNewSource] = useState<NewSourceDraft>({
    name: '',
    id: '',
    url: '',
    kind: 'rss',
    refreshMinutes: '',
  });
  const [aiText, setAiText] = useState('');
  const [aiJob, setAiJob] = useState<AiImportJob | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiName, setAiName] = useState('');
  const [aiRefresh, setAiRefresh] = useState('');
  const [resinBusy, setResinBusy] = useState(false);
  const [resinResult, setResinResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);
  const [adding, setAdding] = useState(false);
  const [rebuildingIndex, setRebuildingIndex] = useState(false);
  const [backfillingTags, setBackfillingTags] = useState(false);
  const [tagActionBusy, setTagActionBusy] = useState<string | null>(null);
  const [selectedCandidates, setSelectedCandidates] = useState<Set<string>>(
    new Set(),
  );
  const [candidatePage, setCandidatePage] = useState(1);
  const [notifyBusy, setNotifyBusy] = useState<string | null>(null);
  const [notifyResult, setNotifyResult] = useState<{
    kind: string;
    ok: boolean;
    text: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { notice, setNotice } = useNotice();
  const [saveState, setSaveState] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceStatusFilter, setSourceStatusFilter] =
    useState<SourceStatusFilter>('all');
  const [sourceKindFilter, setSourceKindFilter] =
    useState<SourceKindFilter>('all');
  const [expandedSources, setExpandedSources] = useState<Set<string>>(
    new Set(),
  );
  const [selectedSources, setSelectedSources] = useState<Set<string>>(
    new Set(),
  );
  const [batchBusy, setBatchBusy] = useState(false);

  const applyPayload = useCallback((payload: AdminData) => {
    setData(payload);
    /**
     * Q-28：不再 `setSources(payload.sources)` 整体覆盖。
     * 成员与顺序、抓取结果字段以服务端为准；dirtyIds 命中的来源保留本地未保存草稿。
     * 先把 ref 快照成局部常量：setSources 的 updater 由 React 延后执行，
     * 那时再读 ref 可能已被 save() 清空，会把刚落库的草稿误判成「不脏」。
     */
    const dirty = new Set(dirtyIdsRef.current);
    setSources((current) =>
      mergeServerSources(payload.sources, current, dirty),
    );
    setAnnouncementEnabled(payload.announcement.enabled);
    setAnnouncementText(payload.announcement.text);
    setRuntimeValues(buildRuntimeValues(payload.runtimeSettings));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);

    try {
      const response = await fetch('/api/admin/data', {
        cache: 'no-store',
      });

      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const payload = await readJson<AdminData>(response);
      if (!payload) throw new Error('服务端未返回有效数据，请稍后重试');
      applyPayload(payload);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  // AI 添加来源：任务跑着的时候每秒拉一次进度，结束后自动停。
  // 依赖只收敛到 id/status：轮询回来的新 job 对象不再重建定时器，
  // 既避免每 1.2s 重置计时，也避免慢请求叠成并发轮询。
  const aiJobId = aiJob?.id ?? null;
  const aiJobStatus = aiJob?.status ?? null;
  useEffect(() => {
    if (!aiJobId || aiJobStatus !== 'running') return;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`/api/admin/sources/ai/${aiJobId}`, {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const payload = await readJson<{ job: AiImportJob }>(response);
        if (!payload) return;
        setAiJob(payload.job);
        if (payload.job.status === 'done' && payload.job.result) {
          setAiName(payload.job.result.name);
          setAiRefresh(
            payload.job.result.refreshMinutes
              ? String(payload.job.result.refreshMinutes)
              : '',
          );
        }
      } catch {
        // 网络抖动时下一轮继续。
      } finally {
        inFlight = false;
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [aiJobId, aiJobStatus]);

  const runtimeGroups = useMemo(() => {
    const groups = new Map<string, RuntimeSettingView[]>();
    for (const field of data?.runtimeSettings ?? []) {
      const list = groups.get(field.group) ?? [];
      list.push(field);
      groups.set(field.group, list);
    }
    return [...groups.entries()];
  }, [data]);

  const sourceStats = useMemo(
    () => ({
      ok: sources.filter(
        (source) => source.state === 'active' && source.ok === true,
      ).length,
      error: sources.filter(
        (source) => source.state === 'active' && source.ok === false,
      ).length,
      paused: sources.filter((source) => source.state === 'paused').length,
      removed: sources.filter((source) => source.state === 'removed').length,
    }),
    [sources],
  );

  const proxyStats = useMemo(
    () => ({
      on: sources.filter((source) => source.proxy === 'on').length,
      off: sources.filter((source) => source.proxy === 'off').length,
      inherit: sources.filter((source) => source.proxy === 'inherit').length,
    }),
    [sources],
  );

  const sourceKindOptions = useMemo(() => {
    const kinds = new Set<SourceKind>();
    for (const source of sources) kinds.add(source.kind);
    return [...kinds];
  }, [sources]);

  const visibleSources = useMemo(() => {
    const keyword = sourceQuery.trim().toLowerCase();
    return sources.filter((source) => {
      if (
        sourceStatusFilter === 'ok' &&
        (source.state !== 'active' || source.ok !== true)
      ) {
        return false;
      }
      if (
        sourceStatusFilter === 'error' &&
        (source.state !== 'active' || source.ok !== false)
      ) {
        return false;
      }
      if (
        sourceStatusFilter === 'paused' &&
        source.state !== 'paused'
      ) {
        return false;
      }
      if (
        sourceStatusFilter === 'removed' &&
        source.state !== 'removed'
      ) {
        return false;
      }
      if (sourceKindFilter !== 'all' && source.kind !== sourceKindFilter) {
        return false;
      }
      if (!keyword) return true;
      return (
        source.name.toLowerCase().includes(keyword) ||
        source.id.toLowerCase().includes(keyword) ||
        source.url.toLowerCase().includes(keyword)
      );
    });
  }, [sources, sourceQuery, sourceStatusFilter, sourceKindFilter]);

  const toggleExpanded = (id: string) => {
    setExpandedSources((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelected = (id: string) => {
    setSelectedSources((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedSources((previous) => {
      const next = new Set(previous);
      const allSelected = visibleSources.every((source) =>
        next.has(source.id),
      );
      for (const source of visibleSources) {
        if (allSelected) next.delete(source.id);
        else next.add(source.id);
      }
      return next;
    });
  };

  const batchSetState = (state: SourceState) => {
    if (selectedSources.size === 0) return;
    const count = selectedSources.size;
    // Q-28：批量改 state 也是在「保存全部设置」时才落库的草稿字段，逐条记脏，
    // 否则轮询拿回的服务端快照会把用户刚标记的状态悄悄改回去。
    for (const id of selectedSources) dirtyIdsRef.current.add(id);
    setSources((previous) =>
      previous.map((source) =>
        selectedSources.has(source.id) ? { ...source, state } : source,
      ),
    );
    setSelectedSources(new Set());
    setNotice(
      `已标记 ${count} 个来源为${STATE_LABELS[state]}，点击「保存全部设置」生效`,
    4000,
    );
  };

  const batchRestore = async () => {
    if (selectedSources.size === 0 || batchBusy) return;
    const targets = sources.filter(
      (source) =>
        selectedSources.has(source.id) && source.state === 'removed',
    );
    if (targets.length === 0) {
      setNotice('选中的来源中没有已移除项', 3000);
      return;
    }

    setBatchBusy(true);
    setError(null);
    setNotice(null);

    try {
      let payload: AdminData | null = null;
      let failed = 0;
      for (const source of targets) {
        const response = await fetch('/api/admin/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'restore', id: source.id }),
        });
        if (!response.ok) {
          failed += 1;
          continue;
        }
        payload = await readJson<AdminData>(response);
      }

      if (payload) applyPayload(payload);
      else await load();

      setSelectedSources(new Set());
      if (failed > 0) {
        setError(`有 ${failed} 个来源恢复失败，请刷新后重试`);
      } else {
        setNotice(`已恢复 ${targets.length} 个来源，等待下一轮抓取`, 3000);
      }
    } catch (restoreError) {
      setError(
        restoreError instanceof Error ? restoreError.message : '批量恢复失败',
      );
    } finally {
      setBatchBusy(false);
    }
  };

  const batchDelete = async () => {
    if (selectedSources.size === 0 || batchBusy) return;
    const targets = sources.filter((source) =>
      selectedSources.has(source.id),
    );
    if (
      !window.confirm(
        `确定移除选中的 ${targets.length} 个来源？已入库条目会被清空；来源定义会保留，可随时在「已移除」里恢复。`,
      )
    ) {
      return;
    }

    setBatchBusy(true);
    setError(null);
    setNotice(null);

    try {
      let payload: AdminData | null = null;
      let failed = 0;
      for (const source of targets) {
        const response = await fetch('/api/admin/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete', id: source.id }),
        });
        if (!response.ok) {
          failed += 1;
          continue;
        }
        payload = await readJson<AdminData>(response);
      }

      if (payload) applyPayload(payload);
      else await load();

      setSelectedSources(new Set());
      setExpandedSources(new Set());
      if (failed > 0) {
        setError(`有 ${failed} 个来源删除失败，请刷新后重试`);
      } else {
        setNotice(`已删除 ${targets.length} 个来源`, 3000);
      }
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : '批量删除失败',
      );
    } finally {
      setBatchBusy(false);
    }
  };

  const pendingTagCandidates = useMemo(
    () =>
      (data?.tagCandidates ?? []).filter(
        (item) => item.status === 'pending',
      ),
    [data],
  );

  const candidateTotalPages = Math.max(
    1,
    Math.ceil(pendingTagCandidates.length / CANDIDATE_PAGE_SIZE),
  );
  const currentCandidatePage = Math.min(candidatePage, candidateTotalPages);
  const pagedCandidates = useMemo(
    () =>
      pendingTagCandidates.slice(
        (currentCandidatePage - 1) * CANDIDATE_PAGE_SIZE,
        currentCandidatePage * CANDIDATE_PAGE_SIZE,
      ),
    [pendingTagCandidates, currentCandidatePage],
  );
  const allPageCandidatesSelected =
    pagedCandidates.length > 0 &&
    pagedCandidates.every((item) => selectedCandidates.has(item.tag));

  const toggleCandidate = (tag: string) => {
    setSelectedCandidates((previous) => {
      const next = new Set(previous);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const togglePageCandidates = () => {
    setSelectedCandidates((previous) => {
      const next = new Set(previous);
      if (pagedCandidates.every((item) => next.has(item.tag))) {
        for (const item of pagedCandidates) next.delete(item.tag);
      } else {
        for (const item of pagedCandidates) next.add(item.tag);
      }
      return next;
    });
  };

  const promoteSelectedCandidates = async () => {
    if (tagActionBusy || selectedCandidates.size === 0) return;

    const tags = [...selectedCandidates];
    const chunkSize = BULK_TAG_CHUNK_SIZE;
    setTagActionBusy('__bulk__');
    setError(null);
    setNotice(`正在转正 0 / ${tags.length}`);

    try {
      for (let index = 0; index < tags.length; index += chunkSize) {
        const chunk = tags.slice(index, index + chunkSize);
        const response = await fetch('/api/admin/tag-candidates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'promote', tags: chunk }),
        });

        if (response.status === 401) {
          window.location.reload();
          return;
        }

        const payload = await readJson<{
          tagCandidates?: AdminData['tagCandidates'];
          tags?: AdminData['tags'];
          error?: string;
        }>(response);

        if (!response.ok) {
          throw new Error(payload?.error ?? `HTTP ${response.status}`);
        }

        setData((previous) =>
          previous
            ? {
                ...previous,
                tagCandidates:
                  payload?.tagCandidates ?? previous.tagCandidates,
                tags: payload?.tags ?? previous.tags,
              }
            : previous,
        );
        setNotice(
          `正在转正 ${Math.min(index + chunk.length, tags.length)} / ${tags.length}`,
        );
      }

      setSelectedCandidates(new Set());
      setNotice(`已转正 ${tags.length} 个标签`, 3000);
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : '批量转正失败',
      );
    } finally {
      setTagActionBusy(null);
    }
  };

  const blockSelectedCandidates = async () => {
    if (tagActionBusy || selectedCandidates.size === 0) return;

    const tags = [...selectedCandidates];
    const chunkSize = BULK_TAG_CHUNK_SIZE;
    setTagActionBusy('__bulk_block__');
    setError(null);
    setNotice(`正在屏蔽 0 / ${tags.length}`);

    try {
      for (let index = 0; index < tags.length; index += chunkSize) {
        const chunk = tags.slice(index, index + chunkSize);
        const response = await fetch('/api/admin/tag-candidates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'block', tags: chunk }),
        });

        if (response.status === 401) {
          window.location.reload();
          return;
        }

        const payload = await readJson<{
          tagCandidates?: AdminData['tagCandidates'];
          tags?: AdminData['tags'];
          error?: string;
        }>(response);

        if (!response.ok) {
          throw new Error(payload?.error ?? `HTTP ${response.status}`);
        }

        setData((previous) =>
          previous
            ? {
                ...previous,
                tagCandidates:
                  payload?.tagCandidates ?? previous.tagCandidates,
                tags: payload?.tags ?? previous.tags,
              }
            : previous,
        );
        setNotice(
          `正在屏蔽 ${Math.min(index + chunk.length, tags.length)} / ${tags.length}`,
        );
      }

      setSelectedCandidates(new Set());
      setNotice(`已屏蔽 ${tags.length} 个标签`, 3000);
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : '批量屏蔽失败',
      );
    } finally {
      setTagActionBusy(null);
    }
  };

  const move = (index: number, delta: number) => {
    /**
     * Q-12：index 是渲染那一刻的下标，而 updater 真正执行时 sources 可能已被轮询、
     * 删除或重排改过，直接按 index 交换会挪错行。
     * 先用渲染快照取到用户实际点的那一条的 id，再在当前数组里按 id 重新定位。
     */
    const movingId = sources[index]?.id;
    if (!movingId) return;
    setSources((previous) => {
      const currentIndex = previous.findIndex(
        (source) => source.id === movingId,
      );
      if (currentIndex < 0) return previous;
      const target = currentIndex + delta;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[currentIndex], next[target]] = [next[target], next[currentIndex]];
      return next;
    });
  };

  const patchSource = (id: string, patch: Partial<AdminSource>) => {
    // Q-28：就地编辑属于未保存草稿，记入 dirtyIds，避免被轮询/刷新冲掉。
    dirtyIdsRef.current.add(id);
    setSources((previous) =>
      previous.map((source) =>
        source.id === id ? { ...source, ...patch } : source,
      ),
    );
  };

  const startAiImport = async () => {
    if (aiBusy) return;
    const text = aiText.trim();
    if (text.length < 4) {
      setError('先用一句话描述要添加的网站，例如「添加什么值得买 https://post.smzdm.com/ 每 60 分钟」');
      return;
    }

    setAiBusy(true);
    setError(null);
    setNotice(null);
    setAiJob(null);

    try {
      const response = await fetch('/api/admin/sources/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const payload = await readJson<{
        job?: AiImportJob;
        error?: string;
      }>(response);
      if (!response.ok || !payload?.job) {
        throw new Error(payload?.error ?? `分析失败（HTTP ${response.status}）`);
      }
      setAiJob(payload.job);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : '分析失败');
    } finally {
      setAiBusy(false);
    }
  };

  const cancelAiImport = async () => {
    if (!aiJob || aiJob.status !== 'running') return;
    setError(null);
    try {
      const response = await fetch(`/api/admin/sources/ai/${aiJob.id}`, {
        method: 'DELETE',
      });

      if (response.status === 401) {
        window.location.reload();
        return;
      }

      const payload = await readJson<{
        cancelled?: boolean;
        job?: AiImportJob | null;
        error?: string;
      }>(response);

      if (!response.ok) {
        throw new Error(payload?.error ?? `取消失败（HTTP ${response.status}）`);
      }

      // 取消成功后把任务换成服务端返回的状态：轮询发现 status !== 'running' 会自动停
      if (payload?.job) setAiJob(payload.job);
      else if (payload) setAiJob(null); // 服务端已无该任务，清空避免轮询空转
      setNotice(payload?.cancelled ? '已取消本次 AI 添加' : '任务已结束', 3000);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : '取消失败');
    }
  };

  const confirmAiImport = async () => {
    if (!aiJob || aiJob.status !== 'done' || aiBusy) return;
    setAiBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/sources/ai/${aiJob.id}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: aiName.trim() || undefined,
          refreshMinutes: aiRefresh.trim(),
        }),
      });
      const payload = await readJson<AdminData & { error?: string }>(response);
      if (!response.ok) {
        throw new Error(payload?.error ?? `添加失败（HTTP ${response.status}）`);
      }
      if (payload) applyPayload(payload);
      setNotice('来源已添加，下一步会自动抓取', 4000);
      setAiJob(null);
      setAiText('');
      setAiName('');
      setAiRefresh('');
    } catch (confirmError) {
      setError(
        confirmError instanceof Error ? confirmError.message : '添加失败',
      );
    } finally {
      setAiBusy(false);
    }
  };

  const testResin = async () => {
    if (resinBusy) return;
    setResinBusy(true);
    setResinResult(null);
    try {
      const response = await fetch('/api/admin/proxy/test', { method: 'POST' });
      const payload = await readJson<{
        ok?: boolean;
        exitIp?: string;
        latencyMs?: number;
        error?: string;
        target?: string;
      }>(response);
      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }
      if (payload?.ok) {
        setResinResult(
          `连通正常 · 出口 IP ${payload.exitIp ?? '未知'} · ${payload.latencyMs ?? 0}ms（${payload.target ?? ''}）`,
        );
      } else {
        setResinResult(`连接失败：${payload?.error ?? '未知错误'}`);
      }
    } catch (probeError) {
      setResinResult(
        probeError instanceof Error ? probeError.message : '测试失败',
      );
    } finally {
      setResinBusy(false);
    }
  };

  const save = async () => {
    if (saving) return;

    setSaving(true);
    setError(null);
    setNotice(null);
    setSaveState(null);

    try {
      const response = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          announcement: {
            enabled: announcementEnabled,
            text: announcementText,
          },
          sources: sources.map((source) => ({
            id: source.id,
            state: source.state,
            refreshMinutes: source.refreshMinutes,
            name: source.name,
            url: source.url,
            kind: source.kind,
            proxy: source.proxy,
          })),
          runtimeEnv: runtimeValues,
        }),
      });

      if (!response.ok) {
        const payload = await readJson<{ error?: string }>(response);
        throw new Error(payload?.error ?? `保存失败（HTTP ${response.status}）`);
      }

      const payload = await readJson<AdminData>(response);
      // 保存已成功：草稿随之落库，先清脏标记，再应用服务端快照（此时不应再保留本地草稿）。
      dirtyIdsRef.current.clear();
      if (payload) applyPayload(payload);
      else await load();
      setNotice('设置已保存，运行时配置已立即生效', 3000);
      setSaveState({
        type: 'ok',
        // 与站内其它时间一致按东八区显示，不再跟随浏览器时区。
        text: `已保存，配置立即生效（${formatUpdatedAt(new Date().toISOString())}）`,
      });
    } catch (saveError) {
      const message =
        saveError instanceof Error ? saveError.message : '保存失败';
      setError(message);
      setSaveState({ type: 'error', text: message });
    } finally {
      setSaving(false);
    }
  };

  const saveAnnouncement = async () => {
    if (savingAnnouncement) return;

    setSavingAnnouncement(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          announcement: {
            enabled: announcementEnabled,
            text: announcementText,
          },
        }),
      });

      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (!response.ok) {
        const payload = await readJson<{ error?: string }>(response);
        throw new Error(payload?.error ?? `保存失败（HTTP ${response.status}）`);
      }

      const payload = await readJson<AdminData>(response);
      if (payload) {
        setData((previous) =>
          previous
            ? { ...previous, announcement: payload.announcement }
            : previous,
        );
      }
      setNotice('公告已保存', 3000);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存失败');
    } finally {
      setSavingAnnouncement(false);
    }
  };

  const addSource = async () => {
    if (adding) return;

    const name = newSource.name.trim();
    const url = newSource.url.trim();
    if (!name || !url) {
      setError('请填写来源名称和链接');
      return;
    }

    setAdding(true);
    setError(null);
    setNotice(null);

    // Q-26：kind 可能来自表单/AI 回填的任意字符串，收窄后再发给服务端，不再裸断言。
    const kind: SourceKind = isSourceKind(newSource.kind)
      ? newSource.kind
      : 'rss';

    try {
      const response = await fetch('/api/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name,
          id: newSource.id.trim(),
          url,
          kind,
          refreshMinutes: newSource.refreshMinutes.trim(),
        }),
      });

      if (!response.ok) {
        const payload = await readJson<{ error?: string }>(response);
        throw new Error(payload?.error ?? `添加失败（HTTP ${response.status}）`);
      }

      const payload = await readJson<AdminData>(response);
      if (payload) applyPayload(payload);
      else await load();
      setNewSource({
        name: '',
        id: '',
        url: '',
        kind: 'rss',
        refreshMinutes: '',
      });
      setNotice('来源已添加，将按刷新间隔自动抓取', 3000);
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : '添加失败');
    } finally {
      setAdding(false);
    }
  };

  const removeSource = async (source: AdminSource) => {
    if (
      !window.confirm(
        `确定移除来源「${source.name}」？已入库条目会被清空；来源定义会保留，可随时在「已移除」里恢复。`,
      )
    ) {
      return;
    }

    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: source.id }),
      });

      if (!response.ok) {
        const payload = await readJson<{ error?: string }>(response);
        throw new Error(payload?.error ?? `移除失败（HTTP ${response.status}）`);
      }

      const payload = await readJson<AdminData>(response);
      if (payload) applyPayload(payload);
      else await load();
      setNotice('来源已移除，可在「已移除」筛选中恢复', 3000);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : '移除失败');
    }
  };

  const restoreSource = async (source: AdminSource) => {
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', id: source.id }),
      });

      if (!response.ok) {
        const payload = await readJson<{ error?: string }>(response);
        throw new Error(payload?.error ?? `恢复失败（HTTP ${response.status}）`);
      }

      const payload = await readJson<AdminData>(response);
      if (payload) applyPayload(payload);
      else await load();
      setNotice(`已恢复「${source.name}」，等待下一轮抓取`, 3000);
    } catch (restoreError) {
      setError(
        restoreError instanceof Error ? restoreError.message : '恢复失败',
      );
    }
  };

  const triggerRefresh = async () => {
    if (triggering) return;

    setTriggering(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/fetch', { method: 'POST' });
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      setNotice('已触发抓取，抓取完成后可点击「重新加载」查看最新结果', 4000);
    } catch (triggerError) {
      setError(
        triggerError instanceof Error ? triggerError.message : '触发抓取失败',
      );
    } finally {
      setTriggering(false);
    }
  };

  const rebuildIndex = async () => {
    if (rebuildingIndex) return;

    setRebuildingIndex(true);
    setError(null);
    setNotice(null);

    const applyStatus = (searchIndex: AdminData['searchIndex']) => {
      setData((previous) =>
        previous ? { ...previous, searchIndex } : previous,
      );
    };

    try {
      const response = await fetch('/api/admin/search-index', {
        method: 'POST',
      });
      if (response.status === 401) {
        window.location.reload();
        return;
      }

      const payload = await readJson<{
        searchIndex?: AdminData['searchIndex'];
        error?: string;
      }>(response);

      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }

      let searchIndex = payload?.searchIndex;
      if (!searchIndex) throw new Error('未返回索引状态');
      applyStatus(searchIndex);

      // 后台异步重建，轮询进度直到结束（最多约 2 分钟，避免服务端异常时无限轮询）。
      let attempts = 0;
      while (searchIndex.rebuilding && attempts < 150) {
        attempts += 1;
        await new Promise((resolve) => window.setTimeout(resolve, 800));
        const statusResponse = await fetch('/api/admin/search-index', {
          cache: 'no-store',
        });
        if (!statusResponse.ok) break;

        const statusPayload = (await statusResponse.json().catch(() => null)) as
          | { searchIndex?: AdminData['searchIndex'] }
          | null;
        if (!statusPayload?.searchIndex) break;

        searchIndex = statusPayload.searchIndex;
        applyStatus(searchIndex);
      }

      if (searchIndex.lastError) {
        setError(`索引重建失败：${searchIndex.lastError}`);
      } else {
        setNotice(
          `索引重建完成：${searchIndex.indexed} / ${searchIndex.deals} 条`,
        5000,
        );
      }
    } catch (rebuildError) {
      setError(
        rebuildError instanceof Error ? rebuildError.message : '重建索引失败',
      );
    } finally {
      setRebuildingIndex(false);
    }
  };

  const runTagAction = async (
    action: 'promote' | 'block' | 'merge',
    tag: string,
  ) => {
    if (tagActionBusy) return;

    let target: string | undefined;
    if (action === 'merge') {
      const input = window.prompt(`把「${tag}」合并到哪个标签？`, '');
      target = input?.trim() || undefined;
      if (!target) return;
      if (target === tag) {
        setError('不能合并到自身');
        return;
      }
    }

    setTagActionBusy(tag);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch('/api/admin/tag-candidates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, tag, target }),
      });

      if (response.status === 401) {
        window.location.reload();
        return;
      }

      const payload = await readJson<{
        tagCandidates?: AdminData['tagCandidates'];
        tags?: AdminData['tags'];
        error?: string;
      }>(response);

      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }

      setData((previous) =>
        previous
          ? {
              ...previous,
              tagCandidates:
                payload?.tagCandidates ?? previous.tagCandidates,
              tags: payload?.tags ?? previous.tags,
            }
          : previous,
      );
      setSelectedCandidates((previous) => {
        if (!previous.has(tag)) return previous;
        const next = new Set(previous);
        next.delete(tag);
        return next;
      });
      setNotice(
        action === 'promote'
          ? `已转正「${tag}」`
          : action === 'block'
            ? `已屏蔽「${tag}」`
            : `已把「${tag}」合并到「${target}」`,
      3000,
      );
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : '操作失败',
      );
    } finally {
      setTagActionBusy(null);
    }
  };

  const backfillTags = async (force = false) => {
    if (backfillingTags) return;

    if (
      force &&
      !window.confirm(
        '将重新调用 AI 为全部在架优惠打标签（约 1000 条会消耗较多接口额度），是否继续？',
      )
    ) {
      return;
    }

    setBackfillingTags(true);
    setError(null);
    setNotice(null);

    const applyStatus = (tags: AdminData['tags']) => {
      setData((previous) => (previous ? { ...previous, tags } : previous));
    };

    try {
      const response = await fetch('/api/admin/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      if (response.status === 401) {
        window.location.reload();
        return;
      }

      const payload = await readJson<{
        tags?: AdminData['tags'];
        error?: string;
      }>(response);

      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }

      let tags = payload?.tags;
      if (!tags) throw new Error('未返回标签状态');
      applyStatus(tags);

      // 轮询上限：900ms 一轮、最多 2000 轮约 30 分钟。
      // 服务端的 running 标记存在 globalThis 上，只有进程重启才会复位；
      // 若 AI 调用挂住或进程中途重启丢标记，无上限的 while 会一直打这个接口。
      const maxPollAttempts = 2000;
      let pollAttempts = 0;
      while (tags.running && pollAttempts < maxPollAttempts) {
        pollAttempts += 1;
        await new Promise((resolve) => window.setTimeout(resolve, 900));
        const statusResponse = await fetch('/api/admin/tags', {
          cache: 'no-store',
        });
        if (!statusResponse.ok) break;

        const statusPayload = (await statusResponse.json().catch(() => null)) as
          | { tags?: AdminData['tags'] }
          | null;
        if (!statusPayload?.tags) break;

        tags = statusPayload.tags;
        applyStatus(tags);
      }

      if (tags.running) {
        // 轮询到上限仍未结束：不谎报完成、也不当成失败，让用户稍后回来看进度。
        setNotice('标签补全仍在后台进行，可稍后回到本页查看进度', 5000);
      } else if (tags.lastError) {
        setError(`标签补全失败：${tags.lastError}`);
      } else {
        setNotice(
          `标签补全完成：本次新增 ${tags.taggedThisRun} 条${
            tags.failedThisRun > 0 ? `，失败 ${tags.failedThisRun} 条` : ''
          }`,
        5000,
        );
      }
    } catch (tagError) {
      setError(
        tagError instanceof Error ? tagError.message : '标签补全失败',
      );
    } finally {
      setBackfillingTags(false);
    }
  };

  const testNotify = async (kind: string) => {
    if (notifyBusy) return;
    setNotifyBusy(kind);
    setNotifyResult(null);

    try {
      const response = await fetch('/api/admin/notify/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind }),
      });
      const payload = await readJson<{ error?: string }>(response);
      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }
      setNotifyResult({ kind, ok: true, text: '测试消息已推送' });
    } catch (testError) {
      setNotifyResult({
        kind,
        ok: false,
        text: testError instanceof Error ? testError.message : '推送失败',
      });
    } finally {
      setNotifyBusy(null);
    }
  };

  const logout = async () => {
    setError(null);
    try {
      const response = await fetch('/api/admin/logout', { method: 'POST' });

      if (response.status === 401) {
        // 会话已失效，回首页重新走登录即可
        window.location.href = '/';
        return;
      }

      const payload = await readJson<{ error?: string }>(response);

      if (!response.ok) {
        throw new Error(payload?.error ?? `退出失败（HTTP ${response.status}）`);
      }

      window.location.href = '/';
    } catch (logoutError) {
      // 退出失败时留在页面并提示：会话可能仍然有效，静默跳转会让人误以为已登出
      setError(
        `退出登录失败：${
          logoutError instanceof Error ? logoutError.message : '网络错误'
        }，请重试`,
      );
    }
  };

  // Q-01：数据未就绪时给出分区骨架而不是整页 spinner，
  // 让用户知道在等的是「管理数据面板」，而不是一个无说明的转圈。
  if (loading && !data) {
    return (
      <div className="min-h-dvh bg-paper">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
          <PanelSkeleton label="正在加载管理数据" rows={3} />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-paper">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.24em] text-gold">
              Admin
            </p>
            <h1 className="mt-0.5 text-lg font-semibold tracking-tight text-ink">
              管理后台
            </h1>
            <p className="mt-0.5 text-[12px] text-slate-500">
              来源、刷新频率、公告与运行时配置
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void triggerRefresh()}
              disabled={triggering}
            >
              <RefreshCw
                className={cn('h-4 w-4', triggering && 'animate-spin')}
                aria-hidden="true"
              />
              {triggering ? '触发中' : '立即抓取'}
            </Button>
            <Link
              href="/"
              className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-line bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              返回首页
            </Link>
            <Button variant="outline" size="sm" onClick={logout}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              退出
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-5 sm:px-6">
        {error && (
          <p
            className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-danger"
            role="alert"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            className="rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs text-success"
            role="status"
          >
            {notice}
          </p>
        )}

        <CollapsibleSection
          id="announcement"
          title={
            <span className="flex items-center gap-2">
              <Megaphone
                className="h-4 w-4 text-amber-600"
                aria-hidden="true"
              />
              首页公告
            </span>
          }
          actions={
            <Switch
              checked={announcementEnabled}
              onCheckedChange={setAnnouncementEnabled}
              label={announcementEnabled ? '已开启' : '已关闭'}
            />
          }
          defaultOpen={false}
        >
          <textarea
            value={announcementText}
            onChange={(event) => setAnnouncementText(event.target.value)}
            maxLength={500}
            rows={4}
            placeholder="例如：本周新增 Epic 免费游戏，记得及时领取。"
            className="mt-3 w-full resize-y rounded-xl border border-line bg-white px-3 py-2.5 text-sm leading-relaxed text-ink transition-colors placeholder:text-slate-600 hover:border-slate-300 focus:border-slate-400"
          />
          <div className="mt-1 flex items-center justify-between text-[12px] text-slate-600">
            <span>开启后显示在首页统计栏下方</span>
            <span className="tabular-nums">{announcementText.length}/500</span>
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void saveAnnouncement()}
              disabled={savingAnnouncement}
            >
              {savingAnnouncement ? (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              {savingAnnouncement ? '保存中' : '保存公告'}
            </Button>
          </div>
        </CollapsibleSection>

        <SourcesPanel
          data={data}
          loading={loading}
          sources={sources}
          sourceStats={sourceStats}
          proxyStats={proxyStats}
          sourceKindOptions={sourceKindOptions}
          visibleSources={visibleSources}
          sourceQuery={sourceQuery}
          setSourceQuery={setSourceQuery}
          sourceStatusFilter={sourceStatusFilter}
          setSourceStatusFilter={setSourceStatusFilter}
          sourceKindFilter={sourceKindFilter}
          setSourceKindFilter={setSourceKindFilter}
          expandedSources={expandedSources}
          selectedSources={selectedSources}
          setSelectedSources={setSelectedSources}
          batchBusy={batchBusy}
          saving={saving}
          adding={adding}
          newSource={newSource}
          setNewSource={setNewSource}
          aiText={aiText}
          setAiText={setAiText}
          aiJob={aiJob}
          aiBusy={aiBusy}
          aiName={aiName}
          setAiName={setAiName}
          aiRefresh={aiRefresh}
          setAiRefresh={setAiRefresh}
          onReload={load}
          onToggleExpanded={toggleExpanded}
          onToggleSelected={toggleSelected}
          onSelectAllVisible={selectAllVisible}
          onBatchSetState={batchSetState}
          onBatchRestore={batchRestore}
          onBatchDelete={batchDelete}
          onMove={move}
          onPatchSource={patchSource}
          onRestoreSource={restoreSource}
          onRemoveSource={removeSource}
          onStartAiImport={startAiImport}
          onCancelAiImport={cancelAiImport}
          onConfirmAiImport={confirmAiImport}
          onAddSource={addSource}
          onSave={save}
        />

        <SearchIndexPanel
          data={data}
          rebuildingIndex={rebuildingIndex}
          rebuildIndex={rebuildIndex}
        />

        <TagsPanel
          data={data}
          backfillingTags={backfillingTags}
          backfillTags={backfillTags}
        />

        <TagCandidatesPanel
          data={data}
          pendingTagCandidates={pendingTagCandidates}
          pagedCandidates={pagedCandidates}
          candidateTotalPages={candidateTotalPages}
          currentCandidatePage={currentCandidatePage}
          allPageCandidatesSelected={allPageCandidatesSelected}
          selectedCandidates={selectedCandidates}
          setSelectedCandidates={setSelectedCandidates}
          setCandidatePage={setCandidatePage}
          tagActionBusy={tagActionBusy}
          toggleCandidate={toggleCandidate}
          togglePageCandidates={togglePageCandidates}
          promoteSelectedCandidates={promoteSelectedCandidates}
          blockSelectedCandidates={blockSelectedCandidates}
          runTagAction={runTagAction}
        />

        <AdminUserManager />

        <AdminInviteCodes />

        <RuntimePanel
          data={data}
          runtimeGroups={runtimeGroups}
          runtimeValues={runtimeValues}
          setRuntimeValues={setRuntimeValues}
          testNotify={testNotify}
          notifyBusy={notifyBusy}
          notifyResult={notifyResult}
          testResin={testResin}
          resinBusy={resinBusy}
          resinResult={resinResult}
          saveState={saveState}
          save={save}
          saving={saving}
        />
      </main>
    </div>
  );
}
