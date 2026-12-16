import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * 回归：备份目录必须被约束在数据目录（DATABASE_PATH 的所在目录）之内。
 *
 * 修复前：`backupDatabase` 只做 `path.resolve(dir.trim())`，没有边界；而轮转逻辑会
 * `fs.unlinkSync(path.join(targetDir, name))` 删除该目录下所有 `app-YYYYMMDD-HHMMSS.db`。
 * 备份目录来自运行时设置（后台可改），于是「改一个设置项」就变成
 * 「对任意目录按文件名批量删除」的原语，同时还能把备份写到 /tmp、public 之类可被静态访问的位置。
 *
 * 修复后（本文件断言）：
 *   1. data/ 之外的绝对路径（/tmp/...）与相对逃逸路径（../public）一律抛错拒绝；
 *   2. data/ 之内的任意子目录（含默认空值 → data/backups）放行；
 *   3. 轮转删除只作用于 `app-YYYYMMDD-HHMMSS.db` 形态的快照，同目录其他文件不受影响。
 *
 * `resolveBackupDir` 已导出，因此边界判定既能通过 `backupDatabase` 间接观察，
 * 也能在末尾两个用例里直接断言（返回路径 / 回退路径 / 抛错）。
 */

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-sec-backup-'));
const dataRoot = path.join(tempDir, 'data');
mkdirSync(dataRoot, { recursive: true });

const databasePath = path.join(dataRoot, 'app.db');
process.env.DATABASE_PATH = databasePath;

type DbModule = typeof import('@/lib/db');

let db: DbModule;

beforeAll(async () => {
  db = await import('@/lib/db');
  // 触发建库（backupDatabase 内部会 getDb()，这里显式初始化一次便于断言）
  db.listSources();
});

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('备份目录边界', () => {
  it('数据目录之外的绝对路径被拒绝（/tmp/...）', async () => {
    await expect(db.backupDatabase('/tmp/dd-sec-evil', 3)).rejects.toThrow(
      /备份目录必须位于数据目录/,
    );
  });

  it('相对逃逸路径被拒绝（../public）', async () => {
    await expect(db.backupDatabase('../public', 3)).rejects.toThrow(
      /备份目录必须位于数据目录/,
    );
  });

  it('数据目录内的非默认子目录被允许', async () => {
    const file = await db.backupDatabase(path.join(dataRoot, 'snapshots'), 3);
    expect(file).not.toBeNull();
    expect(path.dirname(file!)).toBe(path.join(dataRoot, 'snapshots'));
  });

  it('默认空值落在 data/backups', async () => {
    const file = await db.backupDatabase('', 3);
    expect(file).not.toBeNull();
    expect(path.dirname(file!)).toBe(path.join(dataRoot, 'backups'));
  });

  it('轮转只删 app-YYYYMMDD-HHMMSS.db 快照，同目录其他文件不受影响', async () => {
    const backupDir = path.join(dataRoot, 'rotation');
    mkdirSync(backupDir, { recursive: true });
    // 同目录里的非快照文件：修复前若删除范围外扩，这里就是会被误删的受害者。
    writeFileSync(path.join(backupDir, 'keep-me.txt'), 'sentinel', 'utf8');
    for (const stamp of ['20200101-000001', '20200101-000002', '20200101-000003']) {
      writeFileSync(path.join(backupDir, `app-${stamp}.db`), 'old-snapshot', 'utf8');
    }

    const file = await db.backupDatabase(backupDir, 2);
    expect(file).not.toBeNull();

    const names = readdirSync(backupDir).sort();
    expect(names).toContain('keep-me.txt');
    expect(names).toContain('app-20200101-000003.db');
    expect(names).not.toContain('app-20200101-000001.db');
    expect(names).not.toContain('app-20200101-000002.db');
    // 新快照 + 保留 1 份历史 = 2 份
    expect(names.filter((name) => /^app-\d{8}-\d{6}\.db$/.test(name))).toHaveLength(2);
  });

  // 以下两个用例直接调用已导出的 resolveBackupDir，把该约束从「只能间接观察」
  // 变成「边界判定本身有测试保护」：返回路径、回退路径、拒绝行为都可单独回归。
  it('合法子目录直接返回该目录，数据目录自身也在边界内', () => {
    const expected = path.join(dataRoot, 'snapshots');
    expect(db.resolveBackupDir(expected)).toBe(expected);
    // path.relative(root, root) === ''，既不以 .. 开头也不是绝对路径，属于合法边界。
    expect(db.resolveBackupDir(dataRoot)).toBe(dataRoot);
  });

  it('未配置时回退到 <数据目录>/backups，非法目录抛错而不是静默回退', () => {
    // 空值与纯空白统一按「未配置」处理 → 回退默认目录。
    expect(db.resolveBackupDir('')).toBe(path.join(dataRoot, 'backups'));
    expect(db.resolveBackupDir('   ')).toBe(path.join(dataRoot, 'backups'));
    // 显式配置非法时必须是失败路径，不能回退（否则后台改设置即可绕过边界）。
    expect(() => db.resolveBackupDir('/tmp/dd-sec-evil')).toThrow(
      /备份目录必须位于数据目录/,
    );
    expect(() => db.resolveBackupDir('../public')).toThrow(
      /备份目录必须位于数据目录/,
    );
  });
});
