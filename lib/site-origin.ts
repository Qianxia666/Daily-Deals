import { getSiteUrl } from './runtime-settings';
import { isAbsoluteHttpUrl } from './safe-href';

/**
 * 站点 Origin，用于 canonical、Open Graph、sitemap、robots、RSS 与推送链接。
 * 只采用后台「站点公开地址」；未配置或非法时返回 null/空串，
 * 调用方应省略绝对链接，避免把可伪造的 Host 头写进页面与站点地图。
 *
 * 地址归一（trim + 去尾部斜杠）的唯一实现在 runtime-settings.getSiteUrl，
 * 本模块只在其之上做 http(s) 校验，不要在此重复写归一逻辑。
 */
/**
 * 把可能非法的配置值收敛成可用的站点地址；非法时返回空串。
 *
 * 同步版，供已经在同步上下文里拼链接的模块（delivery / digest）使用：
 * 它们若直接用 getSiteUrl()，一旦后台把地址填成 `example.com`（缺协议）
 * 或 `javascript:...`，推送与日报里的链接就会变成坏链或怪协议。
 */
export function resolveSiteUrl(configured: string): string {
  return isAbsoluteHttpUrl(configured) ? configured : '';
}

export async function getSiteOrigin(): Promise<string | null> {
  const resolved = resolveSiteUrl(getSiteUrl());
  return resolved || null;
}
