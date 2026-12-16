import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import {
  createUserSession,
  deleteUserSession,
  getUserBySession,
  markUserLogin,
  pruneExpiredSessions,
} from './db';
import {
  SESSION_COOKIE,
  authCookieSecureFor,
  clearAuthCookie,
  readSessionToken,
  writeAuthCookie,
} from './cookies';
import { getRuntimeEnvNumber } from './runtime-settings';
import type { AccountUser } from './types';

const scryptAsync = promisify(scrypt);

/**
 * 会话 Cookie 的名字由 lib/cookies.ts 统一决定：
 * 生产 https 下写 `__Host-dd_session`，本地 http 开发回退 `dd_session`。
 * 这里继续导出基线名，保持既有 `import { SESSION_COOKIE }` 不破。
 */
export { SESSION_COOKIE };

/** 会话有效期（天）。默认 7 天，可用 SESSION_TTL_DAYS 覆盖，上限 30 天。 */
/** 会话有效期（天）：后台配置优先，其次 .env，最后默认 7 天。 */
function sessionDays(): number {
  return getRuntimeEnvNumber('SESSION_TTL_DAYS', 7, 1, 30);
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 120;
}

/** 常见弱口令（小写比较）。 */
const WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'passw0rd',
  '12345678',
  '123456789',
  '1234567890',
  'qwertyui',
  'qwerty123',
  'admin123',
  'administrator',
  'letmein123',
  'iloveyou',
  'welcome1',
  'abc12345',
  '1qaz2wsx',
  'zaq12wsx',
]);

const SEQUENCE_PATTERN =
  /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|asdf|zxcv)/i;

/**
 * 密码强度校验。返回 null 表示通过，否则返回可直接展示给用户的原因。
 *
 * 历史实现只校验长度（8–72），空口令/`12345678` 都能注册。
 * 这里加上字符类别、弱口令表和连续序列检查，长度下限提到 10。
 */
export function passwordIssue(value: string): string | null {
  if (value.length < 10) return '密码长度至少 10 位';
  if (value.length > 72) return '密码长度最多 72 位';
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) =>
    re.test(value),
  ).length;
  if (classes < 2) return '密码需包含小写字母、大写字母、数字、符号中的至少两类';
  const lower = value.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) return '该密码过于常见，请更换';
  if (/^(.)\1+$/.test(value)) return '密码不能是同一个字符的重复';
  if (SEQUENCE_PATTERN.test(lower)) return '密码不能包含连续的数字或键盘序列';
  return null;
}

/**
 * 密码是否合规。
 *
 * 对外只暴露错误文案（`passwordIssue`），注册/改密接口都直接展示这句话；
 * 曾经并存一个布尔版的 `isValidPassword`，但全仓零调用——只让调用方拿到
 * `false` 而不给原因，正是会被「顺手用上」然后丢掉了提示的那种接口，故删除。
 */
export async function hashPassword(
  password: string,
): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return { hash: derived.toString('hex'), salt };
}

export async function verifyPasswordHash(
  password: string,
  hash: string,
  salt: string,
): Promise<boolean> {
  try {
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    const expected = Buffer.from(hash, 'hex');
    if (expected.length !== derived.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface SessionStart {
  token: string;
  expiresAt: string;
}

export function startSession(userId: number): SessionStart {
  pruneExpiredSessions();

  const token = randomBytes(32).toString('base64url');
  const days = sessionDays();
  const expiresAt = new Date(
    Date.now() + days * 24 * 60 * 60 * 1000,
  ).toISOString();
  createUserSession(hashToken(token), userId, expiresAt);
  return { token, expiresAt };
}

/**
 * 记录「最近登录」时间。
 * 登录/注册时必定写一次；带着会话访问页面时按用户节流（10 分钟）刷新一次，
 * 这样长期挂着 Cookie 的老用户也不会一直显示「从未登录」。
 */
const loginTouchAt = new Map<number, number>();
const LOGIN_TOUCH_INTERVAL_MS = 10 * 60 * 1000;

export function touchUserLogin(userId: number, force = false): void {
  const now = Date.now();
  const previous = loginTouchAt.get(userId) ?? 0;
  if (!force && now - previous < LOGIN_TOUCH_INTERVAL_MS) return;
  loginTouchAt.set(userId, now);
  try {
    markUserLogin(userId);
  } catch (error) {
    console.warn(
      `[auth] 记录登录时间失败：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export async function getCurrentUser(): Promise<AccountUser | null> {
  const store = await cookies();
  const token = readSessionToken(store);
  if (!token) return null;
  const user = await getUserBySession(hashToken(token));
  if (user) touchUserLogin(user.id);
  return user;
}

export async function clearCurrentSession(): Promise<void> {
  const store = await cookies();
  const token = readSessionToken(store);
  if (token) deleteUserSession(hashToken(token));
}

/**
 * 登录/注册成功后写入 HttpOnly 会话 Cookie。
 * `__Host-` 的三条硬约束（Secure / Path=/ / 无 Domain）统一在 lib/cookies.ts 里拼，
 * 顺带把升级前遗留的无前缀 `dd_session` 过期掉。
 */
export function applySessionCookie(
  response: NextResponse,
  session: SessionStart,
  request: NextRequest,
): void {
  writeAuthCookie(
    response,
    'session',
    session.token,
    authCookieSecureFor(request),
    sessionDays() * 24 * 60 * 60,
  );
}

/**
 * 清空会话 Cookie。
 * 需要 request 才能判断是否走 https —— `__Host-` 名只在 Secure 下可写可删，
 * 且退出时必须把带前缀与无前缀两种名字都清掉，否则回退读取会把会话又捡回来。
 */
export function clearSessionCookie(
  response: NextResponse,
  request: NextRequest,
): void {
  clearAuthCookie(response, 'session', authCookieSecureFor(request));
}
