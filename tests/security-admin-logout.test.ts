import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NextRequest } from 'next/server';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

/**
 * 回归：管理员登出必须有同源校验 + isAdmin() 鉴权。
 *
 * 修复前：`POST /api/admin/logout` 没有任何校验，`<form action="https://站点/api/admin/logout"
 * method="POST">` 这种跨站自动提交（或 `fetch(..., {credentials:'include'})`）就能让
 * 管理员被任意站点踢下线（登出 CSRF）。
 *
 * 修复后（本文件断言）：
 *   1. 跨站 Origin / `Sec-Fetch-Site: cross-site` / `Origin: null` → 403「非法来源」；
 *   2. 同站 Origin 不被来源校验拦下，继续进入 `isAdmin()` 鉴权层；
 *   3. 来源校验在鉴权之前（否则跨站请求会先跑一遍 cookies()，回显未授权而非 403）；
 *   4. 路由源码同时保留 `isSameOriginRequest` 与 `isAdmin()` 两道闸。
 *
 * 说明：`isAdmin()` 内部调用 `next/headers` 的 `cookies()`，vitest 无请求上下文，
 * 一旦 `adminConfigured()` 为真就会抛错——这与 tests/search-route.test.ts 里
 * `mode: 'ai'` 用例的处理方式一致，用它来证明「请求已越过来源校验」。
 */

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-sec-logout-'));
process.env.DATABASE_PATH = path.join(tempDir, 'app.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

const ROUTE_FILE = fileURLToPath(
  new URL('../app/api/admin/logout/route.ts', import.meta.url),
);

type RouteModule = typeof import('@/app/api/admin/logout/route');

let route: RouteModule;

/** 默认视为「管理员未配置」：isAdmin() 早返回 false，鉴权层可确定地给出 401。 */
function clearAdminEnv(): void {
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_SESSION_SECRET;
}

beforeAll(async () => {
  clearAdminEnv();
  route = await import('@/app/api/admin/logout/route');
});

afterEach(() => {
  clearAdminEnv();
});

function logoutRequest(headers: Record<string, string>): NextRequest {
  return new NextRequest(new URL('http://localhost:3000/api/admin/logout'), {
    method: 'POST',
    headers,
  });
}

describe('管理员登出同源校验', () => {
  it('跨站 Origin 被拒绝：403 非法来源，且不下发任何清 Cookie 指令', async () => {
    const response = await route.POST(
      logoutRequest({
        host: 'localhost:3000',
        origin: 'https://evil.example',
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: '非法来源' });
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('Sec-Fetch-Site: cross-site 直接拒绝，即使 Origin 伪装成同源', async () => {
    const response = await route.POST(
      logoutRequest({
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'sec-fetch-site': 'cross-site',
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: '非法来源' });
  });

  it('Origin: null（沙箱 iframe / file://）视为非法', async () => {
    const response = await route.POST(
      logoutRequest({ host: 'localhost:3000', origin: 'null' }),
    );

    expect(response.status).toBe(403);
  });

  it('同站 Origin 不被来源校验拦下：管理员未配置时落到 401 未授权', async () => {
    const response = await route.POST(
      logoutRequest({
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
      }),
    );

    expect(response.status).not.toBe(403);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: '未授权' });
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('同站 Origin 越过来源校验后确实进入 isAdmin()（cookies() 无上下文抛错）', async () => {
    // 配好口令与独立 secret，adminConfigured() 为真，isAdmin() 才会去读 cookies()。
    process.env.ADMIN_PASSWORD = 'admin-password-for-sec15';
    process.env.ADMIN_SESSION_SECRET = 's'.repeat(32);

    await expect(
      route.POST(
        logoutRequest({
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
        }),
      ),
    ).rejects.toThrow(/cookies/i);

    // 同一份配置下，跨站请求仍然停在来源校验，不会走到 cookies()。
    const blocked = await route.POST(
      logoutRequest({
        host: 'localhost:3000',
        origin: 'https://evil.example',
      }),
    );
    expect(blocked.status).toBe(403);
  });

  it('路由源码保留来源校验 + isAdmin 鉴权，且来源校验在鉴权之前', async () => {
    const source = readFileSync(ROUTE_FILE, 'utf8');

    expect(source).toContain('isSameOriginRequest');
    expect(source).toContain('isAdmin()');

    const originCheck = source.indexOf('isSameOriginRequest(request)');
    const adminCheck = source.indexOf('isAdmin()');
    expect(originCheck).toBeGreaterThan(-1);
    expect(adminCheck).toBeGreaterThan(originCheck);
  });
});

/**
 * 覆盖空洞（sec-evidence-061315.md）：`adminConfigured()=true` 时的**成功路径**。
 *
 * 上面的用例都在「管理员未配置」或「请求已越过来源校验但读不到 cookies()」处收尾，
 * 因此 `POST /api/admin/logout` 的 200 + 清 Cookie 分支从未被执行过。
 *
 * 这里必须用嵌套 describe 的 `beforeEach` 设置 ADMIN_*：写进外层 beforeEach 会让
 * 前 4 个「未配置 → 401」用例失效。
 *
 * `isAdmin()` 依赖 `next/headers` 的 `cookies()`（lib/admin.ts:145），vitest 无请求
 * 上下文必抛错；用 `vi.doMock` 提供一个只读 cookie store 来模拟「浏览器携带管理员
 * cookie 到达路由」，配合 `vi.resetModules()` + 动态 `import` 拿到新模块实例，
 * 与文件既有的动态导入模式一致。
 */
describe('管理员登出成功路径（adminConfigured()=true）', () => {
  /** 模拟浏览器 Cookie 罐：键为 Cookie 名，值为 token。 */
  const cookieJar = new Map<string, string>();

  beforeEach(() => {
    // adminConfigured() 的两个条件（lib/admin.ts:67）：
    //   adminPassword()  → ADMIN_PASSWORD 非空
    //   sessionSecret()  → ADMIN_SESSION_SECRET 去空格后长度 ≥ 32（MIN_SECRET_LENGTH）
    process.env.ADMIN_PASSWORD = 'admin-password-for-sec15';
    process.env.ADMIN_SESSION_SECRET = 's'.repeat(32);
    // localhost + http 时 resolveCookieSecure() 为 false → 读取端回退无前缀 `dd_admin`
    delete process.env.COOKIE_SECURE;
    cookieJar.clear();

    vi.resetModules();
    vi.doMock('next/headers', () => ({
      cookies: async () => ({
        get: (name: string) => {
          const value = cookieJar.get(name);
          return value === undefined ? undefined : { name, value };
        },
      }),
    }));
  });

  afterEach(() => {
    vi.doUnmock('next/headers');
    vi.resetModules();
    cookieJar.clear();
  });

  it('同源 + 已配置管理员 + 有效管理员 cookie：200，并下发两条 Max-Age=0 的清 Cookie', async () => {
    // 用真实实现签发 token（HKDF(HMAC) 派生密钥，未复制算法），
    // 再把 token 放进 cookie 罐，模拟浏览器回传 `dd_admin`（升级期无前缀名）。
    const { createSessionToken } = await import('@/lib/admin');
    const token = createSessionToken();
    expect(token).toMatch(/^\d+\.[0-9a-f]{64}$/);
    cookieJar.set('dd_admin', token);

    const { POST } = await import('@/app/api/admin/logout/route');
    const response = await POST(
      logoutRequest({ host: 'localhost:3000', origin: 'http://localhost:3000' }),
    );

    // 关键断言：修复前这里是 401/抛错，现在必须走到成功分支。
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    // clearAuthCookie()（lib/cookies.ts:120-139）清「带前缀 + 无前缀」两种名字，
    // 每条都 maxAge: 0 / httpOnly，`__Host-*` 还必须带 Secure。
    const setCookies = response.headers.getSetCookie();
    expect(setCookies).toHaveLength(2);

    for (const name of ['__Host-dd_admin', 'dd_admin']) {
      const header = setCookies.find((cookie) => cookie.startsWith(`${name}=;`));
      if (!header) throw new Error(`缺少 ${name} 的清 Cookie：${setCookies.join(' | ')}`);
      expect(header).toContain('Max-Age=0');
      expect(header).toContain('HttpOnly');
      expect(header.toLowerCase()).toContain('path=/');
      if (name.startsWith('__Host-')) expect(header).toContain('Secure');
    }
  });
});
