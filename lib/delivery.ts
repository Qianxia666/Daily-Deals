import {
  countUserPushesToday,
  getDigestLastRun,
  getDealHeatForDay,
  getSiteDigestStats,
  insertDailyDigest,
  listDigestRecipients,
  listPendingDeliveries,
  listPendingDigests,
  listTodayDealsForDigest,
  listTodayFollowedDeals,
  markDeliveriesDigested,
  markDeliveriesSkipped,
  markDeliveriesSkippedByIds,
  skipDeliveriesForFailedAi,
  markDeliveryFailed,
  markDeliverySent,
  markDigestFailed,
  markDigestSent,
  matchDealToSubscriptions,
  pruneDailyDigests,
  pruneRuntimeRecords,
  setDigestLastRun,
  sortDealsByHeat,
  type PendingDelivery,
  type SiteDigestDeal,
} from './db';
import { sendNotification, type NotifyItem, type NotifyTarget } from './notify';
import { filterPushDuplicates } from './ai-dedupe';
import { ensurePublicDigest, refreshPublicDigest } from './digest';
import { resolveSiteUrl } from './site-origin';
import {
  getAccountLimits,
  getRuntimeEnvNumber,
  getRuntimeEnvRaw,
  getSiteUrl,
} from './runtime-settings';
import type { DigestItem } from './types';

const runtime = globalThis as typeof globalThis & {
  __dailyDealsDeliveryRunning?: boolean;
  __dailyDealsDigestRunning?: boolean;
  __dailyDealsSentButUnmarked?: Set<number>;
};

/** 消息已发出但“标记已发送”写库失败时，记录在此避免下一轮重复推送。 */
function sentButUnmarkedSet(): Set<number> {
  if (!runtime.__dailyDealsSentButUnmarked) {
    runtime.__dailyDealsSentButUnmarked = new Set<number>();
  }
  return runtime.__dailyDealsSentButUnmarked;
}

const DEFAULT_OVERFLOW_TIME = '20:30';
const DEFAULT_SITE_TIME = '21:00';
const DEFAULT_FOLLOW_TIME = '20:30';

function shanghaiNow(): { date: string; time: string } {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const iso = shifted.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function runtimeEnabled(key: string): boolean {
  const raw = getRuntimeEnvRaw(key);
  if (raw === null || raw.trim() === '') return true;
  return !['0', 'false', 'no', 'off', 'disabled'].includes(
    raw.trim().toLowerCase(),
  );
}

function runtimeTime(key: string, fallback: string): string {
  const raw = (getRuntimeEnvRaw(key) ?? '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : fallback;
}

function truncate(value: string, max: number): string {
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function dealUrl(dealId: number, fallback: string): string {
  // 站点地址必须过 http(s) 校验：后台填错（缺协议、非 http(s)）时宁可用来源链接，
  // 也不要把坏链/怪协议拼进推送消息。
  const siteUrl = resolveSiteUrl(getSiteUrl());
  return siteUrl ? `${siteUrl}/deal/${dealId}` : fallback;
}

function toDigestItem(
  dealId: number,
  title: string,
  fallbackUrl: string,
): DigestItem {
  return {
    dealId,
    title: truncate(title, 40),
    url: dealUrl(dealId, fallbackUrl),
  };
}

/**
 * 新优惠完成 AI 打标后调用：把命中的订阅展开成待投递记录。
 * 匹配是幂等的，重复调用不会重复入队。
 */
export function matchSubscriptionsForDeal(dealId: number): void {
  try {
    matchDealToSubscriptions(dealId, {
      expand: runtimeEnabled('SUBSCRIPTION_MATCH_EXPAND_ENABLED'),
      minScore: getRuntimeEnvNumber('SUBSCRIPTION_MATCH_MIN_SCORE', 2, 1, 8),
    });
  } catch (error) {
    console.warn(
      `[delivery] 订阅匹配失败（deal=${dealId}）：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** 处理待投递队列，受每人每日推送上限约束；超限部分交给合并摘要。 */
export async function deliverPending(): Promise<void> {
  if (runtime.__dailyDealsDeliveryRunning) return;

  const limits = getAccountLimits();
  // AI 转写已彻底失败的条目不再推送，先从队列里清掉，避免一直占位。
  const failedAi = skipDeliveriesForFailedAi();
  if (failedAi > 0) {
    console.log(`[delivery] AI 转写失败跳过 ${failedAi} 条待投递`);
  }
  // 满额用户的条目留在队列里会让其他用户永远排不上，这里直接排除。
  const pending = listPendingDeliveries(30, {
    skipSaturatedUsers: limits.dailyPush,
  });
  if (pending.length === 0) return;

  runtime.__dailyDealsDeliveryRunning = true;

  try {
    const sentByUser = new Map<number, number>();
    // 消息已发出但状态写库失败时，避免下一轮重复推送；此处仅重试标记。
    const sentButUnmarked = sentButUnmarkedSet();

    // 发之前先用 AI 复核一遍：同一活动换个来源命中同一订阅时，这里会拦下来。
    let skipIds = new Set<number>();
    try {
      const review = await filterPushDuplicates(pending);
      skipIds = review.skipIds;
      if (skipIds.size > 0) {
        markDeliveriesSkippedByIds(
          [...skipIds],
          'AI 判定与已推送内容重复，已跳过',
        );
        console.log(`[delivery] AI 复核跳过 ${skipIds.size} 条重复投递`);
      }
    } catch (error) {
      console.warn(
        `[delivery] 推送前复核失败，本轮按原逻辑推送：${
          error instanceof Error ? error.message : error
        }`,
      );
    }

    for (const item of pending) {
      if (skipIds.has(item.id)) continue;
      if (sentButUnmarked.has(item.id)) {
        try {
          markDeliverySent(item.id);
          sentButUnmarked.delete(item.id);
        } catch {
          // 继续留在集合里，下一轮再试。
        }
        continue;
      }

      const sent = sentByUser.get(item.userId) ?? countUserPushesToday(item.userId);
      if (sent >= limits.dailyPush) {
        // 超出今日限额的留在队列，20:30 合并推送；不会顺延到次日。
        sentByUser.set(item.userId, sent);
        continue;
      }

      try {
        // 通知栏第一行放优惠本身，关键词与标签收进最后一行元信息。
        const keyword = truncate(item.keyword, 12);
        const meta =
          item.tags.length > 0
            ? `关键词「${keyword}」· 标签 ${item.tags.slice(0, 2).join(' / ')}`
            : `关键词「${keyword}」`;
        await sendNotification(
          {
            kind: item.channelKind,
            webhook: item.webhook,
            secret: item.secret,
            key: item.channelKey,
          },
          {
            title: truncate(item.dealTitle, 20),
            lines: [truncate(item.aiSummary, 40), meta].filter(Boolean),
            link: dealUrl(item.dealId, item.dealLink),
            group: keyword,
          },
        );
        try {
          markDeliverySent(item.id);
        } catch (markError) {
          // 已成功发出，先记入集合，下一轮只重试标记，不再重复推送。
          sentButUnmarked.add(item.id);
          console.warn(
            `[delivery] 标记已发送失败 id=${item.id}：${
              markError instanceof Error ? markError.message : markError
            }`,
          );
        }
        sentByUser.set(item.userId, sent + 1);
      } catch (error) {
        markDeliveryFailed(
          item.id,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  } catch (error) {
    console.warn(
      `[delivery] 投递任务失败：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    runtime.__dailyDealsDeliveryRunning = false;
  }
}

interface OverflowGroup {
  userId: number;
  channelId: number;
  target: NotifyTarget;
  deals: Map<number, DigestItem>;
  keywords: Set<string>;
}

function groupOverflow(pending: PendingDelivery[]): OverflowGroup[] {
  const groups = new Map<string, OverflowGroup>();

  for (const item of pending) {
    const key = `${item.userId}:${item.channelId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        userId: item.userId,
        channelId: item.channelId,
        target: {
          kind: item.channelKind,
          webhook: item.webhook,
          secret: item.secret,
          key: item.channelKey,
        },
        deals: new Map(),
        keywords: new Set(),
      };
      groups.set(key, group);
    }
    group.keywords.add(item.keyword);
    if (!group.deals.has(item.dealId)) {
      group.deals.set(
        item.dealId,
        toDigestItem(item.dealId, item.dealTitle, item.dealLink),
      );
    }
  }

  return [...groups.values()];
}

/** 生成 20:30 的超限合并摘要。 */
export async function runOverflowDigest(date: string): Promise<void> {
  if (!runtimeEnabled('DIGEST_OVERFLOW_ENABLED')) return;

  ensurePublicDigest(date);

  // 单次 LIMIT 会把超过上限的条目留在队列里被静默丢弃，
  // 这里按 id 游标分批把整个待投递队列取完；安全上限防止异常数据导致死循环。
  const BATCH_SIZE = 500;
  const MAX_ITEMS = 50_000;
  const pending: PendingDelivery[] = [];
  let afterId: number | undefined;
  while (pending.length < MAX_ITEMS) {
    const batch = listPendingDeliveries(
      BATCH_SIZE,
      afterId === undefined ? {} : { afterId },
    );
    if (batch.length === 0) break;
    pending.push(...batch);
    afterId = batch[batch.length - 1].id;
    if (batch.length < BATCH_SIZE) break;
  }
  if (pending.length === 0) return;

  const limits = getAccountLimits();
  const sentByUser = new Map<number, number>();
  const heatForDay = getDealHeatForDay(date);

  for (const group of groupOverflow(pending)) {
    const sent =
      sentByUser.get(group.userId) ?? countUserPushesToday(group.userId);
    sentByUser.set(group.userId, sent);

    const unique = [...group.deals.values()];
    if (unique.length === 0) continue;
    // 今日剩余额度足够逐条推送时交给即时推送；否则合并成一条，
    // 避免 20:30 之后才达标的条目拖到次日被静默丢弃。
    if (unique.length <= limits.dailyPush - sent) continue;

    // 个人汇总同样按热度排：命中订阅人数多的在前，其次品类热度、入库时间。
    const items = sortDealsByHeat(
      unique,
      (item) => item.dealId,
      heatForDay,
    ).slice(0, 100);

    const keywords = [...group.keywords];
    const label =
      keywords.length === 1 ? `「${truncate(keywords[0], 12)}」` : '订阅';
    const lines =
      keywords.length > 1
        ? [`关键词：${keywords.slice(0, 3).map((word) => truncate(word, 12)).join(' · ')}`]
        : [];
    if (unique.length > items.length) {
      lines.push(`仅展示前 ${items.length} 条`);
    }

    insertDailyDigest({
      userId: group.userId,
      channelId: group.channelId,
      kind: 'overflow',
      date,
      title: `今日还有 ${unique.length} 条${label}相关优惠`,
      lines,
      items,
    });
  }
}

/** 按热度顺序挑选，只用品类配额避免全站汇总被单一品类占满。 */
function pickSiteDeals(
  deals: SiteDigestDeal[],
  limit: number,
  maxPerTag = 2,
): SiteDigestDeal[] {
  // deals 已按热度降序，这里只做品类配额：同一品类最多 maxPerTag 条，
  // 超出的先放一边，凑不满时再按热度补回来。顺序始终是热度递减。
  const used = new Map<string, number>();
  const picked: SiteDigestDeal[] = [];
  const overflow: SiteDigestDeal[] = [];

  for (const deal of deals) {
    if (picked.length >= limit) break;
    const tag = deal.tags[0] ?? '其他';
    const count = used.get(tag) ?? 0;
    if (count >= maxPerTag) {
      overflow.push(deal);
      continue;
    }
    picked.push(deal);
    used.set(tag, count + 1);
  }

  for (const deal of overflow) {
    if (picked.length >= limit) break;
    picked.push(deal);
  }
  return picked.slice(0, limit);
}

function formatMonthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)}月${Number(day)}日`;
}

/**
 * 生成个人关注汇总：今天 0 点到现在，命中该用户订阅的全部条目。
 * 摘要里存全量条目，推送消息只列前几条并给出网页链接（/d/{token}）。
 */
export async function runFollowDigest(date: string): Promise<void> {
  if (!runtimeEnabled('DIGEST_FOLLOW_ENABLED')) return;

  const followed = listTodayFollowedDeals();
  if (followed.size === 0) return;

  const heat = getDealHeatForDay(date);

  for (const recipient of listDigestRecipients()) {
    const deals = followed.get(recipient.userId);
    if (!deals || deals.length === 0) continue;

    const ranked = sortDealsByHeat(deals, (deal) => deal.dealId, heat);

    const items = ranked.map((deal) =>
      toDigestItem(deal.dealId, deal.title, deal.link),
    );

    insertDailyDigest({
      userId: recipient.userId,
      channelId: recipient.channelId,
      kind: 'follow',
      date,
      title: `今日关注汇总 · ${formatMonthDay(date)}`,
      lines: [`今天 0 点到现在命中你的订阅 ${items.length} 条`],
      items,
    });
  }
}

/** 生成 21:00 的全站优惠汇总。 */
export async function runSiteDigest(date: string): Promise<void> {
  if (!runtimeEnabled('DIGEST_SITE_ENABLED')) return;

  refreshPublicDigest(date);
  const stats = getSiteDigestStats();
  if (stats.newCount === 0) return;

  const limit = getRuntimeEnvNumber('DIGEST_SITE_MAX_ITEMS', 8, 1, 8);
  const maxPerTag = getRuntimeEnvNumber('DIGEST_SITE_MAX_PER_TAG', 2, 1, 8);
  // 先按当天热度排序（命中订阅人数 → 品类热度 → 入库时间），再做品类配额。
  const heat = getDealHeatForDay(date);
  const ranked = sortDealsByHeat(
    listTodayDealsForDigest(60),
    (deal) => deal.id,
    heat,
  );
  const deals = pickSiteDeals(ranked, limit, maxPerTag);
  if (deals.length === 0) return;

  const items = deals.map((deal) =>
    toDigestItem(deal.id, deal.title, deal.link),
  );
  const lines = [
    `今日新增 ${stats.newCount} 条，当前在架 ${stats.activeCount} 条`,
    stats.topTags.length > 0 ? `热门品类：${stats.topTags.join(' · ')}` : '',
  ].filter(Boolean);

  for (const recipient of listDigestRecipients()) {
    insertDailyDigest({
      userId: recipient.userId,
      channelId: recipient.channelId,
      kind: 'site',
      date,
      title: `今日全站优惠汇总 · ${formatMonthDay(date)}`,
      lines,
      items,
    });
  }
}

/** 发送已生成的摘要；每用户每渠道每天仅一条。 */
export async function deliverPendingDigests(): Promise<void> {
  if (runtime.__dailyDealsDigestRunning) return;

  const digests = listPendingDigests(10);
  if (digests.length === 0) return;

  runtime.__dailyDealsDigestRunning = true;

  try {
    // 同上：非法站点地址按「未配置」处理，链接回落到首条优惠本身。
    const siteUrl = resolveSiteUrl(getSiteUrl());
    for (const digest of digests) {
      // 个人关注汇总：摘要里存全量条目，消息里只列前几条，其余引导到网页看全部。
      const followInline = getRuntimeEnvNumber(
        'DIGEST_FOLLOW_MAX_ITEMS',
        5,
        1,
        20,
      );
      const shown =
        digest.kind === 'overflow'
          ? digest.items.slice(0, 6)
          : digest.kind === 'site'
            ? digest.items.slice(0, 8)
            : digest.items.slice(0, followInline);
      const remaining = digest.items.length - shown.length;
      const lines = [...digest.lines];
      if (remaining > 0) {
        lines.push(
          digest.kind === 'follow'
            ? `另有 ${remaining} 条，点开网页查看全部`
            : `另有 ${remaining} 条，点击查看全部`,
        );
      }

      const items: NotifyItem[] = shown.map((item) => ({
        title: item.title,
        url: item.url,
      }));
      // 个人关注汇总按 token 打开明细页（/d/{token}），全站汇总仍走 /digest/{date}。
      const link =
        digest.kind === 'follow'
          ? siteUrl
            ? `${siteUrl}/d/${digest.token}`
            : digest.items[0]?.url
          : siteUrl
            ? `${siteUrl}/digest/${digest.digestDate}`
            : digest.items[0]?.url;

      // 发送与「标记已发送」必须分开处理：发送成功后标记写库失败，
      // 不能落到下面的失败分支（那会把摘要改回待发送，下一轮重复推送同一份摘要）。
      let sendError: unknown = null;
      try {
        await sendNotification(
          {
            kind: digest.channelKind,
            webhook: digest.webhook,
            secret: digest.secret,
            key: digest.channelKey,
          },
          {
            title: digest.title,
            lines,
            link,
            items,
          },
        );
      } catch (error) {
        sendError = error;
      }

      if (sendError !== null) {
        const message =
          sendError instanceof Error ? sendError.message : String(sendError);
        markDigestFailed(digest.id, message);
        if (digest.attempts + 1 >= 3 && digest.kind === 'overflow') {
          markDeliveriesSkipped(
            digest.userId,
            digest.channelId,
            digest.items.map((item) => item.dealId),
          );
        }
        continue;
      }

      try {
        markDigestSent(digest.id);
      } catch (markError) {
        console.warn(
          `[digest] 标记已发送失败 id=${digest.id}：${
            markError instanceof Error ? markError.message : markError
          }`,
        );
        continue;
      }

      if (digest.kind === 'overflow') {
        try {
          markDeliveriesDigested(
            digest.userId,
            digest.channelId,
            digest.items.map((item) => item.dealId),
          );
        } catch (markError) {
          // 消息已发出，后续标记失败不能把摘要改回待发送，否则下一轮会重复推送。
          console.warn(
            `[digest] 标记已合并失败 id=${digest.id}：${
              markError instanceof Error ? markError.message : markError
            }`,
          );
        }
      }
    }
  } finally {
    runtime.__dailyDealsDigestRunning = false;
  }
}

/** 每分钟检查一次，到达配置时间后当天只执行一次。 */
export async function runScheduledDigests(): Promise<void> {
  const { date, time } = shanghaiNow();

  // 个人关注汇总先跑：它按今天的订阅命中记录生成，不依赖待投递队列的状态。
  if (
    time >= runtimeTime('DIGEST_FOLLOW_TIME', DEFAULT_FOLLOW_TIME) &&
    getDigestLastRun('follow') !== date
  ) {
    try {
      await runFollowDigest(date);
    } catch (error) {
      console.warn(
        `[digest] 个人关注汇总失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setDigestLastRun('follow', date);
    }
  }

  if (
    time >= runtimeTime('DIGEST_OVERFLOW_TIME', DEFAULT_OVERFLOW_TIME) &&
    getDigestLastRun('overflow') !== date
  ) {
    try {
      await runOverflowDigest(date);
    } catch (error) {
      console.warn(
        `[digest] 超限合并失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setDigestLastRun('overflow', date);
    }
  }

  if (
    time >= runtimeTime('DIGEST_SITE_TIME', DEFAULT_SITE_TIME) &&
    getDigestLastRun('site') !== date
  ) {
    try {
      await runSiteDigest(date);
    } catch (error) {
      console.warn(
        `[digest] 全站汇总失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setDigestLastRun('site', date);
      pruneDailyDigests(30);
      pruneRuntimeRecords();
    }
  }
}
