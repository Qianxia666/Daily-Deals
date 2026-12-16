'use client';

import { RefreshCw } from 'lucide-react';

import type { AdminData } from '@/lib/types';
import { cn } from '@/lib/utils';

import { Button } from '../../ui/button';
import { CollapsibleSection } from '../../ui/collapsible-section';

/**
 * 「品类标签」面板（原 admin-dashboard.tsx 的 id="tags" 分区）。
 *
 * 纯展示 + 回调：补全 / 重新打标的请求、进行中标志、轮询与 notice 仍由
 * admin-dashboard.tsx 持有；本组件不持有 state、不发起请求、不直接 fetch，
 * 只把 data / backfillingTags / backfillTags 映射成 UI。
 *
 * 缩进说明：JSX 自 admin-dashboard.tsx:1372–1480 原样迁入，保留原有 8 空格
 * 基准缩进，不单独跑 Prettier 重排，以便用 sed + diff 自证「拆分零差异」。
 */
export interface TagsPanelProps {
  /** 管理后台聚合数据；首屏未就绪时为 null（面板内各处用可选链兜底）。 */
  data: AdminData | null;
  /** 「补全标签 / 重新打标」是否在飞行中（由上层状态维护）。 */
  backfillingTags: boolean;
  /** 触发补全；force=true 表示「重新打标」（上层已内置在飞短路与二次确认）。 */
  backfillTags: (force?: boolean) => Promise<void>;
}

/** 「重新打标」按钮的恒常说明；按钮不可点时改用不可点原因。 */
const RETAG_HINT =
  '修改词表或提议标签配置后，用此按钮让存量条目按新配置重新打标';

export function TagsPanel({
  data,
  backfillingTags,
  backfillTags,
}: TagsPanelProps) {
  const loading = data === null;
  const tags = data?.tags;
  const running = backfillingTags || Boolean(tags?.running);
  const error = tags?.lastError ?? null;
  const pending = tags?.pending ?? 0;
  const batchTotal = tags?.batchTotal ?? 0;
  const processed = tags?.processed ?? 0;
  const percent =
    batchTotal > 0 ? Math.min(100, Math.round((processed / batchTotal) * 100)) : 0;
  const progressText =
    batchTotal > 0
      ? `已处理 ${processed} / ${batchTotal} 条（${percent}%）`
      : '正在处理，总量待定';

  const backfillDisabled = running || !tags?.enabled || pending === 0;
  const retagDisabled = running || !tags?.enabled;
  /** 单一不可点原因（供两个按钮共用一条可见文案 + aria-describedby）。 */
  const actionHint = loading
    ? '正在加载标签状态，加载完成后可用'
    : running
      ? '标签补全进行中，完成前不可再次触发'
      : !tags?.enabled
        ? '标签功能未开启，开启后才能补全或重新打标'
        : pending === 0
          ? '暂无待处理标签，无需补全'
          : null;

  return (
        // 以下 JSX 自 admin-dashboard.tsx:1372–1480 迁入，文案与拆分时一致；
        // 复核轮已补三态（loading 骨架 / 空态文案 / error role="alert" + 重试）与进度条 ARIA。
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
                disabled={backfillDisabled}
                aria-busy={running}
                title={backfillDisabled && actionHint ? actionHint : undefined}
                aria-describedby={
                  backfillDisabled && actionHint ? 'tags-action-hint' : undefined
                }
              >
                <RefreshCw
                  className={cn('h-4 w-4', running && 'animate-spin')}
                  aria-hidden="true"
                />
                {running ? '补全中' : '补全标签'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void backfillTags(true)}
                disabled={retagDisabled}
                aria-label="重新打标（按新配置重新处理存量条目）"
                aria-describedby={
                  retagDisabled && actionHint ? 'tags-action-hint' : undefined
                }
                title={retagDisabled && actionHint ? actionHint : RETAG_HINT}
              >
                重新打标
              </Button>
              {actionHint ? (
                <span
                  id="tags-action-hint"
                  className="text-caption text-label-2"
                >
                  {actionHint}
                </span>
              ) : null}
            </div>
          }
          defaultOpen={false}
        >
          {loading ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-3" aria-busy="true">
              <p className="sr-only">正在加载标签状态…</p>
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  aria-hidden="true"
                  className="h-9 animate-pulse rounded-xl border border-line bg-surface-2"
                />
              ))}
            </div>
          ) : (
            <div className="mt-3 grid gap-2 text-caption text-ink sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                状态：
                <span
                  className={cn(
                    'font-medium',
                    tags?.enabled ? 'text-success' : 'text-label-2',
                  )}
                >
                  {tags?.enabled ? '已开启' : '已关闭'}
                </span>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                已标注：
                <span className="font-medium tabular-nums text-ink">
                  {tags?.tagged ?? 0}
                </span>{' '}
                / {tags?.total ?? 0} 条
              </div>
              <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                待补全：
                <span className="font-medium tabular-nums text-ink">
                  {pending}
                </span>{' '}
                条
                {pending === 0 ? (
                  <span className="text-label-2">（暂无待处理标签）</span>
                ) : null}
              </div>
            </div>
          )}

          {!loading && tags?.running ? (
            <div className="mt-3">
              <div className="flex items-center justify-between text-caption text-label-2">
                {/* 处理进度已在下方 progressbar 的 aria-valuetext 里播报，此处不重复朗读。 */}
                <span aria-hidden="true">
                  处理中：{processed} / {batchTotal}
                </span>
                <span>
                  新增 {tags.taggedThisRun}，失败 {tags.failedThisRun}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="标签补全进度"
                aria-valuemin={0}
                aria-valuemax={batchTotal > 0 ? batchTotal : undefined}
                aria-valuenow={batchTotal > 0 ? processed : undefined}
                aria-valuetext={progressText}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
              >
                <div
                  className="h-full rounded-full bg-gold transition-all"
                  style={{ width: `${percent}%` }}
                  aria-hidden="true"
                />
              </div>
            </div>
          ) : null}

          {!loading && error ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p role="alert" className="text-caption text-danger">
                标签补全失败：{error}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void backfillTags()}
                disabled={backfillDisabled}
              >
                重试
              </Button>
            </div>
          ) : null}
        </CollapsibleSection>
  );
}
