import { Check, SlidersHorizontal, Sparkles } from 'lucide-react';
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
  onTogglePreferences: () => void;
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
  onTogglePreferences,
  onEditPreferences,
  hasFilters,
  onClearFilters,
}: FilterBarProps) {
  return (
    <section aria-label="来源筛选">
      <div
        tabIndex={0}
        role="group"
        aria-label="来源列表，可横向滚动"
        className="no-scrollbar scroll-edge -mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:-mx-6 sm:px-6 md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
      >
        <Chip
          active={selectedSources.size === 0}
          onClick={onClearSources}
          label={`全部来源，共 ${totalActive} 条`}
        >
          全部来源
          <span
            className={cn(
              'tabular-nums',
              selectedSources.size === 0 ? 'text-paper/70' : 'text-slate-600',
            )}
          >
            {totalActive}
          </span>
        </Chip>
        <Chip
          active={preferencesOnly}
          onClick={onTogglePreferences}
          label={preferencesOnly ? '取消「猜你喜欢」筛选' : '只看我感兴趣的品类'}
        >
          <Sparkles
            className={cn(
              'h-3.5 w-3.5',
              preferencesOnly ? 'text-paper' : 'text-violet-700',
            )}
            aria-hidden="true"
          />
          猜你喜欢
        </Chip>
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
                  active ? 'text-paper/70' : 'text-slate-600',
                )}
              >
                {source.count}
              </span>
            </Chip>
          );
        })}
        {preferencesOnly && (
          <button
            type="button"
            onClick={onEditPreferences}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            调整兴趣
          </button>
        )}
        {hasFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center rounded-full px-3 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-ink"
          >
            清空筛选
          </button>
        )}
      </div>
    </section>
  );
}
