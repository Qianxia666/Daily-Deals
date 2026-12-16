/**
 * 出站 DNS 重绑定（DNS rebinding）窗口回归。
 *
 * 攻击模型：目标域名第一次解析返回公网 IP（通过私网白名单校验），
 * 建连时底层再解析一次，这次返回 127.0.0.1 —— 请求就打到了内网。
 *
 * 修复要求：解析与校验必须是同一次 lookup，得到的 IP 直接交给连接器；
 * 连接阶段不得再发起 DNS 查询。因此这里的判别式断言是
 * 「一次出站请求只发生一次 DNS 解析」，以及「连接器拿到的就是第一次的 IP」。
 *
 * 实现说明：
 * - 用 `vi.mock('node:dns/promises')` 按阶梯返回解析结果（第 1 次公网、第 2 次 127.0.0.1）；
 * - 模块级写 `process.env.DATABASE_PATH`（runtime-settings 会读 DB）后再动态 import，
 *   静态 import 会被提升到 env 赋值之前。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const dns = vi.hoisted(() => ({
  calls: [] as string[],
  stages: [] as { address: string; family: number }[][],
}));

vi.mock('node:dns/promises', () => ({
  lookup: async (host: string) => {
    dns.calls.push(host);
    const index = Math.min(dns.calls.length - 1, dns.stages.length - 1);
    const stage = dns.stages[index];
    if (!stage) throw new Error(`用例未准备第 ${dns.calls.length} 次解析：${host}`);
    return stage.map((item) => ({ ...item }));
  },
}));

const tempDir = mkdtempSync(path.join(tmpdir(), 'dd-http-pinning-'));
process.env.DATABASE_PATH = path.join(tempDir, 'pinning.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

type HttpModule = typeof import('@/lib/http');

let http: HttpModule;

beforeAll(async () => {
  http = await import('@/lib/http');
});

beforeEach(() => {
  dns.calls.length = 0;
  dns.stages = [];
});

/** 第 1 次返回公网 IP，第 2 次返回 127.0.0.1 —— 经典重绑定载荷。 */
function stageRebinding(): void {
  dns.stages = [
    [{ address: '93.184.216.34', family: 4 }],
    [{ address: '127.0.0.1', family: 4 }],
  ];
}

function invokeLookup(
  lookup: ReturnType<HttpModule['createPinnedLookup']>,
  hostname: string,
  options: { all?: boolean } = {},
): Promise<{
  error: NodeJS.ErrnoException | null;
  address?: string;
  family?: number;
  list?: { address: string; family: number }[];
}> {
  return new Promise((resolve) => {
    lookup(hostname, options, (error, address, family) => {
      if (Array.isArray(address)) {
        resolve({ error, list: address });
        return;
      }
      resolve({ error, address, family });
    });
  });
}

describe('出站 DNS 重绑定防护', () => {
  it('resolveTarget 只解析一次，并把该 IP 作为固定建连目标', async () => {
    stageRebinding();

    const target = await http.resolveTarget('http://rebind-a.example/feed.xml');

    expect(dns.calls).toEqual(['rebind-a.example']);
    expect(target.pin).toEqual({
      host: 'rebind-a.example',
      address: '93.184.216.34',
      family: 4,
    });
  });

  it('createPinnedLookup 不再触发 DNS，直接返回已校验 IP', async () => {
    stageRebinding();
    const target = await http.resolveTarget('http://rebind-b.example/feed.xml');
    expect(target.pin).not.toBeNull();
    const before = dns.calls.length;

    const result = await invokeLookup(
      http.createPinnedLookup(target.pin!),
      'rebind-b.example',
    );

    expect(result.error).toBeNull();
    expect(result.address).toBe('93.184.216.34');
    expect(result.family).toBe(4);
    // 关键：连接器阶段解析次数为 0，第二次的 127.0.0.1 永远不会被拿到。
    expect(dns.calls.length).toBe(before);
  });

  it('createPinnedLookup 的 all 分支同样只返回固定 IP', async () => {
    stageRebinding();
    const target = await http.resolveTarget('http://rebind-c.example/feed.xml');
    const before = dns.calls.length;

    const result = await invokeLookup(
      http.createPinnedLookup(target.pin!),
      'rebind-c.example',
      { all: true },
    );

    expect(result.error).toBeNull();
    expect(result.list).toEqual([{ address: '93.184.216.34', family: 4 }]);
    expect(dns.calls.length).toBe(before);
  });

  it('主机名与校验时不一致时拒绝建连（防止 Agent 被复用到别的主机）', async () => {
    const result = await invokeLookup(
      http.createPinnedLookup({
        host: 'rebind-d.example',
        address: '93.184.216.34',
        family: 4,
      }),
      'internal.example',
    );

    expect(result.error?.code).toBe('EADDRNOTAVAIL');
    expect(result.error?.message).toContain('不一致');
  });

  it('整条出站请求只解析一次：第二次的 127.0.0.1 不会被使用', async () => {
    stageRebinding();

    let error: unknown = null;
    try {
      // 沙箱可能没有外网，连接会失败，这里只关心「解析了几次、用了哪个 IP」。
      await http.request('http://rebind-e.example/feed.xml', { proxy: 'off' }, 900);
    } catch (caught) {
      error = caught;
    }

    expect(dns.calls).toEqual(['rebind-e.example']);
    // 若走的是重新解析的旧路径，第二次会拿到 127.0.0.1 并以私网错误拒绝；
    // 修复后连私网判定都不该有机会发生。
    const message = error instanceof Error ? error.message : '';
    expect(message).not.toContain('目标地址位于内网或保留网段');
  });
});
