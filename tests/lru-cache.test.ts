import { describe, expect, it, vi, afterEach } from 'vitest';

import { TtlLruCache } from '@/lib/lru-cache';

const entry = <P extends string | number = string>(expiresAt: number, payload?: P) =>
  ({ expiresAt, payload: (payload ?? 'v') as P });

afterEach(() => {
  vi.useRealTimers();
});

describe('TtlLruCache', () => {
  it('构造参数非法时直接报错', () => {
    expect(() => new TtlLruCache(0)).toThrow(RangeError);
    expect(() => new TtlLruCache(Number.NaN)).toThrow(RangeError);
  });

  it('未过期的值可以读回', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(10);
    cache.set('a', entry(Date.now() + 60_000, 'alpha'));
    expect(cache.get('a')?.payload).toBe('alpha');
    expect(cache.size).toBe(1);
  });

  it('过期条目按未命中处理并从容量中移除', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(10);
    cache.set('a', entry(Date.now() + 1_000));
    expect(cache.get('a')).toBeDefined();
    vi.advanceTimersByTime(1_001);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('超出容量只淘汰最久未使用的一条，而不是清空全表', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(3);
    const future = Date.now() + 60_000;
    cache.set('a', entry(future, 'a'));
    cache.set('b', entry(future, 'b'));
    cache.set('c', entry(future, 'c'));
    // 读一次 a，让它变成最近使用。
    expect(cache.get('a')?.payload).toBe('a');
    cache.set('d', entry(future, 'd'));

    expect(cache.size).toBe(3);
    expect(cache.get('a')?.payload).toBe('a');
    expect(cache.get('d')?.payload).toBe('d');
    // b 是唯一被淘汰的那一条。
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')?.payload).toBe('c');
  });

  it('容量上限恒定，长跑不会无限增长', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: number }>(50);
    const future = Date.now() + 60_000;
    for (let i = 0; i < 5_000; i += 1) {
      cache.set(`k${i}`, entry(future, i));
    }
    expect(cache.size).toBe(50);
    expect(cache.get('k4999')?.payload).toBe(4_999);
    expect(cache.get('k0')).toBeUndefined();
  });

  it('重复写入同一 key 不占两格', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(2);
    const future = Date.now() + 60_000;
    cache.set('a', entry(future, 'first'));
    cache.set('a', entry(future, 'second'));
    expect(cache.size).toBe(1);
    expect(cache.get('a')?.payload).toBe('second');
  });

  it('has() 命中同样刷新 LRU 顺序', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(2);
    const future = Date.now() + 60_000;
    cache.set('a', entry(future, 'a'));
    cache.set('b', entry(future, 'b'));
    // 只用 has() 探活，不经过 get()：如果 has() 不刷新顺序，a 会被当成最旧项淘汰。
    expect(cache.has('a')).toBe(true);
    cache.set('c', entry(future, 'c'));

    expect(cache.size).toBe(2);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('c')).toBe(true);
    expect(cache.has('b')).toBe(false);
  });

  it('delete / clear / has 行为符合预期', () => {
    const cache = new TtlLruCache<{ expiresAt: number; payload: string }>(5);
    const future = Date.now() + 60_000;
    cache.set('a', entry(future));
    expect(cache.has('a')).toBe(true);
    expect(cache.delete('a')).toBe(true);
    expect(cache.has('a')).toBe(false);
    cache.set('b', entry(future));
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
