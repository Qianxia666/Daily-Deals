import { describe, expect, it } from 'vitest';

import {
  REFRESH_MINUTES_MAX,
  REFRESH_MINUTES_MIN,
  normalizeRefreshMinutes,
} from '@/lib/sources';

describe('normalizeRefreshMinutes', () => {
  it('留空表示跟随全局间隔（null）', () => {
    expect(normalizeRefreshMinutes(null)).toBeNull();
    expect(normalizeRefreshMinutes(undefined)).toBeNull();
    expect(normalizeRefreshMinutes('')).toBeNull();
    expect(normalizeRefreshMinutes('   ')).toBeUndefined();
  });

  it('合法数字四舍五入后返回', () => {
    expect(normalizeRefreshMinutes(30)).toBe(30);
    expect(normalizeRefreshMinutes('30')).toBe(30);
    expect(normalizeRefreshMinutes(30.4)).toBe(30);
    expect(normalizeRefreshMinutes('30.6')).toBe(31);
    expect(normalizeRefreshMinutes(0)).toBeUndefined();
  });

  it('区间边界包含端点', () => {
    expect(normalizeRefreshMinutes(REFRESH_MINUTES_MIN)).toBe(
      REFRESH_MINUTES_MIN,
    );
    expect(normalizeRefreshMinutes(REFRESH_MINUTES_MAX)).toBe(
      REFRESH_MINUTES_MAX,
    );
    expect(normalizeRefreshMinutes(REFRESH_MINUTES_MIN - 1)).toBeUndefined();
    expect(normalizeRefreshMinutes(REFRESH_MINUTES_MAX + 1)).toBeUndefined();
  });

  it('负数、NaN、Infinity 与垃圾字符串都判为非法', () => {
    expect(normalizeRefreshMinutes(-1)).toBeUndefined();
    expect(normalizeRefreshMinutes(Number.NaN)).toBeUndefined();
    expect(normalizeRefreshMinutes(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(normalizeRefreshMinutes('abc')).toBeUndefined();
  });

  it('对象与布尔值不会被 Number() 静默转成数字', () => {
    // Number({}) 是 NaN → undefined；Number(true) 是 1 → 低于下限被拒。
    expect(normalizeRefreshMinutes({})).toBeUndefined();
    expect(normalizeRefreshMinutes(true)).toBeUndefined();
    expect(normalizeRefreshMinutes([])).toBeUndefined();
  });
});
