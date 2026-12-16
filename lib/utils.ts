import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/*
 * 站点把 Tailwind 调色板与字号都换成了自定义语义令牌（见 app/globals.css）。
 * tailwind-merge 不认识这些名字，会把 text-paper（颜色）和 text-body（字号）
 * 当成同一组冲突项，只保留后写的那个——按钮因此丢掉文字颜色，
 * 在浅色下变成黑底黑字、深色下变成白底白字。
 * 这里把自定义的色板与字号登记进去，让「颜色 / 字号 / 行高」各归各组。
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      color: [
        'paper',
        'scrim',
        'ink',
        'line',
        'gold',
        'surface-2',
        'surface-3',
        'success',
        'danger',
        'label-2',
      ],
      text: ['caption', 'body', 'title'],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength).trimEnd()}…`;
}
