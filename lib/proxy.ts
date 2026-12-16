import { AsyncLocalStorage } from 'node:async_hooks';
import { ProxyAgent } from 'undici';
import type { Dispatcher } from 'undici';
import { getResinSettings, type ResinSettings } from './runtime-settings';
import type { SourceProxy } from './types';

export { normalizeSourceProxy } from './types';
export type { SourceProxy } from './types';

/** 本次请求实际采用的出站方案。 */
export type ProxyPlan = 'direct' | 'resin' | 'auto';

/**
 * 拼出 Resin 的代理地址。
 * Resin 的认证格式是「Platform.Account:PROXY_TOKEN」，放在 URL 里就是 userinfo。
 */
export function buildResinUrl(settings: ResinSettings): string {
  const platform = settings.platform.trim() || 'Default';
  const account = settings.account.trim();
  const identity = account ? `${platform}.${account}` : platform;
  const user = encodeURIComponent(identity);
  const pass = settings.token ? `:${encodeURIComponent(settings.token)}` : '';
  return `http://${user}${pass}@${settings.host}:${settings.port}`;
}

/**
 * 抹掉 URL userinfo 里的凭证（Resin 的 PROXY_TOKEN 就在 userinfo 的 password 位）。
 * 只用于日志与错误消息，不参与任何地址拼装。
 */
export function redactProxyCredentials(text: string): string {
  return text.replace(/\/\/[^/@\s]+@/g, '//<redacted>@');
}

/**
 * 结合全局开关与来源偏好得出实际方案。
 * - Resin 关闭：一律直连（仍受 OUTBOUND_PROXY 影响，见 http.ts）
 * - 来源偏好 on：强制 Resin
 * - 来源偏好 off：强制直连
 * - 跟随全局：always 走 Resin，auto 先直连失败再回退 Resin
 */
export function resolveProxyPlan(sourceProxy: SourceProxy = 'inherit'): ProxyPlan {
  const settings = getResinSettings();
  if (!settings.enabled) return 'direct';
  if (sourceProxy === 'on') return 'resin';
  if (sourceProxy === 'off') return 'direct';
  return settings.mode === 'always' ? 'resin' : 'auto';
}

interface ProxyContext {
  sourceProxy: SourceProxy;
  sourceId?: string;
}

const storage = new AsyncLocalStorage<ProxyContext>();

/**
 * 在抓取链路上携带来源的代理偏好。
 * 抓取器内部有多层调用（列表页 → 正文页 → 会话），用 AsyncLocalStorage
 * 传递可以避免把参数一路透传到每个解析函数里。
 */
export function runWithProxy<T>(
  context: ProxyContext,
  task: () => Promise<T>,
): Promise<T> {
  return storage.run(context, task);
}

/** 当前异步上下文里的来源偏好；默认「跟随全局」。 */
export function currentSourceProxy(): SourceProxy {
  return storage.getStore()?.sourceProxy ?? 'inherit';
}

/** 当前异步上下文里的来源 id，用于日志。 */
export function currentSourceId(): string | undefined {
  return storage.getStore()?.sourceId;
}

let cachedResinUrl = '';
let cachedResinDispatcher: Dispatcher | null = null;

/** 取 Resin 的 dispatcher；未启用或地址非法时返回 null。 */
export function getResinDispatcher(): Dispatcher | null {
  const settings = getResinSettings();
  if (!settings.enabled) return null;
  const url = buildResinUrl(settings);
  if (cachedResinDispatcher && cachedResinUrl === url) return cachedResinDispatcher;

  try {
    const dispatcher = new ProxyAgent(url);
    const previous = cachedResinDispatcher;
    cachedResinDispatcher = dispatcher;
    cachedResinUrl = url;
    if (previous) void previous.close?.();
    return dispatcher;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(
      `[proxy] Resin 地址无效（${settings.host}:${settings.port}）：`,
      redactProxyCredentials(detail),
    );
    cachedResinDispatcher = null;
    cachedResinUrl = '';
    return null;
  }
}

/**
 * 出站代理是否被显式配置（OUTBOUND_PROXY / HTTPS_PROXY / HTTP_PROXY）。
 *
 * 全仓零调用：代理链路一律走 `getOutboundDispatcher()` / `getResinDispatcher()`，
 * 后者自己判断 `enabled`。留着一个「看起来能回答是否启用」的函数，很容易被
 * 误用成开关判断（它只看环境变量、不看后台设置），故删除。
 */
