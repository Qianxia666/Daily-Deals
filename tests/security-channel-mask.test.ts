import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * 回归：用户渠道（企业微信 / 飞书 / 钉钉 / Bark）的 webhook 是完整凭据。
 *
 * 修复前：
 *   - `mapChannel` 直接 `webhook: row.webhook`，接口原样回显完整 webhook，
 *     XSS / 浏览器扩展 / 抓包 / 前端日志任一环节拿到即等于拿到机器人推送权限；
 *   - `addChannel` 把 webhook / secret / key 明文写库，拿到 db 文件即拿到全部凭据。
 *
 * 修复后（本文件断言）：
 *   1. 落库值必须是 `v1:` 前缀的 AES-256-GCM 密文，库里查不到明文；
 *   2. 列表回显必须是掩码（host + 末 4 位），路径中的凭据不出现；
 *   3. 明文只能由服务端专用 `getChannelSecret` 取回（投递 / 测试推送使用）。
 *
 * 数据库模块必须动态 import：`process.env.DATABASE_PATH` 要在模块加载前生效。
 */

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-sec-channel-'));
const databasePath = path.join(tempDir, 'app.db');
process.env.DATABASE_PATH = databasePath;

// 渠道凭据加密密钥来自 ADMIN_SESSION_SECRET（经 HKDF 派生），必须先于 lib/db 加载设置，
// 否则 sealSecret 会因「密钥未配置」退回明文，测试就失去意义。
const CHANNEL_SECRET = 'k'.repeat(32);
process.env.ADMIN_SESSION_SECRET = CHANNEL_SECRET;

const WEBHOOK =
  'https://open.feishu.cn/open-apis/bot/v2/hook/6f1c2d3e-4a5b-6c7d-8e9f-0123456789ab';
/** webhook 路径里的那一段就是凭据本身：任何回显里都不允许出现。 */
const WEBHOOK_TOKEN = '6f1c2d3e-4a5b-6c7d-8e9f-0123456789ab';

const UPDATED_WEBHOOK =
  'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=0000aaaa-1111-2222-3333-444455556666';

type DbModule = typeof import('@/lib/db');

let db: DbModule;
let raw: Database.Database;
let userId = 0;

beforeAll(async () => {
  db = await import('@/lib/db');
  const user = db.createUser('sec06@example.com', 'hash', 'salt');
  if (!user) throw new Error('测试用户创建失败');
  userId = user.id;
  raw = new Database(databasePath);
});

afterAll(() => {
  raw?.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function rawChannelRow(id: number): {
  webhook: string;
  secret: string;
  channel_key: string;
} {
  return raw
    .prepare('SELECT webhook, secret, channel_key FROM channels WHERE id = ?')
    .get(id) as { webhook: string; secret: string; channel_key: string };
}

describe('渠道凭据加密入库', () => {
  it('addChannel 落库是 v1: 密文，库里没有任何明文片段', () => {
    const channel = db.addChannel(userId, {
      kind: 'feishu',
      name: '飞书群',
      webhook: WEBHOOK,
      secret: 'sign-secret-abcdef',
      key: '',
    });
    expect(channel).not.toBeNull();

    const row = rawChannelRow(channel!.id);
    expect(row.webhook.startsWith('v1:')).toBe(true);
    expect(row.webhook).not.toContain(WEBHOOK_TOKEN);
    expect(row.webhook).not.toContain('open.feishu.cn');

    expect(row.secret.startsWith('v1:')).toBe(true);
    expect(row.secret).not.toContain('sign-secret-abcdef');
  });

  it('listChannels 回显是掩码：保留 host 与末 4 位，路径凭据不出现', () => {
    const channels = db.listChannels(userId);
    expect(channels.length).toBeGreaterThan(0);

    const channel = channels[0];
    expect(channel.webhook).toBe('open.feishu.cn/…89ab');
    expect(channel.webhook).not.toContain(WEBHOOK_TOKEN);
    expect(channel.webhook).not.toContain('/open-apis/');
    expect(channel.webhook).not.toContain('https://');
    // key 一律不回显，避免 Bark 设备 key 之类的短凭据被直接读走。
    expect(channel.key).toBe('');
    // 掩码不影响「是否已配置」的判定。
    expect(channel.configured).toBe(true);
  });

  it('只有服务端 getChannelSecret 能取回明文（投递需要）', () => {
    const [summary] = db.listChannels(userId);
    const secret = db.getChannelSecret(userId, summary.id);
    expect(secret).not.toBeNull();
    expect(secret!.webhook).toBe(WEBHOOK);
    expect(secret!.secret).toBe('sign-secret-abcdef');
  });

  it('越权访问他人渠道拿不到 getChannelSecret 行', () => {
    const [summary] = db.listChannels(userId);
    expect(db.getChannelSecret(userId + 1, summary.id)).toBeNull();
  });

  it('updateChannel 改 webhook 后同样是密文落库 + 掩码回显', () => {
    const [before] = db.listChannels(userId);
    const ok = db.updateChannel(userId, before.id, { webhook: UPDATED_WEBHOOK });
    expect(ok).toBe(true);

    const row = rawChannelRow(before.id);
    expect(row.webhook.startsWith('v1:')).toBe(true);
    expect(row.webhook).not.toContain('0000aaaa-1111-2222-3333-444455556666');

    const [after] = db.listChannels(userId);
    expect(after.webhook).toBe('qyapi.weixin.qq.com/…6666');
    expect(after.webhook).not.toContain('0000aaaa');

    expect(db.getChannelSecret(userId, before.id)!.webhook).toBe(UPDATED_WEBHOOK);
  });
});
