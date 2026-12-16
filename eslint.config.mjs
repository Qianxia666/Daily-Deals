import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FlatCompat } from '@eslint/eslintrc';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'out/**',
      'build/**',
      'data/**',
      'coverage/**',
      'next-env.d.ts',
      'public/sw.js',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      // 服务端运维日志约定用 console.log/info/warn/error（standalone 部署由容器收集 stdout）；
      // debug 也放行，但只用于批量写入事务内的低频诊断（见 lib/db.ts 相似判重分支），
      // 属「标注级别」而非过滤——Node 下 debug 同样写 stdout，靠级别提醒读者它不该天天出现。
      'no-console': ['error', { allow: ['log', 'info', 'warn', 'error', 'debug'] }],
    },
  },
  {
    // vitest 用的是 .mts，旧的 *.config.ts / *.config.mjs 两条通配都匹配不到它，
    // 这里把 .mts 也列进来，避免以后在 vitest.config.mts 里加 console 时
    // 被生产日志规则误伤。
    files: ['scripts/**/*.mjs', 'tests/**/*.ts', '*.config.ts', '*.config.mts', '*.config.mjs'],
    rules: {
      'no-console': 'off',
    },
  },
];

export default config;
