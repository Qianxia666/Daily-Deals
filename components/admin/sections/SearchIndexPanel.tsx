'use client';

import { RefreshCw } from 'lucide-react';

import { formatDateTime } from '@/lib/format';
import type { AdminData } from '@/lib/types';
import { cn } from '@/lib/utils';

import { Button } from '../../ui/button';
import { CollapsibleSection } from '../../ui/collapsible-section';

/**
 * 「搜索索引」面板（原 admin-dashboard.tsx 的 id="search-index" 分区）。
 *
 * 纯展示 + 回调：重建请求、进行中标志、轮询与 notice 仍由 admin-dashboard.tsx 持有，
 * 本组件不持有 state、不发起请求，只把 data / rebuildingIndex / rebuildIndex 映射成 UI。
 */
export interface SearchIndexPanelProps {
  /** 管理后台聚合数据；首屏未就绪时为 null（面板内各处用可选链兜底）。 */
  data: AdminData | null;
  /** 重建请求是否在飞行中（由上层状态维护）。 */
  rebuildingIndex: boolean;
  /** 触发索引重建并轮询直到结束；幂等（上层已有 rebuildingIndex 短路）。 */
  rebuildIndex: () => Promise<void>;
}

export function SearchIndexPanel({
  data,
  rebuildingIndex,
  rebuildIndex,
}: SearchIndexPanelProps) {
  const loading = data === null;
  const status = data?.searchIndex;
  const rebuilding = rebuildingIndex || Boolean(status?.rebuilding);
  const error = status?.lastError ?? null;
  /** 按钮为何不可点：加载中 / 索引未就绪 / 重建中，三因各给一句可读说明。 */
  const unavailableReason = loading
    ? '正在加载索引状态，加载完成后才能重建'
    : !status?.available
      ? '全文索引尚未就绪（未启用或初始化失败），无法重建'
      : rebuilding
        ? '索引重建进行中，完成前不能再次触发'
        : null;

  return (
        // 以下 JSX 自 admin-dashboard.tsx:1366–1420 迁入，文案 / className 与拆分时一致；
        // 复核轮已补三态（loading 骨架 / error role="alert" + 重试）与按钮不可点原因说明。
        <CollapsibleSection
          id="search-index"
          title="搜索索引"
          description="全文索引负责为 AI 搜索召回候选。索引与数据条数不一致、或修改了「索引文本最大长度」后，可在这里手动重建。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void rebuildIndex()}
                disabled={rebuilding || !status?.available}
                aria-busy={rebuilding}
                title={unavailableReason ?? undefined}
                aria-describedby={
                  unavailableReason ? 'search-index-rebuild-hint' : undefined
                }
              >
                <RefreshCw
                  className={cn('h-4 w-4', rebuilding && 'animate-spin')}
                  aria-hidden="true"
                />
                {rebuilding ? '重建中' : '重建索引'}
              </Button>
              {unavailableReason ? (
                <span
                  id="search-index-rebuild-hint"
                  className="text-caption text-label-2"
                >
                  {unavailableReason}
                </span>
              ) : null}
            </div>
          }
          defaultOpen={false}
        >
          {loading ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-3" aria-busy="true">
              <p className="sr-only">正在加载搜索索引状态…</p>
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
                    status?.available ? 'text-success' : 'text-danger',
                  )}
                >
                  {status?.available ? '可用' : '不可用'}
                </span>
              </div>
              <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                已索引：
                <span className="font-medium tabular-nums text-ink">
                  {status?.rebuilding ? status.processed : status?.indexed ?? 0}
                </span>{' '}
                / {status?.deals ?? 0} 条
                {status?.rebuilding ? '（重建中）' : ''}
              </div>
              <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                最近重建：{formatDateTime(status?.builtAt ?? null)}
              </div>
            </div>
          )}

          {!loading && error ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p role="alert" className="text-caption text-danger">
                最近一次索引重建失败：{error}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void rebuildIndex()}
                disabled={rebuilding || !status?.available}
              >
                重试
              </Button>
            </div>
          ) : null}
        </CollapsibleSection>
  );
}
