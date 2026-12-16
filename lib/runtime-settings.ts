import { listAiCalls } from './ai-usage';
import {
  getAdminData,
  getPromotedTags,
  getRuntimeEnvRaw,
  getSettingsByPrefix,
  setSetting,
} from './db';
import { DEFAULT_TAG_VOCABULARY, FIELDS } from './runtime-fields';
import { TAG_MAX_LENGTH, TAG_MIN_LENGTH, TAG_VOCABULARY_MAX } from './text-limits';
import type { RuntimeFieldDef } from './runtime-fields';
import type {
  AdminData,
  RuntimeSettingView,
  SiteSettings,
} from './types';

export { getRuntimeEnvRaw };
export { DEFAULT_TAG_VOCABULARY };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 取字段的生效值。
 * raw 可由调用方预先取好（批量读取场景），默认仍走单键读取，语义与 getRuntimeEnvRaw 一致。
 */
function effectiveValue(
  def: RuntimeFieldDef,
  raw: string | null = getRuntimeEnvRaw(def.key),
): string {
  if (def.type === 'select') {
    if (raw === null || raw.trim() === '') return def.defaultValue ?? '';
    return (def.options ?? []).some((option) => option.value === raw.trim())
      ? raw.trim()
      : (def.defaultValue ?? '');
  }

  if (raw === null) return def.defaultValue ?? '';
  return raw;
}

/** 读取运行时字符串配置：后台保存的值优先，其次 .env 中的非空值。 */
export function getRuntimeEnv(key: string, fallback = ''): string {
  const raw = getRuntimeEnvRaw(key);
  return raw === null ? fallback : raw;
}

/** 是否信任反向代理传来的 X-Forwarded-* 头；后台配置优先，其次 .env。 */
export function isTrustProxyEnabled(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    (getRuntimeEnv('TRUST_PROXY') ?? '').trim().toLowerCase(),
  );
}

/** 读取布尔型开关：0/false/no/off/disabled 均视为关闭，其余视为开启。 */
export function getRuntimeBool(key: string, fallback = true): boolean {
  const raw = getRuntimeEnvRaw(key);
  if (raw === null || raw.trim() === '') return fallback;
  return !['0', 'false', 'no', 'off', 'disabled'].includes(
    raw.trim().toLowerCase(),
  );
}

export function getRuntimeEnvNumber(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = getRuntimeEnvRaw(key);
  // 空串要单独判：Number('') === 0，会被误当成「管理员填了 0」再 clamp 到 min。
  if (raw === null || raw.trim() === '') return fallback;
  const value = Number(raw);
  // 不能用 value <= 0 判非法：min 为 0 的字段填 0 是合法值（0 = 不限制 / 不提议），
  // 用旧判据会把管理员的 0 静默改写成默认值。
  if (!Number.isFinite(value)) return fallback;
  return clamp(Math.round(value), min, max);
}

/**
 * 读取某个 AI 用途的超时；该用途未单独填写时回退到 LLM_TIMEOUT_MS。
 */
function getAiTimeoutMs(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (getRuntimeEnv(key).trim() === '') {
    return getRuntimeEnvNumber('LLM_TIMEOUT_MS', fallback, min, max);
  }
  return getRuntimeEnvNumber(key, fallback, min, max);
}

/** 批量富化（摘要/标题/标签/实体）超时。 */
export function getAiSummaryTimeoutMs(): number {
  return getAiTimeoutMs('AI_SUMMARY_TIMEOUT_MS', 120_000, 10_000, 300_000);
}

/** 存量补标任务超时。 */
export function getAiTagTimeoutMs(): number {
  return getAiTimeoutMs('AI_TAG_TIMEOUT_MS', 120_000, 10_000, 300_000);
}

/** AI 搜索精排超时。 */
export function getAiSearchRerankTimeoutMs(): number {
  return getAiTimeoutMs('AI_SEARCH_RERANK_TIMEOUT_MS', 20_000, 3_000, 120_000);
}

/** 零结果时的标签建议超时。 */
export function getAiSearchTagSuggestTimeoutMs(): number {
  return getAiTimeoutMs('AI_SEARCH_TAG_SUGGEST_TIMEOUT_MS', 8_000, 2_000, 30_000);
}

/** 订阅词 AI 拓展超时。 */
export function getAiKeywordExpandTimeoutMs(): number {
  return getAiTimeoutMs('AI_KEYWORD_EXPAND_TIMEOUT_MS', 60_000, 5_000, 300_000);
}

export interface ResinSettings {
  enabled: boolean;
  mode: 'auto' | 'always';
  host: string;
  port: number;
  platform: string;
  account: string;
  token: string;
}

/**
 * Resin 出站代理配置。
 * 优先级与其它运行时配置一致：后台保存的值 > .env 中的非空值 > 代码默认值。
 */
export function getResinSettings(): ResinSettings {
  const mode = getRuntimeEnv('RESIN_MODE', 'auto').trim();
  return {
    enabled: getRuntimeBool('RESIN_ENABLED', false),
    mode: mode === 'always' ? 'always' : 'auto',
    host: getRuntimeEnv('RESIN_HOST', '127.0.0.1').trim() || '127.0.0.1',
    port: getRuntimeEnvNumber('RESIN_PORT', 2260, 1, 65535),
    platform: getRuntimeEnv('RESIN_PLATFORM', 'Default').trim() || 'Default',
    account: getRuntimeEnv('RESIN_ACCOUNT', 'dailydeals').trim(),
    token: getRuntimeEnv('RESIN_TOKEN', '').trim(),
  };
}

export interface DedupeSettings {
  /** 入库前是否用 AI 判重。 */
  ingestEnabled: boolean;
  /** 入库判重每批条数。 */
  ingestBatchSize: number;
  /** 推送前是否用 AI 复核。 */
  pushEnabled: boolean;
  /** 推送复核每批条数。 */
  pushBatchSize: number;
  /** 判重专用模型；留空跟随全局 LLM_MODEL。 */
  model: string;
  /** 单批判重超时。 */
  timeoutMs: number;
}

/** AI 判重（入库 + 推送）相关配置。 */
export function getDedupeSettings(): DedupeSettings {
  return {
    ingestEnabled: getRuntimeBool('DEDUPE_AI_ENABLED', true),
    ingestBatchSize: getRuntimeEnvNumber('DEDUPE_AI_BATCH_SIZE', 100, 10, 500),
    pushEnabled: getRuntimeBool('DEDUPE_AI_PUSH_ENABLED', true),
    pushBatchSize: getRuntimeEnvNumber('DEDUPE_AI_PUSH_BATCH_SIZE', 50, 5, 200),
    model: getRuntimeEnv('DEDUPE_AI_MODEL', '').trim(),
    timeoutMs: getRuntimeEnvNumber(
      'DEDUPE_AI_TIMEOUT_MS',
      90_000,
      10_000,
      300_000,
    ),
  };
}

/** 全局刷新间隔（分钟）。 */
export function getGlobalIntervalMinutes(): number {
  return getRuntimeEnvNumber('FETCH_INTERVAL_MINUTES', 120, 5, 1440);
}

/** AI 搜索默认时间范围（天）。 */
export function getAiSearchDays(): number {
  return getRuntimeEnvNumber('AI_SEARCH_DAYS', 3, 1, 365);
}

/** 普通搜索默认时间范围（天）。 */
export function getKeywordSearchDays(): number {
  return getRuntimeEnvNumber('KEYWORD_SEARCH_DAYS', 30, 1, 365);
}

/** AI 搜索最多提交给模型的标题数。 */
export function getAiSearchMaxItems(): number {
  return getRuntimeEnvNumber('AI_SEARCH_MAX_ITEMS', 500, 50, 5000);
}

/** 超出提交上限时的粗筛策略。 */
export function getAiSearchCoarseStrategy(): 'balanced' | 'recent' {
  const raw = getRuntimeEnv('AI_SEARCH_COARSE_STRATEGY', 'balanced').trim();
  return raw === 'recent' ? 'recent' : 'balanced';
}

/** AI 搜索范围：所有在架，或按天数。 */
export function getAiSearchScope(): 'active' | 'days' {
  const raw = getRuntimeEnv('AI_SEARCH_SCOPE', 'active').trim();
  return raw === 'days' ? 'days' : 'active';
}

export function getAiSearchRecallLimit(): number {
  return getRuntimeEnvNumber('AI_SEARCH_RECALL_LIMIT', 60, 20, 200);
}

export function getAiSearchRerankLimit(): number {
  return getRuntimeEnvNumber('AI_SEARCH_RERANK_LIMIT', 20, 5, 30);
}

export function getAiSearchRerankEnabled(): boolean {
  return getRuntimeBool('AI_SEARCH_RERANK_ENABLED', true);
}

export function getAiSearchUseSummary(): boolean {
  return getRuntimeBool('AI_SEARCH_USE_SUMMARY', true);
}

/** 是否在生成摘要时顺带产出品类标签。 */
export function getAiTagsEnabled(): boolean {
  return getRuntimeBool('AI_TAGS_ENABLED', true);
}

export function getAiTagsProposeEnabled(): boolean {
  return getRuntimeBool('AI_TAGS_PROPOSE_ENABLED', true);
}

/** 每条优惠最多保留的核心标签数。 */
export function getAiTagsMax(): number {
  return getRuntimeEnvNumber('AI_TAGS_MAX', 5, 2, 6);
}

/** 允许 0，表示不提议新标签。 */
export function getAiTagsProposeMax(): number {
  const raw = getRuntimeEnvRaw('AI_TAGS_PROPOSE_MAX');
  if (raw === null || raw.trim() === '') return 4;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 4;
  return Math.min(Math.round(value), 6);
}

/**
 * AI_TAGS_PROMOTE_THRESHOLD / AI_TAGS_CANDIDATE_LIMIT 的读取点在 `lib/db.ts`
 * （`readRuntimeNumber`，走后台可改的 settings 表），这里原有的两个
 * `getAiTags*` 包装全仓零调用——留着就是同一键的第三份默认值/上下限，
 * 改默认值时必然漏改一处，故删除。
 */

export function getAiTagsBrandExtractEnabled(): boolean {
  return getRuntimeBool('AI_TAGS_BRAND_EXTRACT_ENABLED', true);
}

export function getSearchSuggestTags(): number {
  const raw = getRuntimeEnvRaw('SEARCH_SUGGEST_TAGS');
  if (raw === null || raw.trim() === '') return 6;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 6;
  return Math.min(Math.round(value), 12);
}

export function getAiSearchRewriteOnEmptyRerank(): boolean {
  return getRuntimeBool('SEARCH_REWRITE_ON_EMPTY_RERANK', true);
}

function parseVocabulary(source: string): string[] {
  return source
    .split(/[\n,，、;；]+/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length >= TAG_MIN_LENGTH && tag.length <= TAG_MAX_LENGTH);
}

/**
 * 后台保存的词表原文（不含转正标签）。
 * 保存词表时用它判断「用户填的词」是哪些，并把不在其中的转正标签清掉，
 * 保证后台词表填什么就是什么。
 */
export function getSavedTagVocabulary(): string[] {
  const raw = getRuntimeEnv('AI_TAG_VOCABULARY', '').trim();
  if (!raw) return [];
  return [...new Set(parseVocabulary(raw))];
}

/** 受控品类标签词表：支持换行、中英文逗号、顿号分隔。 */
export function getAiTagVocabulary(): string[] {
  const raw = getRuntimeEnv('AI_TAG_VOCABULARY', '').trim();
  const source = raw || DEFAULT_TAG_VOCABULARY.join('\n');
  const tags = parseVocabulary(source);

  return [...new Set([...tags, ...getPromotedTags()])].slice(0, TAG_VOCABULARY_MAX);
}

export function getAiSearchFtsEnabled(): boolean {
  return getRuntimeBool('AI_SEARCH_FTS_ENABLED', true);
}

export function getAiSearchSynonymEnabled(): boolean {
  return getRuntimeBool('AI_SEARCH_SYNONYM_ENABLED', true);
}

export function getAiSearchRewriteEnabled(): boolean {
  return getRuntimeBool('AI_SEARCH_REWRITE_ENABLED', true);
}

export function getAiSearchRewriteTimeoutMs(): number {
  return getRuntimeEnvNumber(
    'AI_SEARCH_REWRITE_TIMEOUT_MS',
    8000,
    2000,
    30000,
  );
}

export function getAiSearchRewritePerMinute(): number {
  return getRuntimeEnvNumber(
    'AI_SEARCH_REWRITE_PER_MINUTE',
    20,
    1,
    200,
  );
}

/**
 * AI_SEARCH_INDEX_MAX_CHARS 的唯一读取点是 `lib/db.ts` 的
 * `readSearchIndexMaxChars()`（先查 settings 表再回落环境变量，含 200–1000 夹取）；
 * AI_SEARCH_MODEL 在 `lib/llm.ts` 组装模型配置时直接读。
 * 这两个零调用的包装删除，避免同一键出现第三份默认值。
 */

/** 0 表示不限制，因此不能复用 getRuntimeEnvNumber。 */
export function getAiSearchMaxPerSource(): number {
  const raw = getRuntimeEnvRaw('AI_SEARCH_MAX_PER_SOURCE');
  if (raw === null || raw.trim() === '') return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.round(value), 50);
}

export function getKeywordSearchMaxResults(): number {
  return getRuntimeEnvNumber('KEYWORD_SEARCH_MAX_RESULTS', 100, 20, 500);
}

const DEFAULT_SITE: SiteSettings = {
  label: 'Daily Deals',
  title: '每日优惠情报',
  tagline: 'AI 精简 · 定时自动聚合 · 只收录真实来源',
};

/** 首页顶部展示文案，后台「站点显示」分组可修改。 */
export function getSiteSettings(): SiteSettings {
  return {
    label: getRuntimeEnv('SITE_LABEL', DEFAULT_SITE.label).trim(),
    title: getRuntimeEnv('SITE_TITLE', DEFAULT_SITE.title).trim(),
    tagline: getRuntimeEnv('SITE_TAGLINE', DEFAULT_SITE.tagline).trim(),
  };
}

/**
 * 站点公开地址，用于生成推送里的详情页链接；未配置时返回空串。
 * 站点地址归一的唯一实现：trim + 去掉全部尾部斜杠。digest / delivery /
 * feed.xml / canonical 全部走这里，其他模块不要另写一份 trim + 去尾斜杠。
 */
export function getSiteUrl(): string {
  const raw = getRuntimeEnv('SITE_URL', '').trim();
  return raw ? raw.replace(/\/+$/, '') : '';
}

/** 是否开放自助注册，默认开放。 */
export function getRegistrationOpen(): boolean {
  return getRuntimeBool('REGISTRATION_OPEN', true);
}

export function getRegistrationInviteCode(): string {
  return getRuntimeEnv('REGISTRATION_INVITE_CODE', '').trim();
}

/** 是否强制使用邀请码注册。 */
export function getRegistrationInviteRequired(): boolean {
  return getRuntimeBool('REGISTRATION_INVITE_REQUIRED', false);
}

/** AI 搜索每日次数；0 表示不限制。 */
export function getAiSearchDailyLimit(): number {
  const raw = getRuntimeEnvRaw('AI_SEARCH_DAILY_LIMIT');
  if (raw === null || raw.trim() === '') return 50;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 50;
  return Math.min(Math.round(value), 1000);
}

export interface AccountLimitsConfig {
  subscriptions: number;
  channelsPerKind: number;
  dailyPush: number;
}

export function getAccountLimits(): AccountLimitsConfig {
  return {
    subscriptions: getRuntimeEnvNumber('ACCOUNT_MAX_SUBSCRIPTIONS', 20, 1, 200),
    channelsPerKind: getRuntimeEnvNumber(
      'ACCOUNT_MAX_CHANNELS_PER_KIND',
      2,
      1,
      10,
    ),
    dailyPush: getRuntimeEnvNumber('ACCOUNT_DAILY_PUSH_LIMIT', 20, 1, 500),
  };
}

export type NotifyKind = 'wecom' | 'feishu' | 'dingtalk' | 'bark';

export interface NotifyConfig {
  enabled: boolean;
  webhook: string;
  secret: string;
  key: string;
}

/** 后台告警/测试使用的渠道配置；飞书兼容旧告警配置。 */
export function getNotifyConfig(kind: NotifyKind): NotifyConfig {
  if (kind === 'wecom') {
    return {
      enabled: getRuntimeBool('NOTIFY_WECOM_ENABLED', true),
      webhook: getRuntimeEnv('NOTIFY_WECOM_WEBHOOK').trim(),
      secret: '',
      key: '',
    };
  }
  if (kind === 'feishu') {
    return {
      enabled: getRuntimeBool('NOTIFY_FEISHU_ENABLED', true),
      webhook:
        getRuntimeEnv('NOTIFY_FEISHU_WEBHOOK').trim() ||
        getRuntimeEnv('FEISHU_WEBHOOK_URL').trim(),
      secret:
        getRuntimeEnv('NOTIFY_FEISHU_SECRET').trim() ||
        getRuntimeEnv('FEISHU_WEBHOOK_SECRET').trim(),
      key: '',
    };
  }
  if (kind === 'dingtalk') {
    return {
      enabled: getRuntimeBool('NOTIFY_DINGTALK_ENABLED', true),
      webhook: getRuntimeEnv('NOTIFY_DINGTALK_WEBHOOK').trim(),
      secret: getRuntimeEnv('NOTIFY_DINGTALK_SECRET').trim(),
      key: '',
    };
  }
  return {
    enabled: getRuntimeBool('NOTIFY_BARK_ENABLED', true),
    webhook: '',
    secret: '',
    key: getRuntimeEnv('NOTIFY_BARK_KEY').trim(),
  };
}

/** 后台展示用的运行时配置列表；密钥类字段不回传明文。 */
export function getRuntimeAdminFields(): RuntimeSettingView[] {
  // N8：env:* 一次批量取回。原来每个字段要 3 次同步 SQLite
  //（getRuntimeEnvRaw → getSetting(env:) → effectiveValue → 又一次 getRuntimeEnvRaw），
  // 119 个可见字段 ≈ 350 次 prepare/渲染。
  const storedEnv = getSettingsByPrefix('env:');

  // 等价 getRuntimeEnvRaw：DB 值优先，DB 未命中再回落 process.env。
  // 批量 Map 只覆盖 DB 侧，所以这里必须保留 process.env 回落才能保证语义不变。
  const resolveRaw = (key: string): string | null => {
    const stored = storedEnv.get(`env:${key}`);
    if (stored !== undefined && stored.trim() !== '') {
      return stored;
    }
    const env = process.env[key];
    if (env !== undefined && env.trim() !== '') return env;
    return null;
  };

  return FIELDS.filter((def) => !def.hidden).map((def) => {
    const raw = resolveRaw(def.key);
    const configured = raw !== null && raw.trim() !== '';

    // 口径统一：source 与 configured 都走上面的 resolver，不再直读 process.env。
    const stored = storedEnv.get(`env:${def.key}`) ?? null;
    const source: RuntimeSettingView['source'] =
      stored !== null && stored.trim() !== ''
        ? 'admin'
        : raw !== null
          ? 'env'
          : 'default';

    return {
      key: def.key,
      label: def.label,
      group: def.group,
      description: def.description,
      type: def.type,
      value: def.secret
        ? ''
        : def.key === 'AI_TAG_VOCABULARY'
          ? getAiTagVocabulary().join('\n')
          : effectiveValue(def, raw),
      configured,
      secret: def.secret,
      options: def.options,
      restartRequired: def.restartRequired,
      min: def.min,
      max: def.max,
      source,
    };
  });
}

/** 保存后台提交的运行时配置；密钥字段留空时保持原值。 */
export function saveRuntimeSettings(
  values: Record<string, unknown>,
): string | null {
  const writes: [string, string][] = [];

  for (const def of FIELDS) {
    if (!(def.key in values)) continue;

    const raw = values[def.key];
    // 兼容接口直接传数字的情况，避免被当成空值而清掉后台配置。
    const value =
      typeof raw === 'string'
        ? raw.trim()
        : typeof raw === 'number' && Number.isFinite(raw)
          ? String(raw)
          : null;
    if (value === null) continue;

    if (def.secret && value === '') continue;

    if (def.key === 'ADMIN_PASSWORD' && value.length < 4) {
      return '管理后台密码至少 4 位';
    }

    if (
      def.type === 'select' &&
      value !== '' &&
      !(def.options ?? []).some((option) => option.value === value)
    ) {
      return `${def.label}的取值不合法`;
    }

    if (def.type === 'number' && value !== '') {
      const parsed = Number(value);
      const min = def.min ?? 1;
      const max = def.max;
      if (!Number.isFinite(parsed) || parsed < min) {
        return `${def.label}不能小于 ${min}`;
      }
      // N7：上界也要显式拒绝。此前只校验下界，超上界的值会被下面的 clamp 静默截断成
      // max 后返回成功，管理员看到的是「保存成功 + 一个自己没填过的数字」。
      if (max !== undefined && parsed > max) {
        return `${def.label}不能大于 ${max}`;
      }
    }

    if (
      (def.key === 'SITE_URL' ||
        def.key === 'LLM_BASE_URL' ||
        def.key === 'LLM_FALLBACK_BASE_URL' ||
        def.key === 'OUTBOUND_PROXY' ||
        def.key === 'HTTPS_PROXY' ||
        def.key === 'HTTP_PROXY' ||
        def.key === 'FEISHU_WEBHOOK_URL' ||
        def.key === 'NOTIFY_WECOM_WEBHOOK' ||
        def.key === 'NOTIFY_FEISHU_WEBHOOK' ||
        def.key === 'NOTIFY_DINGTALK_WEBHOOK') &&
      value !== ''
    ) {
      try {
        const url = new URL(value);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          return `${def.label}必须是 http/https 地址`;
        }
      } catch {
        return `${def.label}格式不正确`;
      }
    }

    if (
      (def.key === 'DIGEST_OVERFLOW_TIME' ||
        def.key === 'DIGEST_SITE_TIME' ||
        def.key === 'DIGEST_FOLLOW_TIME') &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ) {
      return `${def.label}格式应为 HH:mm`;
    }

    let normalized = value;
    // 数值归一化按「上下界是否都为整数」分域处理：
    // 整数域（如 AI_TAGS_MAX 2–6）保留既有 Math.round 取整行为；
    // 小数域（如 NEAR_DUP_SIMILARITY 0.7–0.99、NEAR_DUP_PRICE_TOLERANCE 0–0.5）
    // 保留入参原值，不能取整——否则 0.86 会被 Math.round 抬到 1，再被 clamp 压回
    // max=0.99，管理员保存后拿到自己没填过的数字（N9，已在本次修复）。
    // clamp 两个域都保留，作为校验通过之后的最后一道防御。
    if (def.type === 'number' && value !== '') {
      const parsed = Number(value);
      const lower = def.min ?? 1;
      const upper = def.max ?? Number.MAX_SAFE_INTEGER;
      const integerDomain =
        Number.isInteger(lower) && Number.isInteger(upper);
      normalized = String(
        clamp(integerDomain ? Math.round(parsed) : parsed, lower, upper),
      );
    }

    writes.push([def.key, normalized]);
  }

  // 全部校验通过后再落库，避免部分字段已保存、后面字段报错。
  for (const [key, value] of writes) {
    setSetting(`env:${key}`, value);
  }

  return null;
}

/** 组装管理后台接口所需的完整数据。 */
export function getAdminPayload(): AdminData {
  return {
    ...getAdminData(),
    globalIntervalMinutes: getGlobalIntervalMinutes(),
    runtimeSettings: getRuntimeAdminFields(),
    aiUsage: listAiCalls(12),
  };
}
