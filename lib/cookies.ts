import type { NextRequest, NextResponse } from 'next/server';
import { resolveCookieSecure } from './cookie-flags';

/**
 * 鉴权 Cookie 的名称与会话属性策略。
 *
 * 背景：`dd_session` / `dd_admin` 这类没有前缀的名字，可以被同 registrable domain
 * 下的任意子域用 `Domain=.example.com` 覆盖（cookie tossing）：
 * 攻击者在自己控制的子域写一份同名 Cookie，就能把受害者登录态顶成攻击者的会话，
 * 或让「退出登录」失效。`__Host-` 前缀是浏览器强制的约束，能消除这类覆盖：
 *
 *   1. 必须带 `Secure`；
 *   2. 必须 `Path=/`；
 *   3. 不得带 `Domain`（只能是当前 host 的 host-only Cookie）。
 *
 * 所以这里不是无脑加前缀，而是「名字必须跟随 Secure 判定」：
 *   - secure=true（生产 https）→ `__Host-dd_session` / `__Host-dd_admin`
 *   - secure=false（本地 http 开发）→ 回退无前缀名，否则浏览器直接丢弃 Secure Cookie，
 *     本地登录会「点了没反应」。
 *
 * 读取端必须同时兼容两种名字：升级前签发的会话只有无前缀名，
 * 若只读 `__Host-*`，所有老用户会被当场踢下线（会话全失效）。
 * 兼容策略：读取时「先带前缀、再回退无前缀」；写新会话时把另一种名字一并过期，
 * 于是老会话能平滑过渡，又不会出现两份会话长期并存（两份并存时，读取端的
 * 「前缀优先」会让旧的那份一直生效 —— 登出/重登都会失效）。
 */

export const COOKIE_NAME_PREFIX = '__Host-';

/**
 * 无前缀基线名。既用作 `__Host-` 的拼接底名，也用作升级期老会话的兼容读取名。
 * 业务代码不得再自行拼写这两个字符串，一律走下面的函数。
 */
export const SESSION_COOKIE = 'dd_session';
export const ADMIN_COOKIE = 'dd_admin';

export type AuthCookieKind = 'session' | 'admin';

const BASE_NAME: Record<AuthCookieKind, string> = {
  session: SESSION_COOKIE,
  admin: ADMIN_COOKIE,
};

// 纯防御：基线名由上面两个常量拼出来，下列两种改法都会静默写错 Cookie，
// 必须在启动阶段炸掉而不是上线后才被发现：
//   1. 常量自带前缀 → 拼出 `__Host-__Host-x`；
//   2. 两种身份同名 → 管理员会话与会话互相覆盖。
// 注解成 string[] 是必要的：常量是字面量类型，直接比较字面量会被 tsc 判为恒假。
const BASE_NAMES: string[] = [SESSION_COOKIE, ADMIN_COOKIE];
for (const base of BASE_NAMES) {
  if (base.startsWith(COOKIE_NAME_PREFIX)) {
    throw new Error('[cookies] 鉴权 Cookie 基线名不得自带前缀');
  }
}
if (new Set(BASE_NAMES).size !== BASE_NAMES.length) {
  throw new Error('[cookies] 鉴权 Cookie 基线名不得重复');
}

/** 当前应当写入的名字：与 Secure 判定强绑定，避免出现「有前缀却没 Secure」被丢弃。 */
export function authCookieName(kind: AuthCookieKind, secure: boolean): string {
  const base = BASE_NAME[kind];
  return secure ? `${COOKIE_NAME_PREFIX}${base}` : base;
}

/** 读取顺序：带前缀的优先，其次兼容升级前的无前缀会话。 */
export function authCookieReadOrder(kind: AuthCookieKind): string[] {
  const base = BASE_NAME[kind];
  return [`${COOKIE_NAME_PREFIX}${base}`, base];
}

/**
 * 写入端的 Secure 判定统一走已存在的 `resolveCookieSecure`，
 * 本模块不另造第二份 proto/host 判断（复用同一套判断）。
 */
export function authCookieSecureFor(request: NextRequest): boolean {
  return resolveCookieSecure(request);
}

/**
 * 写会话 Cookie。`__Host-` 的三条硬约束（Secure / Path=/ / 无 Domain）
 * 集中在这里，业务侧只传 token 与有效期，不再各自拼 options 对象。
 */
export function writeAuthCookie(
  response: NextResponse,
  kind: AuthCookieKind,
  token: string,
  secure: boolean,
  maxAgeSeconds: number,
): void {
  const name = authCookieName(kind, secure);
  const base = BASE_NAME[kind];
  // 注意：绝不能加 domain —— `__Host-` 前缀要求 host-only Cookie。
  const hostOnly = {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
  };

  response.cookies.set(name, token, {
    ...hostOnly,
    secure,
    maxAge: maxAgeSeconds,
  });

  // 另一种名字必须一并失效：读取端「前缀优先」，只要它还留着旧 token，
  // 就会出现「重新登录成功、却仍然读到旧会话」（写无前缀名时尤甚）。
  // 删除 `__Host-*` 必须带 Secure 才会被浏览器接受，所以按名字各自决定 secure。
  const other = name === base ? `${COOKIE_NAME_PREFIX}${base}` : base;
  response.cookies.set(other, '', {
    ...hostOnly,
    secure: other.startsWith(COOKIE_NAME_PREFIX) ? true : secure,
    maxAge: 0,
  });
}

/**
 * 清会话 Cookie。两种名字都要清：只清一种的话，
 * 「先带前缀、再回退无前缀」的读取逻辑会把没清掉的那份又捡回来，退出登录形同失效。
 */
export function clearAuthCookie(
  response: NextResponse,
  kind: AuthCookieKind,
  secure: boolean,
): void {
  for (const name of authCookieReadOrder(kind)) {
    // 两种名字都必须清。`__Host-*` 的删除必须带 Secure —— 浏览器只接受带 Secure 的
    // `__Host-` Set-Cookie；若跟着入参走，在「实际是 https、但 secure 判定偏成 false」
    // 的环境里这条删除会被静默丢弃，而读取端又前缀优先，退出登录就变成无效操作。
    // 纯 http 环境下浏览器本来就不接受这条删除，也不会存在 `__Host-*` 会话，无害。
    const prefixed = name.startsWith(COOKIE_NAME_PREFIX);
    response.cookies.set(name, '', {
      httpOnly: true,
      sameSite: 'lax' as const,
      path: '/',
      secure: prefixed ? true : secure,
      maxAge: 0,
    });
  }
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/** 按「带前缀 → 无前缀」顺序取 token，都读不到返回空串。 */
export function readAuthCookieToken(
  kind: AuthCookieKind,
  store: CookieReader,
): string {
  for (const name of authCookieReadOrder(kind)) {
    const value = store.get(name)?.value ?? '';
    if (value) return value;
  }
  return '';
}

/** 当前登录用户的会话 token（兼容 `__Host-dd_session` 与 `dd_session`）。 */
export function readSessionToken(store: CookieReader): string {
  return readAuthCookieToken('session', store);
}

/** 管理员的会话 token（兼容 `__Host-dd_admin` 与 `dd_admin`）。 */
export function readAdminToken(store: CookieReader): string {
  return readAuthCookieToken('admin', store);
}
