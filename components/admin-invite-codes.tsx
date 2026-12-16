'use client';

import { Copy, LoaderCircle, Plus, Ticket, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatDateTimeWithYear } from '@/lib/format';
import type { InviteCode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { CollapsibleSection } from './ui/collapsible-section';
import { Input } from './ui/input';

interface InviteForm {
  count: string;
  maxUses: string;
  validityDays: string;
  code: string;
}

function formatExpiry(iso: string | null): string {
  // 邀请码可以不设有效期，这里是有业务含义的文案，不能退化成「—」。
  return iso ? formatDateTimeWithYear(iso) : '永不过期';
}

/**
 * 邀请码只有「可用 / 不可用」两种状态：停用、过期、用尽都是不可用。
 * 因此 tone 只保留 ok/off —— 早先这里还声明了 warn，但没有任何分支会产出它，
 * 列表里的 `tone === 'warn'` 判断属于死代码。
 */
function codeStatus(code: InviteCode): { label: string; tone: 'ok' | 'off' } {
  if (code.disabled) return { label: '已停用', tone: 'off' };
  if (code.expiresAt && Date.parse(code.expiresAt) <= Date.now()) {
    return { label: '已过期', tone: 'off' };
  }
  if (code.maxUses > 0 && code.usedCount >= code.maxUses) {
    return { label: '已用完', tone: 'off' };
  }
  return { label: '可用', tone: 'ok' };
}

/**
 * 数字输入解析：只有空串/NaN 才回落到默认值。
 * 不能用 `Number(x) || fallback`：0 是合法输入（0 = 不限次数 / 永久有效），会被 || 吞掉。
 */
function parseNumberField(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : fallback;
}

export function AdminInviteCodes() {
  const [codes, setCodes] = useState<InviteCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [form, setForm] = useState<InviteForm>({
    count: '1',
    maxUses: '1',
    validityDays: '30',
    code: '',
  });

  const setField = (key: keyof InviteForm, value: string) => {
    setForm((previous) => {
      const next = { ...previous };
      next[key] = value;
      return next;
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/invites', {
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(`邀请码加载失败（HTTP ${response.status}）`);
      }
      const payload = (await response.json().catch(() => null)) as
        | { codes?: InviteCode[] }
        | null;
      if (!payload?.codes) {
        throw new Error('邀请码加载失败：服务端返回内容无法解析');
      }
      setCodes(payload.codes);
      setLoadFailed(false);
    } catch (error) {
      setLoadFailed(true);
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '邀请码加载失败',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (creating) return;
    setCreating(true);
    setMessage(null);

    try {
      const response = await fetch('/api/admin/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          count: parseNumberField(form.count, 1),
          maxUses: parseNumberField(form.maxUses, 0),
          validityDays: parseNumberField(form.validityDays, 0),
          code: form.code.trim(),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; codes?: InviteCode[] }
        | null;
      if (!response.ok) {
        throw new Error(payload?.error ?? '生成失败');
      }

      setMessage({
        type: 'ok',
        text: `已生成 ${payload?.codes?.length ?? 0} 个邀请码`,
      });
      setField('code', '');
      await load();
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '生成失败',
      });
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (code: InviteCode) => {
    if (busy !== null) return;
    setBusy(code.id);
    setMessage(null);

    try {
      const response = await fetch(`/api/admin/invites/${code.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: !code.disabled }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; codes?: InviteCode[] }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? '操作失败');
      if (payload?.codes) setCodes(payload.codes);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '操作失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (code: InviteCode) => {
    if (busy !== null) return;
    const warning =
      code.usedCount > 0
        ? `邀请码 ${code.code} 已被使用 ${code.usedCount} 次，删除后这些用户账号不受影响。确定删除？`
        : `确定删除邀请码 ${code.code}？`;
    if (!window.confirm(warning)) return;

    setBusy(code.id);
    setMessage(null);

    try {
      const response = await fetch(`/api/admin/invites/${code.id}`, {
        method: 'DELETE',
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; codes?: InviteCode[] }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? '删除失败');
      if (payload?.codes) setCodes(payload.codes);
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : '删除失败',
      });
    } finally {
      setBusy(null);
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setMessage({ type: 'ok', text: `已复制 ${code}` });
    } catch {
      setMessage({ type: 'error', text: '复制失败，请手动选择复制' });
    }
  };

  return (
    <CollapsibleSection
      id="invite-codes"
      title={
        <span className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-gold" aria-hidden="true" />
          邀请码管理
        </span>
      }
      description="可随时生成多个同时有效的邀请码，并单独控制有效期与使用次数。开启「注册必须使用邀请码」后生效。"
      actions={
        <span className="text-[12px] text-slate-600">
          共 {codes.length} 个
        </span>
      }
      defaultOpen={false}
    >
      <div className="mt-3 grid gap-2 sm:grid-cols-5">
        <label className="text-[12px] text-slate-500">
          数量
          <Input
            type="number"
            min={1}
            max={20}
            value={form.count}
            onChange={(event) => setField('count', event.target.value)}
            className="mt-1 h-10"
            disabled={Boolean(form.code.trim())}
          />
        </label>
        <label className="text-[12px] text-slate-500">
          每码可用次数（0 不限）
          <Input
            type="number"
            min={0}
            max={1000}
            value={form.maxUses}
            onChange={(event) => setField('maxUses', event.target.value)}
            className="mt-1 h-10"
          />
        </label>
        <label className="text-[12px] text-slate-500">
          有效期天数（0 永久）
          <Input
            type="number"
            min={0}
            max={3650}
            value={form.validityDays}
            onChange={(event) => setField('validityDays', event.target.value)}
            className="mt-1 h-10"
          />
        </label>
        <label className="text-[12px] text-slate-500">
          自定义码（可选）
          <Input
            value={form.code}
            placeholder="留空自动生成"
            onChange={(event) => setField('code', event.target.value)}
            className="mt-1 h-10"
          />
        </label>
        <div className="flex items-end">
          <Button
            className="h-10 w-full"
            disabled={creating}
            onClick={() => void create()}
          >
            {creating ? (
              <LoaderCircle
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            生成邀请码
          </Button>
        </div>
      </div>

      {message && (
        <p
          role={message.type === 'error' ? 'alert' : 'status'}
          aria-live={message.type === 'error' ? 'assertive' : 'polite'}
          className={cn(
            'mt-3 rounded-lg px-3 py-2 text-[12px]',
            message.type === 'ok'
              ? 'bg-emerald-50 text-success'
              : 'bg-red-50 text-danger',
          )}
        >
          {message.text}
        </p>
      )}

      {loading ? (
        <div role="status" aria-live="polite" className="mt-3 space-y-2">
          <span className="sr-only">正在加载邀请码</span>
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="animate-pulse rounded-xl border border-line/70 p-3"
              aria-hidden="true"
            >
              <div className="h-3 w-32 rounded bg-slate-100" />
              <div className="mt-2 h-2.5 w-48 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : loadFailed ? (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-4 text-center"
        >
          <p className="text-xs text-danger">邀请码加载失败</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => void load()}
          >
            重新加载
          </Button>
        </div>
      ) : codes.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center text-xs text-slate-600">
          还没有邀请码，生成后即可分享给新用户
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line/70">
          {codes.map((code) => {
            const status = codeStatus(code);
            return (
              <li
                key={code.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold tracking-wider text-ink">
                      {code.code}
                    </code>
                    <span
                      className={cn(
                        'rounded-full border px-1.5 py-0.5 text-[9px]',
                        status.tone === 'ok'
                          ? 'border-emerald-200 bg-emerald-50 text-success'
                          : 'border-line bg-slate-50 text-slate-600',
                      )}
                    >
                      {status.label}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-slate-600">
                    已用 {code.usedCount}/
                    {code.maxUses > 0 ? code.maxUses : '不限'} · 有效期{' '}
                    {formatExpiry(code.expiresAt)} · 创建{' '}
                    {formatDateTimeWithYear(code.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void copy(code.code)}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    复制
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void toggle(code)}
                  >
                    {code.disabled ? '启用' : '停用'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    aria-label={`删除邀请码 ${code.code}`}
                    title={
                      code.usedCount > 0
                        ? '已被使用的邀请码也可以删除，用户账号不受影响'
                        : '删除邀请码'
                    }
                    onClick={() => void remove(code)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </CollapsibleSection>
  );
}
