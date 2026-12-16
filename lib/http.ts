import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ProxyAgent, Agent, fetch as undiciFetch } from 'undici';
import type { Dispatcher } from 'undici';
import { getRuntimeEnvRaw } from './runtime-settings';
import {
  currentSourceId,
  currentSourceProxy,
  getResinDispatcher,
  resolveProxyPlan,
  type SourceProxy,
} from './proxy';
import { SOURCE_TIMEOUT_MS } from './sources';

const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 4;

/** 私有/保留地址段；抓取源与正文链接均来自外部输入，必须默认拒绝。 */
const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.0\.0\./,
  /^192\.0\.2\./,
  /^192\.88\.99\./,
  /^192\.168\./,
  /^198\.(18|19)\./,
  /^198\.51\.100\./,
  /^203\.0\.113\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^22[4-9]\./,
  /^2[3-5]\d\./,
];

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) return PRIVATE_V4.some((pattern) => pattern.test(ip));
  if (isIP(ip) === 6) {
    const value = ip.toLowerCase();
    if (value === '::1' || value === '::') return true;
    if (value.startsWith('fc') || value.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(value)) return true;
    // fec0::/10 是已废弃的 site-local（RFC 3879），仍可能在旧网络里指向内网。
    if (/^fe[c-f]/.test(value)) return true;
    if (value.startsWith('ff')) return true;
    // 6to4（2002::/16）与 NAT64（64:ff9b::/96）会把内嵌的 IPv4 目标藏在一层
    // 地址后面，按字面判断永远不是私网；这里按「不可路由 / 隧道」一律拒绝。
    if (value.startsWith('2002:')) return true;
    if (value.startsWith('64:ff9b:')) return true;
    // 文档保留段 2001:db8::/32，与 192.0.2.0/24 同级，不应作为出站目标。
    if (value.startsWith('2001:db8:') || value === '2001:db8::') return true;
    // WHATWG URL 会把 IPv4 映射地址规范化为 ::ffff:xxxx:xxxx（十六进制），
    // 仅按点分十进制判断会漏掉 http://[::ffff:7f00:1] 这类内网地址。
    const mapped = value.match(
      /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
    );
    if (mapped) {
      const hi = Number.parseInt(mapped[1], 16);
      const lo = Number.parseInt(mapped[2], 16);
      return isPrivateIp(
        `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`,
      );
    }
    return false;
  }
  return false;
}

function allowPrivateFetch(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    (getRuntimeEnvRaw('ALLOW_PRIVATE_FETCH') ?? '').trim().toLowerCase(),
  );
}

/**
 * 放行内网的告警按 key 在进程内限频，同一 key 每窗口只写一行。
 *
 * 原来每次命中放行分支都 `console.warn` 一行，调用方只要循环请求内网目标，
 * 就能按「请求数 : 日志行数 = 1 : 1」把日志打满（日志放大 / 磁盘与采集成本）。
 * standalone 是单进程，进程内 Map 足够；不引入新依赖，也不依赖跨进程共享状态。
 */
const PRIVATE_FETCH_WARN_WINDOW_MS = 60_000;
const MAX_PRIVATE_FETCH_WARN_KEYS = 200;
const privateFetchWarnAt = new Map<string, number>();

function warnPrivateFetchOnce(key: string, message: string): void {
  const now = Date.now();
  const last = privateFetchWarnAt.get(key);
  if (last !== undefined && now - last < PRIVATE_FETCH_WARN_WINDOW_MS) return;
  if (
    last === undefined &&
    privateFetchWarnAt.size >= MAX_PRIVATE_FETCH_WARN_KEYS
  ) {
    // 键数触顶：先清掉已过窗口的旧键，仍然满则本条直接丢弃（限频优先于完整性）
    for (const [k, at] of privateFetchWarnAt) {
      if (now - at >= PRIVATE_FETCH_WARN_WINDOW_MS) privateFetchWarnAt.delete(k);
    }
    if (privateFetchWarnAt.size >= MAX_PRIVATE_FETCH_WARN_KEYS) return;
  }
  privateFetchWarnAt.set(key, now);
  console.warn(message);
}

/** 本轮解析并校验过的建连目标；address 必须用于真正建连，不得再解析一次。 */
export interface PinnedTarget {
  /** 已校验的主机名（小写、去掉 IPv6 方括号）。 */
  host: string;
  address: string;
  family: 4 | 6;
}

export interface ResolvedTarget {
  url: URL;
  /** 直连时需要固定使用的地址；显式代理或放开内网时为 null。 */
  pin: PinnedTarget | null;
}

/**
 * 主机名归一化：去 IPv6 方括号、转小写、剥掉末尾点。
 *
 * 末尾点（`example.com.`）是合法的绝对域名写法，但会让下面 `endsWith('.local')`
 * 这类后缀判断全部落空 —— `localhost.` 既不等于 `localhost` 也不以 `.localhost` 结尾。
 * 校验与建连两侧必须用同一种形式比较，否则请求可以被「加个点」绕过前缀黑名单。
 */
function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
}

function isBlockedHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  );
}

/**
 * 解析出站目标并「同时」返回本次解析得到的地址。
 *
 * 校验与解析必须是同一次 lookup：只返回 URL 的话，调用方建连时底层会再解析一次，
 * 中间就是 DNS 重绑定窗口（第一次公网、第二次内网）。
 */
export async function resolveTarget(raw: string): Promise<ResolvedTarget> {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('不支持的协议');
  }
  // ALLOW_PRIVATE_FETCH=1 的语义只有一个：豁免「主机名黑名单 + 私网/保留网段判定」。
  // 协议白名单（上一段）与 DNS pin（下面照常解析并返回 pin）不受该开关影响，
  // 否则「打开开关 = 整条 SSRF 校验链消失」，连校验结果都无法固定到建连阶段。
  const allowPrivate = allowPrivateFetch();
  const host = normalizeHost(url.hostname);
  const blockedHost = isBlockedHost(host);
  if (blockedHost && !allowPrivate) {
    throw new Error('目标主机不允许');
  }

  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true, verbatim: true });
  const privateAddress = addresses.find((item) => isPrivateIp(item.address));
  if (addresses.length === 0 || (privateAddress && !allowPrivate)) {
    throw new Error('目标地址位于内网或保留网段');
  }
  // 固定单地址建连没有 happy-eyeballs 回退：双栈主机名（典型 localhost 先解析出 ::1）
  // 一旦固定到只有 AAAA 的那一族，只监听 127.0.0.1 的本地服务就变成不可达。
  // 放行模式下优先固定 IPv4；默认模式私网地址一律拒绝，选哪个都是公网地址，维持原顺序。
  const first = allowPrivate
    ? (addresses.find((item) => item.family === 4) ?? addresses[0])
    : addresses[0];
  if (allowPrivate && (blockedHost || privateAddress)) {
    warnPrivateFetchOnce(
      host,
      `[http] ALLOW_PRIVATE_FETCH=1 已放行内网目标：${host}（固定建连 ${first.address}，协议白名单与 DNS pin 仍生效）`,
    );
  }
  return {
    url,
    pin: { host, address: first.address, family: first.family === 6 ? 6 : 4 },
  };
}

/** 校验出站 URL：协议、主机名、解析后的全部 A/AAAA 地址。 */
export async function assertPublicUrl(raw: string): Promise<URL> {
  return (await resolveTarget(raw)).url;
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 DailyDeals/1.0';

export class HttpError extends Error {
  status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

let cachedProxyUrl: string | null = null;
let cachedDispatcher: Dispatcher | null = null;

/**
 * Node 内置 fetch 不会读取 HTTP_PROXY/HTTPS_PROXY，必须显式传入 dispatcher。
 * 支持 OUTBOUND_PROXY 或标准的 HTTPS_PROXY/HTTP_PROXY（仅 http/https 代理）。
 */
export function getOutboundDispatcher(): Dispatcher | null {
  const stored = getRuntimeEnvRaw('OUTBOUND_PROXY');
  const proxyUrl =
    (stored && stored.trim()) ||
    (getRuntimeEnvRaw('HTTPS_PROXY') ?? '').trim() ||
    (getRuntimeEnvRaw('HTTP_PROXY') ?? '').trim() ||
    process.env.https_proxy?.trim() ||
    process.env.http_proxy?.trim() ||
    '';

  if (!proxyUrl) return null;
  if (cachedDispatcher && cachedProxyUrl === proxyUrl) return cachedDispatcher;

  const previous = cachedDispatcher;
  try {
    cachedDispatcher = new ProxyAgent(proxyUrl);
    cachedProxyUrl = proxyUrl;
    if (previous) void previous.close?.();
    return cachedDispatcher;
  } catch (error) {
    console.error(
      `[http] 代理地址无效（${redactProxy(proxyUrl)}）：`,
      error instanceof Error ? error.message : error,
    );
    cachedDispatcher = null;
    cachedProxyUrl = null;
    return null;
  }
}

function redactProxy(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}`;
  } catch {
    return 'invalid-proxy';
  }
}

const MAX_PINNED_AGENTS = 32;
const PINNED_AGENT_TTL_MS = 5 * 60 * 1000;

interface PinnedAgentEntry {
  agent: Agent;
  expiresAt: number;
}

const pinnedAgents = new Map<string, PinnedAgentEntry>();

/**
 * 生成「只认已校验地址」的 connect.lookup：不再发起任何 DNS 查询，
 * 直接回给底层 resolveTarget 当时校验通过的那个 IP。
 * 主机名与校验时不一致（Agent 被复用到别的主机）则直接拒绝建连。
 */
export function createPinnedLookup(pin: PinnedTarget) {
  return (
    hostname: string,
    options: { all?: boolean },
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | { address: string; family: number }[],
      family?: number,
    ) => void,
  ): void => {
    const requested = normalizeHost(hostname);
    if (requested !== pin.host) {
      const mismatch: NodeJS.ErrnoException = new Error(
        '出站主机与已校验的主机不一致',
      );
      mismatch.code = 'EADDRNOTAVAIL';
      callback(mismatch, '', 0);
      return;
    }
    if (options.all) {
      callback(null, [{ address: pin.address, family: pin.family }]);
      return;
    }
    callback(null, pin.address, pin.family);
  };
}

/**
 * 无代理直连时使用的出站 Agent：建连阶段使用 resolveTarget 已校验的 IP，
 * 不再交给底层重新解析，从而关闭「校验后、建连前重新解析」的 DNS 重绑定窗口。
 * 使用代理时解析发生在代理侧，这里无法固定，只能依赖建连前的预校验。
 */
function getPinnedDispatcher(pin: PinnedTarget): Agent {
  const key = `${pin.host}|${pin.address}`;
  const now = Date.now();
  const cached = pinnedAgents.get(key);
  if (cached && cached.expiresAt > now) return cached.agent;
  if (cached) {
    pinnedAgents.delete(key);
    void cached.agent.close?.();
  }

  const agent = new Agent({ connect: { lookup: createPinnedLookup(pin) } });
  pinnedAgents.set(key, { agent, expiresAt: now + PINNED_AGENT_TTL_MS });

  // 上游域名来自外部输入，缓存必须有上限；超限时淘汰最旧的（不含刚创建的）。
  while (pinnedAgents.size > MAX_PINNED_AGENTS) {
    let evicted = false;
    for (const candidate of pinnedAgents.keys()) {
      if (candidate === key) continue;
      const stale = pinnedAgents.get(candidate);
      pinnedAgents.delete(candidate);
      if (stale) void stale.agent.close?.();
      evicted = true;
      break;
    }
    if (!evicted) break;
  }
  return agent;
}

export interface RequestOptions {
  method?: string;
  headers?: HeadersInit;
  body?: string;
  /** 来源级代理偏好；不传则沿用抓取上下文（默认跟随全局）。 */
  proxy?: SourceProxy;
}

/** 这些状态码通常代表被墙、被限流或被站点拦截，值得换出口再试一次。 */
const RETRYABLE_STATUS = new Set([403, 407, 429, 451, 500, 502, 503, 504]);

/** 网络层失败（超时、连接重置、DNS 污染）才回退代理；校验类错误不重试。 */
function isRetryableFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  if (error.message === 'fetch failed') return true;
  if (/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR)/.test(error.message)) {
    return true;
  }
  const code = (error as Error & { code?: string }).code ?? '';
  return /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE)$/.test(code);
}

interface ExecuteOptions {
  url: string;
  init: RequestOptions;
  headerRecord: Record<string, string>;
  deadline: number;
  /** 指定 dispatcher；undefined 表示按常规逻辑（OUTBOUND_PROXY 或直连 Agent）。 */
  dispatcher?: Dispatcher | null;
}

/**
 * 每一跳重新决定出口：显式 dispatcher（Resin / 调用方注入）优先，
 * 其次 OUTBOUND_PROXY，最后才用「本次解析结果固定 IP」的直连 Agent。
 */
function pickDispatcher(
  explicit: Dispatcher | null | undefined,
  pin: PinnedTarget | null,
): Dispatcher | null {
  if (explicit !== undefined) return explicit;
  const proxy = getOutboundDispatcher();
  if (proxy) return proxy;
  if (!pin) return null;
  return getPinnedDispatcher(pin);
}

async function execute({
  url,
  init,
  headerRecord: initialHeaders,
  deadline,
  dispatcher,
}: ExecuteOptions) {
  let headerRecord = initialHeaders;
  // 解析与私网校验是同一次 lookup，得到的 pin 直接用于建连，跳内不再重复解析。
  let target = await resolveTarget(url);
  let current = target.url;
  let currentMethod = init.method ?? 'GET';
  let currentBody = init.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DOMException('请求超时', 'TimeoutError');

    const requestDispatcher = pickDispatcher(dispatcher, target.pin);
    const response = await undiciFetch(current, {
      method: currentMethod,
      headers: headerRecord,
      body: currentBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(remaining),
      ...(requestDispatcher ? { dispatcher: requestDispatcher } : {}),
    });

    if (![301, 302, 303, 307, 308].includes(response.status)) return response;

    const location = response.headers.get('location');
    if (!location) return response;

    // 先丢弃重定向响应的响应体再解析下一跳：resolveTarget 会做 DNS 校验并可能
    // 因内网目标抛错，若把 cancel 放在它后面，这一次 3xx 的响应体就没人回收，
    // 连接无法回到池里复用（长链路抓取会持续漏 socket）。
    await response.body?.cancel();

    const nextTarget = await resolveTarget(
      new URL(location, current).toString(),
    );

    if (nextTarget.url.origin !== current.origin) {
      const nextHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(headerRecord)) {
        if (/^(authorization|cookie|proxy-authorization)$/i.test(key)) continue;
        nextHeaders[key] = value;
      }
      headerRecord = nextHeaders;
    }

    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) && currentMethod === 'POST')
    ) {
      currentMethod = 'GET';
      currentBody = undefined;
      delete headerRecord['content-type'];
      delete headerRecord['content-length'];
    }

    target = nextTarget;
    current = nextTarget.url;
  }

  throw new Error('重定向次数过多');
}

/**
 * 通用请求，返回原始 Response；由调用方决定如何处理状态码与响应体。
 *
 * 代理策略由来源偏好 + 全局 Resin 开关决定：
 * - direct：直连（若显式配置了 OUTBOUND_PROXY 则走该代理）
 * - resin：全部经 Resin 出口
 * - auto：先直连，网络失败或被拦时自动换 Resin 重试一次
 */
export async function request(
  url: string,
  init: RequestOptions = {},
  timeoutMs: number = SOURCE_TIMEOUT_MS,
) {
  const headers = new Headers(init.headers);
  if (!headers.has('User-Agent')) headers.set('User-Agent', USER_AGENT);
  if (!headers.has('Accept')) {
    headers.set(
      'Accept',
      'application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, text/plain;q=0.8, */*;q=0.7',
    );
  }
  if (!headers.has('Accept-Language')) {
    headers.set('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8');
  }

  const headerRecord: Record<string, string> = {};
  headers.forEach((value, key) => {
    headerRecord[key] = value;
  });

  const plan = resolveProxyPlan(init.proxy ?? currentSourceProxy());
  const deadline = Date.now() + timeoutMs;
  const method = (init.method ?? 'GET').toUpperCase();
  const retryableMethod = method === 'GET' || method === 'HEAD';

  if (plan === 'resin') {
    const resin = getResinDispatcher();
    if (!resin) throw new Error('Resin 代理不可用（未启用或地址配置有误）');
    return execute({ url, init, headerRecord, deadline, dispatcher: resin });
  }

  const direct = () => execute({ url, init, headerRecord, deadline });

  if (plan !== 'auto') return direct();

  let response: Awaited<ReturnType<typeof execute>> | null = null;
  let directError: unknown = null;
  try {
    response = await direct();
  } catch (error) {
    directError = error;
    if (!isRetryableFailure(error)) throw error;
  }

  const needRetry =
    (directError !== null || (response && RETRYABLE_STATUS.has(response.status))) &&
    retryableMethod;
  if (!needRetry) {
    if (directError) throw directError;
    return response as Awaited<ReturnType<typeof execute>>;
  }

  const resin = getResinDispatcher();
  if (!resin) {
    if (directError) throw directError;
    return response as Awaited<ReturnType<typeof execute>>;
  }

  await response?.body?.cancel();
  const sourceId = currentSourceId();
  console.warn(
    `[proxy] 直连失败，改走 Resin 重试：${new URL(url).host}${
      sourceId ? `（来源 ${sourceId}）` : ''
    }${directError ? ` · ${directError instanceof Error ? directError.message : directError}` : ` · HTTP ${response?.status}`}`,
  );
  try {
    return await execute({
      url,
      init,
      headerRecord,
      deadline: Math.max(deadline, Date.now() + timeoutMs / 2),
      dispatcher: resin,
    });
  } catch (error) {
    if (directError) throw directError;
    throw error;
  }
}

function normalizeCharset(label: string): string {
  const value = label.trim().toLowerCase();
  if (
    value === 'gbk' ||
    value === 'gb2312' ||
    value === 'gb18030' ||
    value === 'x-gbk'
  ) {
    return 'gb18030';
  }
  if (value === 'big5') return 'big5';
  return 'utf-8';
}

/** 根据响应头与 XML 声明识别编码，兼容 52pojie 等 GBK 站点。 */
function detectCharset(contentType: string, head: string): string {
  const fromHeader = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  if (fromHeader) return normalizeCharset(fromHeader);

  const fromXml = head.match(/encoding=["']([\w-]+)["']/i)?.[1];
  return fromXml ? normalizeCharset(fromXml) : 'utf-8';
}

/** 按响应头与 XML 声明解码响应体，供需要自行处理状态码的调用方复用。 */
export async function readResponseText(
  response: Awaited<ReturnType<typeof request>>,
): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > MAX_TEXT_BYTES) {
    await response.body?.cancel();
    throw new Error('响应体过大');
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_TEXT_BYTES) {
        await reader.cancel();
        throw new Error('响应体过大');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const buffer = Buffer.concat(chunks);
  const head = buffer.subarray(0, 300).toString('latin1');
  const charset = detectCharset(
    response.headers.get('content-type') ?? '',
    head,
  );

  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

export async function fetchText(
  url: string,
  init: { headers?: HeadersInit; proxy?: SourceProxy } = {},
  timeoutMs: number = SOURCE_TIMEOUT_MS,
): Promise<string> {
  const response = await request(url, init, timeoutMs);
  if (!response.ok) {
    throw new HttpError(response.status);
  }
  return readResponseText(response);
}

/** 管理后台「测试 Resin」用：经代理出口请求一次 ipify，返回出口 IP 与耗时。 */
export async function probeResinProxy(): Promise<{
  ok: boolean;
  exitIp?: string;
  latencyMs?: number;
  error?: string;
}> {
  const dispatcher = getResinDispatcher();
  if (!dispatcher) {
    return { ok: false, error: 'Resin 未启用或地址配置有误' };
  }
  const started = Date.now();
  try {
    const target = await assertPublicUrl('https://api.ipify.org?format=json');
    const response = await undiciFetch(target, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
      dispatcher,
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, latencyMs, error: `HTTP ${response.status}` };
    }
    const text = (await response.text()).trim();
    let exitIp = text;
    try {
      const parsed = JSON.parse(text) as { ip?: string };
      if (parsed.ip) exitIp = parsed.ip;
    } catch {
      // 纯文本时保持原样。
    }
    return { ok: true, exitIp, latencyMs };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function describeFetchError(
  error: unknown,
  timeoutMs: number = SOURCE_TIMEOUT_MS,
): string {
  if (error instanceof HttpError) return `HTTP ${error.status}`;

  if (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return `请求超时（${Math.round(timeoutMs / 1000)}s）`;
  }

  if (error instanceof Error) {
    if (error.message === 'fetch failed') {
      const cause = (error as Error & {
        cause?: { code?: string; message?: string };
      }).cause;
      const detail = cause?.code ?? cause?.message;
      return detail ? `网络请求失败（${detail}）` : '网络请求失败';
    }
    if (/目标|协议|重定向|响应体过大/.test(error.message)) {
      return error.message;
    }
    return '抓取失败';
  }

  return '未知错误';
}
