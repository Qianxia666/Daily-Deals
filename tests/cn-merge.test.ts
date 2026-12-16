import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';

/**
 * 回归：站点把字号和颜色都换成了自定义语义令牌（text-body / text-paper …），
 * tailwind-merge 若把它们当成同一组，就会只保留后写的那个。
 * 按钮曾因此在浅色下变成黑底黑字、深色下变成白底白字。
 */
describe('cn 合并自定义字号与颜色', () => {
  it('字号与文字颜色同时保留', () => {
    const merged = cn(
      'bg-ink text-paper hover:opacity-90 h-11 px-5 text-body w-full',
    );
    expect(merged).toContain('text-paper');
    expect(merged).toContain('text-body');
  });

  it('小字号令牌不会被颜色覆盖', () => {
    const merged = cn('text-caption font-medium text-slate-500');
    expect(merged).toContain('text-caption');
    expect(merged).toContain('text-slate-500');
  });

  it('标题字号与语义色同时保留', () => {
    const merged = cn('text-title font-semibold text-ink');
    expect(merged).toContain('text-title');
    expect(merged).toContain('text-ink');
  });

  it('同组冲突仍按后写为准（背景色）', () => {
    expect(cn('bg-slate-100 bg-ink')).toBe('bg-ink');
  });
});
