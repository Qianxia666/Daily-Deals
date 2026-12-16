import { HttpError, readResponseText, request } from '../http';
import { type TtlEntry, TtlLruCache } from '../lru-cache';
import { SOURCE_TIMEOUT_MS } from '../sources';

/**
 * 线报酷会不定时返回 403 的 JS 跳转页，并同时下发一个随机名 cookie；
 * 带上该 cookie 重新请求即可通过。Node 的 fetch 不会自动保存 cookie，
 * 这里按站点域名缓存一份会话 cookie，供列表抓取与正文补全共用。
 *
 * 容量与过期：正文补全会对正文链接里的任意站点发请求，站点集合与 Set-Cookie 条数
 * 都由外部内容决定，原先的裸 `Map` 没有上限也没有 TTL，内存会被持续撑大。
 * 这里复用 lib/lru-cache.ts 的 TtlLruCache：站点罐数量上限 MAX_JARS（LRU 淘汰最久
 * 未使用站点）、单站点 cookie 上限 MAX_COOKIES_PER_JAR（按写入先后淘汰最旧）、
 * TTL 只由写入续期 —— 读取（含 get()/has()）不延长过期时间，避免陈旧凭据被读操作永久保活。
 */
const JAR_TTL_MS = 30 * 60 * 1000;
const MAX_JARS = 200;
const MAX_COOKIES_PER_JAR = 32;

interface OriginJar extends TtlEntry {
  cookies: Map<string, string>;
}

const cookieJar = new TtlLruCache<OriginJar>(MAX_JARS);

/** 只读不建：读路径创建空罐会把容量让给从未下发 cookie 的站点，过期项由 get() 顺手删除。 */
function jarFor(origin: string): OriginJar | undefined {
  return cookieJar.get(origin);
}

/** 写路径：创建或续期站点罐，TTL 从本次写入重算。 */
function writableJar(origin: string): OriginJar {
  const jar =
    jarFor(origin) ?? { expiresAt: 0, cookies: new Map<string, string>() };
  jar.expiresAt = Date.now() + JAR_TTL_MS;
  cookieJar.set(origin, jar);
  return jar;
}

/**
 * cookie-name 按 RFC 6265 的 token 白名单校验。
 *
 * 名字来自站点下发的 `Set-Cookie`，原样入罐后会被拼进 `Cookie:` 请求头：
 * 含空格/分号/逗号的名字可以伪造出额外的键值对（`a=b; c=d` 注入），
 * 含控制字符的名字则可能破坏头部结构。
 */
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * cookie-value 的禁用字符：分隔符 `;` `,`、任意空白、控制字符（含 `\t` `\r` `\n`）。
 * C0（U+0000–U+001F）与 DEL（U+007F）之外，U+0080–U+009F（C1 控制符）同样能被
 * 代理或日志按换行/不可见控制处理，进而破坏 `Cookie:` 头部结构，故一并拒绝。
 * 值里出现这些字符，拼回请求头时同样能插入额外键值对或截断头部。
 *
 * T2：RFC 6265 §4.1.1 的 cookie-octet 明确不含 `"`（0x22）与 `\`（0x5C）——
 * DQUOTE 是 cookie-value 的分隔符，反斜杠是若干解析器的转义前缀，原样入罐后
 * 能被下游按不同规则重新切分。两者按规范补齐拒绝。
 */
const COOKIE_VALUE_FORBIDDEN = /[\s;,\x00-\x1f\x7f-\x9f"\\]/;

/**
 * cookie-value 长度上限 4096（UTF-16 长度，ASCII 值即字节数）。
 *
 * 依据：浏览器对单个 cookie 的 name+value 普遍限制在 4 KiB（Chrome/Edge/Firefox 实测
 * 均在此量级），超出的 Set-Cookie 会被直接丢弃，抓取场景不存在更长的合法值。
 * 原实现只查禁用字符、不查长度，于是一条 1 MiB 的 Set-Cookie 会被原样入罐并拼进
 * 之后每次请求的 `Cookie:` 头（实测头长度 1048592 字符）：既是内存放大面，也让
 * 上游/代理侧的头部长度限制成为新的截断或拒绝点。上限放在禁用字符检查之前，
 * 大值走 O(1) 判定，避免对 1 MiB 文本跑正则。
 */
const MAX_COOKIE_VALUE_LENGTH = 4096;

/**
 * 超长 Set-Cookie 告警限频：每个 origin 最多一次，全局最多记录 100 个 origin。
 * 达到上限后不再记录也不再告警，避免抓取循环里被大量恶意 origin 刷屏或无界增长。
 */
const MAX_OVERSIZE_WARN_ORIGINS = 100;
const oversizeWarnedOrigins = new Set<string>();

/** 只告警一次且绝不打印 value：name/origin 先净化并截断，避免日志注入与放大。 */
function warnOversizedCookie(
  origin: string,
  name: string,
  length: number,
): void {
  // origin 本身也由外部内容决定，截断后才能作为有界 Set 的键。
  const key = origin.slice(0, 256);
  if (oversizeWarnedOrigins.has(key)) return;
  if (oversizeWarnedOrigins.size >= MAX_OVERSIZE_WARN_ORIGINS) return;
  oversizeWarnedOrigins.add(key);
  const safeName = isValidCookieName(name)
    ? name.slice(0, 64)
    : '<invalid-name>';
  const safeOrigin = origin.replace(/[^\x21-\x7e]/g, '_').slice(0, 128);
  console.warn(
    `[xianbao-session] 已丢弃超长 Set-Cookie: origin=${safeOrigin} name=${safeName} length=${length} limit=${MAX_COOKIE_VALUE_LENGTH}`,
  );
}

/** 导出供回归测试/探针直接断言，运行时行为与原实现一致。 */
export function isValidCookieName(name: string): boolean {
  return COOKIE_NAME_PATTERN.test(name);
}

/** 导出供回归测试/探针直接断言：空值、超过 4096 长度、含分隔符/空白/控制字符的值一律不接受。 */
export function isValidCookieValue(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_COOKIE_VALUE_LENGTH &&
    !COOKIE_VALUE_FORBIDDEN.test(value)
  );
}

/**
 * 是否线报酷自己的域名（含子域）。
 *
 * cookie 罐按 origin 隔离，但 `xb_hpass=1` 是线报酷站点的反爬标记，只对本站有意义：
 * 正文补全会对正文链接里的站点发请求，若把这些请求也带上该 cookie，等于把线报酷的
 * 站点凭据（哪怕是固定值）泄露给第三方，且会在日志/上游侧留下无意义的 Cookie 头。
 */
function isXianbaoOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === 'xianbao.fun' || host.endsWith('.xianbao.fun');
  } catch {
    return false;
  }
}

/** 导出供回归测试直接断言（生产路径同样使用该函数）。 */
export function headersWithCookies(
  origin: string,
  headers: Record<string, string>,
): Record<string, string> {
  const merged = new Map<string, string>(jarFor(origin)?.cookies);
  if (isXianbaoOrigin(origin) && !merged.has('xb_hpass')) {
    merged.set('xb_hpass', '1');
  }

  // 罐里什么都没有时不要构造空 Cookie 头：空头部既无意义，
  // 也可能被个别网关当成畸形请求处理。
  if (merged.size === 0) return { ...headers };

  const cookie = [...merged].map(([name, value]) => `${name}=${value}`).join('; ');
  return { ...headers, Cookie: cookie };
}

/**
 * 只取 name=value，忽略 expires/path 等属性；同名覆盖。
 *
 * 导出供回归测试/探针直接断言罐内容（生产路径同样使用该函数）。
 */
export function absorbCookies(origin: string, setCookies: string[]): boolean {
  let changed = false;

  for (const raw of setCookies) {
    const pair = raw.split(';')[0]?.trim();
    if (!pair) continue;

    const eq = pair.indexOf('=');
    if (eq <= 0) continue;

    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    // 超长值与「含禁用字符」同样是整条丢弃；单独分支只为留下一次限频告警。
    if (value.length > MAX_COOKIE_VALUE_LENGTH) {
      warnOversizedCookie(origin, name, value.length);
      continue;
    }
    // 名字/值都来自外部响应，先过白名单再入罐：不合格的整条丢弃，
    // 既不写罐也不影响罐内已存在的其它 cookie。
    if (!isValidCookieName(name) || !isValidCookieValue(value)) continue;

    const { cookies } = writableJar(origin);
    // 同名覆盖按「重新写入」处理：先删后插，淘汰顺序才是写入先后而非首次出现顺序。
    cookies.delete(name);
    // 单条 Set-Cookie 至多新增 1 条，写满后先淘汰最老的一条（Map 的迭代顺序即写入顺序），
    // 与原 `while (size > 上限)` 循环等价，但不需要再读一次迭代结果。
    if (cookies.size >= MAX_COOKIES_PER_JAR) {
      const [oldest] = cookies.keys();
      cookies.delete(oldest);
    }
    cookies.set(name, value);

    changed = true;
  }

  return changed;
}

type FetchResponse = Awaited<ReturnType<typeof request>>;

function setCookiesOf(response: FetchResponse): string[] {
  const headers = response.headers as unknown as {
    getSetCookie?: () => string[];
  };
  const list = headers.getSetCookie?.() ?? [];
  if (list.length > 0) return list;

  const joined = response.headers.get('set-cookie');
  return joined ? [joined] : [];
}

/**
 * 请求线报酷页面。遇到 403 校验页时保存下发的 cookie 并重试一次，
 * 其他状态码仍按原逻辑抛出 HttpError。
 */
export async function fetchXianbaoText(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs: number = SOURCE_TIMEOUT_MS,
): Promise<string> {
  const origin = new URL(url).origin;

  let response = await request(
    url,
    { headers: headersWithCookies(origin, headers) },
    timeoutMs,
  );

  if (response.status === 403) {
    // 仅释放连接，不读取正文：403 校验页可能很大，读入内存没有意义。
    try {
      await response.body?.cancel();
    } catch {
      // 取消失败不影响后续重试。
    }

    if (absorbCookies(origin, setCookiesOf(response))) {
      response = await request(
        url,
        { headers: headersWithCookies(origin, headers) },
        timeoutMs,
      );
      absorbCookies(origin, setCookiesOf(response));
    }
  }

  if (!response.ok) throw new HttpError(response.status);

  return readResponseText(response);
}
