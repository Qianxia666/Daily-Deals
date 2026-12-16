import { LoaderCircle } from 'lucide-react';
import { formatUpdatedAt } from '@/lib/format';
import type { Announcement, DealsStats } from '@/lib/types';

interface StatsBarProps {
  fetchedAt: string | null;
  fetching: boolean;
  stats: DealsStats;
}

/** 大标题下方的一行状态：在架、新增、更新时间；抓取中用品牌色小圆点表示。 */
export function StatsBar({ fetchedAt, fetching, stats }: StatsBarProps) {
  return (
    <p
      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-slate-500"
      aria-live="polite"
    >
      <span>
        <strong className="font-semibold tabular-nums text-ink">
          {stats.activeCount.toLocaleString('zh-CN')}
        </strong>{' '}
        条在架
      </span>
      {stats.newCount > 0 && (
        <span>
          <span aria-hidden="true">· </span>本轮新增{' '}
          <span className="tabular-nums">{stats.newCount}</span>
        </span>
      )}
      <span className="tabular-nums">
        <span aria-hidden="true">· </span>更新于 {formatUpdatedAt(fetchedAt)}
      </span>
      {fetching && (
        <span className="inline-flex items-center gap-1 text-gold">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          抓取中
        </span>
      )}
    </p>
  );
}

/** 站点公告：属于内容层，放在列表上方随页面滚动，不占用顶栏。 */
export function AnnouncementBanner({ announcement }: { announcement: Announcement }) {
  if (!announcement.enabled || announcement.text.trim().length === 0) return null;
  return (
    <aside
      aria-label="站点公告"
      className="mb-4 flex gap-2.5 rounded-xl bg-amber-50 px-3.5 py-2.5"
    >
      {/* 圆点按首行行高居中：外层取 1.625em（= text-[14px] 的 leading-relaxed），
          不再用固定 mt 值，字号或行高变化时也不会跑偏。 */}
      <span
        aria-hidden="true"
        className="flex h-[1.625em] shrink-0 items-center text-[14px]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />
      </span>
      <p className="whitespace-pre-line text-[14px] leading-relaxed text-amber-800">
        {announcement.text}
      </p>
    </aside>
  );
}
