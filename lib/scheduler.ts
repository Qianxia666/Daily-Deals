import {
  backfillRecentDeals,
  listKeywordsMissingExpansion,
  listSources,
  listSourceStatus,
  getLastFetchedAt,
  pruneDeals,
  resetNewFlags,
  saveFetchRun,
  saveKeywordExpansion,
  skipStalePendingDeliveries,
  upsertDeals,
  type SourceRunStatus,
  type StoredSource,
} from './db';
import { fetchSource } from './fetchers';
import { describeFetchError } from './http';
import { filterIngestDuplicates } from './ai-dedupe';
import {
  enrichPendingDeals,
  expandKeywordsWithAi,
  getAiModelName,
} from './llm';
import { runBackupIfDue } from './backup';
import { sendAdminAlert } from './alerts';
import {
  deliverPending,
  deliverPendingDigests,
  runScheduledDigests,
} from './delivery';
import { startBodyBackfillWorker } from './body-backfill';
import {
  getGlobalIntervalMinutes,
  getRuntimeBool,
  getRuntimeEnvNumber,
} from './runtime-settings';
import { SOURCE_TIMEOUT_MS } from './sources';
import { runWithProxy } from './proxy';
import type { RawDeal } from './fetchers/types';

const failureCounts = new Map<string, number>();

/**
 * 等待 ms 毫秒。
 * 用 AbortSignal.timeout 驱动：它内部的计时器是 unref 的（不会被它挂住事件循环），
 * 因此本文件不需要再单独申请一个要手工清理的定时器句柄。
 */
function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  const signal = AbortSignal.timeout(ms);
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

const runtime = globalThis as typeof globalThis & {
  __dailyDealsSchedulerStarted?: boolean;
  __dailyDealsFetching?: boolean;
  __dailyDealsKeywordBusy?: boolean;
};

export function isFetching(): boolean {
  return runtime.__dailyDealsFetching === true;
}

interface FetchOutcome {
  status: SourceRunStatus;
  deals: RawDeal[];
}

async function fetchOne(source: StoredSource): Promise<FetchOutcome> {
  try {
    // 把来源的代理偏好带到整条抓取链路（列表页 → 正文页 → 会话）。
    const deals = await runWithProxy(
      { sourceProxy: source.proxy, sourceId: source.id },
      () => fetchSource(source),
    );
    return {
      status: {
        source: source.id,
        ok: true,
        count: deals.length,
        error: null,
      },
      deals,
    };
  } catch (error) {
    return {
      status: {
        source: source.id,
        ok: false,
        count: 0,
        error: describeFetchError(error, SOURCE_TIMEOUT_MS),
      },
      deals: [],
    };
  }
}

/**
 * 执行一轮抓取。
 * 传入 sourceIds 时只抓取指定来源，否则抓取全部启用来源。
 * 各来源并行且独立失败；单个来源超时或报错不会影响其他来源。
 */
export async function runFetchRound(sourceIds?: string[]): Promise<void> {
  if (runtime.__dailyDealsFetching) return;

  const all = listSources();
  // 停用/已移除的来源停止抓取，并清空其失败计数，避免恢复后立刻误报告警。
  for (const source of all) {
    if (source.state !== 'active') failureCounts.delete(source.id);
  }
  const visible = all.filter((source) => source.state === 'active');
  const targets = sourceIds
    ? visible.filter((source) => sourceIds.includes(source.id))
    : visible;

  if (targets.length === 0) return;

  runtime.__dailyDealsFetching = true;

  try {
    // 只重置本轮来源的新增标记，避免部分来源轮次把其他来源的新标记清掉。
    resetNewFlags(targets.map((source) => source.id));

    const outcomes = await Promise.all(
      targets.map(async (source) => {
        // 同一轮内随机错开建连时间，避免多个来源在同一秒并发请求。
        if (targets.length > 1) {
          await sleep(Math.floor(Math.random() * 2_500));
        }
        return fetchOne(source);
      }),
    );
    const statuses: SourceRunStatus[] = [];

    // 入库前做一次跨来源 AI 判重：同一活动被多个来源转发时只保留最先出现的一条。
    const incoming = outcomes
      .filter((outcome) => outcome.status.ok)
      .flatMap((outcome) => outcome.deals);
    let keepLinks: Set<string> | null = null;
    if (incoming.length > 0) {
      try {
        const { keep, dropped } = await filterIngestDuplicates(incoming);
        if (dropped.length > 0) {
          keepLinks = new Set(keep.map((deal) => deal.link));
          for (const item of dropped.slice(0, 5)) {
            console.log(
              `[dedupe] 跳过重复条目（${item.source}）：${item.title} — ${item.reason || item.dupOf}`,
            );
          }
        }
      } catch (error) {
        console.warn(
          '[dedupe] 入库判重失败，本轮按原逻辑全部入库：',
          error instanceof Error ? error.message : error,
        );
      }
    }

    for (const outcome of outcomes) {
      if (!outcome.status.ok) {
        statuses.push(outcome.status);
        continue;
      }

      try {
        const deals = keepLinks
          ? outcome.deals.filter((deal) => keepLinks.has(deal.link))
          : outcome.deals;
        upsertDeals(deals);
        statuses.push(outcome.status);
      } catch (error) {
        statuses.push({
          source: outcome.status.source,
          ok: false,
          count: 0,
          error: describeFetchError(error, SOURCE_TIMEOUT_MS),
        });
      }
    }

    pruneDeals();
    const fetchedAt = new Date().toISOString();
    saveFetchRun(statuses, fetchedAt);

    const okCount = statuses.filter((status) => status.ok).length;
    console.log(
      `[fetch] ${fetchedAt} sources=${okCount}/${statuses.length} fetched=${
        statuses.reduce((sum, status) => sum + status.count, 0)
      }`,
    );

    // 连续失败达到阈值时推送一次飞书告警，成功后自动清零。
    const threshold = getRuntimeEnvNumber('ALERT_FAILURE_THRESHOLD', 3, 1, 10);
    for (const status of statuses) {
      if (status.ok) {
        failureCounts.delete(status.source);
        continue;
      }

      const failures = (failureCounts.get(status.source) ?? 0) + 1;
      failureCounts.set(status.source, failures);

      if (failures === threshold) {
        const source = targets.find((item) => item.id === status.source);
        void sendAdminAlert(`source:${status.source}`, '【来源抓取失败】', [
          `来源：${source?.name ?? status.source}`,
          `连续失败：${failures} 轮`,
          `错误：${status.error ?? '未知错误'}`,
        ]);
      }
    }

    // 摘要在后台生成，不阻塞抓取与页面响应。
    void enrichPendingDeals();
  } catch (error) {
    console.error('[fetch] round failed:', error);
  } finally {
    runtime.__dailyDealsFetching = false;
  }
}

/** 手动触发全部来源；已有任务运行时返回 false。 */
export function triggerFetch(): boolean {
  if (runtime.__dailyDealsFetching) return false;
  void runFetchRound();
  return true;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * 每个来源在到期时间上叠加 ±30 秒的确定性抖动。
 * 用「来源 + 上次抓取时间」做种子，同一轮里多次 tick 算出的偏移一致，
 * 进程重启也不会跳变。
 */
function sourceJitterMs(sourceId: string, lastFetchedAt: string): number {
  return (hashString(`${sourceId}:${lastFetchedAt}`) % 60_000) - 30_000;
}

/** 计算当前到期的来源：未抓取过，或已超过「刷新间隔 + 抖动」。 */
function dueSources(): StoredSource[] {
  const statusMap = new Map(
    listSourceStatus().map((status) => [status.source, status.fetchedAt]),
  );
  const globalMinutes = getGlobalIntervalMinutes();
  const now = Date.now();

  return listSources().filter((source) => source.state === 'active').filter((source) => {
    const last = statusMap.get(source.id);
    if (!last) return true;

    const timestamp = Date.parse(last);
    if (Number.isNaN(timestamp)) return true;

    const minutes = source.refreshMinutes ?? globalMinutes;
    return now >= timestamp + minutes * 60_000 + sourceJitterMs(source.id, last);
  });
}

/* ---------- 调度循环：全部周期性任务共用一个 interval 句柄 ---------- */

const SCHEDULER_TICK_MS = 15_000;
const DELIVERY_EVERY_MS = 60_000;
const ENRICH_EVERY_MS = 5 * 60_000;
const KEYWORD_EVERY_MS = 10 * 60_000;
/** 首轮订阅词扩展的延迟：给启动时的 DB 预热与首轮抓取留出时间。 */
const KEYWORD_FIRST_DELAY_MS = 40_000;

/** 唯一的调度句柄；为 null 表示未启动。 */
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
/** tick 级互斥：上一轮抓取未结束前不再启动新一轮，保证 runFetchRound 不重叠。 */
let fetchTickInFlight = false;
let nextDeliveryAt = 0;
let nextEnrichAt = 0;
let nextKeywordAt = 0;

/** Node 下把句柄 unref 掉，常驻定时器不阻止进程退出；Edge 运行时没有该方法则跳过。 */
function unrefTimer(timer: ReturnType<typeof setInterval>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** 抓取一轮到期来源；与上一轮重叠时直接跳过本次 tick。 */
async function runFetchTick(): Promise<void> {
  if (fetchTickInFlight) return;

  let due: StoredSource[];
  try {
    due = dueSources();
  } catch (error) {
    console.error('[scheduler] 计算到期来源失败：', error);
    return;
  }
  if (due.length === 0) return;

  fetchTickInFlight = true;
  try {
    await runFetchRound(due.map((source) => source.id));
  } catch (error) {
    console.error('[scheduler] 抓取轮次失败：', error);
  } finally {
    fetchTickInFlight = false;
  }
}

/** 处理订阅推送、每日摘要与跨天清理。 */
async function runDeliveryTick(): Promise<void> {
  try {
    skipStalePendingDeliveries();
    await runScheduledDigests();
    await deliverPending();
    await deliverPendingDigests();
  } catch (error) {
    console.error('[scheduler] 投递调度失败：', error);
  }
}

/** 表外订阅词：批量交给 AI 判断品类并补品牌/别名。 */
async function runKeywordTick(): Promise<void> {
  if (runtime.__dailyDealsKeywordBusy) return;
  runtime.__dailyDealsKeywordBusy = true;
  try {
    const missing = listKeywordsMissingExpansion(20);
    if (missing.length === 0) return;

    const results = await expandKeywordsWithAi(missing);
    const model = getAiModelName();
    if (!results) {
      // AI 不可用时先标记失败，24 小时后再试，避免空转。
      for (const keyword of missing) {
        saveKeywordExpansion(keyword, 'other', [], model, 'failed');
      }
      return;
    }

    const byKeyword = new Map(
      results.map((item) => [item.keyword.trim().toLowerCase(), item]),
    );
    let expanded = 0;
    for (const keyword of missing) {
      const result = byKeyword.get(keyword.trim().toLowerCase());
      if (result) {
        saveKeywordExpansion(
          keyword,
          result.kind,
          result.expansions,
          model,
          'ready',
        );
        if (result.expansions.length > 0) expanded += 1;
      } else {
        saveKeywordExpansion(keyword, 'other', [], model, 'failed');
      }
    }

    // 扩展补上之前抓到的文章不会自动重匹配，这里回扫最近 3 小时补齐。
    if (expanded > 0) {
      const created = backfillRecentDeals(180, {
        expand: getRuntimeBool('SUBSCRIPTION_MATCH_EXPAND_ENABLED', true),
        minScore: getRuntimeEnvNumber(
          'SUBSCRIPTION_MATCH_MIN_SCORE',
          2,
          1,
          8,
        ),
      });
      console.log(
        `[keyword] ${expanded} 个词补齐扩展，回扫最近 3 小时，补入队 ${created} 条`,
      );
    }
  } catch (error) {
    console.error('[keyword] tick failed:', error);
  } finally {
    runtime.__dailyDealsKeywordBusy = false;
  }
}

/** 单一 tick：投递/摘要/订阅词按各自到期时间触发，抓取每次都检查。 */
function schedulerTick(): void {
  try {
    void runBackupIfDue().catch((error) => {
      console.error('[scheduler] 备份检查失败：', error);
    });

    void runFetchTick();

    const now = Date.now();
    if (now >= nextDeliveryAt) {
      nextDeliveryAt = now + DELIVERY_EVERY_MS;
      void runDeliveryTick();
    }
    if (now >= nextEnrichAt) {
      nextEnrichAt = now + ENRICH_EVERY_MS;
      void enrichPendingDeals().catch((error) => {
        console.error('[scheduler] 摘要补齐失败：', error);
      });
    }
    if (now >= nextKeywordAt) {
      nextKeywordAt = now + KEYWORD_EVERY_MS;
      void runKeywordTick();
    }
  } catch (error) {
    console.error('[scheduler] tick 失败：', error);
  }
}

/**
 * 服务启动即注册调度循环。
 * 全进程只持有一个 interval 句柄（15 秒一跳，已 unref，不阻止进程退出）：
 * 抓取每跳都检查各来源是否到期（每个来源再叠加 ±30 秒抖动，因此后台修改
 * 全局/单来源刷新间隔后无需重启），投递 60s、摘要 5min、订阅词 10min
 * 由同一次 tick 按到期时间触发。
 */
export function startScheduler(): void {
  // 先检查再置位：重复调用（热重载、多 worker）只注册一次；
  // 置位后若注册抛错必须回滚，否则会停在「标记已启动但没有任何调度」的假死状态。
  if (runtime.__dailyDealsSchedulerStarted || schedulerTimer !== null) return;
  runtime.__dailyDealsSchedulerStarted = true;

  try {
    const startedAt = Date.now();
    // 投递跟随首个 tick；摘要等满 5 分钟；订阅词沿用启动后 40 秒再跑。
    nextDeliveryAt = startedAt;
    nextEnrichAt = startedAt + ENRICH_EVERY_MS;
    nextKeywordAt = startedAt + KEYWORD_FIRST_DELAY_MS;

    const timer = setInterval(schedulerTick, SCHEDULER_TICK_MS);
    unrefTimer(timer);
    schedulerTimer = timer;

    // 详情正文补全（微博镜像与线报酷）：串行慢速执行，不阻塞抓取。
    startBodyBackfillWorker();

    const globalMinutes = getGlobalIntervalMinutes();
    const lastFetchedAt = getLastFetchedAt();
    console.log(
      `[scheduler] global=${globalMinutes}min tick=15s jitter=±30s last=${
        lastFetchedAt ?? 'never'
      }`,
    );
  } catch (error) {
    if (schedulerTimer !== null) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    runtime.__dailyDealsSchedulerStarted = false;
    throw error;
  }
}

/**
 * 停止调度并释放句柄（测试与优雅退出用）。
 *
 * 第 15 轮删除：全仓（含 `instrumentation.ts` 与全部测试）零调用点——
 * 调度进程随进程退出即可，句柄本身已 `unref`，不会拖住退出；
 * 注册失败时的回滚清理已由 `startScheduler` 的 catch 分支就地完成，
 * 这里再留一份「只给未来用的」释放路径，只会让下一位读者以为有优雅停机能力。
 * 真需要停机时请连同 `instrumentation.ts` 的注册一起改，不要只留半条路径。
 */
