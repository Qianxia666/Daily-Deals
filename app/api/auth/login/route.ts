import { NextResponse, type NextRequest } from 'next/server';
import {
  applySessionCookie,
  isValidEmail,
  normalizeEmail,
  startSession,
  touchUserLogin,
  verifyPasswordHash,
} from '@/lib/auth';
import { getUserAuthByEmail } from '@/lib/db';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import {
  getRegistrationOpen,
  getRuntimeBool,
  getRuntimeEnvNumber,
  isTrustProxyEnabled,
} from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * 常量工作量的「假口令」夹具。
 * 邮箱不存在时也必须跑一次 scrypt，否则「用户不存在」比「口令错误」少一次 KDF，
 * 响应时间可差 40~60ms，构成可批量利用的账号枚举预言机
 * （r19 已在注册接口消除同类时序差，登录接口当时遗漏）。
 * hash 取 128 个 '0'（合法的 64 字节十六进制），只为让 timingSafeEqual 真正执行；
 * 它与任何口令都不匹配。salt 固定值不影响 KDF 耗时，也不参与真实鉴权。
 */
const DECOY_PASSWORD_HASH = '0'.repeat(128);
const DECOY_PASSWORD_SALT = 'r20-sec-decoy-salt';

export async function POST(request: NextRequest) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > 16_384) {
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
      const global = checkRateLimit('login:global', 60);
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
    const result = checkRateLimit(`login:${getClientIp(request)}`, limit);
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
    | { email?: unknown; password?: unknown }
    | null;

  const email =
    typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!isValidEmail(email) || !password || password.length > 72) {
    return NextResponse.json({ error: '邮箱或密码错误' }, { status: 401 });
  }

  const record = getUserAuthByEmail(email);
  // 无条件跑一次 scrypt：record 为空时改用假夹具，两条分支的计算量因此一致。
  const passwordMatches = await verifyPasswordHash(
    password,
    record?.passwordHash ?? DECOY_PASSWORD_HASH,
    record?.passwordSalt ?? DECOY_PASSWORD_SALT,
  );
  const valid = passwordMatches && !!record && !record.disabled;

  if (!record || !valid) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return NextResponse.json(
      { error: '邮箱或密码错误' },
      { status: 401 },
    );
  }

  touchUserLogin(record.user.id, true);
  const response = NextResponse.json({
    user: record.user,
    registrationOpen: getRegistrationOpen(),
  });
  applySessionCookie(response, startSession(record.user.id), request);
  return response;
}
