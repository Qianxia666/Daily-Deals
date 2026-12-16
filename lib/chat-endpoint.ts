/**
 * 由 LLM_BASE_URL 推导 chat/completions 端点。
 *
 * 兼容三种写法：已带 /chat/completions、已带版本号（/v1、/v3…）、裸域名。
 * llm.ts / ai-dedupe.ts / source-ai.ts 共用本实现，调用方不要再写本地副本。
 */
export function chatCompletionUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (/\/v\d+$/.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}
