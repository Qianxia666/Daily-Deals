'use client';

import { LoaderCircle, RefreshCw, Save } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

import { formatUpdatedAt } from '@/lib/format';
import type { AdminData, RuntimeSettingView } from '@/lib/types';
import { cn } from '@/lib/utils';

import { NotificationSettings } from '../../notification-settings';
import { Button } from '../../ui/button';
import { CollapsibleSection } from '../../ui/collapsible-section';
import { Input } from '../../ui/input';

/*
 * Q-18：AI 调用时间戳 → 「HH:mm」，直接复用 lib/format.ts 的 formatUpdatedAt。
 * 该函数早先跟随运行环境时区（服务端 UTC / 浏览器东八区渲染不一致），本面板因此
 * 曾在本地另建一份固定 Asia/Shanghai 的格式化器；现在 formatUpdatedAt 自身已固定
 * 东八区并处理了 ICU 的「24:00」，两份实现没有差异了，合并成一个。
 */

/**
 * 「刷新与运行时配置」面板（原 admin-dashboard.tsx 的 id="runtime" 分区，1402–1645 行，共 244 行）。
 *
 * 为什么抽：Q-03 拆分的最后一块。admin-dashboard.tsx 原先 1791 行，此前已抽出
 * SourcesPanel / SearchIndexPanel / TagsPanel / TagCandidatesPanel 四个 section；
 * 本面板抽出后父级只剩状态、副作用与回调装配，行数降到 1419 行。
 *
 * 纯展示 + 回调：分组（runtimeGroups 由父级 useMemo 计算）、草稿值（runtimeValues）、
 * 保存态（saveState / saving）、Resin 与通知渠道的检测态全部仍由 admin-dashboard.tsx 持有。
 * 原因是这些 state 与页面顶部「保存全部设置」流程共用：save（父级 :696-）会把 runtimeValues
 * 一并提交，applyPayload（父级 :108-）会把 runtimeSettings 灌回同一份草稿；搬进本组件会制造
 * 两份真值。本组件不持有 state、不发请求、不直接 fetch。
 *
 * 缩进说明：JSX 自 admin-dashboard.tsx:1402–1645 原样迁入，保留原有 8 空格基准缩进，
 * 不单独跑 Prettier 重排，以便用 sed + diff 自证「拆分零差异」。
 */
export interface RuntimePanelProps {
  /** 管理后台聚合数据（admin-dashboard.tsx:50）。本面板只读 aiUsage（最近 AI 调用）。 */
  data: AdminData | null;
  /** 运行时配置分组：[组名, 字段[]][]，父级 useMemo（admin-dashboard.tsx:178-186），来源 data.runtimeSettings。 */
  runtimeGroups: [string, RuntimeSettingView[]][];
  /** 运行时配置草稿值（admin-dashboard.tsx:54-56），键为 field.key。 */
  runtimeValues: Record<string, string>;
  /** 草稿 setter（admin-dashboard.tsx:54）。save（:696-）提交时一并读取（:722）。 */
  setRuntimeValues: Dispatch<SetStateAction<Record<string, string>>>;
  /** 测试通知渠道（admin-dashboard.tsx:1162-），内置在飞短路。 */
  testNotify: (kind: string) => Promise<void>;
  /** 在飞的通知渠道标识，null 表示空闲（admin-dashboard.tsx:83）。 */
  notifyBusy: string | null;
  /** 通知测试结果（admin-dashboard.tsx:84-88）。 */
  notifyResult: { kind: string; ok: boolean; text: string } | null;
  /** 测试 Resin 代理出口（admin-dashboard.tsx:662-），内置在飞短路。 */
  testResin: () => Promise<void>;
  /** Resin 测试在飞标志（admin-dashboard.tsx:69）。 */
  resinBusy: boolean;
  /** Resin 测试结果文案，null 表示尚未测试（admin-dashboard.tsx:70）。 */
  resinResult: string | null;
  /** 保存反馈，由 save（:696-）写入（admin-dashboard.tsx:91-94）。 */
  saveState: { type: 'ok' | 'error'; text: string } | null;
  /** 提交全部运行时设置（admin-dashboard.tsx:696-），内置在飞短路。 */
  save: () => Promise<void>;
  /** 保存在飞标志，用于禁用按钮并切成「保存中」（admin-dashboard.tsx:73）。 */
  saving: boolean;
}

/** 词表与打标参数改动后都只对新条目生效，存量要在「品类标签」里重新打标。 */
function needsRetag(key: string): boolean {
  return key.startsWith('AI_TAGS_') || key === 'AI_TAG_VOCABULARY';
}

export function RuntimePanel({
  data,
  runtimeGroups,
  runtimeValues,
  setRuntimeValues,
  testNotify,
  notifyBusy,
  notifyResult,
  testResin,
  resinBusy,
  resinResult,
  saveState,
  save,
  saving,
}: RuntimePanelProps) {
  // Q-17：把可能为空的最近调用列表收成非空数组，JSX 里不再用 `data!` 断言。
  const aiUsage = data?.aiUsage ?? [];

  return (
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
                    <div className="text-[12px] text-slate-600">
                      以上为当前生效值；优惠列表里的「AI 模型」是入库当时的记录，历史条目不会变。
                    </div>
                    {aiUsage.length > 0 && (
                      <div className="mt-2 border-t border-line pt-1">
                        <div className="mb-1 font-medium text-slate-700">
                          最近 AI 调用
                        </div>
                        <div className="space-y-0.5 font-mono text-[12px] leading-4">
                          {aiUsage.slice(0, 8).map((call, index) => (
                            <div key={`${call.at}-${index}`}>
                              {formatUpdatedAt(call.at)} {call.purpose} → {call.model}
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
                        {needsRetag(field.key) && (
                          <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] text-sky-800">
                            需重新打标
                          </span>
                        )}
                        <span
                          className={cn(
                            'rounded-full border px-1.5 py-0.5 text-[9px]',
                            field.source === 'admin'
                              ? 'border-emerald-200 bg-emerald-50 text-success'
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
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] text-success">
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

                      <span className="mt-1 block text-[12px] leading-relaxed text-slate-600">
                        {inactive
                          ? '当前「AI 搜索范围」为所有在架优惠，此项不生效；切换为按天数后才使用。'
                          : field.description}
                        {needsRetag(field.key) && (
                          <span className="mt-0.5 block text-amber-600">
                            只对之后新打标的优惠生效；存量优惠的标签不会自动变，要按新词表更新请到「品类标签」点「重新打标」（需 AI 可用）。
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
                    ? 'text-success'
                    : 'text-danger',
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
  );
}
