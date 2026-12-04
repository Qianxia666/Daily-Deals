import {
  listRecentDealTitles,
  listRecentDeliveredTitles,
  pickDealsByTitle,
  pickExistingLinks,
  type PendingDelivery,
} from './db';
import { readResponseText, request } from './http';
import { recordAiCall } from './ai-usage';
import {
  getDedupeSettings,
  getRuntimeEnv,
  getRuntimeEnvNumber,
  type DedupeSettings,
} from './runtime-settings';
import type { RawDeal } from './fetchers/types';

/**
 * AI 判重：解决「内容实际一致、但发送者（来源）不同」造成的重复入库与重复推送。
 *
 * 两个入口：
 * - filterIngestDuplicates：写库之前，一批新条目（默认 100 条一组）交给模型，
 *   与最近入库的标题池比对，判定为同一活动的链接不再入库。
 * - filterPushDuplicates：推送之前，按用户分组复核，与本人近期已推内容比对，
 *   判定重复的投递记录直接标记为 skipped，不再发消息。
 *
 * 设计原则：AI 只做「是否同一活动」的判定，召回上下文（候选池）仍由本地 SQL 提供；
 * 任何一步失败都放行（fail-open），宁可多推一条，不能因为模型抖动丢内容。
 */

interface DedupeConfig {
  endpoint: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

/** 与 llm.ts 保持一致：兼容 baseUrl 直接写到 /chat/completions 或 /v1 的情况。 */
function chatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (/\/v\d+$/.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

/** 判重沿用全局 AI 配置；模型可单独指定，留空则跟随 LLM_MODEL。 */
function readConfig(settings: DedupeSettings): DedupeConfig | null {
  const baseUrl = getRuntimeEnv('LLM_BASE_URL').trim();
  const apiKey = getRuntimeEnv('LLM_API_KEY').trim();
  const model = settings.model || getRuntimeEnv('LLM_MODEL').trim();
  if (!baseUrl || !apiKey || !model) return null;
  return {
    endpoint: chatEndpoint(baseUrl),
    apiKey,
    model,
    timeoutMs: settings.timeoutMs,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    groups.push(items.slice(index, index + size));
  }
  return groups;
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 标题规范化：去空白、统一小写，用于「一字不差」的确定性判重。 */
function normalizeTitle(value: string): string {
  return value.replace(/[\s\u3000]+/g, '').toLowerCase();
}

/** 从模型输出里取出 JSON 对象，容忍 ```json 围栏与前后多余文字。 */
function parseJsonObject(content: string): Record<string, unknown> | null {
  const text = content.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const DEDUPE_SYSTEM_PROMPT = `你是优惠信息去重判定器。判断「待判定」里的条目，哪几条与「已有」里的条目其实是同一个活动/同一个商品/同一个优惠，只是来源或标题写法不同。

判定为重复（same=true）需要同时满足：
1. 指向同一个商品、同一个活动或同一张券；
2. 关键交易条件一致（价格、面额、折扣、套餐、领取渠道）。

标题的用词、标点、emoji、站点前缀不同，不影响判定：只要上面两条成立，写法不同也算重复；反过来，也不能仅因为标题相似就判重复。

以下情况一律不算重复（same=false）：
- 价格、面额、券码、套餐规格、有效期不同的；
- 同一平台的不同商品，或同一商品的不同档位（如 1 件装 vs 3 件装、30 天 vs 90 天）；
- 只是品类相同或主题相近。

宁可漏判，也不要错判：错判会让用户看不到本该看到的内容。

只输出 JSON，格式：
{"duplicates":[{"index":0,"dupOf":"existing:12345","reason":"不超过20字的理由"}],"checked":10}
- index 是「待判定」条目的下标；
- dupOf 只能是 existing:<已有条目的id> 或 new:<待判定条目的下标>；
- 没有重复就返回 {"duplicates":[],"checked":N}。`;

interface ExistingTitle {
  id: number;
  title: string;
}

interface VerdictItem {
  index: number;
  dupOf: string;
  reason: string;
}

async function askDuplicates(
  config: DedupeConfig,
  existing: ExistingTitle[],
  items: { index: number; title: string; source: string; link: string }[],
): Promise<VerdictItem[] | null> {
  const payload = {
    model: config.model,
    messages: [
      { role: 'system', content: DEDUPE_SYSTEM_PROMPT },
      {
        role: 'user',
        content: JSON.stringify({
          existing: existing.map((item) => ({
            id: item.id,
            title: clip(item.title, 60),
          })),
          items: items.map((item) => ({
            index: item.index,
            title: clip(item.title, 60),
            source: item.source,
            link: clip(item.link, 90),
          })),
        }),
      },
    ],
    temperature: 0,
    max_tokens: 4096,
    response_format: { type: 'json_object' },
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const startedAt = Date.now();
      const response = await request(
        config.endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        },
        config.timeoutMs,
      );
      recordAiCall({
        purpose: '判重',
        model: config.model,
        ok: response.ok,
        ms: Date.now() - startedAt,
        note: response.ok ? undefined : `HTTP ${response.status}`,
      });
      const body = await readResponseText(response);

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        if (retryable && attempt === 0) {
          await sleep(1_200);
          continue;
        }
        console.warn(
          `[dedupe] 判重请求失败 HTTP ${response.status}：${body.slice(0, 120)}`,
        );
        return null;
      }

      const data = JSON.parse(body) as {
        choices?: { message?: { content?: string } }[];
      };
      const parsed = parseJsonObject(data.choices?.[0]?.message?.content ?? '');
      if (!parsed) {
        if (attempt === 0) {
          await sleep(400);
          continue;
        }
        return null;
      }

      const raw = Array.isArray(parsed.duplicates) ? parsed.duplicates : [];
      const verdicts: VerdictItem[] = [];
      for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const index = Number(record.index);
        const dupOf = typeof record.dupOf === 'string' ? record.dupOf.trim() : '';
        if (!Number.isInteger(index) || index < 0 || index >= items.length) {
          continue;
        }
        if (!/^(existing:\d+|new:\d+)$/.test(dupOf)) continue;
        if (dupOf === `new:${index}`) continue;
        verdicts.push({
          index,
          dupOf,
          reason: typeof record.reason === 'string' ? record.reason : '',
        });
      }
      return verdicts;
    } catch (error) {
      if (attempt === 0) {
        await sleep(600);
        continue;
      }
      console.warn(
        `[dedupe] 判重请求异常：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }
  return null;
}

export interface IngestDropped {
  link: string;
  title: string;
  source: string;
  dupOf: string;
  reason: string;
}

export interface IngestDedupeResult {
  keep: RawDeal[];
  dropped: IngestDropped[];
}

/**
 * 入库前判重。
 * 库里已存在同链接的条目直接放行（走原有「更新」逻辑，不算重复），
 * 只把真正的新链接分批交给模型判定。
 */
export async function filterIngestDuplicates(
  items: RawDeal[],
): Promise<IngestDedupeResult> {
  if (items.length === 0) return { keep: items, dropped: [] };

  const settings = getDedupeSettings();
  if (!settings.ingestEnabled) return { keep: items, dropped: [] };

  const config = readConfig(settings);
  if (!config) return { keep: items, dropped: [] };

  const existingLinks = pickExistingLinks(items.map((item) => item.link));
  const fresh = items.filter((item) => !existingLinks.has(item.link));
  if (fresh.length === 0) return { keep: items, dropped: [] };

  const dropped: IngestDropped[] = [];

  // 第一道：标题一字不差（长度 ≥ 10 字），直接判为重复，不用模型。
  // 同一条优惠换个账号重发时标题往往完全一样，这道规则既省钱又稳。
  const exactRows = pickDealsByTitle(
    fresh.map((item) => item.title),
    1,
    7,
  );
  const exactIds = new Map<string, number>();
  for (const row of exactRows) {
    const key = normalizeTitle(row.title);
    if (!exactIds.has(key)) exactIds.set(key, row.id);
  }
  const pendingAI: RawDeal[] = [];
  for (const item of fresh) {
    const key = normalizeTitle(item.title);
    const hit = key.length >= 10 ? exactIds.get(key) : undefined;
    if (hit !== undefined) {
      dropped.push({
        link: item.link,
        title: item.title,
        source: item.source,
        dupOf: `existing:${hit}`,
        reason: '标题完全一致',
      });
      continue;
    }
    pendingAI.push(item);
  }

  if (pendingAI.length === 0) {
    console.log(
      `[dedupe] 入库判重：新条目 ${fresh.length} 条，标题完全一致 ${dropped.length} 条`,
    );
    const droppedLinks = new Set(dropped.map((item) => item.link));
    return {
      keep: items.filter((item) => !droppedLinks.has(item.link)),
      dropped,
    };
  }

  const poolLimit = getRuntimeEnvNumber('DEDUPE_AI_CANDIDATE_LIMIT', 300, 50, 800);
  const recent = listRecentDealTitles(7, poolLimit);
  // 再补一轮「同标题」候选：同一条优惠换个账号重发时标题往往一字不差，
  // 但可能已经掉出最近候选池，靠这条召回把这类漏判补上。
  const sameTitle = pickDealsByTitle(pendingAI.map((item) => item.title));
  const merged = new Map<number, ExistingTitle>();
  for (const row of recent) merged.set(row.id, { id: row.id, title: row.title });
  for (const row of sameTitle) {
    if (!merged.has(row.id)) merged.set(row.id, { id: row.id, title: row.title });
  }
  const existing = [...merged.values()];

  for (const batch of chunk(pendingAI, settings.ingestBatchSize)) {
    const verdicts = await askDuplicates(
      config,
      existing,
      batch.map((item, index) => ({
        index,
        title: item.title,
        source: item.source,
        link: item.link,
      })),
    );
    if (!verdicts || verdicts.length === 0) continue;

    for (const verdict of verdicts) {
      const item = batch[verdict.index];
      if (!item) continue;
      dropped.push({
        link: item.link,
        title: item.title,
        source: item.source,
        dupOf: verdict.dupOf,
        reason: verdict.reason,
      });
    }
  }

  console.log(
    `[dedupe] 入库判重：新条目 ${fresh.length} 条，判定重复 ${dropped.length} 条（候选池 ${existing.length} 条）`,
  );

  if (dropped.length === 0) return { keep: items, dropped };

  const droppedLinks = new Set(dropped.map((item) => item.link));
  return { keep: items.filter((item) => !droppedLinks.has(item.link)), dropped };
}

export interface PushDedupeResult {
  /** 需要跳过的投递记录 id。 */
  skipIds: Set<number>;
  /** 简短的日志摘要。 */
  notes: string[];
}

/**
 * 已经复核过的投递记录 id。
 * 投递循环每 60 秒跑一次，未发出的条目会重复出现在队列里，
 * 这里记住已复核过的 id，避免同一批条目每轮都花一次模型调用。
 */
const reviewedDeliveryIds = new Set<number>();

function rememberReviewed(ids: number[]): void {
  for (const id of ids) reviewedDeliveryIds.add(id);
  if (reviewedDeliveryIds.size > 5_000) reviewedDeliveryIds.clear();
}

/**
 * 推送前复核：按用户分组，与本人近 7 天已推内容比对。
 * 未启用、模型不可用或请求失败时返回空集合（照常推送）。
 */
export async function filterPushDuplicates(
  pending: PendingDelivery[],
): Promise<PushDedupeResult> {
  const skipIds = new Set<number>();
  const notes: string[] = [];
  if (pending.length === 0) return { skipIds, notes };

  const settings = getDedupeSettings();
  if (!settings.pushEnabled) return { skipIds, notes };

  const config = readConfig(settings);
  if (!config) return { skipIds, notes };

  const byUser = new Map<number, PendingDelivery[]>();
  for (const item of pending) {
    if (reviewedDeliveryIds.has(item.id)) continue;
    const list = byUser.get(item.userId) ?? [];
    list.push(item);
    byUser.set(item.userId, list);
  }

  for (const [userId, items] of byUser) {
    // 历史上下文：该用户近 7 天已经收到过的标题。
    const history = listRecentDeliveredTitles(userId, 7, 200);
    const existing: ExistingTitle[] = history.map((title, index) => ({
      id: index + 1,
      title,
    }));

    for (const batch of chunk(items, settings.pushBatchSize)) {
      const verdicts = await askDuplicates(
        config,
        existing,
        batch.map((item, index) => ({
          index,
          title: item.dealTitle,
          source: item.channelName,
          link: item.dealLink,
        })),
      );
      if (!verdicts || verdicts.length === 0) continue;

      for (const verdict of verdicts) {
        // 只有「与历史重复」才跳过；同批内重复交给后面的按用户限额处理。
        if (!verdict.dupOf.startsWith('existing:')) continue;
        const item = batch[verdict.index];
        if (!item) continue;
        skipIds.add(item.id);
      }
      if (verdicts.length > 0) {
        notes.push(
          `用户 ${userId} 批次 ${batch.length} 条，判定重复 ${verdicts.length} 条`,
        );
      }
    }
  }

  const totalReviewed = [...byUser.values()].reduce(
    (sum, list) => sum + list.length,
    0,
  );
  rememberReviewed(
    [...byUser.values()].flat().map((item) => item.id),
  );
  if (totalReviewed > 0) {
    console.log(
      `[dedupe] 推送复核：候选 ${totalReviewed} 条，跳过 ${skipIds.size} 条`,
    );
  }
  return { skipIds, notes };
}
