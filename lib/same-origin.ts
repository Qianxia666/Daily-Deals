import type { NextRequest } from 'next/server';

/** 会改变服务端状态的 HTTP 方法：这些方法在 /api/ 下一律需要来源校验。 */
export const MUTATING_METHODS: readonly string[] = [
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
];

/**
 * 来源校验的显式豁免白名单。
 *
 * 只放「确实由浏览器上报管线 / 非页面脚本发出」的端点，每一项都要写清实测依据；
 * 无法证明需要豁免的端点一律不放，宁可多校验一次。
 */
export const SAME_ORIGIN_EXEMPT: readonly string[] = [
  // 豁免理由：唯一调用方是浏览器 CSP 上报管线（middleware.ts:38 的 report-uri
  // 与 next.config.ts:27 的 Reporting-Endpoints），不是页面 JS 的 fetch；
  // 沙箱 iframe 里的违规会以 Origin: null 上报（见下方 isSameOriginRequest 注释），
  // 会被同源校验判成非法而丢掉全部遥测。该端点无鉴权、限流 60/min、8KB 上限、
  // 读后即弃（app/api/csp-report/route.ts），同源校验零安全收益。
  '/api/csp-report',
];

/**
 * 该请求是否必须做同源校验：/api/ 下的写方法，除白名单外全部需要。
 *
 * 抽成纯函数，让 middleware 只负责组合判定，判定逻辑本身可单测。
 */
export function requiresSameOrigin(pathname: string, method: string): boolean {
  if (!MUTATING_METHODS.includes(method.toUpperCase())) return false;
  // 先做小写归一，再判前缀（N3）：`/API/admin/tags` 与 `/api/admin/tags`
  // 在 Next 的路由解析里指向同一个 handler，若按原始大小写比对 `/api/`，
  // 大写写法会直接 return false —— middleware 跳过来源校验，写接口裸奔。
  const lower = pathname.toLowerCase();
  if (!lower.startsWith('/api/')) return false;
  // 尾斜杠归一，避免 /api/csp-report/ 绕过白名单。
  const normalized =
    lower.length > 1 && lower.endsWith('/') ? lower.slice(0, -1) : lower;
  return !SAME_ORIGIN_EXEMPT.includes(normalized);
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * 判断一个会改变服务端状态的请求是否来自本站页面。
 *
 * 只靠 SameSite=Lax 的 Cookie 无法挡住「顶层导航式 GET」以及部分老浏览器的
 * 跨站 POST；这里再加一层来源校验：
 *   - `Sec-Fetch-Site: cross-site` 直接拒绝（现代浏览器都会带）；
 *   - 浏览器跨站 POST 一定带 `Origin`，其 host 必须与 `Host` 头一致；
 *   - `Origin: null`（沙箱 iframe / file://）解析失败，同样视为非法；
 *   - 完全没有 `Origin` 的请求按非浏览器客户端处理，由调用方的鉴权兜底。
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const fetchSite = (request.headers.get('sec-fetch-site') ?? '').toLowerCase();
  if (fetchSite === 'cross-site') return false;

  const origin = request.headers.get('origin');
  if (!origin) return true;

  const originHost = hostOf(origin);
  const host = (request.headers.get('host') ?? '').toLowerCase();
  if (!originHost || !host) return false;
  return originHost === host;
}
