/** 来源标识由数据库动态维护，不再限制为固定枚举。 */
export type SourceId = string;

export type SourceKind =
  | 'rss'
  | 'epic'
  | 'linuxdo'
  | 'xianbao'
  | 'sina_weibo'
  /** 没有可用订阅、由 AI 生成抽取规则后抓取的网页列表。 */
  | 'ai_html';

/** 来源代理偏好：跟随全局 / 强制走 Resin / 强制直连。 */
export type SourceProxy = 'inherit' | 'on' | 'off';

const VALID_SOURCE_PROXY: SourceProxy[] = ['inherit', 'on', 'off'];

/** 把数据库/接口里拿到的任意值归一化成三态，非法值按「跟随全局」处理。 */
export function normalizeSourceProxy(value: unknown): SourceProxy {
  return typeof value === 'string' &&
    VALID_SOURCE_PROXY.includes(value as SourceProxy)
    ? (value as SourceProxy)
    : 'inherit';
}

/** 来源三态：启用、停用（保留数据）、已移除（清空条目，可恢复）。 */
export type SourceState = 'active' | 'paused' | 'removed';

export interface DealItem {
  id: number;
  title: string;
  link: string;
  description: string;
  source: SourceId;
  sourceName: string;
  expiresAt: string | null;
  publishedAt: string | null;
  firstSeenAt: string;
  isNew: boolean;
  favorite: boolean;
  aiTitle: string | null;
  aiSummary: string | null;
  tags: string[];
}

export interface SourceStatus {
  id: SourceId;
  name: string;
  /** null 表示服务启动后尚未完成任何一轮抓取 */
  ok: boolean | null;
  count: number;
  error: string | null;
}

export interface DealsStats {
  activeCount: number;
  newCount: number;
}

export interface Announcement {
  enabled: boolean;
  text: string;
}

export interface SiteSettings {
  label: string;
  title: string;
  tagline: string;
}

export interface DealsMeta {
  fetchedAt: string | null;
  fetching: boolean;
  sources: SourceStatus[];
  stats: DealsStats;
  announcement: Announcement;
  site: SiteSettings;
  aiSearchEnabled: boolean;
  searchWindows: {
    ai: number;
    keyword: number;
  };
}

export interface DealsResponse extends DealsMeta {
  items: DealItem[];
}

export interface DealsListResponse extends DealsMeta {
  items: DealItem[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface AdminSource extends SourceStatus {
  order: number;
  state: SourceState;
  url: string;
  kind: SourceKind;
  refreshMinutes: number | null;
  fetchedAt: string | null;
  activeCount: number;
  builtin: boolean;
  proxy: SourceProxy;
}

export type RuntimeSettingType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'password'
  | 'select';

export interface RuntimeSettingView {
  key: string;
  label: string;
  group: string;
  description: string;
  type: RuntimeSettingType;
  value: string;
  configured: boolean;
  secret?: boolean;
  options?: { value: string; label: string }[];
  restartRequired?: boolean;
  min?: number;
  max?: number;
  /** 当前生效值的来源：后台保存 > .env > 代码默认值。 */
  source?: 'admin' | 'env' | 'default';
}

export interface SearchIndexStatus {
  available: boolean;
  indexed: number;
  deals: number;
  version: string | null;
  builtAt: string | null;
  rebuilding: boolean;
  processed: number;
  total: number;
  lastError: string | null;
}

export interface TagStatus {
  enabled: boolean;
  total: number;
  tagged: number;
  pending: number;
  running: boolean;
  processed: number;
  batchTotal: number;
  taggedThisRun: number;
  failedThisRun: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  promoteThreshold: number;
}

export interface TagCandidate {
  tag: string;
  count: number;
  status: 'pending' | 'promoted' | 'blocked' | 'merged';
  mergedInto: string | null;
}

export interface TagSuggestion {
  tag: string;
  count: number;
}

export type ChannelKind = 'wecom' | 'feishu' | 'dingtalk' | 'bark';

export interface AccountUser {
  id: number;
  email: string;
  createdAt: string;
}

export interface AiQuota {
  limit: number;
  used: number;
  date: string;
}

export interface UserSubscription {
  id: number;
  keyword: string;
  enabled: boolean;
  createdAt: string;
  /** 命中时额外参与匹配的关联词，不含关键词本身。 */
  expansions: string[];
  /** 关联词来源：内置词表、AI 拓展或暂无。 */
  expansionSource: 'builtin' | 'ai' | 'none';
}

/**
 * 用户自己的推送机器人配置（/account 里绑定，系统告警渠道不走这里）。
 *
 * 落库时 `webhook` / `key` 会加密（AES-256-GCM，密钥由 `ADMIN_SESSION_SECRET`
 * 经 HKDF 派生），回显时只给掩码，前端拿不到可用凭据。
 * 因此这里拿到的不是用户当初填的原文，不要指望用它反推凭据。
 */
export interface UserChannel {
  /** 自增主键。 */
  id: number;
  /** 渠道类型：企业微信 / 飞书 / 钉钉 / Bark，决定必填项与推送报文格式。 */
  kind: ChannelKind;
  /** 用户自定义的显示名，仅用于列表与推送记录区分，不要求唯一。 */
  name: string;
  /**
   * 推送地址（URL）：wecom / feishu / dingtalk 必填，bark 可留空改用 `key`。
   * 回显为掩码（保留 host 与末 4 位）；解密失败（`ADMIN_SESSION_SECRET` 轮换、
   * 密文损坏）时为空串。
   */
  webhook: string;
  /**
   * Bark 设备 key；其他三类渠道通常为空串。
   * 加密落库，回显恒为空串（服务端内部走 `ChannelSecretRow` 取解密值）。
   */
  key: string;
  /** 是否启用：停用后不参与订阅推送与汇总，配置仍保留。 */
  enabled: boolean;
  /**
   * 服务端是否具备可用凭据。由解密结果推导，不是库里独立存储的字段：
   * bark 看 `webhook || key` 任一非空，其余三类要求 `webhook` 非空。
   * 注意轮换 `ADMIN_SESSION_SECRET` 后旧密文解不开，这里会变为 `false`。
   */
  configured: boolean;
  /** 创建时间，`new Date().toISOString()` 写入的 ISO 8601 字符串。 */
  createdAt: string;
}

export interface DeliveryRecord {
  id: number;
  dealId: number;
  title: string;
  link: string;
  keyword: string;
  channelName: string;
  channelKind: ChannelKind;
  status: 'pending' | 'sent' | 'failed' | 'digested' | 'skipped';
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface AccountLimits {
  subscriptions: number;
  channelsPerKind: number;
  dailyPush: number;
}

export interface AccountData {
  user: AccountUser;
  aiQuota: AiQuota;
  limits: AccountLimits;
  subscriptions: UserSubscription[];
  channels: UserChannel[];
  deliveries: DeliveryRecord[];
}

export interface DigestItem {
  dealId: number;
  title: string;
  url: string;
}

export interface PublicDigestItem extends DigestItem {
  source: string;
  tags: string[];
  expired: boolean;
}

export interface PublicDigestTag {
  tag: string;
  count: number;
}

export interface PublicDigestGroup {
  tag: string;
  count: number;
  items: PublicDigestItem[];
}

export interface PublicDigest {
  date: string;
  title: string;
  stats: string[];
  tags: PublicDigestTag[];
  groups: PublicDigestGroup[];
}

export interface AdminUser {
  id: number;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
  inviteCode: string | null;
  aiQuotaUsed: number;
  subscriptionCount: number;
  channelCount: number;
}

export interface InviteCode {
  id: number;
  code: string;
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  disabled: boolean;
  createdAt: string;
}

export interface AdminUserDetail {
  user: AdminUser;
  aiQuotaLimit: number;
  subscriptions: UserSubscription[];
  channels: UserChannel[];
  deliveries: DeliveryRecord[];
}

export interface AiCallView {
  at: string;
  purpose: string;
  model: string;
  ok: boolean;
  ms: number;
  note?: string;
}

export interface AdminData {
  fetchedAt: string | null;
  announcement: Announcement;
  sources: AdminSource[];
  searchIndex: SearchIndexStatus;
  tags: TagStatus;
  tagCandidates: TagCandidate[];
  globalIntervalMinutes: number;
  runtimeSettings: RuntimeSettingView[];
  users: AdminUser[];
  aiUsage: AiCallView[];
}

export type AdminBaseData = Omit<
  AdminData,
  'globalIntervalMinutes' | 'runtimeSettings' | 'aiUsage'
>;

