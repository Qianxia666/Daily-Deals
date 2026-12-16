import { describe, expect, it } from 'vitest';

import { maskWebhook, openSecret, sealSecret } from '../lib/channel-secret';

const SECRET = 'x'.repeat(32);
const WEBHOOK = 'https://open.feishu.cn/open-apis/bot/v2/hook/6f1c2d3e-4a5b-6c7d-8e9f-0123456789ab';

describe('sealSecret / openSecret', () => {
  it('空值不加密也不解密', () => {
    expect(sealSecret('', SECRET)).toBe('');
    expect(openSecret('', SECRET)).toBe('');
  });

  it('往返可还原，且落库值带 v1: 前缀、不含明文', () => {
    const sealed = sealSecret(WEBHOOK, SECRET);
    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain('open.feishu.cn');
    expect(openSecret(sealed, SECRET)).toBe(WEBHOOK);
  });

  it('同一明文两次加密结果不同（随机 IV）', () => {
    expect(sealSecret(WEBHOOK, SECRET)).not.toBe(sealSecret(WEBHOOK, SECRET));
  });

  it('已加密值重复加密不再叠加前缀', () => {
    const sealed = sealSecret(WEBHOOK, SECRET);
    expect(sealSecret(sealed, SECRET)).toBe(sealed);
  });

  it('历史明文（无前缀）原样读写，保证老数据仍可用', () => {
    expect(openSecret(WEBHOOK, SECRET)).toBe(WEBHOOK);
    expect(sealSecret(WEBHOOK, '')).toBe(WEBHOOK);
  });

  it('密钥不一致或密文被篡改时返回空串，不把密文当凭据发出', () => {
    const sealed = sealSecret(WEBHOOK, SECRET);
    expect(openSecret(sealed, 'y'.repeat(32))).toBe('');
    expect(openSecret(sealed, '')).toBe('');

    const body = sealed.slice('v1:'.length);
    const broken = `v1:${body.slice(0, -4)}AAAA`;
    expect(openSecret(broken, SECRET)).toBe('');
  });

  it('密钥过短（<32）视为未配置，退回明文而不是产出无法解密的密文', () => {
    expect(sealSecret(WEBHOOK, 'too-short')).toBe(WEBHOOK);
    expect(openSecret(`v1:${'A'.repeat(64)}`, 'too-short')).toBe('');
  });
});

describe('maskWebhook', () => {
  it('保留 host 与末 4 位，隐藏路径中的凭据', () => {
    const masked = maskWebhook(WEBHOOK);
    expect(masked).toBe('open.feishu.cn/…89ab');
    expect(masked).not.toContain('6f1c2d3e');
  });

  it('非 URL 取末 4 位，极短值整体打码', () => {
    expect(maskWebhook('abcdefghijkl')).toBe('…ijkl');
    expect(maskWebhook('short')).toBe('****');
    expect(maskWebhook('')).toBe('');
  });
});
