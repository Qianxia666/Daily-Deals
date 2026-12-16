import { chatCompletionUrl } from './chat-endpoint';
import { recordAiCall } from './ai-usage';
import { readResponseText, request } from './http';
import { getRuntimeEnv } from './runtime-settings';

/**
 * 统一的 chat/completions 调用：主模型失败（网络错误或非 2xx）时，
 * 自动用后台配置的备用模型再试一次。
 *
 * 备用模型留空即关闭该能力；备用接口地址 / Key 也留空时沿用主模型的，
 * 因此只填 LLM_FALLBACK_MODEL 就能覆盖「同一服务商换模型」的常见场景。
 */

export interface AiChatResult {
  response: Awaited<ReturnType<typeof request>>;
  body: string;
  /** 实际返回结果的模型名，便于日志与后台核对。 */
  model: string;
  fallback: boolean;
}

interface Target {
  model: string;
  endpoint: string;
  apiKey: string;
}

function buildPayload(
  payload: Record<string, unknown>,
  model: string,
): string {
  return JSON.stringify({ ...payload, model });
}

async function attempt(
  purpose: string,
  target: Target,
  payload: Record<string, unknown>,
  timeoutMs: number,
  fallback: boolean,
): Promise<AiChatResult> {
  const startedAt = Date.now();
  const tag = fallback ? '备用模型' : '';
  try {
    const response = await request(
      target.endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${target.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: buildPayload(payload, target.model),
      },
      timeoutMs,
    );
    const body = await readResponseText(response);
    recordAiCall({
      purpose,
      model: target.model,
      ok: response.ok,
      ms: Date.now() - startedAt,
      note: response.ok
        ? tag || undefined
        : [`HTTP ${response.status}`, tag].filter(Boolean).join(' · '),
    });
    return { response, body, model: target.model, fallback };
  } catch (error) {
    recordAiCall({
      purpose,
      model: target.model,
      ok: false,
      ms: Date.now() - startedAt,
      note: [
        error instanceof Error ? error.message.slice(0, 60) : 'error',
        tag,
      ]
        .filter(Boolean)
        .join(' · '),
    });
    throw error;
  }
}

/** 备用模型配置；未配置或与主模型同名时返回 null。 */
function resolveFallback(primary: Target): Target | null {
  const model = getRuntimeEnv('LLM_FALLBACK_MODEL').trim();
  if (!model || model === primary.model) return null;

  const baseUrl = getRuntimeEnv('LLM_FALLBACK_BASE_URL').trim();
  const apiKey = getRuntimeEnv('LLM_FALLBACK_API_KEY').trim();
  return {
    model,
    endpoint: baseUrl ? chatCompletionUrl(baseUrl) : primary.endpoint,
    apiKey: apiKey || primary.apiKey,
  };
}

export async function requestAiChat(
  purpose: string,
  model: string,
  endpoint: string,
  apiKey: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<AiChatResult> {
  const primary: Target = { model, endpoint, apiKey };

  let first: AiChatResult;
  try {
    first = await attempt(purpose, primary, payload, timeoutMs, false);
  } catch (error) {
    const backup = resolveFallback(primary);
    if (!backup) throw error;
    console.warn(
      `[ai] ${purpose}主模型 ${model} 调用失败，改用备用模型 ${backup.model}：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return attempt(purpose, backup, payload, timeoutMs, true);
  }

  if (first.response.ok) return first;

  const backup = resolveFallback(primary);
  if (!backup) return first;

  console.warn(
    `[ai] ${purpose}主模型 ${model} 返回 HTTP ${first.response.status}，改用备用模型 ${backup.model}`,
  );
  try {
    return await attempt(purpose, backup, payload, timeoutMs, true);
  } catch {
    // 备用模型也失败时保留主模型的响应，调用方按原有逻辑重试或降级。
    return first;
  }
}
