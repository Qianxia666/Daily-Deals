import { describe, expect, it } from 'vitest';

import { headersWithCookies } from '@/lib/fetchers/xianbao-session';

/**
 * 正文补全会对正文链接里的任意站点发请求，而 `xb_hpass=1` 只对线报酷本站有意义。
 * 这组用例锁住「cookie 不外泄到第三方 origin」与「罐空时不发空 Cookie 头」。
 */
describe('headersWithCookies 的 cookie 作用域', () => {
  it('线报酷本站会带上反爬 cookie', () => {
    const headers = headersWithCookies('https://new.xianbao.fun', {
      Accept: 'text/html',
    });
    expect(headers.Cookie).toContain('xb_hpass=1');
    expect(headers.Accept).toBe('text/html');
  });

  it('线报酷子域同样算本站', () => {
    expect(
      headersWithCookies('https://www.xianbao.fun', {}).Cookie,
    ).toContain('xb_hpass=1');
  });

  it('第三方站点不携带反爬 cookie', () => {
    const headers = headersWithCookies('https://example.com', {
      Accept: 'text/html',
    });
    // 罐为空时不构造 Cookie 头，而不是发出空字符串。
    expect(headers).toEqual({ Accept: 'text/html' });
    expect('Cookie' in headers).toBe(false);
  });

  it('名字相似但不同域的站点也不会误判', () => {
    expect('Cookie' in headersWithCookies('https://xianbao.fun.evil.com', {})).toBe(
      false,
    );
    expect('Cookie' in headersWithCookies('https://notxianbao.fun', {})).toBe(
      false,
    );
  });

  it('origin 非法时不抛错，也不带 cookie', () => {
    expect(() => headersWithCookies('not-a-url', {})).not.toThrow();
    expect('Cookie' in headersWithCookies('not-a-url', {})).toBe(false);
  });
});
