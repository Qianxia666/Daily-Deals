import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * 推送渠道凭据（webhook / secret / key）的落库加密与回显掩码。
 *
 * 背景：飞书、企业微信、Bark 的 webhook URL 里直接内嵌了机器人凭据，
 * 原实现把 URL 明文入库、并在 `GET /api/account/channels` 原样返回。
 * 一旦会话被劫持、响应落进日志
 * 或截图，等于直接泄露对方群的机器人凭据，可被用于持续投递伪造消息。
 *
 * 处理策略：
 * 1. 落库用 AES-256-GCM 加密，密钥由 `ADMIN_SESSION_SECRET` 经 HKDF 派生
 *    （与管理员会话签名密钥隔离用途，避免一钥多用）。
 * 2. 回显一律掩码，只保留 host 与末 4 位，前端无需、也无法还原完整凭据。
 * 3. 兼容历史明文数据：没有 `v1:` 前缀的老值按明文处理，下次更新时自然完成加密。
 * 4. 未配置 `ADMIN_SESSION_SECRET` 时退回明文写入，避免产生无法解密的密文
 *    （后台未配置该密钥时登录本身已是 503，属显式的部署错误）。
 */

const PREFIX = 'v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_INFO = 'daily-deals-channel-secret-v1';
/** 与 `ADMIN_SESSION_SECRET` 的下限保持一致，过短视为未配置。 */
const MIN_SECRET_LENGTH = 32;

function deriveKey(secret: string): Buffer | null {
  const trimmed = (secret ?? '').trim();
  if (trimmed.length < MIN_SECRET_LENGTH) return null;
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(trimmed, 'utf8'), Buffer.alloc(0), HKDF_INFO, KEY_BYTES),
  );
}

/** 加密一个凭据字段；空值与未配置密钥时原样返回，避免写入不可解密的密文。 */
export function sealSecret(plain: string, secret: string): string {
  const value = plain ?? '';
  if (!value) return '';
  if (value.startsWith(PREFIX)) return value;
  const key = deriveKey(secret);
  if (!key) return value;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  return `${PREFIX}${payload}`;
}

/**
 * 解密一个凭据字段。
 * 历史明文（无前缀）原样返回；密文解不开（密钥轮换、密钥缺失、被篡改）
 * 返回空字符串，让调用方把「配置失效」暴露出来，而不是把密文当凭据发出去。
 */
export function openSecret(stored: string, secret: string): string {
  const value = stored ?? '';
  if (!value || !value.startsWith(PREFIX)) return value;

  const key = deriveKey(secret);
  if (!key) return '';

  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  if (raw.length <= IV_BYTES + TAG_BYTES) return '';

  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = raw.subarray(IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/** 回显掩码：保留 host 与末 4 位，其余一律隐藏。 */
export function maskWebhook(value: string): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';

  let host = '';
  try {
    host = new URL(trimmed).host;
  } catch {
    host = '';
  }
  const tail = trimmed.slice(-4);
  return host ? `${host}/…${tail}` : `…${tail}`;
}
