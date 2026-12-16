import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { authCookieSecureFor, clearAuthCookie } from '@/lib/cookies';
import { isSameOriginRequest } from '@/lib/same-origin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  // 退出登录本身不销毁服务端状态（签名 token 无状态），但仍属状态改变动作：
  // 之前完全无鉴权、无来源校验，任意站点都能伪造 POST 把管理员踢下线。
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: '非法来源' }, { status: 403 });
  }
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未授权' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  // `__Host-dd_admin` 与升级前遗留的 `dd_admin` 都要清，
  // 只清一种会被「先带前缀、再回退无前缀」的读取逻辑重新捡起会话。
  clearAuthCookie(response, 'admin', authCookieSecureFor(request));
  return response;
}
