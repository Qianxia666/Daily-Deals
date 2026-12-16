'use client';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

import { formatDateTime } from '@/lib/format';
import type {
  AdminData,
  AdminSource,
  SourceKind,
  SourceProxy,
  SourceState,
} from '@/lib/types';
import { cn } from '@/lib/utils';

import { Button } from '../../ui/button';
import { CollapsibleSection } from '../../ui/collapsible-section';
import { Input } from '../../ui/input';
import { Switch } from '../../ui/switch';

/** 来源类型 → 展示名。自 admin-dashboard.tsx 原样迁入，仅本面板使用。 */
const KIND_LABELS: Record<SourceKind, string> = {
  rss: 'RSS / Atom',
  epic: 'Epic 官方接口',
  linuxdo: 'linux.do 专用',
  xianbao: '线报酷专用',
  sina_weibo: '微博镜像专用',
  ai_html: 'AI 网页抓取',
};

const PROXY_OPTIONS: { value: SourceProxy; label: string }[] = [
  { value: 'inherit', label: '跟随全局' },
  { value: 'on', label: '强制走 Resin' },
  { value: 'off', label: '强制直连' },
];

const PROXY_LABELS: Record<SourceProxy, string> = {
  inherit: '代理跟随全局',
  on: '走 Resin',
  off: '直连',
};

/* ── 面板数值常量（Q-24）：原先散落各处的魔法数集中在这里，改口径只动这一块 ── */

/** 未拿到全局间隔时的兜底分钟数（与后端默认值一致）。 */
const DEFAULT_GLOBAL_INTERVAL_MINUTES = 120;
/** 独立刷新间隔输入的合法区间；与 Input 的 min/max 同源，避免两处各写一遍。 */
const REFRESH_MINUTES_MIN = 5;
const REFRESH_MINUTES_MAX = 1440;
/** 来源名称输入长度上限。 */
const SOURCE_NAME_MAX_LENGTH = 30;
/** AI 描述文本长度上限。 */
const AI_PROMPT_MAX_LENGTH = 500;
/** progress=0 时进度条保留的最小可见宽度（百分比）。 */
const PROGRESS_BAR_MIN_PERCENT = 3;

/* ── 纯函数：解析 / 守卫 / 合并（无 React 依赖，便于单测） ─────────────── */

/**
 * Q-26：`value as SourceKind` 的运行时守卫，替掉裸断言。
 * 合法集合直接复用 KIND_LABELS 的键，不再复制一份枚举，避免两处漂移。
 */
function isSourceKind(value: string): value is SourceKind {
  return Object.prototype.hasOwnProperty.call(KIND_LABELS, value);
}

/** 把 select 的字符串值收窄成 SourceKind，非法值回落到调用方给的 fallback。 */
function toSourceKind(value: string, fallback: SourceKind): SourceKind {
  return isSourceKind(value) ? value : fallback;
}

/** 把 select 的字符串值收窄成筛选器（含 'all'），非法值回落到「全部类型」。 */
function toSourceKindFilter(value: string): SourceKindFilter {
  if (value === 'all') return 'all';
  return isSourceKind(value) ? value : 'all';
}

/**
 * 出站代理三态的运行时守卫：合法集合直接复用 PROXY_OPTIONS，
 * 替掉 `event.target.value as SourceProxy` 的裸断言。
 */
function isProxyMode(value: string): value is SourceProxy {
  return PROXY_OPTIONS.some((option) => option.value === value);
}

/** 把 select 的字符串值收窄成 SourceProxy，非法值保持原选择不丢失。 */
function toProxyMode(value: string, fallback: SourceProxy): SourceProxy {
  return isProxyMode(value) ? value : fallback;
}

/**
 * Q-20：解析「独立刷新间隔」输入。
 * - 空串 → null（跟随全局）
 * - 非数字 / NaN → null（回落默认值，避免 NaN 被 JSON.stringify 变成 null 后无法排查）
 * - 其余 clamp 到 [REFRESH_MINUTES_MIN, REFRESH_MINUTES_MAX]
 * 注意 0 是合法数字输入，不走 falsy 判空，会按区间下限收敛而不是被当成空值。
 */
function parseRefreshMinutes(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  const parsed = Number.parseInt(text, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(REFRESH_MINUTES_MAX, Math.max(REFRESH_MINUTES_MIN, parsed));
}

/**
 * 服务端每轮都能给出权威值的字段：必须以服务端为准，否则会显示过期状态。
 * （只作类型约束，避免 eslint 把「仅作类型使用的常量」报成 unused。）
 */
type ServerAuthoritativeField =
  | 'ok'
  | 'error'
  | 'count'
  | 'fetchedAt'
  | 'activeCount'
  | 'builtin';

/** 用户可就地编辑、但要等「保存全部设置」才落库的字段。 */
type SourceDraftField =
  | 'name'
  | 'url'
  | 'kind'
  | 'refreshMinutes'
  | 'state'
  | 'proxy';

function pickAuthoritativeFields(
  source: AdminSource,
): Pick<AdminSource, ServerAuthoritativeField> {
  return {
    ok: source.ok,
    error: source.error,
    count: source.count,
    fetchedAt: source.fetchedAt,
    activeCount: source.activeCount,
    builtin: source.builtin,
  };
}

function pickDraftFields(
  source: AdminSource,
): Pick<AdminSource, SourceDraftField> {
  return {
    name: source.name,
    url: source.url,
    kind: source.kind,
    refreshMinutes: source.refreshMinutes,
    state: source.state,
    proxy: source.proxy,
  };
}

/**
 * Q-28：轮询/重新加载拿回的服务端快照不应覆盖用户尚未保存的草稿。
 * 合并规则（按字段分组，而非整体替换）：
 * - 成员集合与顺序：以 serverSources 为准（服务端权威，已删除的来源不会复活）；
 * - 用户草稿字段：dirtyIds 里的来源保留 localSources 的值（name/url/kind/refreshMinutes/state/proxy）；
 * - 抓取结果字段：始终用服务端值（ok/error/count/fetchedAt/activeCount/builtin）。
 * 调用方（admin-dashboard.tsx 的 applyPayload）需要把自己维护的「已编辑来源 id 集合」传进来。
 */
export function mergeServerSources(
  serverSources: readonly AdminSource[],
  localSources: readonly AdminSource[],
  dirtyIds: ReadonlySet<string>,
): AdminSource[] {
  const localById = new Map(localSources.map((item) => [item.id, item]));
  return serverSources.map((serverItem) => {
    const draft = dirtyIds.has(serverItem.id)
      ? localById.get(serverItem.id)
      : undefined;
    if (!draft) return serverItem;
    return {
      ...serverItem,
      ...pickDraftFields(draft),
      ...pickAuthoritativeFields(serverItem),
    };
  });
}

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

/** AI 添加来源任务的进度快照。admin-dashboard.tsx 的轮询复用此类型。 */
export interface AiImportJob {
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

/**
 * AI 抓来的 `items[].link` 来自外部内容，直接透传给 `href` 等于让远端决定前端执行什么：
 * `href="javascript:alert(1)"` 在点击时仍会执行脚本，`rel="noreferrer noopener"`
 * 只挡 `window.opener` 与 Referer 泄漏，拦不住伪协议本身。因此这里做协议白名单，
 * 只放行解析后为 http:/https: 的地址，其余（javascript:、data:、vbscript: 等）退回纯文本。
 *
 * 协议相对的 `//host/path` 解析后协议继承基址（https:），落点仍是外部 http(s) 站点，
 * 不具备脚本执行能力，故按白名单放行。
 *
 * `base` 默认是固定占位域，布尔判定与页面 origin 无关；调用方传入本次抓取地址后，
 * 抓取结果里的站内相对路径（`/relative/path`）才能补全成可点击的绝对地址。
 */
export function safeHttpHref(
  value: string,
  base = 'https://source.invalid',
): string | null {
  const raw = value.trim();
  if (!raw) return null;

  try {
    // 基址默认固定占位：判定结果不依赖当前页面 origin，可在 Node 里直接调用做回归断言。
    const url = new URL(raw, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // 返回解析后的绝对地址：校验对象与 href 落地对象必须是同一个 URL。
    // `//evil.com/x` 归一化为 `https://evil.com/x`，不再原样输出。
    return url.href;
  } catch {
    // base 非法（如 'not a url'）时 new URL 抛错：降级为纯文本，绝不返回可落地的 href。
    return null;
  }
}

/** 来源状态 → 展示名。admin-dashboard.tsx 的批量操作提示复用。 */
export const STATE_LABELS: Record<SourceState, string> = {
  active: '启用',
  paused: '已停用',
  removed: '已移除',
};

export type SourceStatusFilter = 'all' | 'ok' | 'error' | 'paused' | 'removed';
export type SourceKindFilter = 'all' | SourceKind;

/** 新建来源表单的受控草稿；state 仍留在 admin-dashboard.tsx。 */
export interface NewSourceDraft {
  name: string;
  id: string;
  url: string;
  kind: SourceKind;
  refreshMinutes: string;
}

function StatusBadge({ ok }: { ok: boolean | null }) {
  const label = ok === null ? '未抓取' : ok ? '正常' : '异常';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium leading-4',
        ok === null && 'border-line bg-slate-50 text-slate-500',
        ok === true &&
          'border-emerald-200 bg-emerald-50 text-success',
        ok === false && 'border-red-200 bg-red-50 text-danger',
      )}
    >
      {label}
    </span>
  );
}

/**
 * 「来源管理」面板（admin-dashboard.tsx 中 `<CollapsibleSection id="sources">` 整块）。
 * 纯展示 + 事件上抛：所有 state 与请求逻辑仍留在 admin-dashboard.tsx，
 * 这里只接收当前值（data/sources/…）与回调（on*），不做任何请求。
 */
export interface SourcesPanelProps {
  data: AdminData | null;
  loading: boolean;
  sources: AdminSource[];
  sourceStats: { ok: number; error: number; paused: number; removed: number };
  proxyStats: { on: number; off: number; inherit: number };
  sourceKindOptions: SourceKind[];
  visibleSources: AdminSource[];
  sourceQuery: string;
  setSourceQuery: (value: string) => void;
  sourceStatusFilter: SourceStatusFilter;
  setSourceStatusFilter: (value: SourceStatusFilter) => void;
  sourceKindFilter: SourceKindFilter;
  setSourceKindFilter: (value: SourceKindFilter) => void;
  expandedSources: Set<string>;
  selectedSources: Set<string>;
  setSelectedSources: Dispatch<SetStateAction<Set<string>>>;
  batchBusy: boolean;
  saving: boolean;
  adding: boolean;
  newSource: NewSourceDraft;
  setNewSource: Dispatch<SetStateAction<NewSourceDraft>>;
  aiText: string;
  setAiText: (value: string) => void;
  aiJob: AiImportJob | null;
  aiBusy: boolean;
  aiName: string;
  setAiName: (value: string) => void;
  aiRefresh: string;
  setAiRefresh: (value: string) => void;
  /** 重新拉取 /api/admin/data。 */
  onReload: () => Promise<void>;
  onToggleExpanded: (id: string) => void;
  onToggleSelected: (id: string) => void;
  onSelectAllVisible: () => void;
  onBatchSetState: (state: SourceState) => void;
  onBatchRestore: () => Promise<void>;
  onBatchDelete: () => Promise<void>;
  /** 调整来源在首页的排序（index 为在 sources 中的真实下标）。 */
  onMove: (index: number, delta: number) => void;
  /** 就地编辑单个来源（不会落库，等「保存全部设置」）。 */
  onPatchSource: (id: string, patch: Partial<AdminSource>) => void;
  onRestoreSource: (source: AdminSource) => Promise<void>;
  onRemoveSource: (source: AdminSource) => Promise<void>;
  onStartAiImport: () => Promise<void>;
  onCancelAiImport: () => Promise<void>;
  onConfirmAiImport: () => Promise<void>;
  onAddSource: () => Promise<void>;
  /** 保存全部设置（含排序、状态、独立间隔、代理）。 */
  onSave: () => Promise<void>;
}

export function SourcesPanel({
  data,
  loading,
  sources,
  sourceStats,
  proxyStats,
  sourceKindOptions,
  visibleSources,
  sourceQuery,
  setSourceQuery,
  sourceStatusFilter,
  setSourceStatusFilter,
  sourceKindFilter,
  setSourceKindFilter,
  expandedSources,
  selectedSources,
  setSelectedSources,
  batchBusy,
  saving,
  adding,
  newSource,
  setNewSource,
  aiText,
  setAiText,
  aiJob,
  aiBusy,
  aiName,
  setAiName,
  aiRefresh,
  setAiRefresh,
  onReload,
  onToggleExpanded,
  onToggleSelected,
  onSelectAllVisible,
  onBatchSetState,
  onBatchRestore,
  onBatchDelete,
  onMove,
  onPatchSource,
  onRestoreSource,
  onRemoveSource,
  onStartAiImport,
  onCancelAiImport,
  onConfirmAiImport,
  onAddSource,
  onSave,
}: SourcesPanelProps) {
  // Q-02：首屏（还没有任何 data）先给骨架，避免闪一下「空态」再跳成列表。
  const showSkeleton = loading && data === null;
  // Q-02：加载结束仍没有 data → 首屏失败（后端不可达 / 接口报错），给可重试的错误态。
  const loadFailed = !loading && data === null;
  // Q-24：全局间隔的兜底只在这里做一次，模板里不再重复写 `?? 120`。
  const globalIntervalMinutes =
    data?.globalIntervalMinutes ?? DEFAULT_GLOBAL_INTERVAL_MINUTES;
  // Q-21：进循环前建一次索引，替代循环内对 sources 的 findIndex（O(n·m) → O(n+m)）。
  const sourceIndexById = new Map<string, number>(
    sources.map((source, index) => [source.id, index]),
  );

  /** Q-19：新建来源草稿的统一更新入口，消掉四处重复的 `setNewSource(prev => …)`。 */
  function patchNewSource(patch: Partial<NewSourceDraft>) {
    setNewSource((previous) => ({ ...previous, ...patch }));
  }

  return (
    <CollapsibleSection
      id="sources"
      title="来源管理"
      description="调整首页顺序、停用来源、修改地址，或为单个来源设置独立刷新间隔（留空使用全局间隔）。停用后停止抓取并保留数据；移除会清空条目但可在「已移除」里恢复。每个来源的「出站代理」可以单独设为跟随全局 / 强制走 Resin / 强制直连——只让被墙的站点走代理，其余直连最省节点流量。"
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => void onReload()}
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
      {showSkeleton ? (
        <div className="mt-3 space-y-2" aria-busy="true">
          <p className="sr-only">正在加载来源列表…</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[0, 1, 2, 3, 4].map((index) => (
              <div
                key={index}
                aria-hidden="true"
                className="h-14 animate-pulse rounded-xl border border-line bg-surface-2"
              />
            ))}
          </div>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              aria-hidden="true"
              className="h-14 animate-pulse rounded-xl border border-line bg-surface-3"
            />
          ))}
        </div>
      ) : loadFailed ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p role="alert" className="text-caption text-danger">
            来源列表加载失败：暂时取不到
            <span className="whitespace-nowrap"> /api/admin/data </span>
            ，请重试
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void onReload()}
            disabled={loading}
          >
            重试
          </Button>
        </div>
      ) : (
        <>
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
            // Q-26：'all' | SourceKind 的收窄同样走守卫，不再直接 as。
            setSourceKindFilter(toSourceKindFilter(event.target.value))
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
          onClick={onSelectAllVisible}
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
            onClick={() => onBatchSetState('paused')}
            disabled={batchBusy}
          >
            批量停用
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onBatchSetState('active')}
            disabled={batchBusy}
          >
            批量启用
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onBatchRestore()}
            disabled={batchBusy}
          >
            批量恢复
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onBatchDelete()}
            disabled={batchBusy}
            className="text-danger"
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
            {sources.length === 0
              ? '还没有任何来源：展开下方「添加网站来源」新增第一个，或用「用一句话添加来源（AI）」识别站点'
              : '没有符合筛选条件的来源'}
          </p>
        ) : null}
        {visibleSources.map((source) => {
          const expanded = expandedSources.has(source.id);
          // Q-21：直接查循环外建好的索引，-1 表示不在 sources 里（筛选与排序按钮据此禁用）。
          const realIndex = sourceIndexById.get(source.id) ?? -1;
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
                onChange={() => onToggleSelected(source.id)}
                aria-label={`选择 ${source.name}`}
                className="mt-1.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-slate-900"
              />
              <button
                type="button"
                onClick={() => onToggleExpanded(source.id)}
                className="min-w-0 flex-1 cursor-pointer text-left"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium text-ink">
                    {source.name}
                  </span>
                  <StatusBadge ok={source.ok} />
                  <span className="text-[12px] text-slate-500">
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
                          ? 'border-red-200 bg-red-50 text-danger'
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
                    : `全局 ${globalIntervalMinutes} 分钟`}{' '}
                  · {KIND_LABELS[source.kind] ?? source.kind}
                  {source.proxy !== 'inherit' && ` · ${PROXY_LABELS[source.proxy]}`}
                </p>
                {source.ok === false && (
                  <p className="mt-1 truncate text-[12px] leading-relaxed text-danger">
                    异常：{source.error ?? '未知错误'}
                  </p>
                )}
              </button>

              <div className="flex shrink-0 items-center gap-1">
                {source.state === 'removed' ? (
                  <button
                    type="button"
                    aria-label={`恢复 ${source.name}`}
                    onClick={() => void onRestoreSource(source)}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-emerald-200 bg-white text-success transition-colors hover:bg-emerald-50"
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
                        onPatchSource(source.id, {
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
                      onClick={() => onToggleExpanded(source.id)}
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
                  onClick={() => void onRemoveSource(source)}
                  disabled={source.state === 'removed'}
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-red-200 bg-white text-danger transition-colors hover:bg-red-50 disabled:pointer-events-none disabled:opacity-40"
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
                  onClick={() => onMove(realIndex, -1)}
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`下移 ${source.name}`}
                  disabled={realIndex < 0 || realIndex >= sources.length - 1}
                  onClick={() => onMove(realIndex, 1)}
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
                  maxLength={SOURCE_NAME_MAX_LENGTH}
                  onChange={(event) =>
                    onPatchSource(source.id, { name: event.target.value })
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
                      onPatchSource(source.id, {
                        // Q-26：走 isSourceKind 守卫，非法 DOM 值保持原类型不写脏数据。
                        kind: toSourceKind(event.target.value, source.kind),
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
                    onPatchSource(source.id, { url: event.target.value })
                  }
                  className="mt-1"
                />
              </label>
              <label className="min-w-0 text-[12px] text-slate-500">
                独立刷新间隔（分钟）
                <Input
                  type="number"
                  min={REFRESH_MINUTES_MIN}
                  max={REFRESH_MINUTES_MAX}
                  value={source.refreshMinutes ?? ''}
                  placeholder={`留空 = 全局 ${globalIntervalMinutes}`}
                  onChange={(event) => {
                    // Q-20：解析 / NaN 判定 / 区间 clamp 全部收进 parseRefreshMinutes，
                    // 非法输入回落 null（跟随全局），不再让 NaN 漏进 payload。
                    const refreshMinutes = parseRefreshMinutes(
                      event.target.value,
                    );
                    onPatchSource(source.id, { refreshMinutes });
                  }}
                  className="mt-1"
                />
              </label>
              <label className="min-w-0 text-[12px] text-slate-500">
                出站代理
                <select
                  value={source.proxy}
                  onChange={(event) =>
                    onPatchSource(source.id, {
                      proxy: toProxyMode(event.target.value, source.proxy),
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
                    onPatchSource(source.id, {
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
            maxLength={AI_PROMPT_MAX_LENGTH}
            rows={3}
            placeholder="例如：添加「什么值得买」https://post.smzdm.com/ ，每 60 分钟刷新一次"
            className="mt-1 w-full resize-y rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink transition-colors placeholder:text-slate-600 hover:border-slate-300 focus:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          />
        </label>

        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {aiJob?.status === 'running' && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onCancelAiImport()}
            >
              取消
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => void onStartAiImport()}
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
              <span className="text-slate-500">{aiJob.progress}%</span>
              {aiJob.status === 'failed' && (
                <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[12px] text-danger">
                  失败
                </span>
              )}
              {aiJob.status === 'cancelled' && (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[12px] text-slate-500">
                  已取消
                </span>
              )}
              {aiJob.status === 'done' && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[12px] text-success">
                  完成
                </span>
              )}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={cn(
                  'h-full rounded-full transition-all',
                  aiJob.status === 'failed'
                    ? 'bg-danger'
                    : aiJob.status === 'done'
                      ? 'bg-success'
                      : 'bg-gold',
                )}
                style={{ width: `${Math.max(PROGRESS_BAR_MIN_PERCENT, aiJob.progress)}%` }}
              />
            </div>

            <div className="mt-2 max-h-32 overflow-y-auto rounded-lg bg-slate-50 p-2 text-[12px] leading-relaxed text-slate-600">
              {aiJob.logs.length === 0 ? (
                <p>等待开始…</p>
              ) : (
                aiJob.logs.map((entry, index) => (
                  <p key={`${entry.at}-${index}`}>{entry.text}</p>
                ))
              )}
            </div>

            {aiJob.error && (
              <p className="mt-2 text-[12px] text-danger">{aiJob.error}</p>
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
                      maxLength={SOURCE_NAME_MAX_LENGTH}
                      onChange={(event) => setAiName(event.target.value)}
                      className="mt-1"
                    />
                  </label>
                  <label className="min-w-0 text-[12px] text-slate-500">
                    刷新间隔（分钟）
                    <Input
                      type="number"
                      min={REFRESH_MINUTES_MIN}
                      max={REFRESH_MINUTES_MAX}
                      value={aiRefresh}
                      placeholder={`留空 = 全局 ${globalIntervalMinutes}`}
                      onChange={(event) => setAiRefresh(event.target.value)}
                      className="mt-1"
                    />
                  </label>
                </div>
                <p className="mt-2 truncate text-[12px] text-slate-500">
                  抓取地址：{aiJob.result.fetchUrl}
                </p>
                <ol role="list" className="mt-2 space-y-1">
                  {aiJob.result.items.map((item, index) => {
                    // 先规范化再落地：href 与校验对象是同一个绝对 http(s) URL。
                    // 基址取本次抓取地址，抓取结果里的站内相对路径才能补全为可点击地址。
                    const href = safeHttpHref(item.link, aiJob.result!.fetchUrl);
                    return (
                      <li
                        key={`${item.link}-${index}`}
                        className="flex gap-1 text-[12px] text-slate-700"
                      >
                        <span className="shrink-0 text-slate-500" aria-hidden="true">
                          {index + 1}.
                        </span>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer noopener"
                            title={item.title}
                            className="min-w-0 truncate underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                          >
                            {item.title}
                            <span className="sr-only">（在新窗口打开）</span>
                          </a>
                        ) : (
                          <span className="min-w-0 truncate" title={item.link}>
                            {item.title}
                            <span className="text-slate-500">（链接不可用：{item.link}）</span>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <div className="mt-2 flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => void onConfirmAiImport()}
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
              maxLength={SOURCE_NAME_MAX_LENGTH}
              placeholder="例如：什么值得买"
              onChange={(event) => patchNewSource({ name: event.target.value })}
              className="mt-1"
            />
          </label>
          <label className="min-w-0 text-[12px] text-slate-500">
            标识（可选）
            <Input
              value={newSource.id}
              placeholder="留空自动生成；填已移除来源的标识可直接恢复"
              onChange={(event) => patchNewSource({ id: event.target.value })}
              className="mt-1"
            />
          </label>
          <label className="min-w-0 text-[12px] text-slate-500 sm:col-span-2">
            RSS / 接口地址
            <Input
              value={newSource.url}
              placeholder="https://example.com/feed/"
              onChange={(event) => patchNewSource({ url: event.target.value })}
              className="mt-1"
            />
          </label>
          <label className="min-w-0 text-[12px] text-slate-500">
            类型
            <select
              value={newSource.kind}
              onChange={(event) =>
                // Q-26：不再 as SourceKind；Q-19：更新走 patchNewSource。
                patchNewSource({
                  kind: toSourceKind(event.target.value, newSource.kind),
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
          </label>
          <label className="min-w-0 text-[12px] text-slate-500">
            独立刷新间隔（分钟）
            <Input
              type="number"
              min={REFRESH_MINUTES_MIN}
              max={REFRESH_MINUTES_MAX}
              value={newSource.refreshMinutes}
              placeholder={`留空 = 全局 ${globalIntervalMinutes}`}
              onChange={(event) =>
                patchNewSource({ refreshMinutes: event.target.value })
              }
              className="mt-1"
            />
          </label>
        </div>
        <div className="mt-2 flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void onAddSource()}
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
        <Button onClick={onSave} disabled={saving}>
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
        </>
      )}
    </CollapsibleSection>
  );
}
