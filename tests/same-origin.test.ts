import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { isSameOriginRequest, requiresSameOrigin } from '../lib/same-origin';

function request(url: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(url), { headers });
}

describe('isSameOriginRequest', () => {
  it('同源 POST：Origin 的 host 与 Host 头一致', () => {
    const req = request('http://localhost:3000/api/admin/logout', {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
    });
    expect(isSameOriginRequest(req)).toBe(true);
  });

  it('跨站 Origin 一律拒绝', () => {
    const req = request('http://localhost:3000/api/admin/logout', {
      host: 'localhost:3000',
      origin: 'https://evil.example',
    });
    expect(isSameOriginRequest(req)).toBe(false);
  });

  it('Sec-Fetch-Site: cross-site 直接拒绝，即使 Origin 看起来同源', () => {
    const req = request('http://localhost:3000/api/admin/logout', {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      'sec-fetch-site': 'cross-site',
    });
    expect(isSameOriginRequest(req)).toBe(false);
  });

  it('Origin: null（沙箱 iframe / file://）视为非法', () => {
    const req = request('http://localhost:3000/api/admin/logout', {
      host: 'localhost:3000',
      origin: 'null',
    });
    expect(isSameOriginRequest(req)).toBe(false);
  });

  it('无 Origin 的非浏览器客户端放行，由路由自身鉴权兜底', () => {
    const req = request('http://localhost:3000/api/admin/logout', { host: 'localhost:3000' });
    expect(isSameOriginRequest(req)).toBe(true);
  });

  it('有 Origin 但缺 Host 头则拒绝', () => {
    const req = request('http://localhost:3000/api/admin/logout', {
      origin: 'http://localhost:3000',
    });
    expect(isSameOriginRequest(req)).toBe(false);
  });

  it('非后台写接口 Sec-Fetch-Site: cross-site + 正确 Origin 仍返回 false', () => {
    const req = request('http://localhost:3000/api/account/channels', {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      'sec-fetch-site': 'cross-site',
    });
    expect(isSameOriginRequest(req)).toBe(false);
  });
});

/**
 * 前缀判定的大小写归一（交叉复核轮 2 的 N3）。
 *
 * `/API/admin/tags` 与 `/api/admin/tags` 在 Next 的路由解析里指向同一个 handler，
 * 但判定若按原始大小写比对 `/api/` 前缀，大写写法会直接 return false ——
 * 即 requiresSameOrigin 返回 false，middleware 跳过同源校验，写接口裸奔。
 */
describe('requiresSameOrigin 路径大小写归一', () => {
  it('大写 /API/ 前缀的写请求仍需同源校验（N3）', () => {
    expect(requiresSameOrigin('/API/admin/tags', 'POST')).toBe(true);
    expect(requiresSameOrigin('/Api/Admin/Tags', 'POST')).toBe(true);
    expect(requiresSameOrigin('/API/admin/tags', 'DELETE')).toBe(true);
  });

  it('小写 /api/ 前缀行为不变', () => {
    expect(requiresSameOrigin('/api/admin/tags', 'POST')).toBe(true);
    expect(requiresSameOrigin('/api/deals', 'PUT')).toBe(true);
  });

  it('白名单按归一后精确匹配：大写与尾斜杠写法仍豁免', () => {
    expect(requiresSameOrigin('/api/csp-report', 'POST')).toBe(false);
    expect(requiresSameOrigin('/API/CSP-REPORT', 'POST')).toBe(false);
    expect(requiresSameOrigin('/API/csp-report/', 'POST')).toBe(false);
    expect(requiresSameOrigin('/API/csp-reporting', 'POST')).toBe(true);
  });

  it('非 /api/ 前缀与只读方法一律不校验（语义不变）', () => {
    expect(requiresSameOrigin('/API', 'POST')).toBe(false);
    expect(requiresSameOrigin('/apix/admin/tags', 'POST')).toBe(false);
    expect(requiresSameOrigin('/API/admin/tags', 'GET')).toBe(false);
    expect(requiresSameOrigin('/API/admin/tags', 'OPTIONS')).toBe(false);
  });
});
