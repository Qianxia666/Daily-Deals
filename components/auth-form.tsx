'use client';

import { ArrowLeft, LoaderCircle, Lock, Mail } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { SiteSettings } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Mode = 'login' | 'register';

export function AuthForm({
  site,
  registrationOpen,
  inviteRequired,
  next,
}: {
  site: SiteSettings;
  registrationOpen: boolean;
  inviteRequired: boolean;
  next: string;
}) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (busy) return;

      setBusy(true);
      setError(null);

      try {
        const response = await fetch(`/api/auth/${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, invite }),
        });
        const payload = (await response.json().catch(() => null)) as {
          error?: unknown;
        } | null;

        if (!response.ok) {
          throw new Error(
            typeof payload?.error === 'string'
              ? payload.error
              : `HTTP ${response.status}`,
          );
        }

        window.location.href = next;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '操作失败');
        setBusy(false);
      }
    },
    [busy, email, invite, mode, next, password],
  );

  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setError(null);
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <a
          href="/"
          className="mb-5 -ml-3 inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-medium text-ink transition-colors hover:bg-slate-100"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          首页
        </a>

        <div className="card p-6 sm:p-8">
          <p className="text-[13px] font-semibold text-gold">{site.label}</p>
          <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-tight text-ink">
            {mode === 'login' ? '登录账号' : '创建账号'}
          </h1>
          <p className="mt-1.5 text-[15px] leading-relaxed text-slate-500">
            登录后可解锁 AI 搜索，并设置关键词订阅推送。
          </p>

          <div
            role="tablist"
            aria-label="登录或注册"
            className="mt-5 flex rounded-lg bg-slate-100 p-0.5 text-sm font-medium"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={cn(
                'h-8 flex-1 cursor-pointer rounded-md transition-all',
                mode === 'login'
                  ? 'bg-white text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_0.5px_rgb(0_0_0/0.04)]'
                  : 'text-slate-500 hover:text-ink',
              )}
            >
              登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              disabled={!registrationOpen}
              onClick={() => switchMode('register')}
              className={cn(
                'h-8 flex-1 cursor-pointer rounded-md transition-all disabled:cursor-not-allowed disabled:opacity-40',
                mode === 'register'
                  ? 'bg-white text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_0.5px_rgb(0_0_0/0.04)]'
                  : 'text-slate-500 hover:text-ink',
              )}
            >
              注册
            </button>
          </div>

          {!registrationOpen && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-800">
              管理员已关闭自助注册，请使用已有账号登录。
            </p>
          )}

          <form onSubmit={submit} className="mt-5 space-y-4">
            <label className="block text-[13px] font-medium text-slate-600">
              邮箱
              <div className="relative mt-1.5">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="pl-10"
                />
              </div>
            </label>

            <label className="block text-[13px] font-medium text-slate-600">
              密码
              <div className="relative mt-1.5">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  maxLength={72}
                  autoComplete={
                    mode === 'login' ? 'current-password' : 'new-password'
                  }
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'register' ? '至少 8 位' : '请输入密码'}
                  className="pl-10"
                />
              </div>
            </label>

            {mode === 'register' && inviteRequired && (
              <label className="block text-[13px] font-medium text-slate-600">
                邀请码
                <Input
                  value={invite}
                  onChange={(event) => setInvite(event.target.value)}
                  placeholder="请输入管理员提供的邀请码"
                  className="mt-1.5"
                />
              </label>
            )}

            {error && (
              <p
                className="rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-red-700"
                role="alert"
              >
                {error}
              </p>
            )}

            <Button type="submit" disabled={busy} className="w-full">
              {busy && (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              )}
              {busy
                ? '处理中'
                : mode === 'login'
                  ? '登录'
                  : '注册并登录'}
            </Button>
          </form>

          <p className="mt-4 text-[13px] leading-relaxed text-slate-500">
            不提供邮箱验证与密码找回，请牢记密码。登录状态保持 30 天。
          </p>
        </div>
      </div>
    </div>
  );
}
