import { describe, expect, it } from 'vitest';
import { isAbsoluteHttpUrl } from '../lib/safe-href';
import { resolveSiteUrl } from '../lib/site-origin';

/**
 * 站点公开地址是所有绝对链接（canonical / sitemap / RSS / 推送 / 日报）的唯一来源，
 * 配置错一处就会被拼成坏链或怪协议，所以收敛规则必须有回归测试锁住。
 */
describe('resolveSiteUrl', () => {
  it('合法的 https 地址原样返回', () => {
    expect(resolveSiteUrl('https://deals.example.com')).toBe(
      'https://deals.example.com',
    );
  });

  it('合法的 http 地址原样返回', () => {
    expect(resolveSiteUrl('http://localhost:3000')).toBe('http://localhost:3000');
  });

  it('未配置时返回空串', () => {
    expect(resolveSiteUrl('')).toBe('');
  });

  it('缺少协议的裸域名视为非法', () => {
    expect(resolveSiteUrl('deals.example.com')).toBe('');
  });

  it('非 http(s) 协议一律丢弃', () => {
    expect(resolveSiteUrl('javascript:alert(1)')).toBe('');
    expect(resolveSiteUrl('ftp://deals.example.com')).toBe('');
    expect(resolveSiteUrl('data:text/html,<b>x</b>')).toBe('');
  });

  it('无法被 URL 解析的值返回空串而不是抛错', () => {
    expect(() => resolveSiteUrl('http://')).not.toThrow();
    expect(resolveSiteUrl('http://')).toBe('');
  });
});

describe('isAbsoluteHttpUrl（配置项校验共用实现）', () => {
  it('只接受自带 http/https 协议的绝对地址', () => {
    expect(isAbsoluteHttpUrl('https://example.com')).toBe(true);
    expect(isAbsoluteHttpUrl('  http://example.com/a?b=1  ')).toBe(true);
  });

  it('拒绝相对地址与协议相对地址', () => {
    expect(isAbsoluteHttpUrl('/x')).toBe(false);
    expect(isAbsoluteHttpUrl('//evil.example/x')).toBe(false);
    expect(isAbsoluteHttpUrl('example.com')).toBe(false);
  });

  it('拒绝非 http(s) 协议', () => {
    expect(isAbsoluteHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isAbsoluteHttpUrl('ftp://example.com')).toBe(false);
    expect(isAbsoluteHttpUrl('data:text/html,x')).toBe(false);
  });
});
