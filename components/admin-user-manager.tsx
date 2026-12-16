'use client';

import {
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModalFocus } from '@/hooks/use-modal-focus';
import { KIND_LABELS } from '@/lib/channel-labels';
import { formatDateTime } from '@/lib/format';
import type { AdminUser, AdminUserDetail, UserChannel } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { CollapsibleSection } from './ui/collapsible-section';
import { Input } from './ui/input';

/** 生成随机初始密码；crypto.randomUUID 在非安全上下文不可用，改用 getRandomValues。 */
function randomPassword(length = 10): string {
  const bytes = new Uint8Array(length);
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join('');
}

function maskSecret(value: string): string {
  if (!value) return '未配置';
  if (value.length <= 10) return '••••••';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

async function readError(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  return payload?.error ?? `请求失败（HTTP ${response.status}）`;
}

/**
 * 解析响应体：JSON 坏了/空 body 不再抛未捕获异常，统一回落 null，
 * 由调用方决定「服务端返回内容无法解析」这类用户可见错误。
 */
async function readJson<T>(response: Response): Promise<T | null> {
  return (await response.json().catch(() => null)) as T | null;
}

/**
 * 用户状态筛选：取值与显示名只在这里定义一份，
 * select 的 option 列表从它派生，避免「类型联合 + 手抄 option」两处漂移。
 */
const STATUS_LABELS = {
  all: '全部状态',
  active: '正常',
  disabled: '已禁用',
} as const;

type UserStatusFilter = keyof typeof STATUS_LABELS;

/** select 的 value 是普通字符串，用它收窄回联合类型，替掉 `as typeof status`。 */
function isUserStatusFilter(value: string): value is UserStatusFilter {
  return Object.prototype.hasOwnProperty.call(STATUS_LABELS, value);
}

/** 列表/详情共用的状态提示：错误走 alert，成功走 status，读屏器都能播报。 */
function StatusMessage({
  type,
  text,
  className,
}: {
  type: 'ok' | 'error';
  text: string;
  className?: string;
}) {
  return (
    <p
      role={type === 'error' ? 'alert' : 'status'}
      aria-live={type === 'error' ? 'assertive' : 'polite'}
      className={cn(
        'mt-3 rounded-lg px-3 py-2 text-[12px]',
        type === 'ok' ? 'bg-emerald-50 text-success' : 'bg-red-50 text-danger',
        className,
      )}
    >
      {text}
    </p>
  );
}

export function AdminUserManager() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<UserStatusFilter>('all');
  const [loading, setLoading] = useState(true);
  /** 列表加载失败的原因；非空时渲染「重新加载」，而不是「没有符合条件的用户」。 */
  const [listError, setListError] = useState<string | null>(null);
  /** 详情加载失败：保留弹窗与重试入口，不再静默关闭。 */
  const [detailError, setDetailError] = useState<{
    userId: number;
    text: string;
  } | null>(null);
  const [message, setMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState('');
  const [passwordDraft, setPasswordDraft] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [editingSubId, setEditingSubId] = useState<number | null>(null);
  const [editingKeyword, setEditingKeyword] = useState('');

  const pageSize = 20;

  /** 列表/详情请求序号：只有最新一次请求允许写入状态，旧响应一律丢弃。 */
  const loadSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  /** 打开详情弹窗的触发按钮：关闭时把焦点还给它，键盘/读屏用户不会掉回页面顶部。 */
  const detailTriggerRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    const seq = (loadSeqRef.current += 1);
    setLoading(true);
    try {
      const params = new URLSearchParams({
        query,
        status,
        page: String(page),
        pageSize: String(pageSize),
      });
      const response = await fetch(`/api/admin/users?${params}`, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(await readError(response));
      const payload = await readJson<{ users: AdminUser[]; total: number }>(
        response,
      );
      if (!payload?.users) {
        throw new Error('用户列表加载失败：服务端返回内容无法解析');
      }
      if (seq !== loadSeqRef.current) return;
      setUsers(payload.users);
      setTotal(payload.total);
      setListError(null);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      setListError(
        error instanceof Error ? error.message : '用户列表加载失败',
      );
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [page, query, status]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * 刷新列表并回到第 1 页。
   * 页码会变时只改页码，请求由 load 的 useEffect 统一发出（一次操作一个请求）；
   * 页码已是 1 时 setPage(1) 不改变状态、不会触发 effect，此时才手动调用 load。
   */
  const reload = useCallback(() => {
    if (page !== 1) {
      setPage(1);
      return;
    }
    void load();
  }, [page, load]);

  const loadDetail = useCallback(async (id: number) => {
    // 取消上一次未完成的详情请求：避免旧响应在新用户打开后才到达并写入状态
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const seq = (detailSeqRef.current += 1);

    setDetailLoading(true);
    // 打开新用户时先清空上一位的数据：否则本次请求失败会露出上一个用户的信息
    setDetail(null);
    setDetailError(null);
    try {
      const response = await fetch(`/api/admin/users/${id}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await readError(response));
      const payload = await readJson<AdminUserDetail>(response);
      if (!payload?.user) {
        throw new Error('用户详情加载失败：服务端返回内容无法解析');
      }
      if (seq !== detailSeqRef.current) return;
      setDetail(payload);
      setEmailDraft(payload.user.email);
      setPasswordDraft('');
      setEditingSubId(null);
    } catch (error) {
      // 主动 abort（切换用户/卸载）不是错误，也不允许旧请求写提示
      if (controller.signal.aborted || seq !== detailSeqRef.current) return;
      setDetailError({
        userId: id,
        text: error instanceof Error ? error.message : '用户详情加载失败',
      });
    } finally {
      if (detailAbortRef.current === controller) {
        detailAbortRef.current = null;
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(
    () => () => {
      // 卸载时中止未完成的详情请求
      detailAbortRef.current?.abort();
    },
    [],
  );

  /**
   * 关闭账号详情弹窗的唯一出口：ESC、右上角 X、错误分支「关闭」都走这里。
   * 三份状态一起清：只清 detail 会让 error 分支关不掉，只清 error 会让 success 分支残留。
   * 同时中止在途请求，否则关闭后请求返回会再次写入状态；loadDetail 的 catch 已对
   * aborted 请求提前 return，不会把中止误报成 detailError。
   * 焦点归还交给 useModalFocus 的清理函数（依赖 detailTriggerRef），这里不必重复处理。
   * 无条件 abort 是安全的：请求已结束或从未发起时 detailAbortRef 已是 null。
   */
  const closeDetail = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    setDetailLoading(false);
    setDetail(null);
    setDetailError(null);
    setMessage(null);
  }, []);

  /**
   * 弹窗打开期间（loading / success / error 任一分支）统一由 useModalFocus 接管：
   * 焦点移入面板、Tab 首尾回绕、ESC 走 closeDetail、锁背景滚动，关闭后焦点回到触发按钮。
   */
  const detailPanelRef = useModalFocus<HTMLDivElement>(
    detail !== null || detailLoading || detailError !== null,
    closeDetail,
    detailTriggerRef,
  );

  const patchUser = async (body: Record<string, unknown>, busyKey: string) => {
    if (!detail || busy) return;
    setBusy(busyKey);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/users/${detail.user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await readError(response));
      const payload = await readJson<AdminUserDetail>(response);
      if (!payload?.user) {
        throw new Error('保存失败：服务端返回内容无法解析');
      }
      setDetail(payload);
      setEmailDraft(payload.user.email);
      setPasswordDraft('');
      setMessage({ type: 'ok', text: '已保存' });
      await load();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '保存失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const removeUser = async () => {
    if (!detail || busy) return;
    if (
      !window.confirm(
        `确定删除 ${detail.user.email}？其订阅、机器人渠道和推送记录都会被删除，且无法恢复。`,
      )
    ) {
      return;
    }
    setBusy('delete');
    try {
      const response = await fetch(`/api/admin/users/${detail.user.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) throw new Error(await readError(response));
      // 删除成功后弹窗随 detail 一起消失；焦点由 useModalFocus 的清理函数归还触发按钮
      setDetail(null);
      setMessage({ type: 'ok', text: '用户已删除' });
      await load();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '删除失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const mutateSubscriptions = async (
    method: 'POST' | 'PATCH' | 'DELETE',
    body: Record<string, unknown>,
    busyKey: string,
  ) => {
    if (!detail || busy) return;
    setBusy(busyKey);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/admin/users/${detail.user.id}/subscriptions`,
        {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) throw new Error(await readError(response));
      const payload = await readJson<{
        subscriptions: AdminUserDetail['subscriptions'];
      }>(response);
      if (!payload?.subscriptions) {
        throw new Error('订阅操作失败：服务端返回内容无法解析');
      }
      setDetail((previous) =>
        previous ? { ...previous, subscriptions: payload.subscriptions } : null,
      );
      setNewKeyword('');
      setEditingSubId(null);
      await load();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '订阅操作失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const toggleChannel = async (channel: UserChannel) => {
    if (!detail || busy) return;
    setBusy(`channel-${channel.id}`);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/admin/users/${detail.user.id}/channels`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channelId: channel.id, enabled: !channel.enabled }),
        },
      );
      if (!response.ok) throw new Error(await readError(response));
      await loadDetail(detail.user.id);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '渠道操作失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <CollapsibleSection
      id="users"
      title={
        <span className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-slate-500" aria-hidden="true" />
          注册用户管理
        </span>
      }
      description="可查看和修改用户邮箱、重置密码、管理订阅关键词与推送渠道。密码为加盐哈希，无法查看原密码。"
      actions={
        <span className="text-[12px] text-slate-600">共 {total} 个账号</span>
      }
      defaultOpen
    >
      <div className="mt-3 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <Input
            value={query}
            placeholder="按邮箱搜索"
            aria-label="按邮箱搜索"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                reload();
              }
            }}
            className="h-10 pl-9"
          />
        </div>
        <select
          value={status}
          aria-label="按状态筛选"
          onChange={(event) => {
            const next = event.target.value;
            if (!isUserStatusFilter(next)) return;
            setStatus(next);
            setPage(1);
          }}
          className="h-10 rounded-xl border border-line bg-white px-3 text-xs text-ink"
        >
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          className="h-10"
          onClick={reload}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          刷新
        </Button>
      </div>

      {message && !detail && (
        <StatusMessage type={message.type} text={message.text} />
      )}

      {loading ? (
        <div role="status" aria-live="polite" className="mt-3 space-y-2">
          <span className="sr-only">正在加载用户列表</span>
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              aria-hidden="true"
              className="animate-pulse rounded-xl border border-line/70 p-3"
            >
              <div className="h-3 w-40 rounded bg-slate-100" />
              <div className="mt-2 h-2.5 w-56 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : listError ? (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-4 text-center"
        >
          <p className="text-xs text-danger">{listError}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={reload}>
            重新加载
          </Button>
        </div>
      ) : users.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center text-xs text-slate-600">
          没有符合条件的用户
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line/70">
          {users.map((user) => (
            <li
              key={user.id}
              className="flex flex-wrap items-center justify-between gap-3 py-2.5"
            >
              <div className="min-w-0">
                <p
                  className={cn(
                    'truncate text-xs font-medium',
                    user.disabled ? 'text-slate-600' : 'text-ink',
                  )}
                >
                  {user.email}
                  {user.disabled && (
                    <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-600">
                      已禁用
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-[12px] text-slate-600">
                  注册 {formatDateTime(user.createdAt)} · 最近登录{' '}
                  {formatDateTime(user.lastLoginAt)} · {user.subscriptionCount} 个订阅 ·{' '}
                  {user.channelCount} 个机器人 · 今日 AI {user.aiQuotaUsed} 次
                  {user.inviteCode ? ` · 邀请码 ${user.inviteCode}` : ''}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={detailLoading}
                onClick={(event) => {
                  // 记下触发元素，弹窗关闭后把焦点还回来
                  detailTriggerRef.current = event.currentTarget;
                  void loadDetail(user.id);
                }}
              >
                管理
              </Button>
            </li>
          ))}
        </ul>
      )}

      {total > pageSize && (
        <div className="mt-3 flex items-center justify-between text-[12px] text-slate-500">
          <span>
            第 {page} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((previous) => Math.max(1, previous - 1))}
            >
              上一页
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() =>
                setPage((previous) => Math.min(totalPages, previous + 1))
              }
            >
              下一页
            </Button>
          </div>
        </div>
      )}

      {(detail || detailLoading || detailError) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40 p-3">
          <div
            ref={detailPanelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="账号详情"
            className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl sm:p-5"
          >
            {detailLoading ? (
              <div role="status" aria-live="polite" className="py-6">
                <span className="sr-only">正在加载用户详情</span>
                <div aria-hidden="true" className="animate-pulse space-y-2">
                  <div className="h-4 w-48 rounded bg-slate-100" />
                  <div className="h-3 w-64 rounded bg-slate-100" />
                  <div className="h-20 rounded-xl bg-slate-100" />
                </div>
              </div>
            ) : !detail ? (
              <div role="alert" className="py-8 text-center">
                <p className="text-xs text-danger">
                  {detailError?.text ?? '用户详情加载失败'}
                </p>
                <div className="mt-3 flex justify-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!detailError}
                    onClick={() => {
                      if (detailError) void loadDetail(detailError.userId);
                    }}
                  >
                    重试
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={closeDetail}
                  >
                    关闭
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">
                      {detail.user.email}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-slate-600">
                      注册 {formatDateTime(detail.user.createdAt)} · 最近登录{' '}
                      {formatDateTime(detail.user.lastLoginAt)} · 今日 AI{' '}
                      {detail.user.aiQuotaUsed}/{detail.aiQuotaLimit || '不限'} 次
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="关闭账号详情"
                    onClick={closeDetail}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                {message && (
                  <StatusMessage type={message.type} text={message.text} />
                )}

                <div className="mt-4 rounded-xl border border-line p-3">
                  <h4 className="text-xs font-semibold text-slate-700">
                    账号设置
                  </h4>
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <label className="min-w-0 flex-1 text-[12px] text-slate-500">
                      邮箱
                      <Input
                        value={emailDraft}
                        onChange={(event) => setEmailDraft(event.target.value)}
                        className="mt-1 h-10"
                      />
                    </label>
                    <Button
                      variant="outline"
                      className="h-10"
                      disabled={busy !== null}
                      onClick={() =>
                        void patchUser({ email: emailDraft }, 'email')
                      }
                    >
                      {busy === 'email' && (
                        <LoaderCircle
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      保存邮箱
                    </Button>
                  </div>

                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <label className="min-w-0 flex-1 text-[12px] text-slate-500">
                      重置密码
                      <Input
                        type="password"
                        autoComplete="new-password"
                        value={passwordDraft}
                        placeholder="8–72 位，留空不修改"
                        onChange={(event) =>
                          setPasswordDraft(event.target.value)
                        }
                        className="mt-1 h-10"
                      />
                    </label>
                    <Button
                      variant="ghost"
                      className="h-10"
                      onClick={() => setPasswordDraft(randomPassword())}
                    >
                      随机生成
                    </Button>
                    <Button
                      className="h-10"
                      disabled={busy !== null || passwordDraft.length === 0}
                      onClick={() =>
                        void patchUser({ password: passwordDraft }, 'password')
                      }
                    >
                      {busy === 'password' && (
                        <LoaderCircle
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      重置密码
                    </Button>
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
                    重置密码后该用户所有登录会话立即失效，请把新密码单独告知用户。
                  </p>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        void patchUser(
                          { disabled: !detail.user.disabled },
                          'disabled',
                        )
                      }
                    >
                      {detail.user.disabled ? '启用账号' : '禁用账号'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void removeUser()}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      删除账号
                    </Button>
                  </div>
                </div>

                <div className="mt-3 rounded-xl border border-line p-3">
                  <h4 className="text-xs font-semibold text-slate-700">
                    订阅关键词（{detail.subscriptions.length}）
                  </h4>

                  <div className="mt-2 flex gap-2">
                    <Input
                      value={newKeyword}
                      placeholder="新增关键词，至少 2 个字符"
                      aria-label="新增订阅关键词"
                      onChange={(event) => setNewKeyword(event.target.value)}
                      className="h-9"
                    />
                    <Button
                      size="sm"
                      className="h-9"
                      disabled={busy !== null || newKeyword.trim().length < 2}
                      onClick={() =>
                        void mutateSubscriptions(
                          'POST',
                          { keyword: newKeyword },
                          'sub-add',
                        )
                      }
                    >
                      添加
                    </Button>
                  </div>

                  {detail.subscriptions.length === 0 ? (
                    <p className="mt-2 text-[12px] text-slate-600">
                      还没有订阅关键词
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line/70">
                      {detail.subscriptions.map((subscription) => (
                        <li
                          key={subscription.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          {editingSubId === subscription.id ? (
                            <div className="flex min-w-0 flex-1 gap-2">
                              <Input
                                value={editingKeyword}
                                aria-label="编辑订阅关键词"
                                onChange={(event) =>
                                  setEditingKeyword(event.target.value)
                                }
                                className="h-9"
                              />
                              <Button
                                size="sm"
                                className="h-9"
                                disabled={busy !== null}
                                onClick={() =>
                                  void mutateSubscriptions(
                                    'PATCH',
                                    {
                                      subscriptionId: subscription.id,
                                      keyword: editingKeyword,
                                    },
                                    'sub-edit',
                                  )
                                }
                              >
                                保存
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-9"
                                onClick={() => setEditingSubId(null)}
                              >
                                取消
                              </Button>
                            </div>
                          ) : (
                            <>
                              <span
                                className={cn(
                                  'min-w-0 truncate text-xs',
                                  subscription.enabled
                                    ? 'text-ink'
                                    : 'text-slate-600 line-through',
                                )}
                              >
                                {subscription.keyword}
                              </span>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`编辑关键词 ${subscription.keyword}`}
                                  onClick={() => {
                                    setEditingSubId(subscription.id);
                                    setEditingKeyword(subscription.keyword);
                                  }}
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void mutateSubscriptions(
                                      'PATCH',
                                      {
                                        subscriptionId: subscription.id,
                                        enabled: !subscription.enabled,
                                      },
                                      `sub-${subscription.id}`,
                                    )
                                  }
                                >
                                  {subscription.enabled ? '暂停' : '启用'}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`删除关键词 ${subscription.keyword}`}
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void mutateSubscriptions(
                                      'DELETE',
                                      { subscriptionId: subscription.id },
                                      `sub-${subscription.id}`,
                                    )
                                  }
                                >
                                  <Trash2
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                              </div>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="mt-3 rounded-xl border border-line p-3">
                  <h4 className="text-xs font-semibold text-slate-700">
                    推送渠道（{detail.channels.length}）
                  </h4>
                  {detail.channels.length === 0 ? (
                    <p className="mt-2 text-[12px] text-slate-600">
                      还没有绑定机器人
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line/70">
                      {detail.channels.map((channel) => (
                        <li
                          key={channel.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-ink">
                              {KIND_LABELS[channel.kind]} · {channel.name}
                              {!channel.enabled && (
                                <span className="ml-1.5 text-[9px] text-slate-600">
                                  已停用
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 truncate text-[12px] text-slate-600">
                              {maskSecret(channel.webhook)}
                            </p>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => void toggleChannel(channel)}
                          >
                            {channel.enabled ? '停用' : '启用'}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
                    Webhook 只脱敏展示，管理员不能查看完整密钥。
                  </p>
                </div>

                <div className="mt-3 rounded-xl border border-line p-3">
                  <h4 className="text-xs font-semibold text-slate-700">
                    最近推送
                  </h4>
                  {detail.deliveries.length === 0 ? (
                    <p className="mt-2 text-[12px] text-slate-600">
                      暂无推送记录
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line/70">
                      {detail.deliveries.map((delivery) => (
                        <li key={delivery.id} className="py-1.5">
                          <p className="truncate text-[12px] text-ink">
                            {delivery.title}
                          </p>
                          <p className="text-[12px] text-slate-600">
                            {delivery.keyword} · {delivery.channelName} ·{' '}
                            {delivery.status === 'sent'
                              ? '已推送'
                              : delivery.status === 'failed'
                                ? '推送失败'
                                : delivery.status === 'digested'
                                  ? '已合并到摘要'
                                  : delivery.status === 'skipped'
                                    ? '已跳过'
                                    : '待推送'}{' '}
                            · {formatDateTime(delivery.sentAt ?? delivery.createdAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </CollapsibleSection>
  );
}
