import { describe, expect, it } from 'vitest';

import { formatDateTime, formatDateTimeWithYear, formatUpdatedAt } from '@/lib/format';

/**
 * 时间格式化一律按东八区取年月日时分（见 lib/format.ts 顶部注释）。
 * 固定时区后可以写死期望值：同一份 ISO 在 UTC 容器、东八区笔记本、
 * 西五区浏览器里都必须给出同一个字符串，否则「到期 12月13日」
 * 和「更新于 08:09」会在同一行里互相矛盾。
 */
function intlReference(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  });
}

describe('formatDateTime', () => {
  it('null 入参返回占位符「—」', () => {
    expect(formatDateTime(null)).toBe('—');
  });

  it('非法字符串返回占位符「—」', () => {
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateTime('')).toBe('—');
    expect(formatDateTime('   ')).toBe('—');
  });

  it('合法 ISO 输出「月/日 时:分」，且与固定东八区的 Intl 结果一致', () => {
    // UTC 08:09 → 东八区 16:09
    const iso = '2026-03-05T08:09:00Z';
    const value = formatDateTime(iso);

    expect(value).toBe(intlReference(iso));
    expect(value).toBe('03/05 16:09');
    expect(value).not.toBe('—');

    // 不展示年份：不含 4 位连续数字。
    expect(value).not.toMatch(/\d{4}/);

    // 结构：日期段（两位月 + 分隔符 + 两位日）+ 空格 + 24 小时制 HH:mm。
    const [datePart, timePart, ...rest] = value.split(' ');
    expect(rest).toHaveLength(0);
    expect(datePart).toMatch(/^\d{2}\D\d{2}$/);
    expect(timePart).toMatch(/^\d{2}:\d{2}$/);
    const hour = Number(timePart.slice(0, 2));
    expect(hour).toBeGreaterThanOrEqual(0);
    expect(hour).toBeLessThanOrEqual(23);
  });

  it('带时区偏移的 ISO 归一化到东八区', () => {
    const iso = '2026-12-13T09:30:00+08:00';
    expect(formatDateTime(iso)).toBe(intlReference(iso));
    expect(formatDateTime(iso)).toBe('12/13 09:30');
    // 同一时刻用 UTC 书写，结果必须完全相同（不跟随运行环境时区）。
    expect(formatDateTime('2026-12-13T01:30:00Z')).toBe('12/13 09:30');
  });

  it('跨日边界按东八区换日', () => {
    // UTC 2026-12-13 16:30 → 东八区 2026-12-14 00:30
    expect(formatDateTime('2026-12-13T16:30:00Z')).toBe('12/14 00:30');
  });
});

describe('formatDateTimeWithYear', () => {
  it('null / 非法输入返回占位符「—」', () => {
    expect(formatDateTimeWithYear(null)).toBe('—');
    expect(formatDateTimeWithYear('not-a-date')).toBe('—');
    expect(formatDateTimeWithYear('')).toBe('—');
  });

  it('输出「年/月/日 时:分」，按东八区取值', () => {
    // UTC 08:09 → 东八区 2026-03-05 16:09
    expect(formatDateTimeWithYear('2026-03-05T08:09:00Z')).toBe('2026/03/05 16:09');
    expect(formatDateTimeWithYear('2026-12-13T09:30:00+08:00')).toBe('2026/12/13 09:30');
  });

  it('跨年跨日按东八区换日，不从 UTC 取', () => {
    // UTC 2025-12-31 16:30 → 东八区 2026-01-01 00:30
    expect(formatDateTimeWithYear('2025-12-31T16:30:00Z')).toBe('2026/01/01 00:30');
  });

  it('零点不渲染成 24:00', () => {
    expect(formatDateTimeWithYear('2026-12-13T16:00:00Z')).toBe('2026/12/14 00:00');
  });
});

describe('formatUpdatedAt', () => {
  it('null / 非法输入返回占位符「—」', () => {
    expect(formatUpdatedAt(null)).toBe('—');
    expect(formatUpdatedAt('not-a-date')).toBe('—');
    expect(formatUpdatedAt('')).toBe('—');
  });

  it('只输出时分，且按东八区取值', () => {
    expect(formatUpdatedAt('2026-03-05T08:09:00Z')).toBe('16:09');
    expect(formatUpdatedAt('2026-12-13T09:30:00+08:00')).toBe('09:30');
    expect(formatUpdatedAt('2026-12-13T01:30:00Z')).toBe('09:30');
  });

  it('零点不渲染成 24:00', () => {
    // UTC 16:00 → 东八区次日 00:00；hour12:false 在部分 ICU 版本会给 24:00。
    const value = formatUpdatedAt('2026-12-13T16:00:00Z');
    expect(value).toBe('00:00');
    expect(value).not.toContain('24');
  });
});
