'use client';

import type { Dispatch, SetStateAction } from 'react';

import type { AdminData, TagCandidate } from '@/lib/types';

import { Button } from '../../ui/button';
import { CollapsibleSection } from '../../ui/collapsible-section';

/**
 * Q-27：转正阈值的兜底值。原先 `data?.tags.promoteThreshold ?? 3` 在 :76 与 :141
 * 各写一遍，两处必须同步，改成单一常量。
 */
const DEFAULT_PROMOTE_THRESHOLD = 3;

/**
 * 「标签候选」面板（原 admin-dashboard.tsx 的 id="tag-candidates" 分区，1379–1538 行）。
 *
 * 纯展示 + 回调：候选池筛选、分页切片、勾选集与请求仍由 admin-dashboard.tsx 持有
 * （同一批 setState 被批量转正 / 批量屏蔽 / 单条操作共用），本组件不持有 state、
 * 不发起请求、不直接 fetch，只把父级已算好的数据映射成 UI。
 *
 * 缩进说明：JSX 自 admin-dashboard.tsx:1379–1538 原样迁入，保留原有 8 空格
 * 基准缩进，不单独跑 Prettier 重排，以便用 sed + diff 自证「拆分零差异」。
 */
export interface TagCandidatesPanelProps {
  /** 管理后台聚合数据；本面板只读取 tags.promoteThreshold（转正阈值）。 */
  data: AdminData | null;
  /** 待审核候选（父级 memo，已 filter status === 'pending'）。 */
  pendingTagCandidates: TagCandidate[];
  /** 当前页候选（父级已按 CANDIDATE_PAGE_SIZE 切片）。 */
  pagedCandidates: TagCandidate[];
  /** 候选总页数（≥ 1）。 */
  candidateTotalPages: number;
  /** 当前页（父级已夹紧到 1..candidateTotalPages）。 */
  currentCandidatePage: number;
  /** 当前页是否已全选。 */
  allPageCandidatesSelected: boolean;
  /** 已勾选的候选 tag 集合。 */
  selectedCandidates: Set<string>;
  setSelectedCandidates: Dispatch<SetStateAction<Set<string>>>;
  setCandidatePage: Dispatch<SetStateAction<number>>;
  /** 在飞的标签操作标识：'__bulk__' / '__bulk_block__' / 具体 tag / null。 */
  tagActionBusy: string | null;
  /** 勾选 / 取消勾选单个候选。 */
  toggleCandidate: (tag: string) => void;
  /** 全选 / 取消全选当前页。 */
  togglePageCandidates: () => void;
  /** 批量转正（父级内置在飞短路与分片提交）。 */
  promoteSelectedCandidates: () => Promise<void>;
  /** 批量屏蔽（父级内置在飞短路与分片提交）。 */
  blockSelectedCandidates: () => Promise<void>;
  /** 单条操作：转正 / 合并（弹窗选目标）/ 屏蔽。 */
  runTagAction: (
    action: 'promote' | 'block' | 'merge',
    tag: string,
  ) => Promise<void>;
}

export function TagCandidatesPanel({
  data,
  pendingTagCandidates,
  pagedCandidates,
  candidateTotalPages,
  currentCandidatePage,
  allPageCandidatesSelected,
  selectedCandidates,
  setSelectedCandidates,
  setCandidatePage,
  tagActionBusy,
  toggleCandidate,
  togglePageCandidates,
  promoteSelectedCandidates,
  blockSelectedCandidates,
  runTagAction,
}: TagCandidatesPanelProps) {
  return (
        <CollapsibleSection
          id="tag-candidates"
          title="标签候选"
          description={`AI 在词表外提出的新品类词会先进入候选池，立即参与搜索但不会出现在前台标签建议里。被 ${
            data?.tags.promoteThreshold ?? DEFAULT_PROMOTE_THRESHOLD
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
                  item.count >=
                  (data?.tags.promoteThreshold ?? DEFAULT_PROMOTE_THRESHOLD);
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

  );
}
