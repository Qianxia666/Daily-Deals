import { describe, expect, it } from 'vitest';

import { DEFAULT_TAG_VOCABULARY, FIELDS } from '@/lib/runtime-fields';

/**
 * 运行时字段定义是所有后台设置的唯一事实来源：
 * - 校验层（lib/runtime-settings.ts）在 field 缺省 min/max 时只兜 [1, MAX_SAFE_INTEGER]，
 *   所以数字字段必须自己声明真实范围，否则 70000 这类非法端口会被「保存成功」。
 * - key 重复会让同一列被两条定义前后覆盖，UI 上看到的值和落库的值可能不一致。
 */
describe('运行时字段定义', () => {
  it('key 全局唯一', () => {
    const seen = new Map<string, number>();
    for (const field of FIELDS) {
      seen.set(field.key, (seen.get(field.key) ?? 0) + 1);
    }
    const duplicated = [...seen].filter(([, count]) => count > 1).map(([key]) => key);
    expect(duplicated).toEqual([]);
  });

  it('数字字段都声明了合法的 min/max', () => {
    const broken = FIELDS.filter(
      (field) =>
        field.type === 'number' &&
        (typeof field.min !== 'number' ||
          typeof field.max !== 'number' ||
          !Number.isFinite(field.min) ||
          !Number.isFinite(field.max) ||
          field.min > field.max),
    ).map((field) => field.key);
    expect(broken).toEqual([]);
  });

  it('数字字段的默认值落在自己的区间内', () => {
    const broken = FIELDS.filter((field) => {
      if (field.type !== 'number') return false;
      const raw = field.defaultValue ?? '';
      if (raw.trim() === '') return false;
      const value = Number(raw);
      if (!Number.isFinite(value)) return true;
      if (typeof field.min === 'number' && value < field.min) return true;
      if (typeof field.max === 'number' && value > field.max) return true;
      return false;
    }).map((field) => field.key);
    expect(broken).toEqual([]);
  });

  it('select 字段的选项非空且 value 不重复', () => {
    const broken: string[] = [];
    for (const field of FIELDS) {
      if (field.type !== 'select') continue;
      const options = field.options ?? [];
      if (options.length === 0) {
        broken.push(`${field.key}:空选项`);
        continue;
      }
      const values = new Set(options.map((option) => option.value));
      if (values.size !== options.length) broken.push(`${field.key}:选项重复`);
    }
    expect(broken).toEqual([]);
  });

  it('PORT 的区间是真实可用端口范围', () => {
    const port = FIELDS.find((field) => field.key === 'PORT');
    expect(port).toBeDefined();
    expect(port?.type).toBe('number');
    expect(port?.min).toBe(1);
    expect(port?.max).toBe(65535);
    expect(Number(port?.defaultValue)).toBeGreaterThanOrEqual(1);
    expect(Number(port?.defaultValue)).toBeLessThanOrEqual(65535);
  });

  it('默认标签词表没有空项与重复项', () => {
    expect(DEFAULT_TAG_VOCABULARY.length).toBeGreaterThan(0);
    expect(DEFAULT_TAG_VOCABULARY.every((tag) => tag.trim().length > 0)).toBe(true);
    expect(new Set(DEFAULT_TAG_VOCABULARY).size).toBe(DEFAULT_TAG_VOCABULARY.length);
  });
});
