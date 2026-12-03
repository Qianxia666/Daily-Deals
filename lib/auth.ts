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
import type { AccountUser } from './types';

const scryptAsync = promisify(scrypt);

export const SESSION_COOKIE = 'dd_session';
const SESSION_DAYS = 30;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) && value.length <= 120;
}

export function isValidPassword(value: string): boolean {
  return value.length >= 8 && value.length <= 72;
}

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
  const expiresAt = new Date(
    Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000,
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
  const token = store.get(SESSION_COOKIE)?.value ?? '';
  if (!token) return null;
  const user = await getUserBySession(hashToken(token));
  if (user) touchUserLogin(user.id);
  return user;
}

export async function clearCurrentSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value ?? '';
  if (token) deleteUserSession(hashToken(token));
}

/** 登录/注册成功后写入 HttpOnly 会话 Cookie。 */
export function applySessionCookie(
  response: NextResponse,
  session: SessionStart,
  request: NextRequest,
): void {
  const forwardedProto = request.headers.get('x-forwarded-proto') ?? '';
  const secure =
    forwardedProto.split(',')[0]?.trim() === 'https' ||
    request.nextUrl.protocol === 'https:';
  response.cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
    secure,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
