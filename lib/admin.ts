import {
  createHmac,
  hkdfSync,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { cookies } from 'next/headers';
import { ADMIN_COOKIE, readAdminToken } from './cookies';
import { getRuntimeEnvRaw } from './runtime-settings';

/**
 * 管理员会话 Cookie 的名字由 lib/cookies.ts 统一决定：
 * 生产 https 下是 `__Host-dd_admin`，本地 http 开发回退 `dd_admin`。
 * 这里继续导出基线名，保持既有引用不破。
 */
export { ADMIN_COOKIE };
const TOKEN_PAYLOAD = 'daily-deals-admin-v1';
// 管理员会话有效期，与登录时写入的 cookie maxAge 保持一致。
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** ADMIN_SESSION_SECRET 的最短长度；用于 HMAC 密钥的原始熵至少要这么高。 */
const MIN_SECRET_LENGTH = 32;

/**
 * 口令校验用的 scrypt 参数。
 * salt 固定即可：这里的 scrypt 不是"存储哈希"，而是每次登录时的密钥拉伸，
 * 目的是让 ADMIN_PASSWORD 即使熵偏低也具备可观的单次校验成本。
 */
const PASSWORD_SALT = Buffer.from('daily-deals-admin-password-v1', 'utf8');
const SCRYPT_KEYLEN = 32;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;

function adminPassword(): string {
  return (getRuntimeEnvRaw('ADMIN_PASSWORD') ?? '').trim();
}

/**
 * 会话签名密钥。
 * 历史上这里缺失时会回退到 ADMIN_PASSWORD，导致口令直接充当 HMAC 密钥；
 * 一旦口令泄露即可伪造管理员会话，且口令轮换会连带踢掉所有会话。
 * 现在强制独立 secret，缺失或过短一律视为未配置。
 */
function sessionSecret(): string {
  const value = (getRuntimeEnvRaw('ADMIN_SESSION_SECRET') ?? '').trim();
  return value.length >= MIN_SECRET_LENGTH ? value : '';
}

/**
 * 用 HKDF 从 ADMIN_SESSION_SECRET 派生会话签名密钥。
 * 单独派生可以让同一个 secret 未来复用于其他用途而不产生密钥复用风险。
 */
function sessionKey(): Buffer {
  const secret = sessionSecret();
  if (!secret) return Buffer.alloc(0);
  const derived = hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    Buffer.alloc(0),
    'admin-session',
    SCRYPT_KEYLEN,
  );
  return Buffer.from(derived);
}

/** 管理员功能是否可用：口令与独立 secret 缺一不可。 */
export function adminConfigured(): boolean {
  return Boolean(adminPassword()) && Boolean(sessionSecret());
}

/** 便于登录接口给出可区分的 503 文案，不泄露具体值。 */
export function adminConfigIssue(): 'password' | 'secret' | null {
  if (!adminPassword()) return 'password';
  if (!sessionSecret()) return 'secret';
  return null;
}

export function createSessionToken(): string {
  const key = sessionKey();
  if (key.length === 0) return '';
  const issuedAt = Date.now();
  const signature = createHmac('sha256', key)
    .update(`${TOKEN_PAYLOAD}:${issuedAt}`)
    .digest('hex');
  return `${issuedAt}.${signature}`;
}

/** 校验签名与签发时间，避免 token 泄露后永久有效。 */
function verifySessionToken(token: string): boolean {
  const key = sessionKey();
  if (key.length === 0) return false;

  const separator = token.indexOf('.');
  if (separator <= 0) return false;
  const issuedAt = Number(token.slice(0, separator));
  const signature = token.slice(separator + 1);
  if (!Number.isFinite(issuedAt) || signature.length === 0) return false;
  if (Date.now() - issuedAt > SESSION_TTL_MS) return false;

  const expected = createHmac('sha256', key)
    .update(`${TOKEN_PAYLOAD}:${issuedAt}`)
    .digest('hex');
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

// 不做任何"按输入口令区分"的派生缓存。
// 旧实现把 scrypt 结果按"输入口令的 sha256"缓存：正确口令命中缓存只做 1 次派生，
// 错误口令必然未命中要做 2 次派生，响应时间因此可用来判断"输入是否等于配置口令"。
// 现在每次校验都恒定做 2 次派生（输入侧 + 配置值侧），与输入对错无关。
function derivePasswordHash(password: string): Buffer {
  return scryptSync(password, PASSWORD_SALT, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
}

/**
 * 校验管理员口令。
 * 旧实现是 sha256(输入) 与 sha256(配置值) 对比，等价于明文比较且无任何拉伸，
 * 被拖库或拿到环境变量后可直接复用；改为 scrypt 拉伸后再做恒定时间比较。
 */
export function verifyPassword(input: string): boolean {
  const expected = adminPassword();
  if (!expected || !input) return false;

  const actualHash = derivePasswordHash(input);
  const expectedHash = derivePasswordHash(expected);
  return timingSafeEqual(actualHash, expectedHash);
}

export async function isAdmin(): Promise<boolean> {
  if (!adminConfigured()) return false;

  const store = await cookies();
  const token = readAdminToken(store);
  if (!token) return false;
  return verifySessionToken(token);
}
