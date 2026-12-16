import { NextResponse, type NextRequest } from 'next/server';
import {
  adminConfigIssue,
  createSessionToken,
  verifyPassword,
} from '@/lib/admin';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  getRuntimeBool,
  isTrustProxyEnabled,
  getRuntimeEnvNumber,
} from '@/lib/runtime-settings';
import { authCookieSecureFor, writeAuthCookie } from '@/lib/cookies';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const configIssue = adminConfigIssue();
  if (configIssue) {
    return NextResponse.json(
      {
        error:
          configIssue === 'secret'
            ? '服务端未配置 ADMIN_SESSION_SECRET（至少 32 位随机串）'
            : '服务端未配置 ADMIN_PASSWORD',
      },
      { status: 503 },
    );
  }

  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > 8_192) {
    return NextResponse.json({ error: '请求体过大' }, { status: 413 });
  }

  if (getRuntimeBool('RATE_LIMIT_ENABLED', true)) {
    const limit = getRuntimeEnvNumber(
      'ADMIN_LOGIN_RATE_LIMIT_PER_MINUTE',
      5,
      1,
      60,
    );
    if (!isTrustProxyEnabled()) {
      const global = checkRateLimit('admin-login:global', 30);
      if (!global.ok) {
        return NextResponse.json(
          { error: '尝试过于频繁，请稍后再试' },
          {
            status: 429,
            headers: { 'Retry-After': String(global.retryAfter) },
          },
        );
      }
    }
    const result = checkRateLimit(`admin-login:${getClientIp(request)}`, limit);
    if (!result.ok) {
      return NextResponse.json(
        { error: '尝试过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(result.retryAfter) },
        },
      );
    }
  }

  const body = (await request.json().catch(() => null)) as
    | { password?: unknown }
    | null;
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!password || password.length > 512 || !verifyPassword(password)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return NextResponse.json({ error: '密码错误' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  // 生产 https 下写入 `__Host-dd_admin`（Secure + Path=/ + 无 Domain），
  // 本地 http 开发回退无前缀名，见 lib/cookies.ts 的策略说明。
  writeAuthCookie(
    response,
    'admin',
    createSessionToken(),
    authCookieSecureFor(request),
    60 * 60 * 24 * 7,
  );
  return response;
}
