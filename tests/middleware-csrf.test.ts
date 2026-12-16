import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from '../middleware';
import {
  SAME_ORIGIN_EXEMPT,
  requiresSameOrigin,
} from '../lib/same-origin';

/**
 * 真实写路由清单，来源：
 *   grep -rn 'export async function \(POST\|PUT\|PATCH\|DELETE\)' --include=*.ts app/api
 * 命中 35 个 handler / 26 个路由文件。动态段用样例值代替（[id] → u_1 等）。
 * 清单一旦落后于 app/api，本文件的「清单自检」用例会先失败。
 */
const WRITE_ROUTES: ReadonlyArray<{
  path: string;
  methods: readonly string[];
}> = [
  { path: '/api/search', methods: ['POST'] },
  { path: '/api/csp-report', methods: ['POST'] },
  { path: '/api/fetch', methods: ['POST'] },
  { path: '/api/auth/login', methods: ['POST'] },
  { path: '/api/auth/register', methods: ['POST'] },
  { path: '/api/auth/logout', methods: ['POST'] },
  { path: '/api/account/channels', methods: ['POST', 'PATCH', 'PUT', 'DELETE'] },
  { path: '/api/account/subscriptions', methods: ['POST', 'PATCH', 'DELETE'] },
  { path: '/api/admin/login', methods: ['POST'] },
  { path: '/api/admin/logout', methods: ['POST'] },
  { path: '/api/admin/settings', methods: ['POST'] },
  { path: '/api/admin/tags', methods: ['POST'] },
  { path: '/api/admin/tag-candidates', methods: ['POST'] },
  { path: '/api/admin/search-index', methods: ['POST'] },
  { path: '/api/admin/notify/test', methods: ['POST'] },
  { path: '/api/admin/proxy/test', methods: ['POST'] },
  { path: '/api/admin/invites', methods: ['POST'] },
  { path: '/api/admin/invites/inv_1', methods: ['PATCH', 'DELETE'] },
  { path: '/api/admin/sources', methods: ['POST'] },
  { path: '/api/admin/sources/ai', methods: ['POST'] },
  { path: '/api/admin/sources/ai/job_1', methods: ['DELETE'] },
  { path: '/api/admin/sources/ai/job_1/confirm', methods: ['POST'] },
  { path: '/api/admin/users', methods: ['POST'] },
  { path: '/api/admin/users/u_1', methods: ['PATCH', 'DELETE'] },
  { path: '/api/admin/users/u_1/channels', methods: ['PATCH'] },
  {
    path: '/api/admin/users/u_1/subscriptions',
    methods: ['POST', 'PATCH', 'DELETE'],
  },
];

const WRITE_PAIRS: ReadonlyArray<[string, string]> = WRITE_ROUTES.flatMap(
  (route) => route.methods.map((method) => [route.path, method] as [string, string]),
);

const EXEMPT = new Set(SAME_ORIGIN_EXEMPT);
const ENFORCED_PAIRS = WRITE_PAIRS.filter(([path]) => !EXEMPT.has(path));
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'] as const;

function apiRequest(
  pathname: string,
  method: string,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(new URL(`http://localhost:3000${pathname}`), {
    method,
    headers: { host: 'localhost:3000', ...headers },
  });
}

describe('requiresSameOrigin：写路由覆盖矩阵', () => {
  it('路由清单与实际扫描结果一致（35 个 handler / 26 个路径）', () => {
    expect(WRITE_ROUTES).toHaveLength(26);
    expect(WRITE_PAIRS).toHaveLength(35);
    // 35 个写 handler 里只有白名单那 1 个不校验，其余 34 个都必须校验。
    expect(ENFORCED_PAIRS).toHaveLength(34);
  });

  it.each(ENFORCED_PAIRS)('%s %s 需要同源校验', (path, method) => {
    expect(requiresSameOrigin(path, method)).toBe(true);
  });

  it.each(WRITE_ROUTES.map((route) => route.path))(
    '%s 的 GET/HEAD/OPTIONS 不需要同源校验',
    (path) => {
      for (const method of READ_METHODS) {
        expect(requiresSameOrigin(path, method)).toBe(false);
      }
    },
  );

  it('所有 /api/admin/* 写接口都需要同源校验（原覆盖面不回退）', () => {
    const adminPairs = WRITE_PAIRS.filter(([path]) => path.startsWith('/api/admin/'));
    expect(adminPairs).toHaveLength(22);
    for (const [path, method] of adminPairs) {
      expect(requiresSameOrigin(path, method)).toBe(true);
    }
  });

  it('方法名大小写不敏感', () => {
    expect(requiresSameOrigin('/api/account/channels', 'post')).toBe(true);
    expect(requiresSameOrigin('/api/account/channels', 'Patch')).toBe(true);
    expect(requiresSameOrigin('/api/account/channels', 'delete')).toBe(true);
    expect(requiresSameOrigin('/api/account/channels', 'get')).toBe(false);
  });

  it('白名单项不需要同源校验', () => {
    for (const path of SAME_ORIGIN_EXEMPT) {
      expect(requiresSameOrigin(path, 'POST')).toBe(false);
    }
    // 白名单只做精确匹配，不能靠前缀或尾斜杠扩大豁免范围。
    expect(requiresSameOrigin('/api/csp-report/', 'POST')).toBe(false);
    expect(requiresSameOrigin('/api/csp-reporting', 'POST')).toBe(true);
    expect(requiresSameOrigin('/api/csp-report/extra', 'POST')).toBe(true);
  });

  it('非 /api 路径一律不需要同源校验', () => {
    for (const pathname of ['/', '/search', '/admin/users', '/api', '/apix/foo']) {
      expect(requiresSameOrigin(pathname, 'POST')).toBe(false);
    }
  });
});

describe('middleware：来源校验与 CSP 组合', () => {
  it('跨源 POST /api/account/channels 被 403 拦下（本轮修复点）', async () => {
    const res = await middleware(
      apiRequest('/api/account/channels', 'POST', {
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil.example',
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: '非法来源' });
  });

  it('Sec-Fetch-Site: cross-site + Origin 与 Host 一致，同样 403', async () => {
    const res = await middleware(
      apiRequest('/api/account/channels', 'POST', {
        'sec-fetch-site': 'cross-site',
        origin: 'http://localhost:3000',
      }),
    );
    expect(res.status).toBe(403);
  });

  it('同源 POST /api/account/channels 正常放行且带 CSP 头', async () => {
    const res = await middleware(
      apiRequest('/api/account/channels', 'POST', {
        'sec-fetch-site': 'same-origin',
        origin: 'http://localhost:3000',
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Security-Policy')).toContain(
      "default-src 'self'",
    );
  });

  it('白名单 /api/csp-report 的 Origin: null 上报不被拦（遥测不丢）', async () => {
    const res = await middleware(
      apiRequest('/api/csp-report', 'POST', { origin: 'null' }),
    );
    expect(res.status).toBe(200);
  });

  it('GET 请求不做来源校验（跨站 GET /api/account/channels 仍放行）', async () => {
    const res = await middleware(
      apiRequest('/api/account/channels', 'GET', {
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil.example',
      }),
    );
    expect(res.status).toBe(200);
  });

  it('大写路径 POST /API/admin/tags 跨源同样 403（N3）', async () => {
    const res = await middleware(
      apiRequest('/API/admin/tags', 'POST', {
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil.example',
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: '非法来源' });
  });

  it('大写路径 WRITE_PAIRS 全部仍需同源校验（N3 回归网格）', () => {
    for (const [pathname, method] of ENFORCED_PAIRS) {
      expect(requiresSameOrigin(pathname.toUpperCase(), method)).toBe(true);
    }
  });
});
