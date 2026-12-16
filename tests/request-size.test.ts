import { describe, expect, it } from 'vitest';
import { MAX_API_BODY_BYTES, exceedsBodyLimit } from '../lib/request-size';

/** 只实现 headers.get 的最小替身，exceedsBodyLimit 只读这一处。 */
function headers(entries: Record<string, string>): Pick<Headers, 'get'> {
  const map = new Map(
    Object.entries(entries).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

describe('exceedsBodyLimit', () => {
  it('没有 content-length（chunked）时不拦截', () => {
    expect(exceedsBodyLimit(headers({}))).toBe(false);
  });

  it('恰好等于上限时放行', () => {
    expect(
      exceedsBodyLimit(headers({ 'content-length': String(MAX_API_BODY_BYTES) })),
    ).toBe(false);
  });

  it('超过上限时拦截', () => {
    expect(
      exceedsBodyLimit(headers({ 'content-length': String(MAX_API_BODY_BYTES + 1) })),
    ).toBe(true);
  });

  it('非法或负数长度放行，交由运行时按非法报文处理', () => {
    expect(exceedsBodyLimit(headers({ 'content-length': 'abc' }))).toBe(false);
    expect(exceedsBodyLimit(headers({ 'content-length': '-1' }))).toBe(false);
  });

  it('支持自定义上限', () => {
    const h = headers({ 'content-length': '1024' });
    expect(exceedsBodyLimit(h, 8192)).toBe(false);
    expect(exceedsBodyLimit(h, 512)).toBe(true);
  });
});
