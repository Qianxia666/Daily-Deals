import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { isTrustProxyEnabled } from './runtime-settings';

interface Bucket {
  count: number;
  resetAt: number;
}

const store = new Map<string, Bucket>();
let lastSweep = 0;

/**
 * 进程内桶的容量上限。
 * 默认开启 TRUST_PROXY=0 时键值来自可伪造的请求头指纹，攻击者轮换 UA/Accept-Language
 * 即可无限制造新键，因此必须有硬上限，否则进程内存会被打满。
 */
const MAX_ENTRIES = 10_000;

/** 超出上限时按插入顺序淘汰最旧的桶，直到回到上限。 */
function enforceCapacity(): void {
  if (store.size <= MAX_ENTRIES) return;
  const overflow = store.size - MAX_ENTRIES;
  let removed = 0;
  for (const key of store.keys()) {
    if (removed >= overflow) break;
    store.delete(key);
    removed += 1;
  }
}

/**
 * 取客户端标识。
 * 只有显式配置 TRUST_PROXY=1 时才信任代理头；否则使用请求指纹，
 * 避免攻击者通过轮换 X-Forwarded-For 绕过限流。
 */
export function getClientIp(request: NextRequest): string {
  if (isTrustProxyEnabled()) {
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) {
      // 取最右侧地址：由可信反代追加，而不是客户端可伪造的最左值。
      const parts = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const candidate = parts[parts.length - 1];
      if (candidate) return candidate;
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
  }

  const fingerprint = [
    request.headers.get('user-agent') ?? '',
    request.headers.get('accept-language') ?? '',
    request.headers.get('accept-encoding') ?? '',
  ].join('|');
  return `anon:${createHash('sha256').update(fingerprint).digest('hex').slice(0, 16)}`;
}

/** 固定窗口计数；返回是否放行以及建议的重试秒数。 */
export function checkRateLimit(
  key: string,
  limit: number,
): { ok: boolean; retryAfter: number } {
  const now = Date.now();

  // 定期清理过期桶，避免低流量下过期条目长期驻留内存。
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [entryKey, bucket] of store) {
      if (bucket.resetAt <= now) store.delete(entryKey);
    }
  }

  const current = store.get(key);
  if (!current || current.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + 60_000 });
    enforceCapacity();
    return { ok: true, retryAfter: 0 };
  }

  // 命中已有桶时刷新插入顺序（Map 删除后重插即移到队尾），
  // 让淘汰近似 LRU，而不是把正在活跃的热点桶先淘汰掉。
  store.delete(key);
  current.count += 1;
  store.set(key, current);

  if (current.count > limit) {
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  return { ok: true, retryAfter: 0 };
}

/**
 * 路由级全站兜底桶。
 * 匿名请求的指纹来自可伪造的请求头（UA/Accept-Language/Accept-Encoding），
 * 轮换这些头即可拿到新的指纹桶；高价值入口需要在指纹桶之外再限一层全站总量。
 */
export function checkGlobalRateLimit(
  route: string,
  limit: number,
): { ok: boolean; retryAfter: number } {
  return checkRateLimit(`global:${route}`, limit);
}
