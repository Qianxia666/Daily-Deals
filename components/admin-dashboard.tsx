'use client';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LoaderCircle,
  LogOut,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { NotificationSettings } from './notification-settings';
import { Button } from './ui/button';
import { CollapsibleSection } from './ui/collapsible-section';
import { Input } from './ui/input';
import { Switch } from './ui/switch';

const KIND_LABELS: Record<SourceKind, string> = {
  rss: 'RSS / Atom',
  epic: 'Epic 官方接口',
  linuxdo: 'linux.do 专用',
  xianbao: '线报酷专用',
  sina_weibo: '微博镜像专用',
  ai_html: 'AI 网页抓取',
};

const PROXY_OPTIONS: { value: 'inherit' | 'on' | 'off'; label: string }[] = [
  { value: 'inherit', label: '跟随全局' },
  { value: 'on', label: '强制走 Resin' },
  { value: 'off', label: '强制直连' },
];

const PROXY_LABELS: Record<'inherit' | 'on' | 'off', string> = {
  inherit: '代理跟随全局',
  on: '走 Resin',
  off: '直连',
};

const AI_STEPS: { key: string; label: string }[] = [
  { key: 'parse', label: '解析描述' },
  { key: 'discover', label: '探测订阅' },
  { key: 'probe', label: '验证内容' },
  { key: 'extract', label: 'AI 抽取' },
  { key: 'preview', label: '生成预览' },
  { key: 'done', label: '完成' },
];

interface AiImportItem {
  title: string;
  link: string;
  publishedAt: string | null;
}

interface AiImportJob {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  step: string;
  progress: number;
  logs: { at: string; text: string }[];
  result: {
    name: string;
    url: string;
    fetchUrl: string;
    kind: SourceKind;
    refreshMinutes: number | null;
    config: string | null;
    items: AiImportItem[];
    notes: string;
  } | null;
  error: string | null;
}

const STATE_LABELS: Record<SourceState, string> = {
  active: '启用',
  paused: '已停用',
  removed: '已移除',
};

type SourceStatusFilter = 'all' | 'ok' | 'error' | 'paused' | 'removed';
type SourceKindFilter = 'all' | SourceKind;

const CANDIDATE_PAGE_SIZE = 50;

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function StatusBadge({ ok }: { ok: boolean | null }) {
  const label = ok === null ? '未抓取' : ok ? '正常' : '异常';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium leading-4',
        ok === null && 'border-line bg-slate-50 text-slate-500',
        ok === true &&
          'border-emerald-200 bg-emerald-50 text-emerald-700',
        ok === false && 'border-red-200 bg-red-50 text-red-700',
      )}
    >
      {label}
    </span>
  );
}

function buildRuntimeValues(
  fields: RuntimeSettingView[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) values[field.key] = field.value;
  return values;
}

export function AdminDashboard() {
  const [data, setData] = useState<AdminData | null>(null);
  const [sources, setSources] = useState<AdminSource[]>([]);
  const [announcementEnabled, setAnnouncementEnabled] = useState(false);
  const [announcementText, setAnnouncementText] = useState('');
  const [runtimeValues, setRuntimeValues] = useState<Record<string, string>>(
    {},
  );
  const [newSource, setNewSource] = useState({
    name: '',
    id: '',
    url: '',
    kind: 'rss' as SourceKind,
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
  const [notice, setNotice] = useState<string | null>(null);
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
    setSources(payload.sources);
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

      applyPayload((await response.json()) as AdminData);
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
  useEffect(() => {
    if (!aiJob || aiJob.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/admin/sources/ai/${aiJob.id}`, {
          cache: 'no-store',
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { job: AiImportJob };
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
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [aiJob]);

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
    setSources((previous) =>
      previous.map((source) =>
        selectedSources.has(source.id) ? { ...source, state } : source,
      ),
    );
    setSelectedSources(new Set());
    setNotice(
      `已标记 ${count} 个来源为${STATE_LABELS[state]}，点击「保存全部设置」生效`,
    );
    window.setTimeout(() => setNotice(null), 4000);
  };

  const batchRestore = async () => {
    if (selectedSources.size === 0 || batchBusy) return;
    const targets = sources.filter(
      (source) =>
        selectedSources.has(source.id) && source.state === 'removed',
    );
    if (targets.length === 0) {
      setNotice('选中的来源中没有已移除项');
      window.setTimeout(() => setNotice(null), 3000);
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
        payload = (await response.json()) as AdminData;
      }

      if (payload) applyPayload(payload);
      else await load();

      setSelectedSources(new Set());
      if (failed > 0) {
        setError(`有 ${failed} 个来源恢复失败，请刷新后重试`);
      } else {
        setNotice(`已恢复 ${targets.length} 个来源，等待下一轮抓取`);
        window.setTimeout(() => setNotice(null), 3000);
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
        payload = (await response.json()) as AdminData;
      }

      if (payload) applyPayload(payload);
      else await load();

      setSelectedSources(new Set());
      setExpandedSources(new Set());
      if (failed > 0) {
        setError(`有 ${failed} 个来源删除失败，请刷新后重试`);
      } else {
        setNotice(`已删除 ${targets.length} 个来源`);
        window.setTimeout(() => setNotice(null), 3000);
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
    const chunkSize = 100;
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

        const payload = (await response.json().catch(() => null)) as
          | {
              tagCandidates?: AdminData['tagCandidates'];
              tags?: AdminData['tags'];
              error?: string;
            }
          | null;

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
      setNotice(`已转正 ${tags.length} 个标签`);
      window.setTimeout(() => setNotice(null), 3000);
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
    const chunkSize = 100;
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

        const payload = (await response.json().catch(() => null)) as
          | {
              tagCandidates?: AdminData['tagCandidates'];
              tags?: AdminData['tags'];
              error?: string;
            }
          | null;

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
      setNotice(`已屏蔽 ${tags.length} 个标签`);
      window.setTimeout(() => setNotice(null), 3000);
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : '批量屏蔽失败',
      );
    } finally {
      setTagActionBusy(null);
    }
  };

  const move = (index: number, delta: number) => {
    setSources((previous) => {
      const target = index + delta;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const patchSource = (id: string, patch: Partial<AdminSource>) => {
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
      const payload = (await response.json().catch(() => null)) as
        | { job?: AiImportJob; error?: string }
        | null;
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
    await fetch(`/api/admin/sources/ai/${aiJob.id}`, { method: 'DELETE' });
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
      const payload = (await response.json().catch(() => null)) as
        | (AdminData & { error?: string })
        | null;
      if (!response.ok) {
        throw new Error(payload?.error ?? `添加失败（HTTP ${response.status}）`);
      }
      if (payload) applyPayload(payload);
      setNotice('来源已添加，下一步会自动抓取');
      window.setTimeout(() => setNotice(null), 4000);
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
      const payload = (await response.json().catch(() => null)) as
        | {
            ok?: boolean;
            exitIp?: string;
            latencyMs?: number;
            error?: string;
            target?: string;
          }
        | null;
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
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? `保存失败（HTTP ${response.status}）`);
      }

      applyPayload((await response.json()) as AdminData);
      setNotice('设置已保存，运行时配置已立即生效');
      window.setTimeout(() => setNotice(null), 3000);
      setSaveState({
        type: 'ok',
        text: `已保存，配置立即生效（${new Date().toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })}）`,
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
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? `保存失败（HTTP ${response.status}）`);
      }

      const payload = (await response.json()) as AdminData;
      setData((previous) =>
        previous
          ? { ...previous, announcement: payload.announcement }
          : previous,
      );
      setNotice('公告已保存');
      window.setTimeout(() => setNotice(null), 3000);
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

    try {
      const response = await fetch('/api/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name,
          id: newSource.id.trim(),
          url,
          kind: newSource.kind,
          refreshMinutes: newSource.refreshMinutes.trim(),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? `添加失败（HTTP ${response.status}）`);
      }

      applyPayload((await response.json()) as AdminData);
      setNewSource({
        name: '',
        id: '',
        url: '',
        kind: 'rss',
        refreshMinutes: '',
      });
      setNotice('来源已添加，将按刷新间隔自动抓取');
      window.setTimeout(() => setNotice(null), 3000);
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
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? `移除失败（HTTP ${response.status}）`);
      }

      applyPayload((await response.json()) as AdminData);
      setNotice('来源已移除，可在「已移除」筛选中恢复');
      window.setTimeout(() => setNotice(null), 3000);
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
        const payload = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(payload?.error ?? `恢复失败（HTTP ${response.status}）`);
      }

      applyPayload((await response.json()) as AdminData);
      setNotice(`已恢复「${source.name}」，等待下一轮抓取`);
      window.setTimeout(() => setNotice(null), 3000);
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

      setNotice('已触发抓取，抓取完成后可点击「重新加载」查看最新结果');
      window.setTimeout(() => setNotice(null), 4000);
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

      const payload = (await response.json().catch(() => null)) as
        | {
            searchIndex?: AdminData['searchIndex'];
            error?: string;
          }
        | null;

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
        );
        window.setTimeout(() => setNotice(null), 5000);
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

      const payload = (await response.json().catch(() => null)) as
        | {
            tagCandidates?: AdminData['tagCandidates'];
            tags?: AdminData['tags'];
            error?: string;
          }
        | null;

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
      );
      window.setTimeout(() => setNotice(null), 3000);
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

      const payload = (await response.json().catch(() => null)) as
        | { tags?: AdminData['tags']; error?: string }
        | null;

      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }

      let tags = payload?.tags;
      if (!tags) throw new Error('未返回标签状态');
      applyStatus(tags);

      while (tags.running) {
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

      if (tags.lastError) {
        setError(`标签补全失败：${tags.lastError}`);
      } else {
        setNotice(
          `标签补全完成：本次新增 ${tags.taggedThisRun} 条${
            tags.failedThisRun > 0 ? `，失败 ${tags.failedThisRun} 条` : ''
          }`,
        );
        window.setTimeout(() => setNotice(null), 5000);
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
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      if (!response.ok) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`);
      }
      setNotifyResult({ kind, ok: true, text: '测试消息已发送' });
    } catch (testError) {
      setNotifyResult({
        kind,
        ok: false,
        text: testError instanceof Error ? testError.message : '发送失败',
      });
    } finally {
      setNotifyBusy(null);
    }
  };

  const logout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    window.location.href = '/';
  };

  if (loading && !data) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-paper">
        <LoaderCircle
          className="h-6 w-6 animate-spin text-slate-400"
          aria-label="正在加载"
        />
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
            <a
              href="/"
              className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-line bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              返回首页
            </a>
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
            className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700"
            role="alert"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            className="rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs text-emerald-700"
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
            className="mt-3 w-full resize-y rounded-xl border border-line bg-white px-3 py-2.5 text-sm leading-relaxed text-ink transition-colors placeholder:text-slate-400 hover:border-slate-300 focus:border-slate-400"
          />
          <div className="mt-1 flex items-center justify-between text-[12px] text-slate-400">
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

        <CollapsibleSection
          id="sources"
          title="来源管理"
          description="调整首页顺序、停用来源、修改地址，或为单个来源设置独立刷新间隔（留空使用全局间隔）。停用后停止抓取并保留数据；移除会清空条目但可在「已移除」里恢复。每个来源的「出站代理」可以单独设为跟随全局 / 强制走 Resin / 强制直连——只让被墙的站点走代理，其余直连最省节点流量。"
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw
                className={cn('h-4 w-4', loading && 'animate-spin')}
                aria-hidden="true"
              />
              重新加载
            </Button>
          }
          defaultOpen
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { key: 'all' as const, label: '全部来源', value: sources.length },
              { key: 'ok' as const, label: '正常', value: sourceStats.ok },
              { key: 'error' as const, label: '异常', value: sourceStats.error },
              {
                key: 'paused' as const,
                label: '已停用',
                value: sourceStats.paused,
              },
              {
                key: 'removed' as const,
                label: '已移除',
                value: sourceStats.removed,
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setSourceStatusFilter(item.key)}
                className={cn(
                  'cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors',
                  sourceStatusFilter === item.key
                    ? 'border-gold/60 bg-amber-50/60'
                    : 'border-line bg-slate-50 hover:border-slate-300',
                )}
              >
                <span className="block text-[12px] text-slate-500">
                  {item.label}
                </span>
                <span className="text-base font-semibold tabular-nums text-ink">
                  {item.value}
                </span>
              </button>
            ))}
          </div>

          <p className="mt-2 text-[12px] leading-relaxed text-slate-500">
            出站代理：强制走 Resin{' '}
            <span className="font-semibold tabular-nums text-slate-700">
              {proxyStats.on}
            </span>{' '}
            个 · 强制直连{' '}
            <span className="font-semibold tabular-nums text-slate-700">
              {proxyStats.off}
            </span>{' '}
            个 · 跟随全局（auto 先直连失败再回退）{' '}
            <span className="font-semibold tabular-nums text-slate-700">
              {proxyStats.inherit}
            </span>{' '}
            个
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[160px] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <Input
                value={sourceQuery}
                onChange={(event) => setSourceQuery(event.target.value)}
                placeholder="搜索名称、标识或地址"
                className="pl-8"
              />
            </div>
            <select
              value={sourceKindFilter}
              onChange={(event) =>
                setSourceKindFilter(event.target.value as SourceKindFilter)
              }
              className="h-11 rounded-xl border border-line bg-white px-3 text-xs text-ink"
              aria-label="按类型筛选"
            >
              <option value="all">全部类型</option>
              {sourceKindOptions.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind] ?? kind}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              onClick={selectAllVisible}
              disabled={visibleSources.length === 0}
            >
              全选当前
            </Button>
          </div>

          {selectedSources.size > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2">
              <span className="text-[12px] text-slate-600">
                已选 {selectedSources.size} 个
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => batchSetState('paused')}
                disabled={batchBusy}
              >
                批量停用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => batchSetState('active')}
                disabled={batchBusy}
              >
                批量启用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void batchRestore()}
                disabled={batchBusy}
              >
                批量恢复
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void batchDelete()}
                disabled={batchBusy}
                className="text-red-600"
              >
                批量移除
              </Button>
              <button
                type="button"
                onClick={() => setSelectedSources(new Set())}
                className="ml-auto cursor-pointer text-[12px] text-slate-500 transition-colors hover:text-ink"
              >
                取消选择
              </button>
            </div>
          ) : null}

          <div className="mt-3 space-y-2">
            {visibleSources.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-slate-50/60 px-3 py-6 text-center text-[12px] text-slate-500">
                没有符合筛选条件的来源
              </p>
            ) : null}
            {visibleSources.map((source) => {
              const expanded = expandedSources.has(source.id);
              const realIndex = sources.findIndex(
                (item) => item.id === source.id,
              );
              return (
              <div
                key={source.id}
                className={cn(
                  'rounded-xl border transition-colors',
                  source.state === 'removed'
                    ? 'border-red-100 bg-red-50/40'
                    : source.state === 'paused'
                      ? 'border-slate-200 bg-slate-50'
                      : 'border-line bg-white',
                )}
              >
                <div className="flex items-start gap-2.5 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={selectedSources.has(source.id)}
                    onChange={() => toggleSelected(source.id)}
                    aria-label={`选择 ${source.name}`}
                    className="mt-1.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => toggleExpanded(source.id)}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-ink">
                        {source.name}
                      </span>
                      <StatusBadge ok={source.ok} />
                      <span className="text-[12px] text-slate-400">
                        {source.id}
                      </span>
                      {source.builtin && (
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[12px] text-slate-500">
                          内置
                        </span>
                      )}
                      {source.state !== 'active' && (
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[12px]',
                            source.state === 'removed'
                              ? 'border-red-200 bg-red-50 text-red-600'
                              : 'border-slate-200 bg-white text-slate-500',
                          )}
                        >
                          {STATE_LABELS[source.state]}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-[12px] text-slate-500">
                      在架 {source.activeCount} · 更新{' '}
                      {formatDateTime(source.fetchedAt)} · 间隔{' '}
                      {source.refreshMinutes
                        ? `${source.refreshMinutes} 分钟`
                        : `全局 ${data?.globalIntervalMinutes ?? 120} 分钟`}{' '}
                      · {KIND_LABELS[source.kind] ?? source.kind}
                      {source.proxy !== 'inherit' && ` · ${PROXY_LABELS[source.proxy]}`}
                    </p>
                    {source.ok === false && (
                      <p className="mt-1 truncate text-[12px] leading-relaxed text-red-700">
                        异常：{source.error ?? '未知错误'}
                      </p>
                    )}
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {source.state === 'removed' ? (
                      <button
                        type="button"
                        aria-label={`恢复 ${source.name}`}
                        onClick={() => void restoreSource(source)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-emerald-200 bg-white text-emerald-600 transition-colors hover:bg-emerald-50"
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-label={
                            source.state === 'paused'
                              ? `启用 ${source.name}`
                              : `停用 ${source.name}`
                          }
                          onClick={() =>
                            patchSource(source.id, {
                              state:
                                source.state === 'paused'
                                  ? 'active'
                                  : 'paused',
                            })
                          }
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-white text-slate-600 transition-colors hover:bg-slate-50"
                        >
                          {source.state === 'paused' ? (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`编辑 ${source.name}`}
                          onClick={() => toggleExpanded(source.id)}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-white text-slate-600 transition-colors hover:bg-slate-50"
                        >
                          {expanded ? (
                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronDown
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={`移除 ${source.name}`}
                      onClick={() => void removeSource(source)}
                      disabled={source.state === 'removed'}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 transition-colors hover:bg-red-50 disabled:pointer-events-none disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {expanded ? (
                <div className="border-t border-line px-3 py-3">
                  <div className="mb-2 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      aria-label={`上移 ${source.name}`}
                      disabled={realIndex <= 0}
                      onClick={() => move(realIndex, -1)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`下移 ${source.name}`}
                      disabled={realIndex < 0 || realIndex >= sources.length - 1}
                      onClick={() => move(realIndex, 1)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                  <label className="min-w-0 text-[12px] text-slate-500">
                    名称
                    <Input
                      value={source.name}
                      maxLength={30}
                      onChange={(event) =>
                        patchSource(source.id, { name: event.target.value })
                      }
                      className="mt-1"
                    />
                  </label>
                  <label className="min-w-0 text-[12px] text-slate-500">
                    {source.builtin ? '类型（内置解析器）' : '类型'}
                    {source.builtin ? (
                      <div className="mt-1 flex h-11 items-center rounded-xl border border-line bg-slate-50 px-3 text-sm text-slate-600">
                        {KIND_LABELS[source.kind] ?? source.kind}
                      </div>
                    ) : (
                      <select
                        value={source.kind}
                        onChange={(event) =>
                          patchSource(source.id, {
                            kind: event.target.value as SourceKind,
                          })
                        }
                        className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink transition-colors hover:border-slate-300 focus:border-slate-400"
                      >
                        <option value="rss">RSS / Atom</option>
                        <option value="epic">Epic 官方接口</option>
                        <option value="linuxdo">linux.do 专用</option>
                        <option value="xianbao">线报酷专用</option>
                        <option value="sina_weibo">微博镜像专用</option>
                        <option value="ai_html">AI 网页抓取</option>
                      </select>
                    )}
                  </label>
                  <label className="min-w-0 text-[12px] text-slate-500 sm:col-span-2">
                    抓取地址
                    <Input
                      value={source.url}
                      onChange={(event) =>
                        patchSource(source.id, { url: event.target.value })
                      }
                      className="mt-1"
                    />
                  </label>
                  <label className="min-w-0 text-[12px] text-slate-500">
                    独立刷新间隔（分钟）
                    <Input
                      type="number"
                      min={5}
                      max={1440}
                      value={source.refreshMinutes ?? ''}
                      placeholder={`留空 = 全局 ${data?.globalIntervalMinutes ?? 120}`}
                      onChange={(event) => {
                        const raw = event.target.value;
                        patchSource(source.id, {
                          refreshMinutes:
                            raw === '' ? null : Number.parseInt(raw, 10),
                        });
                      }}
                      className="mt-1"
                    />
                  </label>
                  <label className="min-w-0 text-[12px] text-slate-500">
                    出站代理
                    <select
                      value={source.proxy}
                      onChange={(event) =>
                        patchSource(source.id, {
                          proxy: event.target.value as 'inherit' | 'on' | 'off',
                        })
                      }
                      className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink transition-colors hover:border-slate-300 focus:border-slate-400"
                    >
                      {PROXY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-end">
                    <Switch
                      checked={source.state === 'active'}
                      onCheckedChange={(checked) =>
                        patchSource(source.id, {
                          state: checked ? 'active' : 'paused',
                        })
                      }
                      label={
                        source.state === 'active'
                          ? '启用中·正常抓取'
                          : '已停用·停止抓取'
                      }
                    />
                  </div>
                  </div>
                </div>
                ) : null}
              </div>
              );
            })}
          </div>

          <CollapsibleSection
            id="ai-source"
            title={
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-slate-600" aria-hidden="true" />
                用一句话添加来源（AI）
              </span>
            }
            description="说清楚站点名、网址和刷新间隔，系统用全局 AI 接口识别站点，自动找 RSS；没有订阅就改为 AI 抽取页面列表。每一步都在下面显示进度。"
            className="mt-4 rounded-xl border-dashed bg-sky-50/40 p-3"
            defaultOpen={false}
          >
            <label className="block min-w-0 text-[12px] text-slate-500">
              想添加什么网站
              <textarea
                value={aiText}
                onChange={(event) => setAiText(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="例如：添加「什么值得买」https://post.smzdm.com/ ，每 60 分钟刷新一次"
                className="mt-1 w-full resize-y rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-slate-400 hover:border-slate-300 focus:border-slate-400"
              />
            </label>

            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              {aiJob?.status === 'running' && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void cancelAiImport()}
                >
                  取消
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void startAiImport()}
                disabled={aiBusy || aiJob?.status === 'running'}
              >
                {aiBusy || aiJob?.status === 'running' ? (
                  <LoaderCircle
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                {aiJob?.status === 'running' ? '分析中' : '开始识别'}
              </Button>
            </div>

            {aiJob && (
              <div className="mt-3 rounded-xl border border-line bg-white p-3">
                <div className="flex items-center gap-2 text-[12px] text-slate-600">
                  <span className="font-medium">
                    {AI_STEPS.find((item) => item.key === aiJob.step)?.label ??
                      aiJob.step}
                  </span>
                  <span className="text-slate-400">{aiJob.progress}%</span>
                  {aiJob.status === 'failed' && (
                    <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[12px] text-red-600">
                      失败
                    </span>
                  )}
                  {aiJob.status === 'cancelled' && (
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[12px] text-slate-500">
                      已取消
                    </span>
                  )}
                  {aiJob.status === 'done' && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[12px] text-emerald-700">
                      完成
                    </span>
                  )}
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      aiJob.status === 'failed'
                        ? 'bg-red-400'
                        : aiJob.status === 'done'
                          ? 'bg-emerald-500'
                          : 'bg-sky-500',
                    )}
                    style={{ width: `${Math.max(3, aiJob.progress)}%` }}
                  />
                </div>

                <div className="mt-2 max-h-32 overflow-y-auto rounded-lg bg-slate-50 p-2 text-[12px] leading-relaxed text-slate-600">
                  {aiJob.logs.length === 0 ? (
                    <p className="text-slate-400">等待开始…</p>
                  ) : (
                    aiJob.logs.map((entry, index) => (
                      <p key={`${entry.at}-${index}`}>{entry.text}</p>
                    ))
                  )}
                </div>

                {aiJob.error && (
                  <p className="mt-2 text-[12px] text-red-600">{aiJob.error}</p>
                )}

                {aiJob.status === 'done' && aiJob.result && (
                  <div className="mt-3 border-t border-line pt-3">
                    <p className="text-[12px] text-slate-500">
                      {aiJob.result.notes} · 将使用{' '}
                      {KIND_LABELS[aiJob.result.kind] ?? aiJob.result.kind}
                    </p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <label className="min-w-0 text-[12px] text-slate-500">
                        名称
                        <Input
                          value={aiName}
                          maxLength={30}
                          onChange={(event) => setAiName(event.target.value)}
                          className="mt-1"
                        />
                      </label>
                      <label className="min-w-0 text-[12px] text-slate-500">
                        刷新间隔（分钟）
                        <Input
                          type="number"
                          min={5}
                          max={1440}
                          value={aiRefresh}
                          placeholder={`留空 = 全局 ${data?.globalIntervalMinutes ?? 120}`}
                          onChange={(event) => setAiRefresh(event.target.value)}
                          className="mt-1"
                        />
                      </label>
                    </div>
                    <p className="mt-2 truncate text-[12px] text-slate-500">
                      抓取地址：{aiJob.result.fetchUrl}
                    </p>
                    <ol className="mt-2 space-y-1">
                      {aiJob.result.items.map((item, index) => (
                        <li
                          key={`${item.link}-${index}`}
                          className="truncate text-[12px] text-slate-700"
                        >
                          <span className="mr-1 text-slate-400">
                            {index + 1}.
                          </span>
                          <a
                            href={item.link}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="hover:underline"
                          >
                            {item.title}
                          </a>
                        </li>
                      ))}
                    </ol>
                    <div className="mt-2 flex justify-end">
                      <Button
                        size="sm"
                        onClick={() => void confirmAiImport()}
                        disabled={aiBusy}
                      >
                        {aiBusy ? (
                          <LoaderCircle
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        )}
                        确认添加
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CollapsibleSection>

          <CollapsibleSection
            id="add-source"
            title={
              <span className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-slate-600" aria-hidden="true" />
                添加网站来源
              </span>
            }
            className="mt-4 rounded-xl border-dashed bg-slate-50/60 p-3"
            defaultOpen={false}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="min-w-0 text-[12px] text-slate-500">
                名称
                <Input
                  value={newSource.name}
                  maxLength={30}
                  placeholder="例如：什么值得买"
                  onChange={(event) =>
                    setNewSource((previous) => ({
                      ...previous,
                      name: event.target.value,
                    }))
                  }
                  className="mt-1"
                />
              </label>
              <label className="min-w-0 text-[12px] text-slate-500">
                标识（可选）
                <Input
                  value={newSource.id}
                  placeholder="留空自动生成；填已移除来源的标识可直接恢复"
                  onChange={(event) =>
                    setNewSource((previous) => ({
                      ...previous,
                      id: event.target.value,
                    }))
                  }
                  className="mt-1"
                />
              </label>
              <label className="min-w-0 text-[12px] text-slate-500 sm:col-span-2">
                RSS / 接口地址
                <Input
                  value={newSource.url}
                  placeholder="https://example.com/feed/"
                  onChange={(event) =>
                    setNewSource((previous) => ({
                      ...previous,
                      url: event.target.value,
                    }))
                  }
                  className="mt-1"
                />
              </label>
              <label className="min-w-0 text-[12px] text-slate-500">
                类型
                <select
                  value={newSource.kind}
                  onChange={(event) =>
                    setNewSource((previous) => ({
                      ...previous,
                      kind: event.target.value as SourceKind,
                    }))
                  }
                  className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink transition-colors hover:border-slate-300 focus:border-slate-400"
                >
                  <option value="rss">RSS / Atom</option>
                  <option value="epic">Epic 官方接口</option>
                  <option value="linuxdo">linux.do 专用</option>
                  <option value="xianbao">线报酷专用</option>
                  <option value="sina_weibo">微博镜像专用</option>
                  <option value="ai_html">AI 网页抓取</option>
                </select>
              </label>
              <label className="min-w-0 text-[12px] text-slate-500">
                独立刷新间隔（分钟）
                <Input
                  type="number"
                  min={5}
                  max={1440}
                  value={newSource.refreshMinutes}
                  placeholder={`留空 = 全局 ${data?.globalIntervalMinutes ?? 120}`}
                  onChange={(event) =>
                    setNewSource((previous) => ({
                      ...previous,
                      refreshMinutes: event.target.value,
                    }))
                  }
                  className="mt-1"
                />
              </label>
            </div>
            <div className="mt-2 flex justify-end">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void addSource()}
                disabled={adding}
              >
                {adding ? (
                  <LoaderCircle
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                {adding ? '添加中' : '添加来源'}
              </Button>
            </div>
          </CollapsibleSection>

          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-[12px] text-slate-500">
              最近抓取：{formatDateTime(data?.fetchedAt ?? null)}
            </p>
            <Button onClick={save} disabled={saving}>
              {saving ? (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              {saving ? '保存中' : '保存全部设置'}
            </Button>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          id="search-index"
          title="搜索索引"
          description="全文索引负责为 AI 搜索召回候选。索引与数据条数不一致、或修改了「索引文本最大长度」后，可在这里手动重建。"
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void rebuildIndex()}
              disabled={rebuildingIndex || !data?.searchIndex.available}
            >
              <RefreshCw
                className={cn(
                  'h-4 w-4',
                  (rebuildingIndex || data?.searchIndex.rebuilding) &&
                    'animate-spin',
                )}
                aria-hidden="true"
              />
              {rebuildingIndex || data?.searchIndex.rebuilding
                ? '重建中'
                : '重建索引'}
            </Button>
          }
          defaultOpen={false}
        >
          <div className="mt-3 grid gap-2 text-[12px] text-slate-600 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              状态：
              <span
                className={cn(
                  'font-medium',
                  data?.searchIndex.available
                    ? 'text-emerald-700'
                    : 'text-red-700',
                )}
              >
                {data?.searchIndex.available ? '可用' : '不可用'}
              </span>
            </div>
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              已索引：
              <span className="font-medium tabular-nums text-ink">
                {data?.searchIndex.rebuilding
                  ? data.searchIndex.processed
                  : data?.searchIndex.indexed ?? 0}
              </span>{' '}
              / {data?.searchIndex.deals ?? 0} 条
              {data?.searchIndex.rebuilding ? '（重建中）' : ''}
            </div>
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              最近重建：{formatDateTime(data?.searchIndex.builtAt ?? null)}
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          id="tags"
          title="品类标签"
          description="新建优惠会在生成 AI 摘要时自动打上品类标签，让「奶茶」这类品类词也能命中蜜雪冰城、茶百道等品牌条目。这里用于补全历史数据。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void backfillTags()}
                disabled={
                  backfillingTags ||
                  data?.tags.running ||
                  !data?.tags.enabled ||
                  (data?.tags.pending ?? 0) === 0
                }
              >
                <RefreshCw
                  className={cn(
                    'h-4 w-4',
                    (backfillingTags || data?.tags.running) && 'animate-spin',
                  )}
                  aria-hidden="true"
                />
                {backfillingTags || data?.tags.running
                  ? '补全中'
                  : '补全标签'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void backfillTags(true)}
                disabled={
                  backfillingTags || data?.tags.running || !data?.tags.enabled
                }
                title="修改词表或提议标签配置后，用此按钮让存量条目按新配置重新打标"
              >
                重新打标
              </Button>
            </div>
          }
          defaultOpen={false}
        >
          <div className="mt-3 grid gap-2 text-[12px] text-slate-600 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              状态：
              <span
                className={cn(
                  'font-medium',
                  data?.tags.enabled ? 'text-emerald-700' : 'text-slate-500',
                )}
              >
                {data?.tags.enabled ? '已开启' : '已关闭'}
              </span>
            </div>
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              已标注：
              <span className="font-medium tabular-nums text-ink">
                {data?.tags.tagged ?? 0}
              </span>{' '}
              / {data?.tags.total ?? 0} 条
            </div>
            <div className="rounded-xl border border-line bg-slate-50 px-3 py-2">
              待补全：
              <span className="font-medium tabular-nums text-ink">
                {data?.tags.pending ?? 0}
              </span>{' '}
              条
            </div>
          </div>

          {data?.tags.running ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-[12px] text-slate-500">
                <span>
                  处理中：{data.tags.processed} / {data.tags.batchTotal}
                </span>
                <span>
                  新增 {data.tags.taggedThisRun}，失败{' '}
                  {data.tags.failedThisRun}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{
                    width: `${
                      data.tags.batchTotal > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (data.tags.processed / data.tags.batchTotal) *
                                100,
                            ),
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          {data?.tags.lastError ? (
            <p className="mt-3 text-[12px] text-red-600">
              {data.tags.lastError}
            </p>
          ) : null}
        </CollapsibleSection>

        <CollapsibleSection
          id="tag-candidates"
          title="标签候选"
          description={`AI 在词表外提出的新品类词会先进入候选池，立即参与搜索但不会出现在前台标签建议里。被 ${
            data?.tags.promoteThreshold ?? 3
          } 条以上优惠使用后可一键转正；转正后并入受控词表，也可合并到已有标签或直接屏蔽。`}
          defaultOpen={false}
        >
          {pendingTagCandidates.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line bg-slate-50 px-3 py-4 text-center text-[12px] text-slate-500">
              暂无待审核候选
            </p>
          ) : (
            <>
              <p className="mt-3 text-[12px] text-slate-500">
                共 {pendingTagCandidates.length} 条待审核，按使用次数从高到低排列。
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2">
                <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
                  <input
                    type="checkbox"
                    className="size-3.5 accent-gold"
                    checked={allPageCandidatesSelected}
                    onChange={togglePageCandidates}
                  />
                  全选本页
                </label>
                <span className="text-[12px] tabular-nums text-slate-500">
                  已选 {selectedCandidates.size} 条
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      selectedCandidates.size === 0 || tagActionBusy !== null
                    }
                    onClick={() => setSelectedCandidates(new Set())}
                  >
                    清空
                  </Button>
                  <Button
                    size="sm"
                    disabled={
                      selectedCandidates.size === 0 || tagActionBusy !== null
                    }
                    onClick={() => void promoteSelectedCandidates()}
                  >
                    {tagActionBusy === '__bulk__'
                      ? '转正中…'
                      : `转正所选（${selectedCandidates.size}）`}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={
                      selectedCandidates.size === 0 || tagActionBusy !== null
                    }
                    onClick={() => void blockSelectedCandidates()}
                  >
                    {tagActionBusy === '__bulk_block__'
                      ? '屏蔽中…'
                      : `屏蔽所选（${selectedCandidates.size}）`}
                  </Button>
                </div>
              </div>
              <div className="mt-2 space-y-2">
              {pagedCandidates.map((item) => {
                const ready =
                  item.count >= (data?.tags.promoteThreshold ?? 3);
                const busy = tagActionBusy === item.tag;

                return (
                  <div
                    key={item.tag}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2"
                  >
                    <input
                      type="checkbox"
                      className="size-3.5 shrink-0 accent-gold"
                      checked={selectedCandidates.has(item.tag)}
                      onChange={() => toggleCandidate(item.tag)}
                      aria-label={`选择 ${item.tag}`}
                    />
                    <span className="text-sm font-medium text-ink">
                      {item.tag}
                    </span>
                    <span className="text-[12px] tabular-nums text-slate-500">
                      {item.count} 条
                    </span>
                    {ready && (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-700">
                        可转正
                      </span>
                    )}
                    <div className="ml-auto flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={tagActionBusy !== null}
                        onClick={() => void runTagAction('promote', item.tag)}
                      >
                        转正
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={tagActionBusy !== null}
                        onClick={() => void runTagAction('merge', item.tag)}
                      >
                        合并
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={tagActionBusy !== null}
                        onClick={() => void runTagAction('block', item.tag)}
                      >
                        {busy ? '处理中…' : '屏蔽'}
                      </Button>
                    </div>
                  </div>
                );
              })}
              </div>
              {candidateTotalPages > 1 && (
                <div className="mt-3 flex items-center justify-center gap-2 text-[12px] text-slate-500">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentCandidatePage <= 1}
                    onClick={() =>
                      setCandidatePage(Math.max(1, currentCandidatePage - 1))
                    }
                  >
                    上一页
                  </Button>
                  <span className="tabular-nums">
                    第 {currentCandidatePage} / {candidateTotalPages} 页
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentCandidatePage >= candidateTotalPages}
                    onClick={() =>
                      setCandidatePage(
                        Math.min(
                          candidateTotalPages,
                          currentCandidatePage + 1,
                        ),
                      )
                    }
                  >
                    下一页
                  </Button>
                </div>
              )}
            </>
          )}
        </CollapsibleSection>

        <AdminUserManager />

        <AdminInviteCodes />

        <CollapsibleSection
          id="runtime"
          title="刷新与运行时配置"
          description="全局刷新间隔、AI 接口、代理与管理员密码都在这里设置。保存后立即生效；标注「需重建容器」的容器级参数除外。这里的修改优先于服务器 .env；未在后台修改过的项会读取 .env，修改 .env 后需重建容器才会生效。"
          defaultOpen={false}
        >
          <div className="mt-4 space-y-4">
            {runtimeGroups.map(([group, fields]) =>
              group === '通知渠道' ? (
                <div key={group}>
                  <h3 className="text-xs font-semibold text-slate-700">
                    {group}
                  </h3>
                  <NotificationSettings
                    fields={fields}
                    values={runtimeValues}
                    onChange={(key, value) =>
                      setRuntimeValues((previous) => ({
                        ...previous,
                        [key]: value,
                      }))
                    }
                    onTest={(kind) => void testNotify(kind)}
                    busy={notifyBusy}
                    result={notifyResult}
                  />
                </div>
              ) : (
              <div key={group}>
                <h3 className="text-xs font-semibold text-slate-700">
                  {group}
                </h3>
                {group === 'AI 改写与搜索' && (
                  <div className="mt-2 space-y-1 rounded-xl border border-line bg-slate-50 px-3 py-2 text-[12px] text-slate-600">
                    <div className="font-medium text-slate-700">实际调用模型</div>
                    <div>
                      AI 改写：{runtimeValues.LLM_MODEL?.trim() || '未配置（AI 改写关闭）'}
                      {runtimeValues.LLM_MODEL?.trim() ? '' : ''}
                    </div>
                    <div>
                      AI 搜索精排：
                      {runtimeValues.AI_SEARCH_MODEL?.trim() ||
                        `同改写（${runtimeValues.LLM_MODEL?.trim() || '未配置'}）`}
                    </div>
                    <div>
                      AI 判重：
                      {runtimeValues.DEDUPE_AI_MODEL?.trim() ||
                        `同改写（${runtimeValues.LLM_MODEL?.trim() || '未配置'}）`}
                    </div>
                    <div className="text-[12px] text-slate-400">
                      以上为当前生效值；优惠列表里的「AI 模型」是入库当时的记录，历史条目不会变。
                    </div>
                    {(data?.aiUsage?.length ?? 0) > 0 && (
                      <div className="mt-2 border-t border-line pt-1">
                        <div className="mb-1 font-medium text-slate-700">
                          最近 AI 调用
                        </div>
                        <div className="space-y-0.5 font-mono text-[12px] leading-4">
                          {data!.aiUsage.slice(0, 8).map((call, index) => (
                            <div key={`${call.at}-${index}`}>
                              {call.at.slice(11, 19)} {call.purpose} → {call.model}
                              {call.ok ? '' : ` 失败${call.note ? `(${call.note})` : ''}`}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {group === '网络代理（Resin）' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-slate-50 px-3 py-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void testResin()}
                      disabled={resinBusy}
                    >
                      {resinBusy ? (
                        <LoaderCircle
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      )}
                      测试 Resin 出口
                    </Button>
                    <span className="text-[12px] text-slate-500">
                      {resinResult ??
                        '先保存上面的配置，再点这里确认代理能否真正出网'}
                    </span>
                  </div>
                )}
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  {fields.map((field) => {
                    const inactive =
                      field.key === 'AI_SEARCH_DAYS' &&
                      (runtimeValues.AI_SEARCH_SCOPE ?? 'active') !== 'days';

                    return (
                    <label
                      key={field.key}
                      className={cn(
                        'min-w-0 text-[12px] text-slate-500',
                        field.type === 'textarea' && 'sm:col-span-2',
                      )}
                    >
                      <span className="flex flex-wrap items-center gap-1.5">
                        {field.label}
                        {field.restartRequired && (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] text-amber-700">
                            需重建容器
                          </span>
                        )}
                        {field.key.startsWith('AI_TAGS_') && (
                          <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] text-sky-700">
                            需重新打标
                          </span>
                        )}
                        <span
                          className={cn(
                            'rounded-full border px-1.5 py-0.5 text-[9px]',
                            field.source === 'admin'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-line bg-slate-50 text-slate-500',
                          )}
                        >
                          {field.source === 'admin'
                            ? '后台生效'
                            : field.source === 'env'
                              ? '.env 生效'
                              : '默认值'}
                        </span>
                        {field.secret && field.configured && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] text-emerald-700">
                            已设置
                          </span>
                        )}
                      </span>

                      {field.type === 'select' ? (
                        <select
                          value={runtimeValues[field.key] ?? ''}
                          onChange={(event) =>
                            setRuntimeValues((previous) => ({
                              ...previous,
                              [field.key]: event.target.value,
                            }))
                          }
                          className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink transition-colors hover:border-slate-300 focus:border-slate-400"
                        >
                          {(field.options ?? []).map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : field.type === 'textarea' ? (
                        <textarea
                          rows={6}
                          value={runtimeValues[field.key] ?? ''}
                          placeholder={field.description}
                          onChange={(event) =>
                            setRuntimeValues((previous) => ({
                              ...previous,
                              [field.key]: event.target.value,
                            }))
                          }
                          className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm leading-relaxed text-ink transition-colors hover:border-slate-300 focus:border-slate-400"
                        />
                      ) : (
                        <Input
                          type={
                            field.type === 'password'
                              ? 'password'
                              : field.type === 'number'
                                ? 'number'
                                : 'text'
                          }
                          min={field.min}
                          max={field.max}
                          value={runtimeValues[field.key] ?? ''}
                          placeholder={
                            field.secret && field.configured
                              ? '已设置，留空保持不变'
                              : field.description
                          }
                          onChange={(event) =>
                            setRuntimeValues((previous) => ({
                              ...previous,
                              [field.key]: event.target.value,
                            }))
                          }
                          className="mt-1"
                          disabled={inactive}
                        />
                      )}

                      <span className="mt-1 block text-[12px] leading-relaxed text-slate-400">
                        {inactive
                          ? '当前「AI 搜索范围」为所有在架优惠，此项不生效；切换为按天数后才使用。'
                          : field.description}
                        {field.key.startsWith('AI_TAGS_') && (
                          <span className="mt-0.5 block text-amber-600">
                            只对之后新打标的优惠生效；要让存量数据按新配置更新，请在「品类标签」里点「重新打标」。
                          </span>
                        )}
                      </span>
                    </label>
                    );
                  })}
                </div>
              </div>
              ),
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {saveState && (
              <span
                className={cn(
                  'text-[12px]',
                  saveState.type === 'ok'
                    ? 'text-emerald-600'
                    : 'text-red-600',
                )}
                role={saveState.type === 'ok' ? 'status' : 'alert'}
              >
                {saveState.text}
              </span>
            )}
            <Button onClick={save} disabled={saving}>
              {saving ? (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              {saving ? '保存中' : '保存全部设置'}
            </Button>
          </div>
        </CollapsibleSection>
      </main>
    </div>
  );
}
