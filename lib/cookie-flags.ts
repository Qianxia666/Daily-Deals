import type { NextRequest } from 'next/server';
import { getRuntimeEnvRaw } from './runtime-settings';

/**
 * 判断写 Cookie 时是否附加 Secure 属性。
 *
 * 历史实现只看 `x-forwarded-proto`，而这个头完全由客户端控制：
 * 直连部署（没有反向代理覆盖该头）时任何人都能把它伪造成 https。
 * 这里改为「显式配置优先 + 只有明确判断为 https 才加 Secure」，
 * 并且 localhost 默认不加，避免本地 http 开发时 Cookie 被浏览器丢弃。
 *
 * 环境变量 COOKIE_SECURE：
 *   - `1` / `true`  → 强制加 Secure（推荐生产环境直接写死）
 *   - `0` / `false` → 强制不加（仅限纯内网 http 调试）
 *   - 未设置        → 按请求判断
 */
export function resolveCookieSecure(request: NextRequest): boolean {
  const override = (getRuntimeEnvRaw('COOKIE_SECURE') ?? '').trim().toLowerCase();
  if (override === '1' || override === 'true') return true;
  if (override === '0' || override === 'false') return false;

  const forwardedProto = (request.headers.get('x-forwarded-proto') ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;

  const host = (request.headers.get('host') ?? '').toLowerCase();
  if (
    host.startsWith('localhost') ||
    host.startsWith('127.0.0.1') ||
    host.startsWith('[::1]')
  ) {
    return false;
  }

  return request.nextUrl.protocol === 'https:';
}
