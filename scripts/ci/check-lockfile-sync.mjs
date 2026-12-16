#!/usr/bin/env node
/**
 * package.json 与 package-lock.json 一致性校验
 *
 * 校验三件事：
 *   1. 锁文件存在且 lockfileVersion >= 2（packages 字段可用）
 *   2. 锁文件根条目 packages[""] 里的 dependencies / devDependencies
 *      与 package.json 完全一致（版本范围字符串逐字比对）
 *      → 捕获「改了 package.json 但忘了 npm install」
 *   3. 每个声明的依赖在 packages["node_modules/<name>"] 都有安装记录与 version，
 *      且该 version 落在 package.json 声明的范围内（^ / ~ / 精确版本三种常见写法）
 *
 * 退出码非 0 即 CI fail。用法：
 *   node scripts/ci/check-lockfile-sync.mjs [项目根目录]
 */

import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] || process.cwd();
const pkgPath = path.join(root, 'package.json');
const lockPath = path.join(root, 'package-lock.json');

let failed = 0;
function fail(msg) {
  console.error('LOCKFILE-CHECK: FAIL - ' + msg);
  failed += 1;
}

if (!fs.existsSync(pkgPath)) {
  fail('找不到 ' + pkgPath);
  process.exit(1);
}
if (!fs.existsSync(lockPath)) {
  fail('package-lock.json 不存在（锁文件必须提交并保持同步）');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
const packages = lock.packages || {};
const rootEntry = packages[''];

if (!rootEntry) {
  fail('package-lock.json 缺少 packages[""] 根条目（需要 lockfileVersion >= 2）');
  process.exit(1);
}
if (typeof lock.lockfileVersion !== 'number' || lock.lockfileVersion < 2) {
  fail('lockfileVersion=' + lock.lockfileVersion + ' 过低，请用 npm 7+ 重新生成锁文件');
}

const FIELDS = ['dependencies', 'devDependencies'];

function normalize(obj) {
  const out = {};
  Object.keys(obj || {})
    .sort()
    .forEach(function (k) {
      out[k] = obj[k];
    });
  return out;
}

// ── 1. 根条目声明必须与 package.json 完全一致 ──────────────────────────────
FIELDS.forEach(function (field) {
  const declared = normalize(pkg[field]);
  const locked = normalize(rootEntry[field]);
  if (JSON.stringify(declared) === JSON.stringify(locked)) return;

  const allKeys = Object.keys(declared).concat(Object.keys(locked));
  const uniq = allKeys.filter(function (v, i) {
    return allKeys.indexOf(v) === i;
  });
  const diffs = uniq
    .filter(function (k) {
      return declared[k] !== locked[k];
    })
    .map(function (k) {
      return k + '(package.json=' + declared[k] + ', package-lock.json=' + locked[k] + ')';
    });
  fail(
    'package.json 的 ' + field + ' 与锁文件根节点不一致，请运行 npm install 重新生成锁文件：' +
      diffs.join(', ')
  );
});

// ── 2. 版本范围近似匹配 ────────────────────────────────────────────────────
function parseV(v) {
  const parts = String(v)
    .replace(/^[v=]+/, '')
    .split('.');
  return [parseInt(parts[0], 10) || 0, parseInt(parts[1], 10) || 0, parseInt(parts[2], 10) || 0];
}

function cmp(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function isExotic(range) {
  return (
    range === '*' ||
    range === 'latest' ||
    range.indexOf('>=') === 0 ||
    range.indexOf('>') === 0 ||
    range.indexOf('<') === 0 ||
    range.indexOf('||') !== -1 ||
    range.indexOf(' - ') !== -1 ||
    range.indexOf('workspace:') === 0 ||
    range.indexOf('file:') === 0 ||
    range.indexOf('link:') === 0 ||
    range.indexOf('npm:') === 0 ||
    range.indexOf('git') === 0 ||
    range.indexOf('http') === 0 ||
    range.indexOf('/') !== -1
  );
}

function satisfiesApprox(range, version) {
  if (!range || isExotic(range)) return true; // 复杂范围跳过，由 npm 自身保证
  const got = parseV(version);
  if (/^[0-9]/.test(range)) {
    return cmp(got, parseV(range)) === 0; // 精确版本
  }
  if (range.charAt(0) === '^') {
    const base = parseV(range.slice(1));
    if (got[0] !== base[0]) return false;
    // ^0.x.y 的兼容范围只到 0.x
    if (got[0] === 0 && got[1] !== base[1]) return false;
    return cmp(got, base) >= 0;
  }
  if (range.charAt(0) === '~') {
    const base = parseV(range.slice(1));
    return got[0] === base[0] && got[1] === base[1] && cmp(got, base) >= 0;
  }
  return true;
}

// ── 3. 每个依赖都必须有安装条目且版本匹配 ──────────────────────────────────
let checked = 0;
FIELDS.forEach(function (field) {
  const deps = pkg[field] || {};
  Object.keys(deps).forEach(function (name) {
    const entry = packages['node_modules/' + name];
    if (!entry) {
      fail('锁文件缺少 ' + name + ' 的 packages["node_modules/' + name + '"] 条目');
      return;
    }
    if (!entry.version) {
      fail(name + ' 在锁文件里没有 version 字段');
      return;
    }
    if (!satisfiesApprox(deps[name], entry.version)) {
      fail(name + ' 的锁文件版本 ' + entry.version + ' 不满足 package.json 范围 ' + deps[name]);
      return;
    }
    checked += 1;
  });
});

if (failed > 0) {
  console.error('LOCKFILE-CHECK: 共 ' + failed + ' 项不一致');
  process.exit(1);
}

console.log(
  'LOCKFILE-CHECK: OK - ' + checked + ' 个依赖声明与锁文件一致（lockfileVersion=' + lock.lockfileVersion + '）'
);
