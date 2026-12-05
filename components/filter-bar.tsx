import { Check, SlidersHorizontal } from 'lucide-react';
import type { SourceId, SourceStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Chip } from './ui/search-field';

interface FilterBarProps {
  sources: SourceStatus[];
  totalActive: number;
  selectedSources: Set<SourceId>;
  onToggleSource: (source: SourceId) => void;
  onClearSources: () => void;
  preferencesOnly: boolean;
  onEditPreferences: () => void;
  hasFilters: boolean;
  onClearFilters: () => void;
}

/** 来源筛选：一行可横向滚动的胶囊，选中反色并带对勾。 */
export function FilterBar({
  sources,
  totalActive,
  selectedSources,
  onToggleSource,
  onClearSources,
  preferencesOnly,
  onEditPreferences,
  hasFilters,
  onClearFilters,
}: FilterBarProps) {
  return (
    <section aria-label="来源筛选">
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:-mx-6 sm:px-6 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        <Chip
          active={selectedSources.size === 0}
          onClick={onClearSources}
          label={`全部来源，共 ${totalActive} 条`}
        >
          全部来源
          <span
            className={cn(
              'tabular-nums',
              selectedSources.size === 0 ? 'text-white/70' : 'text-slate-400',
            )}
          >
            {totalActive}
          </span>
        </Chip>
        {preferencesOnly && (
          <button
            type="button"
            onClick={onEditPreferences}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-violet-50 px-4 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            调整兴趣
          </button>
        )}
        {sources.map((source) => {
          const active = selectedSources.has(source.id);
          return (
            <Chip
              key={source.id}
              active={active}
              onClick={() => onToggleSource(source.id)}
              label={`${active ? '取消筛选来源' : '筛选来源'}：${source.name}`}
            >
              {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              {source.name}
              <span
                className={cn(
                  'tabular-nums',
                  active ? 'text-white/70' : 'text-slate-400',
                )}
              >
                {source.count}
              </span>
            </Chip>
          );
        })}
        {hasFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-full px-3 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
          >
            清空筛选
          </button>
        )}
      </div>
    </section>
  );
}
