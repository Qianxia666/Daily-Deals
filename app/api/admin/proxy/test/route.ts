import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { probeResinProxy } from '@/lib/http';
import { getResinSettings } from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** 测试 Resin 是否真的能出网：经代理请求 ipify，返回出口 IP 与耗时。 */
export async function POST() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const settings = getResinSettings();
  if (!settings.enabled) {
    return NextResponse.json({
      ok: false,
      error: 'Resin 尚未启用：先把「启用 Resin 代理池」设为开启并保存',
    });
  }
  const result = await probeResinProxy();
  return NextResponse.json(
    {
      ...result,
      target: `${settings.host}:${settings.port}`,
      platform: settings.platform,
      account: settings.account,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
