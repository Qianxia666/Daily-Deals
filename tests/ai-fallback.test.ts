import { beforeEach, describe, expect, it, vi } from 'vitest';

const env: Record<string, string> = {};
const requestMock = vi.fn();
const recordMock = vi.fn();

vi.mock('@/lib/http', () => ({
  request: (...args: unknown[]) => requestMock(...args),
  readResponseText: async (response: { body?: string }) => response.body ?? '',
}));

vi.mock('@/lib/ai-usage', () => ({
  recordAiCall: (...args: unknown[]) => recordMock(...args),
}));

vi.mock('@/lib/runtime-settings', () => ({
  getRuntimeEnv: (key: string) => env[key] ?? '',
}));

const { requestAiChat } = await import('@/lib/ai-request');

function reply(status: number, body: string) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, body });
}

const payload = {
  messages: [{ role: 'user', content: 'hi' }],
  temperature: 0,
};

describe('AI 备用模型', () => {
  beforeEach(() => {
    for (const key of Object.keys(env)) delete env[key];
    requestMock.mockReset();
    recordMock.mockReset();
  });

  it('主模型成功时不调用备用模型', async () => {
    env.LLM_FALLBACK_MODEL = 'backup-model';
    requestMock.mockReturnValue(reply(200, '{"ok":true}'));

    const result = await requestAiChat(
      '测试',
      'primary-model',
      'https://api.example.com/v1/chat/completions',
      'key',
      payload,
      1000,
    );

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(result.model).toBe('primary-model');
    expect(result.fallback).toBe(false);
    expect(result.body).toBe('{"ok":true}');
  });

  it('主模型返回 5xx 时改用备用模型，并替换请求体里的模型名', async () => {
    env.LLM_FALLBACK_MODEL = 'backup-model';
    requestMock
      .mockReturnValueOnce(reply(500, 'boom'))
      .mockReturnValueOnce(reply(200, '{"ok":true}'));

    const result = await requestAiChat(
      '测试',
      'primary-model',
      'https://api.example.com/v1/chat/completions',
      'key',
      payload,
      1000,
    );

    expect(requestMock).toHaveBeenCalledTimes(2);
    const secondInit = requestMock.mock.calls[1][1] as { body: string };
    expect(JSON.parse(secondInit.body).model).toBe('backup-model');
    expect(result.model).toBe('backup-model');
    expect(result.fallback).toBe(true);
    expect(result.response.status).toBe(200);
  });

  it('主模型抛异常时同样重试备用模型', async () => {
    env.LLM_FALLBACK_MODEL = 'backup-model';
    requestMock
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockReturnValueOnce(reply(200, '{"ok":true}'));

    const result = await requestAiChat(
      '测试',
      'primary-model',
      'https://api.example.com/v1/chat/completions',
      'key',
      payload,
      1000,
    );

    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(result.model).toBe('backup-model');
  });

  it('未配置备用模型时保持原行为', async () => {
    requestMock.mockReturnValue(reply(500, 'boom'));

    const result = await requestAiChat(
      '测试',
      'primary-model',
      'https://api.example.com/v1/chat/completions',
      'key',
      payload,
      1000,
    );

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(result.response.status).toBe(500);
    expect(result.fallback).toBe(false);
  });
});
