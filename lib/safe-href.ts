/**
 * 外部来源地址落 `href` 前的统一白名单校验。
 *
 * 抓取通道（RSS、微博、Epic 等）拿到的链接完全由第三方控制，可能是
 * `javascript:alert(1)`、`data:text/html,...` 这类可执行协议。React 不会对
 * `href` 做协议过滤，直接渲染等于把脚本执行入口交给抓取源，因此在所有
 * 「外部字符串 → href」的位置统一过一遍本函数。
 *
 * 判定与落地必须是同一个 URL：先解析归一化，再按白名单校验协议，最后返回
 * 归一化后的绝对地址。`//evil.com/x` 这类协议相对写法会被补全为 https 绝对地址，
 * 不会再原样透传给浏览器。
 */

/** 允许落 href 的协议白名单。只有明确列出者才可点击。 */
const SAFE_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * 把外部来源地址校验成可安全落地的绝对 http/https 地址。
 *
 * @param value 待校验的原始字符串（可能为空、相对路径、或恶意协议的完整地址）
 * @param base  相对路径的补全基址；默认固定占位域，保证判定结果与页面 origin 无关，
 *              可在 Node 内直接断言而无需浏览器环境
 * @returns 归一化后的绝对地址；不满足白名单时返回 `null`，调用方应降级为纯文本
 */
export function safeHttpHref(
  value: string,
  base = 'https://source.invalid',
): string | null {
  if (typeof value !== 'string') return null;

  const raw = value.trim();
  if (!raw) return null;

  try {
    const url = new URL(raw, base);
    if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
    return url.href;
  } catch {
    // base 非法（如 'not a url'）时 new URL 抛错：降级为纯文本，绝不返回可落地的 href。
    return null;
  }
}

/** 布尔包装：只关心「能不能安全落地」时使用。 */
export function isSafeHttpHref(value: string): boolean {
  return safeHttpHref(value) !== null;
}

/**
 * 严格校验：必须自带 http/https 协议且能被 `URL` 解析，不接受相对地址。
 *
 * 用于「配置值 / 来源地址」这类必须填写完整绝对地址的输入（后台设置、来源管理、
 * 站点公开地址）。与上面的 `isSafeHttpHref` 有意分开：后者允许 `//evil.com/x`
 * 或 `/path` 这类相对写法并补全成绝对地址，适合渲染 href，不适合校验配置。
 */
export function isAbsoluteHttpUrl(value: string): boolean {
  if (typeof value !== 'string') return false;
  const raw = value.trim();
  if (!raw) return false;
  try {
    return SAFE_PROTOCOLS.has(new URL(raw).protocol);
  } catch {
    return false;
  }
}
