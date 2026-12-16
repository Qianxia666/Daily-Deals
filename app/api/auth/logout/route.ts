import { NextResponse, type NextRequest } from 'next/server';
import {
  clearCurrentSession,
  clearSessionCookie,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  await clearCurrentSession();
  const response = NextResponse.json({ ok: true });
  // 传 request 是为了判断当前是否 https：`__Host-dd_session` 带 Secure，
  // 只有在 https 下才能被删除，本地 http 开发则只需清无前缀的 `dd_session`。
  clearSessionCookie(response, request);
  return response;
}
