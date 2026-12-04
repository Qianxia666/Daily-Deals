/**
 * AI 调用痕迹：记录最近调用使用的模型，供后台核对。
 * 只放在内存里（最近 60 条），重启即清空；同时打一条日志方便 grep。
 */

export interface AiCallRecord {
  at: string;
  purpose: string;
  model: string;
  ok: boolean;
  ms: number;
  note?: string;
}

const MAX_RECORDS = 60;

const store = globalThis as typeof globalThis & {
  __aiCallLog?: AiCallRecord[];
};

function buffer(): AiCallRecord[] {
  if (!store.__aiCallLog) store.__aiCallLog = [];
  return store.__aiCallLog;
}

export function recordAiCall(record: {
  purpose: string;
  model: string;
  ok: boolean;
  ms: number;
  note?: string;
}): void {
  const entry: AiCallRecord = {
    at: new Date().toISOString(),
    purpose: record.purpose,
    model: record.model,
    ok: record.ok,
    ms: Math.max(0, Math.round(record.ms)),
    note: record.note,
  };
  const list = buffer();
  list.unshift(entry);
  if (list.length > MAX_RECORDS) list.length = MAX_RECORDS;
  console.log(
    `[ai] ${entry.purpose} model=${entry.model} ok=${entry.ok} ${entry.ms}ms${
      entry.note ? ` ${entry.note}` : ''
    }`,
  );
}

export function listAiCalls(limit = 12): AiCallRecord[] {
  return buffer().slice(0, Math.max(1, limit));
}
