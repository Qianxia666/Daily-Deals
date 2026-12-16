import Database from 'better-sqlite3';
import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { maskWebhook, openSecret, sealSecret } from './channel-secret';
import { BUILTIN_SOURCES } from './sources';
import {
  PROMOTED_TAGS_MAX,
  TAG_MAX_LENGTH,
  TAG_MIN_LENGTH,
  TAG_VOCABULARY_MAX,
} from './text-limits';
import type { RawDeal } from './fetchers/types';
import { normalizeSourceProxy } from './types';
import type {
  AccountUser,
  AdminBaseData,
  AdminSource,
  AdminUser,
  AdminUserDetail,
  AiQuota,
  Announcement,
  ChannelKind,
  DealItem,
  DealsResponse,
  DeliveryRecord,
  DigestItem,
  InviteCode,
  PublicDigest,
  SearchIndexStatus,
  SourceKind,
  SourceProxy,
  SourceState,
  SourceStatus,
  TagCandidate,
  TagStatus,
  TagSuggestion,
  UserChannel,
  UserSubscription,
} from './types';
import {
  buildScopeWhere,
  deleteDealIndexesForExpired,
  deleteDealIndexesForRetention,
  deleteDealIndexesForSource,
  ensureSearchIndex,
  indexDealById,
  optimizeSearchIndex,
  readSearchIndexStatus,
  searchDealsByFts,
  searchDealsByTag,
  startSearchIndexRebuild,
  type SearchCandidate,
  type SearchScopeOptions,
} from './search-index';
import { getTagRunProgress } from './tag-progress';
import {
  canonicalLinkKey,
  extractPrice,
  jaccard,
  MIN_TITLE_KEY_LENGTH,
  normalizeDealTitle,
  titleBigrams,
} from './text';
import { expandKeyword, hasExpansion } from './keyword-expand';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  expires_at TEXT,
  published_at TEXT,
  is_new INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ai_title TEXT,
  ai_summary TEXT,
  ai_value TEXT,
  ai_action TEXT,
  ai_model TEXT,
  ai_at TEXT,
  ai_attempts INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]',
  proposed_tags TEXT NOT NULL DEFAULT '[]',
  entities TEXT NOT NULL DEFAULT '[]',
  ai_tags_at TEXT,
  body_fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_deals_source ON deals(source);
CREATE INDEX IF NOT EXISTS idx_deals_expires ON deals(expires_at);
CREATE INDEX IF NOT EXISTS idx_deals_published ON deals(published_at);

CREATE TABLE IF NOT EXISTS fetch_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fetched_at TEXT NOT NULL,
  statuses TEXT NOT NULL,
  new_count INTEGER NOT NULL DEFAULT 0,
  active_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS source_status (
  source TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_settings (
  source TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'rss',
  sort_order INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  builtin INTEGER NOT NULL DEFAULT 0,
  refresh_minutes INTEGER,
  state TEXT NOT NULL DEFAULT 'active',
  proxy TEXT NOT NULL DEFAULT 'inherit',
  config TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS removed_sources (
  id TEXT PRIMARY KEY,
  removed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tag_candidates (
  tag TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  merged_into TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  ai_quota_date TEXT,
  ai_quota_used INTEGER NOT NULL DEFAULT 0,
  invite_code TEXT
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invite_codes_created ON invite_codes(created_at);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  webhook TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL DEFAULT '',
  channel_key TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_channels_user ON channels(user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_user_keyword
  ON subscriptions(user_id, keyword COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  subscription_id INTEGER NOT NULL,
  channel_id INTEGER NOT NULL,
  deal_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE(subscription_id, channel_id, deal_id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_deliveries_status ON deliveries(status, id);
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id, id);

CREATE TABLE IF NOT EXISTS daily_digests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  channel_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  digest_date TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  lines TEXT NOT NULL DEFAULT '[]',
  items TEXT NOT NULL DEFAULT '[]',
  item_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE(user_id, channel_id, kind, digest_date),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_digests_status ON daily_digests(status, id);
CREATE INDEX IF NOT EXISTS idx_digests_date ON daily_digests(digest_date);

CREATE TABLE IF NOT EXISTS keyword_expansions (
  keyword TEXT PRIMARY KEY COLLATE NOCASE,
  kind TEXT NOT NULL DEFAULT 'other',
  expansions TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public_digests (
  digest_date TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  stats TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  groups TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

interface DealRow {
  id: number;
  link: string;
  title: string;
  description: string;
  source: string;
  expires_at: string | null;
  published_at: string | null;
  is_new: number;
  first_seen_at: string;
  last_seen_at: string;
  ai_title: string | null;
  ai_summary: string | null;
  ai_value: string | null;
  ai_action: string | null;
  ai_model: string | null;
  ai_at: string | null;
  ai_tags_at: string | null;
  tags: string | null;
  proposed_tags: string | null;
  entities: string | null;
  favorite: number;
}

/**
 * 公开列表查询只取渲染字段，避免 SELECT d.* 把大字段一起读出来，
 * 造成内存与序列化放大。
 */
const DEAL_SELECT_COLUMNS = `
  d.id, d.link, d.title, d.description, d.source, d.expires_at,
  d.published_at, d.is_new, d.first_seen_at, d.last_seen_at,
  d.ai_title, d.ai_summary, d.ai_value, d.ai_action,
  d.ai_model, d.ai_at, d.ai_tags_at, d.tags, d.proposed_tags, d.entities
`.trim();

/**
 * 「仍在架」条件：没有到期时间，或到期时间还没过。参数按顺序绑一个 now。
 * 所有列表、统计、快照查询都必须引用它，避免各处手写导致口径漂移。
 */
const DEAL_ACTIVE = '(d.expires_at IS NULL OR d.expires_at > ?)';
/** 「在保留期内」条件：首次发现时间不早于保留窗口起点。参数绑一个 cutoff。 */
const DEAL_IN_RETENTION = 'd.first_seen_at >= ?';
/** 「非重复」条件：去重后只剩主记录。 */
const DEAL_NOT_DUPLICATE = 'd.dup_of IS NULL';

interface ExistingDealRow {
  id: number;
  title: string;
  description: string;
  ai_title: string | null;
  ai_summary: string | null;
  ai_value: string | null;
  ai_action: string | null;
  ai_attempts: number;
  ai_model: string | null;
  ai_at: string | null;
  ai_tags_at: string | null;
  body_fetched_at: string | null;
  tags: string | null;
  proposed_tags: string | null;
  entities: string | null;
}

export interface AiPendingDeal {
  id: number;
  title: string;
  description: string;
  source: string;
}

export interface AiEnrichment {
  title: string;
  summary: string;
  tags: string[];
  proposedTags: string[];
  entities: string[];
}

export interface AiTagPendingDeal {
  id: number;
  title: string;
  description: string;
  summary: string;
  source: string;
}

interface StatusRow {
  source: string;
  ok: number;
  count: number;
  error: string | null;
  fetched_at: string;
}

interface SourceRow {
  id: string;
  name: string;
  url: string;
  kind: string;
  sort_order: number;
  hidden: number;
  enabled: number;
  builtin: number;
  refresh_minutes: number | null;
  state: string;
  proxy: string | null;
  config: string | null;
}

export interface StoredSource {
  id: string;
  name: string;
  url: string;
  kind: SourceKind;
  order: number;
  state: SourceState;
  refreshMinutes: number | null;
  builtin: boolean;
  /** 代理偏好：跟随全局 / 强制走 Resin / 强制直连。 */
  proxy: SourceProxy;
  /** AI 抓取等专用解析器需要的外部配置（JSON 字符串）。 */
  config: string | null;
}

export interface SourceStatusRecord {
  source: string;
  ok: boolean;
  count: number;
  error: string | null;
  fetchedAt: string;
}

interface SourceCountRow {
  source: string;
  count: number;
}

export interface SourceRunStatus {
  source: string;
  ok: boolean;
  count: number;
  error: string | null;
}

export interface SourceSettingsInput {
  id: string;
  state: SourceState;
  refreshMinutes: number | null;
  name?: string;
  url?: string;
  kind?: SourceKind;
  proxy?: SourceProxy;
}

export interface NewSourceInput {
  id: string;
  name: string;
  url: string;
  kind: SourceKind;
  refreshMinutes: number | null;
  state: SourceState;
  proxy?: SourceProxy;
  config?: string | null;
}

export type DealsSnapshot = Omit<
  DealsResponse,
  'fetching' | 'searchWindows' | 'site'
>;

const globalForDb = globalThis as typeof globalThis & {
  __dailyDealsDb?: Database.Database;
  __nearDupIndex?: NearDupIndex;
};

/** 相似判重用的内存索引（最近 7 天标题的二元组倒排）。 */
interface NearDupEntry {
  id: number;
  key: string;
  price: number | null;
  grams: Set<string>;
}

interface NearDupIndex {
  builtAt: number;
  entries: NearDupEntry[];
  index: Map<string, number[]>;
}

function readSearchIndexMaxChars(db: Database.Database): number {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'env:AI_SEARCH_INDEX_MAX_CHARS'")
    .get() as { value: string } | undefined;
  const raw = row?.value ?? process.env.AI_SEARCH_INDEX_MAX_CHARS ?? '';
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 400;
  return Math.min(Math.max(Math.round(value), 200), 1000);
}

function getDb(): Database.Database {
  if (globalForDb.__dailyDealsDb) return globalForDb.__dailyDealsDb;

  const databasePath =
    process.env.DATABASE_PATH?.trim() || path.join('data', 'app.db');
  const absolutePath = path.resolve(databasePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });

  const db = new Database(absolutePath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migrate(db);
  dedupeMigration(db);
  ensureSources(db);
  ensureSearchIndex(db, readSearchIndexMaxChars(db));

  globalForDb.__dailyDealsDb = db;
  return db;
}

/** 兼容旧数据库：为已有的 deals 表补充 AI 摘要字段。 */
function migrate(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(deals)').all() as {
    name: string;
  }[];
  const existing = new Set(columns.map((column) => column.name));

  const additions: [string, string][] = [
    ['ai_title', 'TEXT'],
    ['ai_summary', 'TEXT'],
    ['ai_value', 'TEXT'],
    ['ai_action', 'TEXT'],
    ['ai_model', 'TEXT'],
    ['ai_at', 'TEXT'],
    ['ai_attempts', 'INTEGER NOT NULL DEFAULT 0'],
    ['tags', "TEXT NOT NULL DEFAULT '[]'"],
    ['proposed_tags', "TEXT NOT NULL DEFAULT '[]'"],
    ['entities', "TEXT NOT NULL DEFAULT '[]'"],
    ['ai_tags_at', 'TEXT'],
    ['body_fetched_at', 'TEXT'],
    ['title_key', 'TEXT'],
    ['link_key', 'TEXT'],
    ['dup_of', 'INTEGER'],
  ];

  for (const [name, type] of additions) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE deals ADD COLUMN ${name} ${type}`);
    }
  }

  // 旧库的 category 字段已被标签体系取代，直接移除。
  if (existing.has('category')) {
    try {
      db.exec('ALTER TABLE deals DROP COLUMN category');
    } catch (error) {
      console.warn('[db] 移除 category 字段失败，已忽略', error);
    }
  }

  const userColumns = db.prepare('PRAGMA table_info(users)').all() as {
    name: string;
  }[];
  if (!userColumns.some((column) => column.name === 'invite_code')) {
    db.exec('ALTER TABLE users ADD COLUMN invite_code TEXT');
  }

  // 来源隐藏状态统一升级为三态：hidden=1 → paused，其余按 active。
  const sourceColumns = db.prepare('PRAGMA table_info(sources)').all() as {
    name: string;
  }[];
  if (!sourceColumns.some((column) => column.name === 'state')) {
    db.exec(
      "ALTER TABLE sources ADD COLUMN state TEXT NOT NULL DEFAULT 'active'",
    );
    db.exec(
      "UPDATE sources SET state = CASE WHEN hidden = 1 THEN 'paused' ELSE 'active' END",
    );
  }
  if (!sourceColumns.some((column) => column.name === 'proxy')) {
    db.exec(
      "ALTER TABLE sources ADD COLUMN proxy TEXT NOT NULL DEFAULT 'inherit'",
    );
  }
  if (!sourceColumns.some((column) => column.name === 'config')) {
    db.exec('ALTER TABLE sources ADD COLUMN config TEXT');
  }

  // 订阅向量功能已下线：清掉旧库里的向量表与 deals 上的向量列，避免占空间。
  db.exec('DROP TABLE IF EXISTS keyword_vectors');
  db.exec('DROP TABLE IF EXISTS vector_match_log');
  for (const column of ['vector', 'vector_model', 'vector_at']) {
    if (!existing.has(column)) continue;
    try {
      db.exec(`ALTER TABLE deals DROP COLUMN ${column}`);
    } catch (error) {
      console.warn(`[db] 移除 ${column} 字段失败，已忽略`, error);
    }
  }
}

/**
 * 判重键迁移：
 * 1) 补索引；
 * 2) 给历史条目回填 title_key / link_key；
 * 3) 把历史上已经重复的条目标记为 dup_of（不删行，避免老汇总链接失效），
 *    并把它们排队中的投递标成 skipped，避免重复推送。
 *
 * 全过程幂等，重复启动只会处理还没回填/还没标记的部分。
 */
function dedupeMigration(db: Database.Database): void {
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_deals_title_key ON deals(title_key)',
  );
  db.exec('CREATE INDEX IF NOT EXISTS idx_deals_link_key ON deals(link_key)');

  const pending = db
    .prepare(
      'SELECT id, title, link FROM deals WHERE title_key IS NULL OR link_key IS NULL',
    )
    .all() as { id: number; title: string; link: string }[];
  if (pending.length > 0) {
    const update = db.prepare(
      'UPDATE deals SET title_key = ?, link_key = ? WHERE id = ?',
    );
    const write = db.transaction((rows: typeof pending) => {
      for (const row of rows) {
        update.run(
          normalizeDealTitle(row.title),
          canonicalLinkKey(row.link),
          row.id,
        );
      }
    });
    write(pending);
    console.log(`[dedupe] 判重键回填 ${pending.length} 条`);
  }

  // 同一归一化标题、且长度足够的重复条目，保留最早入库的那条，其余标记 dup_of。
  const groups = db
    .prepare(
      `SELECT title_key, MIN(id) AS keep, COUNT(*) AS count
       FROM deals
       WHERE dup_of IS NULL
         AND title_key IS NOT NULL
         AND length(title_key) >= ?
       GROUP BY title_key
       HAVING count > 1`,
    )
    .all(MIN_TITLE_KEY_LENGTH) as {
    title_key: string;
    keep: number;
    count: number;
  }[];
  if (groups.length === 0) return;

  const mark = db.prepare(
    `UPDATE deals SET dup_of = ?
     WHERE title_key = ? AND dup_of IS NULL AND id <> ?`,
  );
  const skipPending = db.prepare(
    `UPDATE deliveries SET status = 'skipped', error = 'duplicate'
     WHERE deal_id IN (SELECT id FROM deals WHERE dup_of = ?) AND status = 'pending'`,
  );
  let marked = 0;
  const write = db.transaction((rows: typeof groups) => {
    for (const group of rows) {
      const changes = mark.run(group.keep, group.title_key, group.keep).changes;
      if (changes > 0) {
        marked += changes;
        skipPending.run(group.keep);
      }
    }
  });
  write(groups);
  if (marked > 0) {
    console.log(`[dedupe] 历史重复条目 ${marked} 条已折叠为同一条`);
  }
}

/**
 * 首次启动时写入内置来源；老版本 source_settings 中的顺序/隐藏状态会一并迁移。
 * 已存在的来源不会被覆盖，管理员在后台的修改得以保留。
 */
function ensureSources(db: Database.Database): void {
  const existingRows = db
    .prepare('SELECT id, sort_order FROM sources')
    .all() as { id: string; sort_order: number }[];
  const existing = new Set(existingRows.map((row) => row.id));
  const hasSources = existingRows.length > 0;

  const legacyRows = db
    .prepare('SELECT source, sort_order, hidden FROM source_settings')
    .all() as { source: string; sort_order: number; hidden: number }[];
  const legacy = new Map(legacyRows.map((row) => [row.source, row]));

  // 旧版删除内置来源时只写了墓碑；这里把墓碑对应的内置来源直接跳过，不再种回。
  const tombstones = new Set(
    (
      db.prepare('SELECT id FROM removed_sources').all() as { id: string }[]
    ).map((row) => row.id),
  );

  // 旧版删除是软删除（state='removed'）：现在删除即真删，启动时一次性清掉这些残留，
  // 内置来源补一条墓碑，避免下面重新种回。管理员要恢复时重新添加同名来源即可。
  const legacyRemoved = db
    .prepare("SELECT id, builtin FROM sources WHERE state = 'removed'")
    .all() as { id: string; builtin: number }[];
  const dropRemoved = db.transaction(() => {
    for (const row of legacyRemoved) {
      if (row.builtin === 1) {
        db.prepare(
          'INSERT OR REPLACE INTO removed_sources (id, removed_at) VALUES (?, ?)',
        ).run(row.id, new Date().toISOString());
        tombstones.add(row.id);
      }
      db.prepare('DELETE FROM sources WHERE id = ?').run(row.id);
      existing.delete(row.id);
    }
  });
  dropRemoved();

  let maxOrder = existingRows.reduce(
    (max, row) => Math.max(max, row.sort_order),
    -1,
  );

  const insert = db.prepare(`
    INSERT OR IGNORE INTO sources (
      id, name, url, kind, sort_order, hidden, enabled, builtin,
      refresh_minutes, state, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 0, 1, 1, NULL, ?, ?, ?)
  `);

  const now = new Date().toISOString();
  const seed = db.transaction(() => {
    for (const source of BUILTIN_SOURCES) {
      if (existing.has(source.id)) continue;
      // 已被管理员删除的内置来源：保持删除状态，不重新种回。
      if (tombstones.has(source.id)) continue;

      const old = legacy.get(source.id);
      let order: number;
      if (!hasSources && old) {
        order = old.sort_order;
      } else {
        maxOrder += 1;
        order = maxOrder;
      }
      maxOrder = Math.max(maxOrder, order);

      const state: SourceState = old?.hidden ? 'paused' : 'active';

      insert.run(
        source.id,
        source.name,
        source.url,
        source.kind,
        order,
        state,
        now,
        now,
      );
    }
  });

  seed();
}

/**
 * sources.kind 的运行时全集。表上没有 CHECK 约束，库里的值可能是任意字符串，
 * 类型不构成运行时保证；新增 SourceKind 时必须同步这里。`satisfies` 保证每一项
 * 都是合法成员，拼错会直接编译失败。
 */
const SOURCE_KIND_VALUES = [
  'rss',
  'epic',
  'linuxdo',
  'xianbao',
  'sina_weibo',
  'ai_html',
] as const satisfies readonly SourceKind[];

function isSourceKind(value: string): value is SourceKind {
  return SOURCE_KIND_VALUES.some((kind) => kind === value);
}

/** 未知 kind 收敛为 rss，与抓取层的默认分支（lib/fetchers/index.ts）保持一致。 */
function toSourceKind(value: string): SourceKind {
  return isSourceKind(value) ? value : 'rss';
}

/** state 只有三态；空值与未知值按建表默认值 active 处理。 */
function toSourceState(value: string): SourceState {
  return value === 'active' || value === 'paused' || value === 'removed'
    ? value
    : 'active';
}

function toStoredSource(row: SourceRow): StoredSource {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    kind: toSourceKind(row.kind),
    order: row.sort_order,
    state: toSourceState(row.state),
    refreshMinutes: row.refresh_minutes,
    builtin: row.builtin === 1,
    proxy: normalizeSourceProxy(row.proxy),
    config: row.config ?? null,
  };
}

/** 返回所有来源（包含停用与已移除，由调用方按 state 过滤）。 */
export function listSources(): StoredSource[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, url, kind, sort_order, hidden, enabled, builtin,
              refresh_minutes, state, proxy, config
       FROM sources WHERE enabled = 1
       ORDER BY sort_order ASC, id ASC`,
    )
    .all() as SourceRow[];
  return rows.map(toStoredSource);
}

export function getSource(id: string): StoredSource | null {
  const row = getDb()
    .prepare(
      `SELECT id, name, url, kind, sort_order, hidden, enabled, builtin,
              refresh_minutes, state, proxy, config
       FROM sources WHERE id = ?`,
    )
    .get(id) as SourceRow | undefined;
  return row ? toStoredSource(row) : null;
}

/** 新增自定义来源；id 已存在时返回 null。 */
export function createSource(input: NewSourceInput): StoredSource | null {
  const db = getDb();
  const existing = getSource(input.id);

  // 命中已移除的来源时直接恢复并覆盖配置，避免造出同名但解析器错误的假源。
  if (existing) {
    if (existing.state !== 'removed') return null;

    db.prepare(
      `UPDATE sources
       SET name = ?, url = ?, kind = ?, state = ?, refresh_minutes = ?,
           proxy = COALESCE(?, proxy), config = COALESCE(?, config), updated_at = ?
       WHERE id = ?`,
    ).run(
      input.name,
      input.url,
      // 恢复已移除的来源时沿用原解析器，避免把线报酷等专用源误改成 RSS。
      existing.kind,
      'active',
      input.refreshMinutes,
      input.proxy ?? null,
      input.config ?? null,
      new Date().toISOString(),
      input.id,
    );
    return getSource(input.id);
  }

  const maxOrder = db
    .prepare('SELECT MAX(sort_order) AS value FROM sources')
    .get() as { value: number | null };
  const order = (maxOrder.value ?? -1) + 1;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO sources (
       id, name, url, kind, sort_order, hidden, enabled, builtin,
       refresh_minutes, state, proxy, config, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 0, 1, 0, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.name,
    input.url,
    input.kind,
    order,
    input.refreshMinutes,
    input.state,
    normalizeSourceProxy(input.proxy),
    input.config ?? null,
    now,
    now,
  );
  // 重新添加同标识来源时，清除此前的内置来源移除标记。
  db.prepare('DELETE FROM removed_sources WHERE id = ?').run(input.id);

  return getSource(input.id);
}

/**
 * 删除来源：真删除。
 * 连同已入库条目、投递/匹配记录、抓取状态一起清掉，后台列表里立即消失。
 * 内置来源额外写一条墓碑，避免下次启动被 ensureSources 重新种回。
 */
export function deleteSource(id: string): boolean {
  const db = getDb();
  const source = getSource(id);
  if (!source) return false;

  const remove = db.transaction(() => {
    deleteDealIndexesForSource(db, id);
    // 先清掉引用这些条目的投递与匹配记录，避免留下孤儿行。
    db.prepare(
      'DELETE FROM deliveries WHERE deal_id IN (SELECT id FROM deals WHERE source = ?)',
    ).run(id);
    db.prepare('DELETE FROM deals WHERE source = ?').run(id);
    db.prepare('DELETE FROM source_status WHERE source = ?').run(id);
    db.prepare('DELETE FROM sources WHERE id = ?').run(id);
    if (source.builtin) {
      db.prepare(
        'INSERT OR REPLACE INTO removed_sources (id, removed_at) VALUES (?, ?)',
      ).run(id, new Date().toISOString());
    }
  });

  remove();
  return true;
}

/** 恢复已移除的来源；恢复后等待下一轮调度重新抓取。 */
export function restoreSource(id: string): boolean {
  const result = getDb()
    .prepare("UPDATE sources SET state = 'active', updated_at = ? WHERE id = ?")
    .run(new Date().toISOString(), id);
  return result.changes > 0;
}

/** 每轮开始时清空指定来源的新增标记；不传来源时清空全部。 */
export function resetNewFlags(sourceIds?: string[]): void {
  if (sourceIds && sourceIds.length === 0) return;

  if (!sourceIds) {
    getDb().prepare('UPDATE deals SET is_new = 0').run();
    return;
  }

  const placeholders = sourceIds.map(() => '?').join(', ');
  getDb()
    .prepare(`UPDATE deals SET is_new = 0 WHERE source IN (${placeholders})`)
    .run(...sourceIds);
}

/** 读取 0~1 之间的小数配置（相似度阈值一类），与整数版 readRuntimeNumber 区分。 */
function readRuntimeFloat(
  db: Database.Database,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(`env:${key}`) as { value: string } | undefined;
  const raw = row?.value ?? process.env[key] ?? '';
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.max(value, min), max);
}

function readRuntimeBoolean(
  db: Database.Database,
  key: string,
  fallback: boolean,
): boolean {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(`env:${key}`) as { value: string } | undefined;
  const raw = (row?.value ?? process.env[key] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return raw === 'true' || raw === '1' || raw === 'on';
}

const NEAR_DUP_TTL_MS = 10 * 60 * 1000;
/** 一个二元组被过多条目共用（如「优惠」）时不参与候选召回，避免退化成全表比较。 */
const NEAR_DUP_COMMON_GRAM = 400;

function buildNearDupIndex(db: Database.Database): NearDupIndex {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const rows = db
    .prepare(
      `SELECT id, title, title_key FROM deals
       WHERE dup_of IS NULL
         AND first_seen_at >= ?
         AND title_key <> ''
         AND length(title_key) >= ?
       ORDER BY id DESC
       LIMIT 8000`,
    )
    .all(since, MIN_TITLE_KEY_LENGTH) as {
    id: number;
    title: string;
    title_key: string;
  }[];

  const entries: NearDupEntry[] = [];
  const index = new Map<string, number[]>();
  for (const row of rows) {
    const grams = titleBigrams(row.title_key);
    const entry: NearDupEntry = {
      id: row.id,
      key: row.title_key,
      price: extractPrice(row.title),
      grams,
    };
    const position = entries.length;
    entries.push(entry);
    for (const gram of grams) {
      const bucket = index.get(gram);
      if (bucket) bucket.push(position);
      else index.set(gram, [position]);
    }
  }
  return { builtAt: Date.now(), entries, index };
}

function getNearDupIndex(db: Database.Database): NearDupIndex {
  const cached = globalForDb.__nearDupIndex;
  if (cached && Date.now() - cached.builtAt < NEAR_DUP_TTL_MS) return cached;
  const built = buildNearDupIndex(db);
  globalForDb.__nearDupIndex = built;
  return built;
}

function addNearDupEntry(id: number, key: string, price: number | null): void {
  const cached = globalForDb.__nearDupIndex;
  if (!cached) return;
  const grams = titleBigrams(key);
  const position = cached.entries.length;
  cached.entries.push({ id, key, price, grams });
  for (const gram of grams) {
    const bucket = cached.index.get(gram);
    if (bucket) bucket.push(position);
    else cached.index.set(gram, [position]);
  }
}

/**
 * 相似判重：归一化标题的二元组 Jaccard 相似度 + 价格指纹。
 * - 双方都能解析出价格：相似度 ≥ SIMILARITY 且价差 ≤ 容忍度才判重；
 * - 任一方没有价格（很多帖子只写「限时领取」）：要求更高的相似度才判重。
 * 全部本地计算，不花 AI token；阈值可在后台调整。
 */
export interface NearDupConfig {
  enabled: boolean;
  simWithPrice: number;
  simWithoutPrice: number;
  tolerance: number;
}

function readNearDupConfig(db: Database.Database): NearDupConfig {
  return {
    enabled: readRuntimeBoolean(db, 'NEAR_DUP_ENABLED', true),
    simWithPrice: readRuntimeFloat(db, 'NEAR_DUP_SIMILARITY', 0.86, 0.7, 0.99),
    simWithoutPrice: readRuntimeFloat(
      db,
      'NEAR_DUP_SIMILARITY_NO_PRICE',
      0.93,
      0.7,
      1,
    ),
    tolerance: readRuntimeFloat(db, 'NEAR_DUP_PRICE_TOLERANCE', 0.05, 0, 0.5),
  };
}

function findNearDuplicate(
  db: Database.Database,
  titleKey: string,
  price: number | null,
  config: NearDupConfig,
): number | null {
  if (!config.enabled) return null;
  if (titleKey.length < MIN_TITLE_KEY_LENGTH) return null;

  const simWithPrice = config.simWithPrice;
  const simWithoutPrice = config.simWithoutPrice;
  const tolerance = config.tolerance;

  const target = titleBigrams(titleKey);
  const index = getNearDupIndex(db);

  const shared = new Map<number, number>();
  for (const gram of target) {
    const bucket = index.index.get(gram);
    if (!bucket || bucket.length > NEAR_DUP_COMMON_GRAM) continue;
    for (const position of bucket) {
      shared.set(position, (shared.get(position) ?? 0) + 1);
    }
  }

  let bestId: number | null = null;
  let bestSim = 0;
  for (const [position, count] of shared) {
    if (count < 3) continue;
    const entry = index.entries[position];
    if (!entry) continue;
    const sim = jaccard(target, entry.grams);
    if (sim < simWithPrice) continue;

    let matched = false;
    if (price !== null && entry.price !== null) {
      const gap = Math.abs(price - entry.price) / Math.max(price, entry.price);
      matched = gap <= tolerance;
    } else {
      matched = sim >= simWithoutPrice;
    }
    if (matched && sim > bestSim) {
      bestSim = sim;
      bestId = entry.id;
    }
  }
  return bestId;
}

/**
 * upsertDeals 的中间态：行级归一化结果，把纯计算与数据库写入拆开。
 */
interface PreparedDealRow {
  deal: RawDeal;
  titleKey: string;
  linkKey: string;
}

/**
 * 第一层：逐行归一化，不接触数据库。
 * - titleKey：标题指纹，用于标题去重与相似判重；
 * - linkKey：链接指纹（去锚点/追踪参数），用于链接变体去重。
 * 这里刻意**不做**显式字段校验：缺 description 等非法输入仍由 SQLite 的
 * NOT NULL 约束在事务内抛错并整批回滚，保持既有行为（见 tests/deal-upsert.test.ts (d1)）。
 */
function prepareRows(deals: RawDeal[]): PreparedDealRow[] {
  return deals.map((deal) => ({
    deal,
    titleKey: normalizeDealTitle(deal.title),
    linkKey: canonicalLinkKey(deal.link),
  }));
}

/**
 * 第二层：单事务内按 prepared 顺序执行 update / touch / insert，返回新增插入条数。
 * 三层去重依次生效：
 * 1) 原文链接（按 link 查既有行，唯一索引）；
 * 2) 归一化链接 link_key 或归一化标题 title_key（完全相同）；
 * 3) 相似标题 + 价格指纹（near-dup），只刷新原条目的 last_seen_at。
 */
function writeBatch(prepared: PreparedDealRow[]): number {
  const db = getDb();
  const now = new Date().toISOString();
  const searchMaxChars = readSearchIndexMaxChars(db);

  const findExisting = db.prepare(
    `SELECT id, title, description, ai_title, ai_summary,
            ai_value, ai_action, ai_attempts, ai_model, ai_at, ai_tags_at,
            body_fetched_at, tags, proposed_tags, entities
     FROM deals WHERE link = ?`,
  );
  const updateExisting = db.prepare(`
    UPDATE deals
    SET title = ?,
        description = ?,
        expires_at = COALESCE(?, expires_at),
        published_at = COALESCE(?, published_at),
        last_seen_at = ?,
        ai_title = ?,
        ai_summary = ?,
        ai_model = ?,
        ai_at = ?,
        tags = ?,
        proposed_tags = ?,
        entities = ?,
        ai_tags_at = ?,
        ai_value = ?,
        ai_action = ?,
        ai_attempts = ?,
        title_key = ?
    WHERE link = ?
  `);
  const insertDeal = db.prepare(`
    INSERT INTO deals (
      link, title, description, source,
      expires_at, published_at, is_new, first_seen_at, last_seen_at,
      title_key, link_key
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(link) DO NOTHING
  `);

  // 归一化判重：链接去掉锚点/追踪参数后相同，或标题归一化后完全相同（≥10 字），
  // 都视为同一条优惠，只刷新 last_seen_at，不再插入新行。
  const findByLinkKey = db.prepare(
    'SELECT id FROM deals WHERE link_key = ? AND dup_of IS NULL ORDER BY id ASC LIMIT 1',
  );
  const findByTitleKey = db.prepare(
    `SELECT id FROM deals
     WHERE title_key = ? AND title_key <> '' AND dup_of IS NULL
       AND COALESCE(NULLIF(first_seen_at, ''), last_seen_at) >= ?
     ORDER BY id ASC LIMIT 1`,
  );
  const touchExisting = db.prepare(
    'UPDATE deals SET last_seen_at = ? WHERE id = ?',
  );
  const titleSince = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const nearDupConfig = readNearDupConfig(db);

  const write = db.transaction((items: PreparedDealRow[]) => {
    let inserted = 0;
    let nearDupes = 0;

    for (const item of items) {
      const { deal, titleKey, linkKey } = item;

      const existing = findExisting.get(deal.link) as
        | ExistingDealRow
        | undefined;

      if (existing) {
        // 正文已经补全的条目，列表页的摘要不再覆盖，避免把完整正文刷回摘要。
        if (existing.body_fetched_at && !deal.bodyComplete) {
          touchExisting.run(now, existing.id);
          continue;
        }

        const nextDescription = deal.description || existing.description;
        const contentChanged =
          deal.title !== existing.title ||
          nextDescription !== existing.description;

        updateExisting.run(
          deal.title,
          nextDescription,
          deal.expiresAt,
          deal.publishedAt,
          now,
          contentChanged ? null : existing.ai_title,
          contentChanged ? null : existing.ai_summary,
          contentChanged ? null : existing.ai_model,
          contentChanged ? null : existing.ai_at,
          contentChanged ? '[]' : existing.tags ?? '[]',
          contentChanged ? '[]' : existing.proposed_tags ?? '[]',
          contentChanged ? '[]' : existing.entities ?? '[]',
          contentChanged ? null : existing.ai_tags_at,
          contentChanged ? null : existing.ai_value,
          contentChanged ? null : existing.ai_action,
          contentChanged ? 0 : existing.ai_attempts,
          titleKey,
          deal.link,
        );
        indexDealById(db, existing.id, searchMaxChars);
        continue;
      }

      // 链接变体（#reply2、?utm_source=…）或同标题重复：只把原条目算作“再次出现”。
      const sameLink = findByLinkKey.get(linkKey) as { id: number } | undefined;
      const sameTitle =
        titleKey.length >= 10 && !sameLink
          ? (findByTitleKey.get(titleKey, titleSince) as
              | { id: number }
              | undefined)
          : undefined;
      const twin = sameLink ?? sameTitle;
      if (twin) {
        touchExisting.run(now, twin.id);
        continue;
      }

      // 相似判重：标题写法不同但指的是同一件商品（二元组相似度 + 价格指纹）。
      const price = extractPrice(deal.title);
      const nearId = findNearDuplicate(db, titleKey, price, nearDupConfig);
      if (nearId !== null) {
        touchExisting.run(now, nearId);
        nearDupes += 1;
        continue;
      }

      const result = insertDeal.run(
        deal.link,
        deal.title,
        deal.description,
        deal.source,
        deal.expiresAt,
        deal.publishedAt,
        now,
        now,
        titleKey,
        linkKey,
      );
      inserted += result.changes;
      if (result.changes > 0) {
        const newId = Number(result.lastInsertRowid);
        indexDealById(db, newId, searchMaxChars);
        addNearDupEntry(newId, titleKey, price);
      }
    }

    if (nearDupes > 0) {
      // 位于批量写入事务内，属诊断信息：降为 debug，避免污染正常运行的 stdout。
      console.debug(
        `[dedupe] 相似判重：${nearDupes} 条标题不同但内容相同，已合并`,
      );
    }
    return inserted;
  });

  return write(prepared);
}

/**
 * 写入抓取结果：本函数只做编排 —— 归一化（prepareRows）+ 事务写入（writeBatch）。
 */
export function upsertDeals(deals: RawDeal[]): number {
  return writeBatch(prepareRows(deals));
}

/** 数据保留天数，默认 30 天，后台可调。 */
export function getDataRetentionDays(): number {
  const raw = getRuntimeEnvRaw('DATA_RETENTION_DAYS');
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 30;
  return Math.min(Math.max(Math.round(value), 1), 365);
}

/** 管理员是否开启 AI 搜索，默认开启。 */
export function getAiSearchEnabled(): boolean {
  const raw = getRuntimeEnvRaw('AI_SEARCH_ENABLED');
  if (raw === null || raw.trim() === '') return true;
  return !['0', 'false', 'no', 'off', 'disabled'].includes(
    raw.trim().toLowerCase(),
  );
}

export function searchDealsForQuery(
  match: string,
  options: SearchScopeOptions,
): SearchCandidate[] | null {
  return searchDealsByFts(getDb(), match, options);
}

export function getSearchIndexStatus(): SearchIndexStatus {
  return readSearchIndexStatus(getDb());
}

/**
 * 启动后台重建并立即返回当前进度，供后台轮询。
 *
 * 这里只保留「后台」这一条路径：同步全量重建 `rebuildSearchIndex` 曾以
 * `rebuildSearchIndexNow` / `warmSearchIndex` 两个导出名存在，但全仓零调用
 * （`ensureSearchIndex` 内部也走 `startSearchIndexRebuild`），部署时重建大库会把
 * 请求线程卡住数十秒。死导出连同 `lib/search-index.ts` 的同步实现一并删除，
 * 避免下次有人「顺手」把请求路径接到同步重建上。
 */
export function startSearchIndexRebuildNow(): SearchIndexStatus {
  const db = getDb();
  startSearchIndexRebuild(db, readSearchIndexMaxChars(db));
  return readSearchIndexStatus(db);
}

/** 清理已过期条目与超过保留天数的条目。 */
export function pruneDeals(): number {
  const now = new Date().toISOString();
  const cutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();

  const db = getDb();
  deleteDealIndexesForExpired(db, now);
  deleteDealIndexesForRetention(db, cutoff);

  const result = db
    .prepare(
      `DELETE FROM deals
       WHERE (expires_at IS NOT NULL AND expires_at <= ?)
          OR first_seen_at < ?`,
    )
    .run(now, cutoff);

  if (result.changes > 0) {
    // deals 删除后，投递记录里可能残留已不存在的 deal_id。
    db.prepare(
      'DELETE FROM deliveries WHERE deal_id NOT IN (SELECT id FROM deals)',
    ).run();
    optimizeSearchIndex(db);
  }

  return result.changes;
}

/** fetch_runs 默认保留的最近轮次数量：每轮抓取写 1 行，2000 行足够覆盖较长的排障回溯窗口。 */
const DEFAULT_KEEP_FETCH_RUNS = 2000;
/** fetch_runs 保留轮次的下限：防止调用方误传过小值，把排障所需的近期轮次一并删掉。 */
const MIN_KEEP_FETCH_RUNS = 100;

/**
 * 清理运行时产生的日志型数据，避免长期运行后无限增长。
 * - deliveries：已结束且超过保留天数的记录
 * - fetch_runs：仅保留最近若干轮
 */
export function pruneRuntimeRecords(options?: {
  finishedDays?: number;
  keepFetchRuns?: number;
}): void {
  const finishedDays = Math.min(Math.max(options?.finishedDays ?? 30, 1), 365);
  const keepFetchRuns = Math.min(
    Math.max(
      options?.keepFetchRuns ?? DEFAULT_KEEP_FETCH_RUNS,
      MIN_KEEP_FETCH_RUNS,
    ),
    100_000,
  );
  const finishedCutoff = new Date(
    Date.now() - finishedDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const db = getDb();
  const prune = db.transaction(() => {
    db.prepare(
      `DELETE FROM deliveries
       WHERE status IN ('sent', 'failed', 'skipped')
         AND COALESCE(sent_at, created_at) < ?`,
    ).run(finishedCutoff);
    // 子查询返回 NULL 时（不足 keepFetchRuns 条）不会删除任何行。
    db.prepare(
      `DELETE FROM fetch_runs
       WHERE id <= (
         SELECT id FROM fetch_runs ORDER BY id DESC LIMIT 1 OFFSET ?
       )`,
    ).run(keepFetchRuns);
  });

  prune();
}

/** 记录本轮各来源状态与统计信息。 */
export function saveFetchRun(
  statuses: SourceRunStatus[],
  fetchedAt: string,
): void {
  const db = getDb();

  const save = db.transaction(() => {
    const upsertStatus = db.prepare(`
      INSERT INTO source_status (source, ok, count, error, fetched_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source) DO UPDATE SET
        ok = excluded.ok,
        count = excluded.count,
        error = excluded.error,
        fetched_at = excluded.fetched_at
    `);

    for (const status of statuses) {
      upsertStatus.run(
        status.source,
        status.ok ? 1 : 0,
        status.count,
        status.error,
        fetchedAt,
      );
    }

    const active = db
      .prepare(
        // 与首页/统计口径一致：判重折叠掉的条目不进「在架数」。
        `SELECT COUNT(*) AS count FROM deals
         WHERE (expires_at IS NULL OR expires_at > ?)
           AND dup_of IS NULL`,
      )
      .get(fetchedAt) as { count: number };

    const fresh = db
      .prepare(
        `SELECT COUNT(*) AS count FROM deals
         WHERE is_new = 1 AND dup_of IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .get(fetchedAt) as { count: number };

    db.prepare(
      `INSERT INTO fetch_runs (fetched_at, statuses, new_count, active_count)
       VALUES (?, ?, ?, ?)`,
    ).run(
      fetchedAt,
      JSON.stringify(statuses),
      fresh.count,
      active.count,
    );
  });

  save();
}

export function getVisibleSourceIds(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT id FROM sources WHERE state = 'active' AND enabled = 1 ORDER BY sort_order ASC",
    )
    .all() as { id: string }[];
  return rows.map((row) => row.id);
}

/** 来源是否对外可见（启用且未停用/移除）；来源记录不存在时视为不可见。 */
export function isSourceVisible(sourceId: string): boolean {
  const row = getDb()
    .prepare('SELECT state, enabled FROM sources WHERE id = ?')
    .get(sourceId) as { state: string; enabled: number } | undefined;
  return Boolean(row && row.state === 'active' && row.enabled === 1);
}

export function getLastFetchedAt(): string | null {
  const row = getDb()
    .prepare('SELECT fetched_at FROM fetch_runs ORDER BY id DESC LIMIT 1')
    .get() as { fetched_at: string } | undefined;
  return row?.fetched_at ?? null;
}

/** 各来源最近一次抓取结果，供调度器判断是否到期。 */
export function listSourceStatus(): SourceStatusRecord[] {
  const rows = getDb()
    .prepare('SELECT source, ok, count, error, fetched_at FROM source_status')
    .all() as StatusRow[];

  return rows.map((row) => ({
    source: row.source,
    ok: row.ok === 1,
    count: row.count,
    error: row.error,
    fetchedAt: row.fetched_at,
  }));
}

/** 兼容 JSON 数组与逗号分隔两种历史写法。 */
export function parseStoredTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  if (typeof value !== 'string' || value.trim() === '') return [];

  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) return parseStoredTags(parsed);
  } catch {
    // 旧数据可能是逗号分隔，继续按分隔符解析。
  }

  return value
    .split(/[,，、\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function mapDealRow(
  row: DealRow,
  nameMap: Map<string, string>,
): DealItem {
  return {
    id: row.id,
    title: row.title,
    link: row.link,
    description: row.description,
    source: row.source,
    sourceName: nameMap.get(row.source) ?? row.source,
    expiresAt: row.expires_at,
    publishedAt: row.published_at,
    firstSeenAt: row.first_seen_at,
    isNew: row.is_new === 1,
    favorite: row.favorite === 1,
    aiTitle: row.ai_title,
    aiSummary: row.ai_summary,
    tags: parseStoredTags(row.tags),
  };
}

/** 首页快照最多返回的条目数，避免无界查询把全部历史读入内存。 */
const SNAPSHOT_ITEM_LIMIT = 2000;

/** 汇总页面所需的在架条目、可见来源与统计。 */
export function getDealsSnapshot(): DealsSnapshot {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();

  const lastRun = db
    .prepare('SELECT fetched_at FROM fetch_runs ORDER BY id DESC LIMIT 1')
    .get() as { fetched_at: string } | undefined;

  const statusRows = db
    .prepare(
      'SELECT source, ok, count, error, fetched_at FROM source_status',
    )
    .all() as StatusRow[];

  const countRows = db
    .prepare(
      `SELECT d.source AS source, COUNT(*) AS count FROM deals d
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
       GROUP BY d.source`,
    )
    .all(now, retentionCutoff) as SourceCountRow[];

  const stored = listSources();
  const nameMap = new Map(stored.map((source) => [source.id, source.name]));
  const visible = stored.filter((source) => source.state === 'active');
  const visibleIds = visible.map((source) => source.id);

  // 可见来源下推到 SQL：先 LIMIT 再在 JS 里过滤，会因停用来源占满名额而让首页凭空变空。
  const rows = visibleIds.length
    ? (db
        .prepare(
          `SELECT ${DEAL_SELECT_COLUMNS},
                  0 AS favorite
           FROM deals d
           WHERE ${DEAL_ACTIVE}
             AND ${DEAL_IN_RETENTION}
             AND ${DEAL_NOT_DUPLICATE}
             AND d.source IN (${visibleIds.map(() => '?').join(', ')})
           ORDER BY COALESCE(d.published_at, d.first_seen_at) DESC,
                    d.id DESC
           LIMIT ?`,
        )
        .all(
          now,
          retentionCutoff,
          ...visibleIds,
          SNAPSHOT_ITEM_LIMIT,
        ) as DealRow[])
    : [];

  const items: DealItem[] = rows.map((row) => mapDealRow(row, nameMap));

  const statusMap = new Map(statusRows.map((row) => [row.source, row]));
  const countMap = new Map(countRows.map((row) => [row.source, row.count]));

  const sources: SourceStatus[] = visible.map((source) => {
    const status = statusMap.get(source.id);
    return {
      id: source.id,
      name: source.name,
      ok: status ? status.ok === 1 : null,
      count: countMap.get(source.id) ?? 0,
      error: status?.error ?? null,
    };
  });

  const activeCount = visible.reduce(
    (sum, source) => sum + (countMap.get(source.id) ?? 0),
    0,
  );

  let newCount = 0;
  if (visible.length > 0) {
    const placeholders = visible.map(() => '?').join(', ');
    newCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM deals
           WHERE is_new = 1
             AND (expires_at IS NULL OR expires_at > ?)
             AND first_seen_at >= ?
             AND dup_of IS NULL
             AND source IN (${placeholders})`,
        )
        .get(now, retentionCutoff, ...visible.map((s) => s.id)) as {
        count: number;
      }
    ).count;
  }

  return {
    fetchedAt: lastRun?.fetched_at ?? null,
    sources,
    stats: {
      activeCount,
      newCount,
    },
    announcement: getAnnouncement(),
    aiSearchEnabled: getAiSearchEnabled(),
    items,
  };
}

export interface DealsListQuery {
  limit: number;
  cursor: string | null;
  sources: string[] | null;
  onlyNew: boolean;
  ids: number[] | null;
  preferTags?: string[] | null;
}

export interface DealsListResult {
  items: DealItem[];
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

interface DealCursor {
  time: string;
  id: number;
}

function encodeDealCursor(item: DealItem): string {
  return Buffer.from(
    JSON.stringify([item.publishedAt ?? item.firstSeenAt, item.id]),
  ).toString('base64url');
}

function decodeDealCursor(raw: string): DealCursor | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as unknown;
    if (!Array.isArray(parsed)) return null;

    // 兼容旧版 [isNew, time, id] 游标，只取后两段。
    const parts = parsed.length === 3 ? parsed.slice(1) : parsed;
    if (parts.length !== 2) return null;

    const [time, id] = parts;
    if (typeof time !== 'string' || typeof id !== 'number') return null;
    return { time, id };
  } catch {
    return null;
  }
}

/** 首页元信息，不加载条目本身。 */
export function getDealsMeta(): Omit<DealsSnapshot, 'items'> {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();

  const lastRun = db
    .prepare('SELECT fetched_at FROM fetch_runs ORDER BY id DESC LIMIT 1')
    .get() as { fetched_at: string } | undefined;

  const statusRows = db
    .prepare('SELECT source, ok, count, error, fetched_at FROM source_status')
    .all() as StatusRow[];

  const countRows = db
    .prepare(
      `SELECT d.source AS source, COUNT(*) AS count FROM deals d
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
       GROUP BY d.source`,
    )
    .all(now, retentionCutoff) as SourceCountRow[];

  const stored = listSources();
  const visible = stored.filter((source) => source.state === 'active');
  const statusMap = new Map(statusRows.map((row) => [row.source, row]));
  const countMap = new Map(countRows.map((row) => [row.source, row.count]));

  const sources: SourceStatus[] = visible.map((source) => {
    const status = statusMap.get(source.id);
    return {
      id: source.id,
      name: source.name,
      ok: status ? status.ok === 1 : null,
      count: countMap.get(source.id) ?? 0,
      error: status?.error ?? null,
    };
  });

  const activeCount = visible.reduce(
    (sum, source) => sum + (countMap.get(source.id) ?? 0),
    0,
  );

  let newCount = 0;
  if (visible.length > 0) {
    const placeholders = visible.map(() => '?').join(', ');
    newCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM deals
           WHERE is_new = 1
             AND (expires_at IS NULL OR expires_at > ?)
             AND first_seen_at >= ?
             AND dup_of IS NULL
             AND source IN (${placeholders})`,
        )
        .get(now, retentionCutoff, ...visible.map((s) => s.id)) as {
        count: number;
      }
    ).count;
  }

  return {
    fetchedAt: lastRun?.fetched_at ?? null,
    sources,
    stats: { activeCount, newCount },
    announcement: getAnnouncement(),
    aiSearchEnabled: getAiSearchEnabled(),
  };
}

export interface PopularTag {
  tag: string;
  count: number;
}

/** 统计在架优惠的标签频次，用于「猜你喜欢」的品类选择。 */
export function getPopularTags(limit = 500): PopularTag[] {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return [];

  return db
    .prepare(
      `SELECT json_each.value AS tag, COUNT(*) AS count
       FROM deals d,
            json_each(CASE WHEN json_valid(d.tags) THEN d.tags ELSE '[]' END)
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
         AND d.source IN (${visible.map(() => '?').join(', ')})
         AND length(json_each.value) BETWEEN 2 AND 12
       GROUP BY json_each.value
       ORDER BY count DESC, tag ASC
       LIMIT ?`,
    )
    .all(
      now,
      retentionCutoff,
      ...visible,
      Math.min(Math.max(limit, 1), 1000),
    ) as PopularTag[];
}

/** 站点地图用：在架且来源可见的优惠 id 与收录时间。 */
export function listSitemapDeals(limit = 20000): {
  id: number;
  lastModified: string;
}[] {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return [];

  return db
    .prepare(
      `SELECT d.id, d.first_seen_at AS lastModified
       FROM deals d
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
         AND d.source IN (${visible.map(() => '?').join(', ')})
       ORDER BY d.first_seen_at DESC
       LIMIT ?`,
    )
    .all(
      now,
      retentionCutoff,
      ...visible,
      Math.min(Math.max(limit, 1), 20000),
    ) as { id: number; lastModified: string }[];
}

export interface LatestDealEntry {
  id: number;
  title: string;
  summary: string;
  source: string;
  publishedAt: string | null;
}

/** RSS 订阅用：最新收录的在架优惠。 */
export function listLatestDeals(limit = 50): LatestDealEntry[] {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return [];

  return db
    .prepare(
      `SELECT d.id,
              COALESCE(NULLIF(d.ai_title, ''), d.title) AS title,
              COALESCE(NULLIF(d.ai_summary, ''), d.description) AS summary,
              d.source,
              COALESCE(d.published_at, d.first_seen_at) AS publishedAt
       FROM deals d
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
         AND d.source IN (${visible.map(() => '?').join(', ')})
       ORDER BY d.first_seen_at DESC, d.id DESC
       LIMIT ?`,
    )
    .all(
      now,
      retentionCutoff,
      ...visible,
      Math.min(Math.max(limit, 1), 200),
    ) as LatestDealEntry[];
}

export interface SitemapTagEntry {
  tag: string;
  count: number;
  lastModified: string;
}

/** sitemap 里最多列出的标签页数量：300 个足以覆盖主要标签，又能控制单个 sitemap 的体积。 */
const SITEMAP_TAG_LIMIT = 300;

/** 站点地图用：标签页及其最后更新时间（该标签下最新一条优惠的收录时间）。 */
export function listSitemapTags(
  minCount = 5,
  limit = SITEMAP_TAG_LIMIT,
): SitemapTagEntry[] {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return [];

  return db
    .prepare(
      `SELECT j.value AS tag,
              COUNT(*) AS count,
              MAX(d.first_seen_at) AS lastModified
       FROM deals d,
            json_each(CASE WHEN json_valid(d.tags) THEN d.tags ELSE '[]' END) j
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
         AND d.source IN (${visible.map(() => '?').join(', ')})
       GROUP BY j.value
       HAVING count >= ?
       ORDER BY count DESC, tag ASC
       LIMIT ?`,
    )
    .all(
      now,
      retentionCutoff,
      ...visible,
      Math.max(minCount, 1),
      Math.min(Math.max(limit, 1), 1000),
    ) as SitemapTagEntry[];
}

export interface TagLandingDeal {
  id: number;
  title: string;
  summary: string;
  source: string;
  publishedAt: string | null;
}

/** 标签落地页用：按标签精确召回在架优惠，供搜索引擎抓取。 */
export function listDealsByTag(
  tag: string,
  options: { limit?: number; offset?: number } = {},
): { items: TagLandingDeal[]; total: number } {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();
  const visible = listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return { items: [], total: 0 };

  const rawLimit = options.limit ?? 60;
  const rawOffset = options.offset ?? 0;
  // 分页参数来自 URL，需拒绝 Infinity/NaN，否则 SQLite 绑定会抛错导致 500。
  const limit = Math.min(
    Math.max(Number.isFinite(rawLimit) ? Math.round(rawLimit) : 60, 1),
    100,
  );
  // SQLite 的 OFFSET 超出 int64 时会抛 datatype mismatch（1e300 这类值仍通过 isFinite）。
  const offset = Number.isFinite(rawOffset)
    ? Math.min(Math.max(Math.round(rawOffset), 0), 10_000_000)
    : 0;
  const where = `FROM deals d
     WHERE json_valid(d.tags)
       AND EXISTS (SELECT 1 FROM json_each(d.tags) WHERE json_each.value = ?)
       AND ${DEAL_ACTIVE}
       AND ${DEAL_IN_RETENTION}
       AND ${DEAL_NOT_DUPLICATE}
       AND d.source IN (${visible.map(() => '?').join(', ')})`;
  const params = [tag, now, retentionCutoff, ...visible];

  const total = (
    db.prepare(`SELECT COUNT(*) AS count ${where}`).get(...params) as {
      count: number;
    }
  ).count;

  const items = db
    .prepare(
      `SELECT d.id,
              COALESCE(NULLIF(d.ai_title, ''), d.title) AS title,
              COALESCE(NULLIF(d.ai_summary, ''), d.description) AS summary,
              d.source,
              d.published_at AS publishedAt
       ${where}
       ORDER BY COALESCE(d.published_at, d.first_seen_at) DESC, d.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as TagLandingDeal[];

  return { items, total };
}

/**
 * 按游标分页读取首页条目。
 * 排序与旧版一致：新条目优先，其次发布时间倒序，最后 id 倒序。
 */
export function getDealsList(query: DealsListQuery): DealsListResult {
  const empty: DealsListResult = {
    items: [],
    total: 0,
    hasMore: false,
    nextCursor: null,
  };

  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();

  const stored = listSources();
  const nameMap = new Map(stored.map((source) => [source.id, source.name]));
  const visible = stored
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
  if (visible.length === 0) return empty;

  const allowed =
    query.sources && query.sources.length > 0
      ? query.sources.filter((id) => visible.includes(id))
      : visible;
  if (allowed.length === 0) return empty;

  const clauses = [
    DEAL_ACTIVE,
    DEAL_IN_RETENTION,
    DEAL_NOT_DUPLICATE,
    `d.source IN (${allowed.map(() => '?').join(', ')})`,
  ];
  const params: unknown[] = [now, retentionCutoff, ...allowed];

  if (query.onlyNew) clauses.push('d.is_new = 1');
  if (query.preferTags && query.preferTags.length > 0) {
    clauses.push(
      `EXISTS (
        SELECT 1 FROM json_each(
          CASE WHEN json_valid(d.tags) THEN d.tags ELSE '[]' END
        )
        WHERE json_each.value IN (${query.preferTags.map(() => '?').join(', ')})
      )`,
    );
    params.push(...query.preferTags);
  }

  const ids = query.ids ? query.ids.slice(0, 500) : null;
  if (ids) {
    if (ids.length === 0) return empty;
    clauses.push(`d.id IN (${ids.map(() => '?').join(', ')})`);
    params.push(...ids);
  }

  const where = clauses.join(' AND ');
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM deals d WHERE ${where}`)
      .get(...params) as { count: number }
  ).count;

  if (ids) {
    const rows = db
      .prepare(
        `SELECT ${DEAL_SELECT_COLUMNS}, 0 AS favorite
         FROM deals d
         WHERE ${where}
         ORDER BY COALESCE(d.published_at, d.first_seen_at) DESC,
                  d.id DESC
         LIMIT ?`,
      )
      .all(...params, ids.length) as DealRow[];

    return {
      items: rows.map((row) => mapDealRow(row, nameMap)),
      total: rows.length,
      hasMore: false,
      nextCursor: null,
    };
  }

  const limit = Math.min(Math.max(Math.round(query.limit), 1), 120);
  const cursor = query.cursor ? decodeDealCursor(query.cursor) : null;

  let cursorSql = '';
  const cursorParams: unknown[] = [];
  if (cursor) {
    cursorSql = `AND (
      COALESCE(d.published_at, d.first_seen_at) < ?
      OR (COALESCE(d.published_at, d.first_seen_at) = ? AND d.id < ?)
    )`;
    cursorParams.push(cursor.time, cursor.time, cursor.id);
  }

  const pageRows = db
    .prepare(
      `SELECT ${DEAL_SELECT_COLUMNS}, 0 AS favorite
       FROM deals d
       WHERE ${where} ${cursorSql}
       ORDER BY COALESCE(d.published_at, d.first_seen_at) DESC,
                d.id DESC
       LIMIT ?`,
    )
    .all(...params, ...cursorParams, limit + 1) as DealRow[];

  const hasMore = pageRows.length > limit;
  const rows = hasMore ? pageRows.slice(0, limit) : pageRows;
  const items = rows.map((row) => mapDealRow(row, nameMap));

  return {
    items,
    total,
    hasMore,
    nextCursor:
      hasMore && items.length > 0
        ? encodeDealCursor(items[items.length - 1])
        : null,
  };
}

interface SettingRow {
  value: string;
}

export function getSetting(key: string): string | null {
  const row = getDb()
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(key) as SettingRow | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .run(key, value, new Date().toISOString());
}

interface SettingEntry {
  key: string;
  value: string;
}

/**
 * 按前缀批量读取 settings：一次 prepare、一次前缀扫描，返回完整键名（含前缀）到值的 Map。
 * 只负责读取与转义，不含业务判断；调用方需要「DB 未命中再回落 process.env」时自行在本地补齐。
 */
export function getSettingsByPrefix(prefix: string): Map<string, string> {
  // LIKE 的通配符必须先转义，否则前缀里的 % / _ 会把无关的键一起吸进来。
  const escaped = prefix.replace(/[\\%_]/g, (char) => `\\${char}`);
  const rows = getDb()
    .prepare("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\'")
    .all(`${escaped}%`) as SettingEntry[];
  return new Map(rows.map((row) => [row.key, row.value]));
}

/**
 * 读取运行时配置：优先使用管理后台保存到 settings 的值，
 * 其次回退到 .env / 环境变量，最后返回 null 表示都未配置。
 * 网页配置始终优先，.env 作为首次部署或未在后台修改时的默认值。
 */
export function getRuntimeEnvRaw(key: string): string | null {
  const stored = getSetting(`env:${key}`);
  if (stored !== null && stored.trim() !== '') return stored;

  const env = process.env[key];
  if (env !== undefined && env.trim() !== '') return env;

  return null;
}

export function getAnnouncement(): Announcement {
  return {
    enabled: getSetting('announcement_enabled') === '1',
    text: getSetting('announcement_text') ?? '',
  };
}

export function saveAnnouncement(enabled: boolean, text: string): void {
  setSetting('announcement_enabled', enabled ? '1' : '0');
  setSetting('announcement_text', text.trim().slice(0, 500));
}

/** 按后台配置更新来源顺序、显示状态、地址与独立刷新频率。 */
export function saveSourceSettings(items: SourceSettingsInput[]): void {
  const db = getDb();
  const update = db.prepare(`
    UPDATE sources
    SET sort_order = ?,
        state = ?,
        refresh_minutes = ?,
        name = COALESCE(?, name),
        url = COALESCE(?, url),
        kind = COALESCE(?, kind),
        proxy = COALESCE(?, proxy),
        updated_at = ?
    WHERE id = ?
  `);
  const now = new Date().toISOString();

  const write = db.transaction(() => {
    items.forEach((item, index) => {
      update.run(
        index,
        item.state,
        item.refreshMinutes,
        item.name ?? null,
        item.url ?? null,
        item.kind ?? null,
        item.proxy ?? null,
        now,
        item.id,
      );
    });
  });

  write();
}

/** 管理后台所需的基础数据（来源状态与公告）。 */
export function getAdminData(): AdminBaseData {
  const db = getDb();
  const now = new Date().toISOString();
  const retentionCutoff = new Date(
    Date.now() - getDataRetentionDays() * 24 * 60 * 60 * 1000,
  ).toISOString();

  const lastRun = db
    .prepare('SELECT fetched_at FROM fetch_runs ORDER BY id DESC LIMIT 1')
    .get() as { fetched_at: string } | undefined;

  const statusRows = db
    .prepare(
      'SELECT source, ok, count, error, fetched_at FROM source_status',
    )
    .all() as StatusRow[];

  const countRows = db
    .prepare(
      `SELECT d.source AS source, COUNT(*) AS count FROM deals d
       WHERE ${DEAL_ACTIVE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
       GROUP BY d.source`,
    )
    .all(now, retentionCutoff) as SourceCountRow[];

  const statusMap = new Map(statusRows.map((row) => [row.source, row]));
  const countMap = new Map(countRows.map((row) => [row.source, row.count]));

  const sources: AdminSource[] = listSources().map((source) => {
    const status = statusMap.get(source.id);
    return {
      id: source.id,
      name: source.name,
      ok: status ? status.ok === 1 : null,
      count: status?.count ?? 0,
      error: status?.error ?? null,
      fetchedAt: status?.fetched_at ?? null,
      order: source.order,
      state: source.state,
      url: source.url,
      kind: source.kind,
      refreshMinutes: source.refreshMinutes,
      activeCount: countMap.get(source.id) ?? 0,
      builtin: source.builtin,
      proxy: source.proxy,
    };
  });

  return {
    fetchedAt: lastRun?.fetched_at ?? null,
    announcement: getAnnouncement(),
    sources,
    searchIndex: readSearchIndexStatus(db),
    tags: getTagStatus(),
    tagCandidates: getTagCandidates(500),
    users: listAdminUsers(),
  };
}

/** 标签开关、覆盖率与补全进度。 */
export function getTagStatus(): TagStatus {
  const coverage = getTagCoverage();
  const progress = getTagRunProgress();
  const raw = getRuntimeEnvRaw('AI_TAGS_ENABLED');

  return {
    enabled:
      raw === null ||
      raw.trim() === '' ||
      !['0', 'false', 'no', 'off', 'disabled'].includes(
        raw.trim().toLowerCase(),
      ),
    ...coverage,
    running: progress.running,
    processed: progress.processed,
    batchTotal: progress.batchTotal,
    taggedThisRun: progress.tagged,
    failedThisRun: progress.failed,
    startedAt: progress.startedAt,
    finishedAt: progress.finishedAt,
    lastError: progress.error,
    promoteThreshold: readRuntimeNumber(
      getDb(),
      'AI_TAGS_PROMOTE_THRESHOLD',
      3,
      2,
      20,
    ),
  };
}

export interface PendingBodyDeal {
  id: number;
  link: string;
  source: string;
  kind: string;
}

/**
 * 历史积压不再回补：只处理这个时间点之后入库的条目。
 * 需要重新放开历史补全时，把这个值往前改即可。
 */
const BACKFILL_SINCE = '2026-11-11T02:12:00.000Z';

/**
 * 待补全正文的条目：只取启用来源、尚未补全、未过期且入库时间在截止点之后的记录。
 */
export function listPendingBodyDeals(limit = 1): PendingBodyDeal[] {
  return getDb()
    .prepare(
      `SELECT d.id, d.link, d.source, s.kind
       FROM deals d
       JOIN sources s ON s.id = d.source
       WHERE s.kind IN ('sina_weibo', 'xianbao')
         AND s.state = 'active'
         AND s.enabled = 1
         AND d.body_fetched_at IS NULL
         AND ${DEAL_NOT_DUPLICATE}
         AND ${DEAL_IN_RETENTION}
         AND ${DEAL_ACTIVE}
       ORDER BY d.id DESC
       LIMIT ?`,
    )
    .all(
      BACKFILL_SINCE,
      new Date().toISOString(),
      limit,
    ) as PendingBodyDeal[];
}

/** 写入完整正文，并清空 AI 结果，让摘要按新正文重新生成。title 为空时保留原标题。 */
export function saveDealBody(
  id: number,
  title: string | null,
  description: string,
): void {
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE deals
     SET title = COALESCE(?, title),
         description = ?,
         title_key = COALESCE(?, title_key),
         body_fetched_at = ?,
         ai_title = NULL,
         ai_summary = NULL,
         ai_value = NULL,
         ai_action = NULL,
         ai_model = NULL,
         ai_at = NULL,
         ai_attempts = 0,
         ai_tags_at = NULL,
         tags = '[]',
         proposed_tags = '[]',
         entities = '[]',
         last_seen_at = ?
     WHERE id = ?`,
  ).run(
    title,
    description,
    title ? normalizeDealTitle(title) : null,
    now,
    now,
    id,
  );

  indexDealById(db, id, readSearchIndexMaxChars(db));
}

/** 详情抓取失败时标记为已尝试，保留摘要，避免反复重试。 */
export function markDealBodyFetched(id: number): void {
  getDb()
    .prepare('UPDATE deals SET body_fetched_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id);
}

/** 取出尚未生成 AI 摘要且未超过失败次数的在架条目。 */
export function listDealsForAi(
  limit: number,
  maxAttempts: number,
): AiPendingDeal[] {
  const now = new Date().toISOString();
  // 微博镜像先补正文再生成摘要；超过 24 小时仍未补到正文的，用摘要兜底，避免长期不展示。
  const bodyDeadline = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return getDb()
    .prepare(
      `SELECT id, title, description, source
       FROM deals
       WHERE ai_at IS NULL
         AND dup_of IS NULL
         AND ai_attempts < ?
         AND (expires_at IS NULL OR expires_at > ?)
         AND (
           body_fetched_at IS NOT NULL
           OR first_seen_at <= ?
           OR source NOT IN (SELECT id FROM sources WHERE kind = 'sina_weibo')
         )
       ORDER BY is_new DESC, COALESCE(published_at, first_seen_at) DESC, id DESC
       LIMIT ?`,
    )
    .all(maxAttempts, now, bodyDeadline, limit) as AiPendingDeal[];
}

/** 记录一次失败的摘要尝试，达到上限后不再重复消耗 AI 额度。 */
export function incrementAiAttempts(ids: number[]): void {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(', ');
  getDb()
    .prepare(
      `UPDATE deals
       SET ai_attempts = ai_attempts + 1
       WHERE id IN (${placeholders})`,
    )
    .run(...ids);
}

/** 保存 AI 摘要结果。 */
export function saveAiEnrichment(
  id: number,
  enrichment: AiEnrichment,
  model: string,
): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE deals
     SET ai_title = ?, ai_summary = ?,
         tags = ?, proposed_tags = ?, entities = ?, ai_tags_at = ?,
         ai_model = ?, ai_at = ?, ai_attempts = 0
     WHERE id = ?`,
  ).run(
    enrichment.title,
    enrichment.summary,
    JSON.stringify(
      enrichment.tags.slice(
        0,
        readRuntimeNumber(db, 'AI_TAGS_MAX', 5, 2, 6),
      ),
    ),
    JSON.stringify(enrichment.proposedTags),
    JSON.stringify(enrichment.entities),
    now,
    model,
    now,
    id,
  );
  recordCandidates(db, enrichment.proposedTags);
  indexDealById(db, id, readSearchIndexMaxChars(db));
}

/** 只更新标签与实体，用于存量数据补全。 */
export function saveDealTags(
  id: number,
  tags: string[],
  proposedTags: string[],
  entities: string[],
): void {
  const db = getDb();
  db.prepare(
    `UPDATE deals
     SET tags = ?, proposed_tags = ?, entities = ?, ai_tags_at = ?
     WHERE id = ?`,
  ).run(
    JSON.stringify(
      tags.slice(0, readRuntimeNumber(db, 'AI_TAGS_MAX', 5, 2, 6)),
    ),
    JSON.stringify(
      proposedTags.slice(0, readRuntimeNumber(db, 'AI_TAGS_PROPOSE_MAX', 4, 0, 6)),
    ),
    JSON.stringify(entities.slice(0, 6)),
    new Date().toISOString(),
    id,
  );
  recordCandidates(db, proposedTags);
  indexDealById(db, id, readSearchIndexMaxChars(db));
}

/** 已有摘要但尚未打过标签的在架条目。 */
export function listDealsMissingTags(
  limit: number,
  force = false,
): AiTagPendingDeal[] {
  const now = new Date().toISOString();
  return getDb()
    .prepare(
      `SELECT id, title, description, COALESCE(ai_summary, '') AS summary,
              source
       FROM deals
       WHERE ai_summary IS NOT NULL
         AND ai_summary <> ''
         AND dup_of IS NULL
         AND ${force ? '1 = 1' : 'ai_tags_at IS NULL'}
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY is_new DESC, COALESCE(published_at, first_seen_at) DESC, id DESC
       LIMIT ?`,
    )
    .all(now, limit) as AiTagPendingDeal[];
}

/** 单次「批量标记待重标」默认处理条数：300 条可在一次补标任务内跑完，又不长时间占用 AI 配额。 */
const RETAG_BATCH_LIMIT = 300;

/**
 * 词表变更后，把最近的一批条目标记为「待重新打标」。
 * 只清 ai_tags_at，不动已有标签：补标任务跑完前首页仍能按旧标签命中，
 * 跑完后新词表里新增的品类才会开始有内容。
 */
export function markRecentDealsForRetag(
  limit = RETAG_BATCH_LIMIT,
): number {
  const now = new Date().toISOString();
  const cap = Math.min(Math.max(Math.round(limit), 1), 5_000);
  return getDb()
    .prepare(
      `UPDATE deals SET ai_tags_at = NULL
       WHERE id IN (
         SELECT id FROM deals
         WHERE ai_summary IS NOT NULL AND ai_summary <> ''
           AND ai_tags_at IS NOT NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY COALESCE(published_at, first_seen_at) DESC, id DESC
         LIMIT ?
       )`,
    )
    .run(now, cap).changes;
}

/** 统计标签覆盖率，后台展示用。 */
export function getTagCoverage(): {
  total: number;
  tagged: number;
  pending: number;
} {
  const row = getDb()
    .prepare(
      // 与打标队列（AiTagPendingDeal / markRecentDealsForRetag）保持同一口径：
      // 判重折叠掉的条目不计入分母与待办数，否则后台永远差一截进度。
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN tags IS NOT NULL AND tags NOT IN ('', '[]') THEN 1 ELSE 0 END) AS tagged,
         SUM(CASE WHEN ai_summary IS NOT NULL AND ai_summary <> ''
                   AND ai_tags_at IS NULL THEN 1 ELSE 0 END) AS pending
       FROM deals
       WHERE dup_of IS NULL`,
    )
    .get() as { total: number; tagged: number | null; pending: number | null };

  return {
    total: row.total,
    tagged: row.tagged ?? 0,
    pending: row.pending ?? 0,
  };
}

/** 读取运行时数字配置，允许 0 以外的最小值兜底。 */
function readRuntimeNumber(
  db: Database.Database,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(`env:${key}`) as { value: string } | undefined;
  const raw = row?.value ?? process.env[key] ?? '';
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.max(Math.round(value), min), max);
}

/** 已被管理员转正的提议标签，会并入受控词表。 */
export function getPromotedTags(): string[] {
  return readPromotedTags(getDb());
}

function readPromotedTags(db: Database.Database): string[] {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'ai:promoted_tags'")
    .get() as { value: string } | undefined;
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => String(item).trim())
      .filter((item) => item.length >= TAG_MIN_LENGTH && item.length <= TAG_MAX_LENGTH)
      .slice(0, TAG_VOCABULARY_MAX);
  } catch {
    return [];
  }
}

/** 记录 AI 提出的候选标签，超出候选池上限时优先保留被多次使用的。 */
function recordCandidates(db: Database.Database, tags: string[]): void {
  const entries = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
  if (entries.length === 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO tag_candidates (tag, status, merged_into, created_at, updated_at)
     VALUES (?, 'pending', NULL, ?, ?)
     ON CONFLICT(tag) DO UPDATE SET updated_at = excluded.updated_at
     WHERE tag_candidates.status = 'pending'`,
  );
  for (const tag of entries) insert.run(tag, now, now);

  const limit = readRuntimeNumber(db, 'AI_TAGS_CANDIDATE_LIMIT', 500, 50, 5000);
  const pending = (
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM tag_candidates WHERE status = 'pending'",
      )
      .get() as { count: number }
  ).count;
  if (pending <= limit) return;

  // 先删掉只出现过一次的候选，再从最旧的开始截断到上限。
  db.prepare(
    `DELETE FROM tag_candidates
     WHERE status = 'pending'
       AND tag IN (
         SELECT c.tag
         FROM tag_candidates c
         LEFT JOIN (
           SELECT j.value AS tag, COUNT(*) AS count
           FROM deals d, json_each(
             CASE WHEN json_valid(d.proposed_tags) THEN d.proposed_tags ELSE '[]' END
           ) j
           -- 判重隐藏的条目不该放大候选标签频次，否则重复内容能把长尾词顶上转正阈值。
           WHERE d.dup_of IS NULL
           GROUP BY j.value
         ) t ON t.tag = c.tag
         WHERE c.status = 'pending' AND COALESCE(t.count, 0) < 2
       )`,
  ).run();

  // 超出上限时优先保留使用次数高的候选，同频次再按最近出现时间保留。
  db.prepare(
    `DELETE FROM tag_candidates
     WHERE status = 'pending'
       AND tag IN (
         SELECT c.tag
         FROM tag_candidates c
         LEFT JOIN (
           SELECT j.value AS tag, COUNT(*) AS count
           FROM deals d, json_each(
             CASE WHEN json_valid(d.proposed_tags) THEN d.proposed_tags ELSE '[]' END
           ) j
           -- 判重隐藏的条目不该放大候选标签频次，否则重复内容能把长尾词顶上转正阈值。
           WHERE d.dup_of IS NULL
           GROUP BY j.value
         ) t ON t.tag = c.tag
         WHERE c.status = 'pending'
         ORDER BY COALESCE(t.count, 0) DESC, c.updated_at DESC
         LIMIT -1 OFFSET ?
       )`,
  ).run(limit);
}

/** 0 有业务含义（全部显示），不能沿用 readRuntimeNumber 的正数限制。 */
function readCandidateMinCount(db: Database.Database): number {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('env:AI_TAGS_CANDIDATE_MIN_COUNT') as { value: string } | undefined;
  const raw = row?.value ?? process.env.AI_TAGS_CANDIDATE_MIN_COUNT ?? '';
  if (raw.trim() === '') return 2;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 2;
  return Math.min(Math.round(value), 20);
}

/** 候选池列表，按状态、是否达到转正阈值、使用次数排序。 */
export function getTagCandidates(limit = 100): TagCandidate[] {
  const db = getDb();
  const threshold = readRuntimeNumber(
    db,
    'AI_TAGS_PROMOTE_THRESHOLD',
    3,
    2,
    20,
  );
  const minCount = readCandidateMinCount(db);
  const rows = db
    .prepare(
      `SELECT c.tag, c.status, c.merged_into, COALESCE(t.count, 0) AS count
       FROM tag_candidates c
       LEFT JOIN (
         SELECT j.value AS tag, COUNT(*) AS count
         FROM deals d, json_each(
           CASE WHEN json_valid(d.proposed_tags) THEN d.proposed_tags ELSE '[]' END
         ) j
         WHERE d.dup_of IS NULL
         GROUP BY j.value
       ) t ON t.tag = c.tag
       WHERE c.status <> 'pending' OR COALESCE(t.count, 0) >= ?
       ORDER BY CASE c.status WHEN 'pending' THEN 0 ELSE 1 END ASC,
                CASE WHEN COALESCE(t.count, 0) >= ? THEN 0 ELSE 1 END ASC,
                COALESCE(t.count, 0) DESC,
                c.updated_at DESC
       LIMIT ?`,
    )
    .all(minCount, threshold, limit) as {
    tag: string;
    status: string;
    merged_into: string | null;
    count: number;
  }[];

  return rows.map((row) => ({
    tag: row.tag,
    count: row.count,
    status: row.status as TagCandidate['status'],
    mergedInto: row.merged_into,
  }));
}

/** 一键转正：加入正式词表，并把存量条目里的提议标签提升为核心标签。 */
/**
 * 让转正标签与后台词表保持一致：不在给定词表里的转正标签一律移除。
 * 返回被移除的条数，便于日志核对。管理员手动填写的词表即为最终列表。
 */
export function retainPromotedTags(allowed: string[]): number {
  const db = getDb();
  const promoted = readPromotedTags(db);
  const keep = new Set(allowed);
  const next = promoted.filter((tag) => keep.has(tag));
  if (next.length === promoted.length) return 0;
  setSetting('ai:promoted_tags', JSON.stringify(next));
  return promoted.length - next.length;
}

export function promoteTag(tag: string): void {
  const db = getDb();
  const promoted = readPromotedTags(db);
  // 超出存档上限时淘汰最旧的条目（FIFO）。旧实现用固定长度的 slice 只保留
  // 前 200 条，第 201 个转正标签既进不了存档也不报错，转正动作静默失效。
  // 瘦身独立于「是否新增」：存档已超限（旧版本或迁移写入）时，即使转正的是
  // 已有标签也要把长度拉回上限，否则超限数据会永久留在设置里。
  const next = promoted.includes(tag) ? [...promoted] : [...promoted, tag];
  while (next.length > PROMOTED_TAGS_MAX) next.shift();
  const unchanged =
    next.length === promoted.length &&
    next.every((item, index) => item === promoted[index]);
  if (!unchanged) setSetting('ai:promoted_tags', JSON.stringify(next));

  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, tags, proposed_tags FROM deals
       WHERE EXISTS (SELECT 1 FROM json_each(
         CASE WHEN json_valid(proposed_tags) THEN proposed_tags ELSE '[]' END
       ) WHERE value = ?)
       LIMIT 20000`,
    )
    .all(tag) as {
    id: number;
    tags: string | null;
    proposed_tags: string | null;
  }[];

  const update = db.prepare(
    'UPDATE deals SET tags = ?, proposed_tags = ? WHERE id = ?',
  );
  const searchMaxChars = readSearchIndexMaxChars(db);
  const tagsMax = readRuntimeNumber(db, 'AI_TAGS_MAX', 5, 2, 6);

  const apply = db.transaction(() => {
    for (const row of rows) {
      const tags = parseStoredTags(row.tags);
      const proposed = parseStoredTags(row.proposed_tags).filter(
        (item) => item !== tag,
      );

      // 转正回填时按当前标签上限补位；已满则只清理候选，不能移除已有正式标签。
      if (!tags.includes(tag) && tags.length < tagsMax) {
        tags.push(tag);
      }
      update.run(JSON.stringify(tags), JSON.stringify(proposed), row.id);
      indexDealById(db, row.id, searchMaxChars);
    }

    db.prepare(
      `UPDATE tag_candidates SET status = 'promoted', updated_at = ? WHERE tag = ?`,
    ).run(now, tag);
  });

  apply();
}

/** 屏蔽候选：不再进入标签建议，也不会自动转正。 */
export function blockTag(tag: string): void {
  getDb()
    .prepare(
      `UPDATE tag_candidates SET status = 'blocked', updated_at = ? WHERE tag = ?`,
    )
    .run(new Date().toISOString(), tag);
}

/** 把候选合并到另一个标签，并同步改写已入库条目。 */
export function mergeTag(from: string, to: string): void {
  const target = to.trim();
  if (!target || target === from) return;

  const db = getDb();
  const now = new Date().toISOString();
  const targetIsCandidate = Boolean(
    db.prepare('SELECT 1 FROM tag_candidates WHERE tag = ?').get(target),
  );
  const rows = db
    .prepare(
      `SELECT id, tags, proposed_tags FROM deals
       WHERE EXISTS (SELECT 1 FROM json_each(
         CASE WHEN json_valid(proposed_tags) THEN proposed_tags ELSE '[]' END
       ) WHERE value = ?)
       OR EXISTS (SELECT 1 FROM json_each(
         CASE WHEN json_valid(tags) THEN tags ELSE '[]' END
       ) WHERE value = ?)
       LIMIT 20000`,
    )
    .all(from, from) as {
    id: number;
    tags: string | null;
    proposed_tags: string | null;
  }[];

  const update = db.prepare(
    'UPDATE deals SET tags = ?, proposed_tags = ? WHERE id = ?',
  );
  const searchMaxChars = readSearchIndexMaxChars(db);
  const tagsMax = readRuntimeNumber(db, 'AI_TAGS_MAX', 5, 2, 6);

  const apply = db.transaction(() => {
    for (const row of rows) {
      const tags = parseStoredTags(row.tags).filter((tag) => tag !== from);
      const proposed = parseStoredTags(row.proposed_tags).filter(
        (tag) => tag !== from,
      );

      if (targetIsCandidate) {
        if (!proposed.includes(target) && proposed.length < 8) {
          proposed.push(target);
        }
      } else if (!tags.includes(target) && tags.length < tagsMax) {
        tags.push(target);
      }

      update.run(JSON.stringify(tags), JSON.stringify(proposed), row.id);
      indexDealById(db, row.id, searchMaxChars);
    }

    db.prepare(
      `UPDATE tag_candidates
       SET status = 'merged', merged_into = ?, updated_at = ?
       WHERE tag = ?`,
    ).run(target, now, from);

    if (targetIsCandidate) {
      db.prepare(
        `INSERT OR IGNORE INTO tag_candidates
           (tag, status, merged_into, created_at, updated_at)
         VALUES (?, 'pending', NULL, ?, ?)`,
      ).run(target, now, now);
    }
  });

  apply();
}

/** 精确按标签召回，标签建议点击后使用，不再调用 AI。 */
export function searchDealsForTag(
  tag: string,
  options: SearchScopeOptions,
): SearchCandidate[] {
  return searchDealsByTag(getDb(), tag, options);
}

/** 正式标签在搜索范围内的使用条数，供 AI 语义建议挑选候选。 */
export function listFormalTagCounts(
  options: SearchScopeOptions,
): TagSuggestion[] {
  const scope = buildScopeWhere(options);
  return getDb()
    .prepare(
      `SELECT j.value AS tag, COUNT(*) AS count
       FROM deals d
       JOIN json_each(
         CASE WHEN json_valid(d.tags) THEN d.tags ELSE '[]' END
       ) j
       WHERE 1 = 1 ${scope.sql}
       GROUP BY j.value
       HAVING count > 0
       ORDER BY count DESC, j.value ASC
       LIMIT 200`,
    )
    .all(...scope.params) as TagSuggestion[];
}

/**
 * 零结果时推荐可点击的标签：
 * 正式标签只要求被至少一条优惠使用，提议标签需达到转正阈值。
 */
export function getTagSuggestions(
  keywords: string[],
  options: SearchScopeOptions,
  limit: number,
): TagSuggestion[] {
  const needles = [
    ...new Set(
      keywords
        .map((keyword) => keyword.trim().toLowerCase())
        .filter((keyword) => keyword.length >= 2),
    ),
  ];
  if (needles.length === 0 || limit <= 0) return [];

  const db = getDb();
  const scope = buildScopeWhere(options);

  const countTags = (column: 'tags' | 'proposed_tags') =>
    db
      .prepare(
        `SELECT j.value AS tag, COUNT(*) AS count
         FROM deals d
         JOIN json_each(
           CASE WHEN json_valid(d.${column}) THEN d.${column} ELSE '[]' END
         ) j
         WHERE 1 = 1 ${scope.sql}
         GROUP BY j.value`,
      )
      .all(...scope.params) as { tag: string; count: number }[];

  const formal = countTags('tags');
  const proposed = countTags('proposed_tags');
  const threshold = readRuntimeNumber(
    db,
    'AI_TAGS_PROMOTE_THRESHOLD',
    3,
    2,
    20,
  );

  const merged = new Map<string, number>();
  for (const row of formal) {
    if (row.count > 0) merged.set(row.tag, row.count);
  }
  for (const row of proposed) {
    if (row.count < threshold) continue;
    merged.set(row.tag, (merged.get(row.tag) ?? 0) + row.count);
  }

  const hidden = new Set(
    (
      db
        .prepare(
          "SELECT tag FROM tag_candidates WHERE status IN ('blocked', 'merged')",
        )
        .all() as { tag: string }[]
    ).map((row) => row.tag),
  );

  const scored: { tag: string; count: number; score: number }[] = [];
  for (const [tag, count] of merged) {
    if (hidden.has(tag)) continue;
    const lower = tag.toLowerCase();
    let score = 0;
    for (const needle of needles) {
      if (lower === needle) {
        score = Math.max(score, 3);
      } else if (needle.includes(lower) || lower.includes(needle)) {
        score = Math.max(score, 2);
      }
    }
    if (score > 0) scored.push({ tag, count, score });
  }

  return scored
    .sort(
      (left, right) =>
        right.score - left.score || right.count - left.count,
    )
    .slice(0, limit)
    .map((row) => ({ tag: row.tag, count: row.count }));
}

/** 数据目录：以 DATABASE_PATH 的所在目录为准，默认 ./data。 */
function dataRoot(): string {
  const dbFile = process.env.DATABASE_PATH?.trim() || path.join('data', 'app.db');
  return path.resolve(path.dirname(dbFile));
}

/**
 * 备份目录必须被约束在数据目录之内。
 * 该值来自运行时设置（后台可改），若不校验即可写任意路径，
 * 那么轮转删除逻辑会变成「删除任意目录下匹配文件名」的原语。
 *
 * 数据目录（dataRoot）以 `DATABASE_PATH` 的所在目录为准，未配置时为 `./data`。
 *
 * @param dir 运行时设置里的备份目录。允许绝对路径，也允许相对路径（按
 *   `process.cwd()` 解析）；空值或纯空白按「未配置」处理。
 * @returns 解析后的绝对路径。
 *   - 未配置（空值 / 纯空白）：回退到 `<数据目录>/backups`；
 *   - 已配置且合法：返回 resolve 后的该目录（可以与数据目录相同）。
 * @throws {Error} 解析结果逃逸出数据目录时抛错（`../` 逃逸、`/tmp` 等外部绝对路径），
 *   错误消息形如「备份目录必须位于数据目录 <root> 之内」。
 *   注意这里是**拒绝**而非回退：非法的显式配置必须让调用方失败，不能静默写回默认目录。
 */
export function resolveBackupDir(dir: string): string {
  const root = dataRoot();
  const target = path.resolve(dir.trim() || path.join(root, 'backups'));
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`备份目录必须位于数据目录 ${root} 之内`);
  }
  return target;
}

/** 使用 SQLite 在线备份生成快照，并只保留最近若干份。 */
export async function backupDatabase(
  dir: string,
  keep: number,
): Promise<string | null> {
  const db = getDb();
  const targetDir = resolveBackupDir(dir);
  // keep 来自运行时设置（后台可改），必须归一化：
  // NaN / 0 / 负数会让 slice() 留下 0 份或全部文件，等于失去轮转保护。
  const keepCount = Math.min(Math.max(Math.floor(keep) || 1, 1), 365);
  fs.mkdirSync(targetDir, { recursive: true });

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\..+$/, '')
    .replace('T', '-');
  const file = path.join(targetDir, `app-${stamp}.db`);

  // 使用 better-sqlite3 的异步备份，避免 VACUUM INTO 长时间阻塞事件循环。
  // 同名文件可能来自上次失败的重试，先移除，否则 backup 会报 EEXIST。
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await db.backup(file);

  const oldFiles = fs
    .readdirSync(targetDir)
    .filter((name) => /^app-\d{8}-\d{6}\.db$/.test(name))
    .sort()
    .reverse()
    .slice(keepCount);
  for (const name of oldFiles) {
    try {
      fs.unlinkSync(path.join(targetDir, name));
    } catch {
      // 忽略删除失败，下一轮继续尝试。
    }
  }

  return file;
}

/* ------------------------------ 用户与登录 ------------------------------ */

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  password_salt: string;
  created_at: string;
  last_login_at: string | null;
  disabled: number;
  ai_quota_date: string | null;
  ai_quota_used: number;
  invite_code: string | null;
}

function mapAccountUser(row: UserRow): AccountUser {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
  };
}

/** 以 Asia/Shanghai 为准的日期键，用于每日配额与推送限额。 */
export function todayKey(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export interface StoredUserAuth {
  user: AccountUser;
  passwordHash: string;
  passwordSalt: string;
  disabled: boolean;
}

export function createUser(
  email: string,
  passwordHash: string,
  passwordSalt: string,
): AccountUser | null {
  const db = getDb();
  const now = new Date().toISOString();
  try {
    const result = db
      .prepare(
        `INSERT INTO users (email, password_hash, password_salt, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(email.trim().toLowerCase(), passwordHash, passwordSalt, now);
    const row = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as UserRow | undefined;
    return row ? mapAccountUser(row) : null;
  } catch {
    return null;
  }
}

export function getUserAuthByEmail(email: string): StoredUserAuth | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row) return null;
  return {
    user: mapAccountUser(row),
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    disabled: row.disabled === 1,
  };
}

export function getUserById(id: number): AccountUser | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(id) as UserRow | undefined;
  return row ? mapAccountUser(row) : null;
}

export function markUserLogin(id: number): void {
  getDb()
    .prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id);
}

function mapAdminUser(row: {
  id: number;
  email: string;
  created_at: string;
  last_login_at: string | null;
  disabled: number;
  invite_code: string | null;
  ai_quota_date: string | null;
  ai_quota_used: number;
  subscription_count: number;
  channel_count: number;
}): AdminUser {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    disabled: row.disabled === 1,
    inviteCode: row.invite_code,
    aiQuotaUsed:
      row.ai_quota_date === todayKey() ? row.ai_quota_used : 0,
    subscriptionCount: row.subscription_count,
    channelCount: row.channel_count,
  };
}

const ADMIN_USER_SELECT = `
  SELECT u.id, u.email, u.created_at, u.last_login_at, u.disabled,
         u.invite_code, u.ai_quota_date, u.ai_quota_used,
         (SELECT COUNT(*) FROM subscriptions s WHERE s.user_id = u.id) AS subscription_count,
         (SELECT COUNT(*) FROM channels c WHERE c.user_id = u.id) AS channel_count
  FROM users u`;

export function listAdminUsers(): AdminUser[] {
  const rows = getDb()
    .prepare(`${ADMIN_USER_SELECT} ORDER BY u.id DESC LIMIT 500`)
    .all() as Parameters<typeof mapAdminUser>[0][];
  return rows.map(mapAdminUser);
}

export interface AdminUserQuery {
  query?: string;
  status?: 'all' | 'active' | 'disabled';
  limit: number;
  offset: number;
}

export function searchAdminUsers(input: AdminUserQuery): {
  users: AdminUser[];
  total: number;
} {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (input.query?.trim()) {
    // 与 getSettingsByPrefix 同理：用户输入里的 % 和 _ 是 LIKE 通配符，必须转义，
    // 否则搜 "a_b" 会连 "axb" 一起命中，管理员看到的匹配结果不可信。
    const escaped = input.query.trim().replace(/[\\%_]/g, (char) => `\\${char}`);
    conditions.push("u.email LIKE ? ESCAPE '\\'");
    params.push(`%${escaped}%`);
  }
  if (input.status === 'active') conditions.push('u.disabled = 0');
  if (input.status === 'disabled') conditions.push('u.disabled = 1');

  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
  const db = getDb();
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM users u${where}`)
      .get(...params) as { count: number }
  ).count;
  const rows = db
    .prepare(
      `${ADMIN_USER_SELECT}${where} ORDER BY u.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, input.limit, input.offset) as Parameters<
    typeof mapAdminUser
  >[0][];

  return { users: rows.map(mapAdminUser), total };
}

export function getAdminUserDetail(
  id: number,
  aiQuotaLimit: number,
): AdminUserDetail | null {
  const row = getDb()
    .prepare(`${ADMIN_USER_SELECT} WHERE u.id = ?`)
    .get(id) as Parameters<typeof mapAdminUser>[0] | undefined;
  if (!row) return null;

  return {
    user: mapAdminUser(row),
    aiQuotaLimit,
    subscriptions: listSubscriptions(id),
    channels: listChannels(id),
    deliveries: listUserDeliveries(id, 10),
  };
}

export function updateUserEmail(id: number, email: string): boolean {
  try {
    return (
      getDb()
        .prepare('UPDATE users SET email = ? WHERE id = ?')
        .run(email.trim().toLowerCase(), id).changes > 0
    );
  } catch {
    return false;
  }
}

export function updateUserPassword(
  id: number,
  hash: string,
  salt: string,
): void {
  getDb()
    .prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
    .run(hash, salt, id);
}

export function deleteUserSessions(userId: number): void {
  getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function deleteUserAccount(id: number): boolean {
  return getDb().prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0;
}

/* ------------------------------ 邀请码 ------------------------------ */

interface InviteCodeRow {
  id: number;
  code: string;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  disabled: number;
  created_at: string;
}

function mapInviteCode(row: InviteCodeRow): InviteCode {
  return {
    id: row.id,
    code: row.code,
    maxUses: row.max_uses,
    usedCount: row.used_count,
    expiresAt: row.expires_at,
    disabled: row.disabled === 1,
    createdAt: row.created_at,
  };
}

export function listInviteCodes(): InviteCode[] {
  const rows = getDb()
    .prepare('SELECT * FROM invite_codes ORDER BY id DESC LIMIT 500')
    .all() as InviteCodeRow[];
  return rows.map(mapInviteCode);
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomInviteCode(length = 8): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  }
  return code;
}

export function createInviteCodes(input: {
  count: number;
  maxUses: number;
  expiresAt: string | null;
  code?: string;
}): InviteCode[] {
  const db = getDb();
  const now = new Date().toISOString();
  const created: InviteCode[] = [];

  const run = db.transaction(() => {
    for (let index = 0; index < input.count; index += 1) {
      const code = input.code
        ? input.code
        : randomInviteCode();

      try {
        const result = db
          .prepare(
            `INSERT INTO invite_codes (code, max_uses, expires_at, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .run(code, input.maxUses, input.expiresAt, now);
        const row = db
          .prepare('SELECT * FROM invite_codes WHERE id = ?')
          .get(Number(result.lastInsertRowid)) as InviteCodeRow;
        created.push(mapInviteCode(row));
      } catch {
        // 自定义邀请码重复时跳过；自动生成的码冲突概率极低。
        if (input.code) break;
      }
    }
  });

  run();
  return created;
}

export function setInviteCodeDisabled(id: number, disabled: boolean): boolean {
  return (
    getDb()
      .prepare('UPDATE invite_codes SET disabled = ? WHERE id = ?')
      .run(disabled ? 1 : 0, id).changes > 0
  );
}

/**
 * 删除邀请码。已使用过的码也允许删除：users 表只保存邀请码文本，没有外键，
 * 删除后已注册用户的来源记录仍然保留，不影响账号与登录。
 */
export function deleteInviteCode(id: number): boolean {
  return (
    getDb().prepare('DELETE FROM invite_codes WHERE id = ?').run(id).changes > 0
  );
}

export type RegisterError =
  | 'EMAIL_EXISTS'
  | 'INVITE_INVALID'
  | 'INVITE_DISABLED'
  | 'INVITE_EXPIRED'
  | 'INVITE_EXHAUSTED';

export type CreateUserResult =
  | { user: AccountUser }
  | {
      error: RegisterError;
    };

export interface RegisterInvite {
  code: string;
  consume: boolean;
}

/**
 * 只读校验邀请码，用于在昂贵的密码哈希之前快速失败。
 * 真正的扣减仍由 createUserWithInvite 在事务内完成，避免并发超用。
 */
export function checkInviteUsable(code: string): RegisterError | null {
  const row = getDb()
    .prepare('SELECT * FROM invite_codes WHERE code = ? COLLATE NOCASE')
    .get(code) as InviteCodeRow | undefined;
  if (!row) return 'INVITE_INVALID';
  if (row.disabled === 1) return 'INVITE_DISABLED';
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    return 'INVITE_EXPIRED';
  }
  if (row.max_uses > 0 && row.used_count >= row.max_uses) {
    return 'INVITE_EXHAUSTED';
  }
  return null;
}

/** 创建用户并在同一事务内校验/扣减邀请码，避免并发超用。 */
export function createUserWithInvite(
  email: string,
  passwordHash: string,
  passwordSalt: string,
  invite: RegisterInvite | null,
): CreateUserResult {
  const db = getDb();
  const now = new Date().toISOString();

  const run = db.transaction((): CreateUserResult => {
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get(email) as { id: number } | undefined;
    if (existing) return { error: 'EMAIL_EXISTS' };

    if (invite?.consume) {
      const row = db
        .prepare('SELECT * FROM invite_codes WHERE code = ? COLLATE NOCASE')
        .get(invite.code) as InviteCodeRow | undefined;
      if (!row) return { error: 'INVITE_INVALID' };
      if (row.disabled === 1) return { error: 'INVITE_DISABLED' };
      if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
        return { error: 'INVITE_EXPIRED' };
      }
      if (row.max_uses > 0 && row.used_count >= row.max_uses) {
        return { error: 'INVITE_EXHAUSTED' };
      }
      db.prepare(
        'UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ?',
      ).run(row.id);
    }

    const result = db
      .prepare(
        `INSERT INTO users
           (email, password_hash, password_salt, created_at, invite_code)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        email.trim().toLowerCase(),
        passwordHash,
        passwordSalt,
        now,
        invite?.code ?? null,
      );
    const row = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as UserRow;
    return { user: mapAccountUser(row) };
  });

  return run();
}

export function setUserDisabled(id: number, disabled: boolean): boolean {
  return (
    getDb()
      .prepare('UPDATE users SET disabled = ? WHERE id = ?')
      .run(disabled ? 1 : 0, id).changes > 0
  );
}

/* ------------------------------ 会话 ------------------------------ */

export function createUserSession(
  tokenHash: string,
  userId: number,
  expiresAt: string,
): void {
  getDb()
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(tokenHash, userId, new Date().toISOString(), expiresAt);
}

export function getUserBySession(tokenHash: string): AccountUser | null {
  const db = getDb();
  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    )
    .get(tokenHash, now) as UserRow | undefined;
  return row ? mapAccountUser(row) : null;
}

export function deleteUserSession(tokenHash: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function pruneExpiredSessions(): void {
  getDb()
    .prepare('DELETE FROM sessions WHERE expires_at <= ?')
    .run(new Date().toISOString());
}

/* ------------------------------ AI 搜索每日配额 ------------------------------ */

export function getAiQuota(userId: number, limit: number): AiQuota {
  const row = getDb()
    .prepare('SELECT ai_quota_date, ai_quota_used FROM users WHERE id = ?')
    .get(userId) as
    | { ai_quota_date: string | null; ai_quota_used: number }
    | undefined;
  const date = todayKey();
  const used =
    row && row.ai_quota_date === date ? row.ai_quota_used : 0;
  return { limit, used, date };
}

/** 扣减一次 AI 搜索次数；limit 为 0 表示不限制。 */
export function consumeAiQuota(
  userId: number,
  limit: number,
): { ok: boolean; quota: AiQuota } {
  const db = getDb();
  const date = todayKey();

  const run = db.transaction(() => {
    const row = db
      .prepare('SELECT ai_quota_date, ai_quota_used FROM users WHERE id = ?')
      .get(userId) as
      | { ai_quota_date: string | null; ai_quota_used: number }
      | undefined;
    if (!row) return { ok: false, quota: { limit, used: 0, date } };

    let used = row.ai_quota_date === date ? row.ai_quota_used : 0;
    if (limit > 0 && used >= limit) {
      return { ok: false, quota: { limit, used, date } };
    }

    used += 1;
    db.prepare(
      'UPDATE users SET ai_quota_date = ?, ai_quota_used = ? WHERE id = ?',
    ).run(date, used, userId);
    return { ok: true, quota: { limit, used, date } };
  });

  return run();
}

/* ------------------------------ 订阅关键词 ------------------------------ */

interface SubscriptionRow {
  id: number;
  keyword: string;
  enabled: number;
  created_at: string;
}

export function listSubscriptions(userId: number): UserSubscription[] {
  const rows = getDb()
    .prepare(
      `SELECT id, keyword, enabled, created_at FROM subscriptions
       WHERE user_id = ? ORDER BY id DESC`,
    )
    .all(userId) as SubscriptionRow[];
  if (rows.length === 0) return [];

  // 展示用关联词：内置词表与 AI 拓展合并去重，原词本身不重复列出。
  const aiRows = getDb()
    .prepare(
      `SELECT keyword, expansions FROM keyword_expansions
       WHERE status = 'ready'
         AND keyword IN (${rows.map(() => '?').join(', ')})`,
    )
    .all(...rows.map((row) => row.keyword)) as {
    keyword: string;
    expansions: string;
  }[];
  const aiMap = new Map(
    aiRows.map((row) => [
      row.keyword.toLowerCase(),
      parseStoredTags(row.expansions),
    ]),
  );

  return rows.map((row) => {
    const forms = expandKeyword(row.keyword);
    const self = forms[0] ?? row.keyword.toLowerCase();
    const ai = aiMap.get(row.keyword.toLowerCase()) ?? [];
    const merged: string[] = [];
    const seen = new Set<string>([self]);
    for (const word of [...ai, ...forms.slice(1)]) {
      const key = word.toLowerCase();
      if (!word.trim() || seen.has(key)) continue;
      seen.add(key);
      merged.push(word);
    }
    return {
      id: row.id,
      keyword: row.keyword,
      enabled: row.enabled === 1,
      createdAt: row.created_at,
      expansions: merged.slice(0, 12),
      expansionSource: merged.length === 0 ? 'none' : ai.length > 0 ? 'ai' : 'builtin',
    };
  });
}

export function countSubscriptions(userId: number): number {
  return (
    getDb()
      .prepare('SELECT COUNT(*) AS count FROM subscriptions WHERE user_id = ?')
      .get(userId) as { count: number }
  ).count;
}

/** 新增订阅；重复关键词返回 null。 */
export function addSubscription(
  userId: number,
  keyword: string,
): UserSubscription | null {
  const db = getDb();
  const now = new Date().toISOString();
  try {
    const result = db
      .prepare(
        `INSERT INTO subscriptions (user_id, keyword, created_at, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(userId, keyword.trim(), now, now);
    return {
      id: Number(result.lastInsertRowid),
      keyword: keyword.trim(),
      enabled: true,
      createdAt: now,
      expansions: [],
      expansionSource: 'none',
    };
  } catch {
    return null;
  }
}

export function setSubscriptionEnabled(
  userId: number,
  id: number,
  enabled: boolean,
): boolean {
  return (
    getDb()
      .prepare(
        'UPDATE subscriptions SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      )
      .run(enabled ? 1 : 0, new Date().toISOString(), id, userId).changes > 0
  );
}

/** `updateSubscription` 的结果：成功 / 订阅不存在（含不属于该用户）/ 关键词重复。 */
export type SubscriptionUpdateResult = 'ok' | 'missing' | 'duplicate';

/** better-sqlite3 在唯一索引冲突时抛的错误码。 */
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

/**
 * 原子更新订阅的 keyword 与 enabled。
 *
 * 原实现由调用方分两次写库（updateSubscriptionKeyword 再 setSubscriptionEnabled），
 * 两次之间任何一次失败都会留下「关键词已改、启用状态未改」的半更新态，
 * 且第二次失败时第一次的写入不会回滚。这里合成单条 UPDATE，
 * 任一字段不合法（如关键词撞唯一索引）则整条语句回滚，不会半更新。
 *
 * 语义：字段缺省 = 该列不参与 UPDATE；两字段都缺省时只做存在性检查。
 */
export function updateSubscription(
  userId: number,
  id: number,
  patch: { keyword?: string; enabled?: boolean },
): SubscriptionUpdateResult {
  const db = getDb();
  const sets: string[] = [];
  const params: (string | number)[] = [];

  if (patch.keyword !== undefined) {
    sets.push('keyword = ?');
    params.push(patch.keyword.trim());
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }

  if (sets.length === 0) {
    const row = db
      .prepare('SELECT 1 AS hit FROM subscriptions WHERE id = ? AND user_id = ?')
      .get(id, userId);
    return row ? 'ok' : 'missing';
  }

  sets.push('updated_at = ?');
  params.push(new Date().toISOString(), id, userId);

  try {
    const changes = db
      .prepare(
        `UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`,
      )
      .run(...params).changes;
    return changes > 0 ? 'ok' : 'missing';
  } catch (error) {
    // idx_subscriptions_user_keyword(user_id, keyword COLLATE NOCASE) 冲突：
    // 整条 UPDATE 已回滚，enabled 也保持原值（这正是原子性的意义）。
    if (isUniqueViolation(error)) return 'duplicate';
    throw error;
  }
}

export function deleteSubscription(userId: number, id: number): boolean {
  return (
    getDb()
      .prepare('DELETE FROM subscriptions WHERE id = ? AND user_id = ?')
      .run(id, userId).changes > 0
  );
}

/* ------------------------------ 推送渠道 ------------------------------ */

interface ChannelRow {
  id: number;
  user_id: number;
  kind: string;
  name: string;
  webhook: string;
  secret: string;
  channel_key: string;
  enabled: number;
  created_at: string;
}

/**
 * 渠道凭据落库加密所用的密钥来源。
 * 与管理员会话签名重用同一个环境变量，但经 HKDF 派生后用途隔离。
 */
function channelCredentialKey(): string {
  return (getRuntimeEnvRaw('ADMIN_SESSION_SECRET') ?? '').trim();
}

/** 对外回显：只给掩码，前端拿不到可用凭据。 */
function mapChannel(row: ChannelRow): UserChannel {
  const key = channelCredentialKey();
  const webhook = openSecret(row.webhook, key);
  const channelKey = openSecret(row.channel_key, key);
  return {
    id: row.id,
    kind: row.kind as ChannelKind,
    name: row.name,
    webhook: maskWebhook(webhook),
    key: '',
    enabled: row.enabled === 1,
    configured: row.kind === 'bark' ? Boolean(channelKey || webhook) : Boolean(webhook),
    createdAt: row.created_at,
  };
}

const CHANNEL_COLUMNS =
  'id, user_id, kind, name, webhook, secret, channel_key, enabled, created_at';

export function listChannels(userId: number): UserChannel[] {
  const rows = getDb()
    .prepare(
      `SELECT ${CHANNEL_COLUMNS} FROM channels
       WHERE user_id = ? ORDER BY id DESC`,
    )
    .all(userId) as ChannelRow[];
  return rows.map(mapChannel);
}

export function countChannelsByKind(userId: number, kind: string): number {
  return (
    getDb()
      .prepare(
        'SELECT COUNT(*) AS count FROM channels WHERE user_id = ? AND kind = ?',
      )
      .get(userId, kind) as { count: number }
  ).count;
}

export interface ChannelSecretRow {
  id: number;
  userId: number;
  kind: ChannelKind;
  name: string;
  webhook: string;
  secret: string;
  key: string;
  enabled: boolean;
}

/**
 * 服务端内部使用的渠道凭据行。
 * 只有投递、测试这类必须真正发出请求的路径才调 `getChannelSecret`，
 * 且不得把结果直接回传给前端。
 */
function toSecretRow(row: ChannelRow): ChannelSecretRow {
  const key = channelCredentialKey();
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind as ChannelKind,
    name: row.name,
    webhook: openSecret(row.webhook, key),
    secret: openSecret(row.secret, key),
    key: openSecret(row.channel_key, key),
    enabled: row.enabled === 1,
  };
}

export function addChannel(
  userId: number,
  input: {
    kind: ChannelKind;
    name: string;
    webhook: string;
    secret: string;
    key: string;
  },
): UserChannel | null {
  const db = getDb();
  const now = new Date().toISOString();
  const key = channelCredentialKey();
  const result = db
    .prepare(
      `INSERT INTO channels
         (user_id, kind, name, webhook, secret, channel_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      input.kind,
      input.name,
      sealSecret(input.webhook, key),
      sealSecret(input.secret, key),
      sealSecret(input.key, key),
      now,
      now,
    );

  const row = db
    .prepare(`SELECT ${CHANNEL_COLUMNS} FROM channels WHERE id = ?`)
    .get(Number(result.lastInsertRowid)) as ChannelRow;
  return mapChannel(row);
}

/**
 * 更新渠道。三个凭据字段的语义统一为三态：
 * 字段缺省（undefined）= 保持原值；传空字符串 = 清空；传非空值 = 覆盖。
 * （DD-SEC 修复：原实现 webhook 用 `typeof === 'string'`、secret/key 用真值判断，
 * 两个语义不一致，且路由层又把空串折成 undefined，导致 webhook 永远清不掉。）
 * 落库用空串而非 NULL：schema 里三列都是 `TEXT NOT NULL DEFAULT ''`，
 * 且 sealSecret('') / openSecret('') / maskWebhook('') 都返回 ''，
 * 「空串 = 未配置」在读写两侧语义一致。
 */
export function updateChannel(
  userId: number,
  id: number,
  patch: {
    name?: string;
    enabled?: boolean;
    webhook?: string;
    secret?: string;
    key?: string;
  },
): boolean {
  const db = getDb();
  const current = db
    .prepare(
      `SELECT ${CHANNEL_COLUMNS} FROM channels WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId) as ChannelRow | undefined;
  if (!current) return false;

  const key = channelCredentialKey();
  db.prepare(
    `UPDATE channels
     SET name = ?, enabled = ?, webhook = ?, secret = ?, channel_key = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    patch.name ?? current.name,
    patch.enabled === undefined
      ? current.enabled
      : patch.enabled
        ? 1
        : 0,
    typeof patch.webhook === 'string'
      ? sealSecret(patch.webhook, key)
      : current.webhook,
    typeof patch.secret === 'string'
      ? sealSecret(patch.secret, key)
      : current.secret,
    typeof patch.key === 'string'
      ? sealSecret(patch.key, key)
      : current.channel_key,
    new Date().toISOString(),
    id,
    userId,
  );
  return true;
}

export function deleteChannel(userId: number, id: number): boolean {
  return (
    getDb()
      .prepare('DELETE FROM channels WHERE id = ? AND user_id = ?')
      .run(id, userId).changes > 0
  );
}

export function getChannelSecret(
  userId: number,
  id: number,
): ChannelSecretRow | null {
  const row = getDb()
    .prepare(
      `SELECT ${CHANNEL_COLUMNS} FROM channels WHERE id = ? AND user_id = ?`,
    )
    .get(id, userId) as ChannelRow | undefined;
  return row ? toSecretRow(row) : null;
}

/* ------------------------------ 关键词匹配与投递 ------------------------------ */

interface MatchDealRow {
  id: number;
  title: string;
  ai_title: string | null;
  ai_summary: string | null;
  description: string;
  tags: string | null;
  proposed_tags: string | null;
  entities: string | null;
  expires_at: string | null;
  link: string;
  title_key: string | null;
}

export interface PendingDelivery {
  id: number;
  userId: number;
  subscriptionId: number;
  channelId: number;
  dealId: number;
  attempts: number;
  channelKind: ChannelKind;
  channelName: string;
  webhook: string;
  secret: string;
  channelKey: string;
  dealTitle: string;
  dealLink: string;
  aiSummary: string;
  keyword: string;
  tags: string[];
  createdAt: string;
}

export interface DealDetail {
  id: number;
  title: string;
  description: string;
  summary: string;
  value: string;
  action: string;
  tags: string[];
  source: string;
  link: string;
  publishedAt: string | null;
  expiresAt: string | null;
}

export interface DigestChannelTarget {
  userId: number;
  channelId: number;
  kind: ChannelKind;
  name: string;
  webhook: string;
  secret: string;
  channelKey: string;
}

export interface PendingDigest {
  id: number;
  userId: number;
  channelId: number;
  kind: 'overflow' | 'site' | 'follow';
  token: string;
  digestDate: string;
  title: string;
  lines: string[];
  items: DigestItem[];
  attempts: number;
  channelKind: ChannelKind;
  channelName: string;
  webhook: string;
  secret: string;
  channelKey: string;
}

export interface PublicDigestDeal {
  id: number;
  title: string;
  source: string;
  tags: string[];
  expiresAt: string | null;
  firstSeenAt: string;
}

export interface RelatedDeal {
  id: number;
  title: string;
  source: string;
}

export interface SiteDigestStats {
  newCount: number;
  activeCount: number;
  topTags: string[];
}

interface DealDetailRow {
  id: number;
  title: string;
  description: string;
  ai_title: string | null;
  ai_summary: string | null;
  ai_value: string | null;
  ai_action: string | null;
  tags: string | null;
  source: string;
  link: string;
  published_at: string | null;
  expires_at: string | null;
}

export function getDealById(id: number): DealDetail | null {
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = getDb()
    .prepare(
      `SELECT id, title, description, ai_title, ai_summary, ai_value, ai_action,
              tags, source, link, published_at, expires_at
       FROM deals WHERE id = ?`,
    )
    .get(id) as DealDetailRow | undefined;
  if (!row) return null;

  return {
    id: row.id,
    title: (row.ai_title || row.title).trim(),
    description: (row.description ?? '').trim(),
    summary: (row.ai_summary ?? '').trim(),
    value: (row.ai_value ?? '').trim(),
    action: (row.ai_action ?? '').trim(),
    tags: parseStoredTags(row.tags),
    source: row.source,
    link: row.link,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
  };
}

export interface SubscriptionMatchOptions {
  /** 是否展开品类词到品牌、品牌词到别名，默认开启。 */
  expand?: boolean;
  /** 分层计分阈值，默认 2；只有摘要与正文提及不足以命中。 */
  minScore?: number;
}

/** 读取已缓存的 AI 关键词扩展。 */
export function readKeywordExpansions(
  keywords: string[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (keywords.length === 0) return map;
  const rows = getDb()
    .prepare(
      `SELECT keyword, expansions FROM keyword_expansions
       WHERE status = 'ready'
         AND keyword IN (${keywords.map(() => '?').join(', ')})`,
    )
    .all(...keywords) as { keyword: string; expansions: string }[];
  for (const row of rows) {
    map.set(row.keyword.toLowerCase(), parseStoredTags(row.expansions));
  }
  return map;
}

/** 尚未做过 AI 扩展的启用订阅词（内置词表已覆盖的除外）。 */
export function listKeywordsMissingExpansion(limit = 20): string[] {
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT s.keyword AS keyword FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN keyword_expansions e ON e.keyword = s.keyword COLLATE NOCASE
       WHERE s.enabled = 1 AND u.disabled = 0
         AND (e.keyword IS NULL OR (e.status = 'failed' AND e.updated_at < ?))`,
    )
    .all(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()) as {
    keyword: string;
  }[];
  return rows
    .map((row) => row.keyword)
    .filter((keyword) => !hasExpansion(keyword))
    .slice(0, limit);
}

export function saveKeywordExpansion(
  keyword: string,
  kind: string,
  expansions: string[],
  model: string,
  status: 'ready' | 'failed',
): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO keyword_expansions
         (keyword, kind, expansions, model, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(keyword) DO UPDATE SET
         kind = excluded.kind,
         expansions = excluded.expansions,
         model = excluded.model,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
    .run(keyword, kind, JSON.stringify(expansions), model, status, now, now);
}

/** 新优惠打完标签后，按用户关键词生成待投递记录（幂等）。 */
/** 一条投递目标：用户与该用户归属的订阅（同用户多订阅已收敛为 id 最小者）。 */
interface MatchTarget {
  userId: number;
  subscriptionId: number;
}

/** 一次匹配的产出：优惠 id + 去重后的投递目标。 */
interface ResolvedMatches {
  dealId: number;
  targets: MatchTarget[];
}

/**
 * 计算「这条优惠该投给谁、归属哪个订阅」，不写库。
 * 优惠不存在 / 已过期 / 无可用语料 / 无人命中 / 全部被去重时返回 null。
 */
function resolveMatchTargets(
  dealId: number,
  options: SubscriptionMatchOptions = {},
): ResolvedMatches | null {
  const expand = options.expand ?? true;
  const minScore = options.minScore ?? 2;
  const db = getDb();
  const deal = db
    .prepare(
      `SELECT id, title, ai_title, ai_summary, description, tags,
              proposed_tags, entities, expires_at, link, title_key
       FROM deals
       WHERE id = ?
         AND dup_of IS NULL
         AND EXISTS (
           SELECT 1 FROM sources s
           WHERE s.id = deals.source AND s.state = 'active' AND s.enabled = 1
         )`,
    )
    .get(dealId) as MatchDealRow | undefined;
  if (!deal) return null;
  if (deal.expires_at && Date.parse(deal.expires_at) <= Date.now()) return null;

  // 按可信度分层：AI 抽出的实体最强，标签次之，标题再次，摘要与正文只作弱信号。
  const layers: { text: string; weight: number }[] = [
    { text: parseStoredTags(deal.entities).join('\n'), weight: 4 },
    {
      text: [
        ...parseStoredTags(deal.tags),
        ...parseStoredTags(deal.proposed_tags),
      ].join('\n'),
      weight: 3,
    },
    { text: deal.ai_title ?? '', weight: 2 },
    { text: deal.title, weight: 2 },
    { text: deal.ai_summary ?? '', weight: 1 },
    { text: deal.description, weight: 1 },
  ].map((layer) => ({ text: layer.text.toLowerCase(), weight: layer.weight }));

  if (!layers.some((layer) => layer.text.trim())) return null;

  const scoreOf = (form: string): number => {
    if (!form) return 0;
    let score = 0;
    for (const layer of layers) {
      if (layer.text.includes(form)) score += layer.weight;
    }
    return score;
  };

  const subs = db
    .prepare(
      `SELECT s.id, s.user_id, s.keyword
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE s.enabled = 1 AND u.disabled = 0`,
    )
    .all() as { id: number; user_id: number; keyword: string }[];

  const dynamicExpansions = expand
    ? readKeywordExpansions(subs.map((sub) => sub.keyword.trim()))
    : new Map<string, string[]>();

  const matched = subs.filter((sub) => {
    const key = sub.keyword.trim().toLowerCase();
    const forms = expand
      ? [...expandKeyword(sub.keyword), ...(dynamicExpansions.get(key) ?? [])]
      : [key];
    let best = 0;
    for (const form of forms) {
      best = Math.max(best, scoreOf(form));
      if (best >= minScore) return true;
    }
    return false;
  });
  if (matched.length === 0) return null;

  // 同一用户多个关键词命中同一条优惠时只推送一次，取最早创建的关键词。
  const perUser = new Map<number, { id: number; user_id: number }>();
  for (const sub of matched) {
    const current = perUser.get(sub.user_id);
    if (!current || sub.id < current.id) {
      perUser.set(sub.user_id, { id: sub.id, user_id: sub.user_id });
    }
  }
  const uniqueMatchesBase = [...perUser.values()];

  // 同一用户 7 天内已经为「同一条内容」建过投递（不论来自哪个订阅/渠道）就不再重复建，
  // 避免同款商品因标题略有差异被推两遍。
  const titleKey = deal.title_key ?? normalizeDealTitle(deal.title);
  let uniqueMatches = uniqueMatchesBase;
  if (titleKey.length >= 10 && uniqueMatchesBase.length > 0) {
    const baseIds = uniqueMatchesBase.map((sub) => sub.user_id);
    const dupUserRows = db
      .prepare(
        `SELECT DISTINCT dl.user_id AS user_id
         FROM deliveries dl
         JOIN deals o ON o.id = dl.deal_id
         WHERE dl.user_id IN (${baseIds.map(() => '?').join(', ')})
           AND o.title_key = ?
           AND o.id <> ?
           AND dl.status IN ('pending', 'sent', 'digested')
           AND dl.created_at >= ?`,
      )
      .all(
        ...baseIds,
        titleKey,
        deal.id,
        new Date(Date.now() - 7 * 86_400_000).toISOString(),
      ) as { user_id: number }[];
    if (dupUserRows.length > 0) {
      const skip = new Set(dupUserRows.map((row) => row.user_id));
      uniqueMatches = uniqueMatchesBase.filter((sub) => !skip.has(sub.user_id));
    }
  }
  if (uniqueMatches.length === 0) return null;

  return {
    dealId: deal.id,
    targets: uniqueMatches.map((sub) => ({
      userId: sub.user_id,
      subscriptionId: sub.id,
    })),
  };
}

/**
 * 按目标用户逐个启用渠道写入投递，靠 deliveries 唯一约束保证幂等，返回新建条数。
 * 用户没有启用渠道时不写、不报错。
 */
function persistDeliveries(resolved: ResolvedMatches): number {
  const db = getDb();
  const userIds = [...new Set(resolved.targets.map((target) => target.userId))];
  if (userIds.length === 0) return 0;

  const channels = db
    .prepare(
      `SELECT id, user_id FROM channels
       WHERE enabled = 1 AND user_id IN (${userIds.map(() => '?').join(', ')})`,
    )
    .all(...userIds) as { id: number; user_id: number }[];

  const byUser = new Map<number, number[]>();
  for (const channel of channels) {
    const list = byUser.get(channel.user_id) ?? [];
    list.push(channel.id);
    byUser.set(channel.user_id, list);
  }

  const insert = db.prepare(
    `INSERT OR IGNORE INTO deliveries
       (user_id, subscription_id, channel_id, deal_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  let created = 0;

  const write = db.transaction(() => {
    for (const target of resolved.targets) {
      for (const channelId of byUser.get(target.userId) ?? []) {
        created += insert.run(
          target.userId,
          target.subscriptionId,
          channelId,
          resolved.dealId,
          now,
        ).changes;
      }
    }
  });
  write();

  return created;
}

/** 匹配一条优惠并写投递，返回新建条数；纯编排。 */
export function matchDealToSubscriptions(
  dealId: number,
  options: SubscriptionMatchOptions = {},
): number {
  const resolved = resolveMatchTargets(dealId, options);
  if (!resolved) return 0;
  return persistDeliveries(resolved);
}

/**
 * 关键词扩展刚补上时，回扫最近入库的文章补匹配。
 * 匹配是幂等的（deliveries 有唯一约束），重复调用不会重复投递。
 */
export function backfillRecentDeals(
  minutes: number,
  options: SubscriptionMatchOptions = {},
): number {
  const since = new Date(Date.now() - minutes * 60 * 1000).toISOString();
  const rows = getDb()
    .prepare(
      `SELECT d.id FROM deals d
       WHERE ${DEAL_IN_RETENTION}
         AND ${DEAL_NOT_DUPLICATE}
         AND EXISTS (
           SELECT 1 FROM sources s
           WHERE s.id = d.source AND s.state = 'active' AND s.enabled = 1
         )
       ORDER BY d.id ASC
       LIMIT 800`,
    )
    .all(since) as { id: number }[];

  let created = 0;
  for (const row of rows) {
    created += matchDealToSubscriptions(row.id, options);
  }
  return created;
}

export function listPendingDeliveries(
  limit = 50,
  options: { skipSaturatedUsers?: number; afterId?: number } = {},
): PendingDelivery[] {
  // 已达今日限额的用户，其条目会一直留在队列里占位，
  // 若不在这里剔除，会让后续用户的待投递永远排不上（队列饥饿）。
  const saturated = options.skipSaturatedUsers;
  const saturationFilter =
    typeof saturated === 'number' && saturated > 0
      ? `AND (
           SELECT COUNT(*) FROM deliveries sent
           WHERE sent.user_id = d.user_id
             AND sent.status = 'sent'
             AND sent.sent_at >= ?
         ) < ?`
      : '';
  // 按 id 游标分批：合并摘要需要遍历整个待投递队列，
  // 单次 LIMIT 会把超过上限的条目留在队列里被静默丢弃。
  const afterId = options.afterId;
  const cursorFilter =
    typeof afterId === 'number' && Number.isInteger(afterId) && afterId > 0
      ? 'AND d.id > ?'
      : '';
  const params: unknown[] = [new Date().toISOString()];
  if (saturationFilter) {
    params.push(todayStartIso(), saturated);
  }
  if (cursorFilter) params.push(afterId);
  params.push(limit);

  const rows = getDb()
    .prepare(
      `SELECT d.id, d.user_id, d.subscription_id, d.channel_id, d.deal_id,
              d.attempts, d.created_at, c.kind, c.name AS channel_name,
              c.webhook, c.secret, c.channel_key, s.keyword,
              COALESCE(NULLIF(TRIM(deals.ai_title), ''), deals.title) AS deal_title,
              deals.link AS deal_link, deals.tags, deals.ai_summary
       FROM deliveries d
       JOIN subscriptions s ON s.id = d.subscription_id AND s.enabled = 1
       JOIN channels c ON c.id = d.channel_id AND c.enabled = 1
       JOIN users u ON u.id = d.user_id AND u.disabled = 0
       JOIN deals ON deals.id = d.deal_id
       WHERE d.status = 'pending' AND d.attempts < 3
         -- 只有 AI 转写完成的条目才允许推送，避免抢发原文标题。
         AND deals.ai_at IS NOT NULL
         AND (deals.expires_at IS NULL OR deals.expires_at > ?)
         ${saturationFilter}
         ${cursorFilter}
       ORDER BY d.id ASC
       LIMIT ?`,
    )
    .all(...params) as {
    id: number;
    user_id: number;
    subscription_id: number;
    channel_id: number;
    deal_id: number;
    attempts: number;
    created_at: string;
    kind: string;
    channel_name: string;
    webhook: string;
    secret: string;
    channel_key: string;
    keyword: string;
    deal_title: string;
    deal_link: string;
    tags: string | null;
    ai_summary: string | null;
  }[];

  const credKey = channelCredentialKey();
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    subscriptionId: row.subscription_id,
    channelId: row.channel_id,
    dealId: row.deal_id,
    attempts: row.attempts,
    channelKind: row.kind as ChannelKind,
    channelName: row.channel_name,
    webhook: openSecret(row.webhook, credKey),
    secret: openSecret(row.secret, credKey),
    channelKey: openSecret(row.channel_key, credKey),
    dealTitle: row.deal_title,
    dealLink: row.deal_link,
    aiSummary: (row.ai_summary ?? '').trim(),
    keyword: row.keyword,
    tags: parseStoredTags(row.tags),
    createdAt: row.created_at,
  }));
}

/** AI 转写彻底失败（重试耗尽）的条目不再推送，避免长期占住待投递队列。 */
export function skipDeliveriesForFailedAi(): number {
  return getDb()
    .prepare(
      `UPDATE deliveries SET status = 'skipped', error = 'AI 转写失败，已放弃推送'
       WHERE status = 'pending'
         AND deal_id IN (
           SELECT id FROM deals WHERE ai_at IS NULL AND ai_attempts >= 3
         )`,
    )
    .run().changes;
}

export function countUserPushesToday(userId: number): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(*) AS count FROM deliveries
         WHERE user_id = ? AND status = 'sent' AND sent_at >= ?`,
      )
      .get(
        userId,
        new Date(`${todayKey()}T00:00:00+08:00`).toISOString(),
      ) as { count: number }
  ).count;
}

export function markDeliverySent(id: number): void {
  getDb()
    .prepare(
      "UPDATE deliveries SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?",
    )
    .run(new Date().toISOString(), id);
}

export function markDeliveryFailed(id: number, error: string): void {
  getDb()
    .prepare(
      `UPDATE deliveries
       SET attempts = attempts + 1,
           status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END,
           error = ?
       WHERE id = ?`,
    )
    .run(error.slice(0, 300), id);
}

export function listUserDeliveries(
  userId: number,
  limit = 50,
): DeliveryRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT d.id, d.deal_id, d.status, d.error, d.created_at, d.sent_at,
              s.keyword, c.name AS channel_name, c.kind,
              COALESCE(NULLIF(TRIM(deals.ai_title), ''), deals.title) AS title,
              deals.link
       FROM deliveries d
       JOIN subscriptions s ON s.id = d.subscription_id
       JOIN channels c ON c.id = d.channel_id
       JOIN deals ON deals.id = d.deal_id
       WHERE d.user_id = ?
       ORDER BY d.id DESC
       LIMIT ?`,
    )
    .all(userId, Math.min(Math.max(limit, 1), 100)) as {
    id: number;
    deal_id: number;
    status: string;
    error: string | null;
    created_at: string;
    sent_at: string | null;
    keyword: string;
    channel_name: string;
    kind: string;
    title: string;
    link: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    dealId: row.deal_id,
    title: row.title,
    link: row.link,
    keyword: row.keyword,
    channelName: row.channel_name,
    channelKind: row.kind as ChannelKind,
    status: row.status as DeliveryRecord['status'],
    error: row.error,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  }));
}

/* ------------------------------ 每日汇总 ------------------------------ */

export interface SiteDigestDeal {
  id: number;
  title: string;
  link: string;
  tags: string[];
  firstSeenAt: string;
}

/** 单条优惠的“热度”，用于日报排序。 */
export interface DealHeat {
  dealId: number;
  /** 当天有多少个不同用户的订阅命中了它。 */
  hits: number;
  /** 当天它的标签出现次数之和，代表品类热度。 */
  tagHeat: number;
  firstSeenAt: string;
}

function dayRange(date: string): { start: string; end: string } | null {
  const start = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * 计算某天的优惠热度：
 * 1) 命中订阅人数（越多人关注越热）；
 * 2) 品类热度（当天该标签出现次数之和）；
 * 3) 入库时间（越新越前）。
 * 只用当天数据，避免历史老条目被老数据顶上去。
 */
export function getDealHeatForDay(date: string): Map<number, DealHeat> {
  const range = dayRange(date);
  if (!range) return new Map();

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, tags, first_seen_at FROM deals
       WHERE first_seen_at >= ? AND first_seen_at < ?
         AND dup_of IS NULL`,
    )
    .all(range.start, range.end) as {
    id: number;
    tags: string | null;
    first_seen_at: string;
  }[];

  const tagHeat = new Map<string, number>();
  const dealTags = new Map<number, string[]>();
  for (const row of rows) {
    const tags = parseStoredTags(row.tags).map((tag) => tag.trim()).filter(Boolean);
    dealTags.set(row.id, tags);
    for (const tag of new Set(tags)) {
      tagHeat.set(tag, (tagHeat.get(tag) ?? 0) + 1);
    }
  }

  const hitRows = db
    .prepare(
      `SELECT deal_id, COUNT(DISTINCT user_id) AS hits
       FROM deliveries
       WHERE created_at >= ? AND created_at < ?
         AND status IN ('pending', 'sent', 'digested')
       GROUP BY deal_id`,
    )
    .all(range.start, range.end) as { deal_id: number; hits: number }[];
  const hits = new Map(hitRows.map((row) => [row.deal_id, row.hits]));

  const heat = new Map<number, DealHeat>();
  for (const row of rows) {
    const tags = dealTags.get(row.id) ?? [];
    heat.set(row.id, {
      dealId: row.id,
      hits: hits.get(row.id) ?? 0,
      tagHeat: tags.reduce((sum, tag) => sum + (tagHeat.get(tag) ?? 0), 0),
      firstSeenAt: row.first_seen_at,
    });
  }
  return heat;
}

/** 按热度排序：命中订阅人数 → 品类热度 → 入库时间 → id，全部递减，结果确定不随机。 */
export function sortDealsByHeat<T>(
  items: T[],
  getId: (item: T) => number,
  heat: Map<number, DealHeat>,
): T[] {
  return [...items].sort((left, right) => {
    const a = heat.get(getId(left));
    const b = heat.get(getId(right));
    const hitsDiff = (b?.hits ?? 0) - (a?.hits ?? 0);
    if (hitsDiff !== 0) return hitsDiff;
    const tagDiff = (b?.tagHeat ?? 0) - (a?.tagHeat ?? 0);
    if (tagDiff !== 0) return tagDiff;
    const timeA = a?.firstSeenAt ?? '';
    const timeB = b?.firstSeenAt ?? '';
    if (timeA !== timeB) return timeB.localeCompare(timeA);
    return getId(right) - getId(left);
  });
}

function visibleSourceIds(): string[] {
  return listSources()
    .filter((source) => source.state === 'active')
    .map((source) => source.id);
}

function todayStartIso(): string {
  return new Date(`${todayKey()}T00:00:00+08:00`).toISOString();
}

/** 有启用订阅且至少绑定一个启用渠道的用户渠道列表。 */
export function listDigestRecipients(): DigestChannelTarget[] {
  const rows = getDb()
    .prepare(
      `SELECT c.user_id, c.id AS channel_id, c.kind, c.name,
              c.webhook, c.secret, c.channel_key
       FROM channels c
       JOIN users u ON u.id = c.user_id AND u.disabled = 0
       WHERE c.enabled = 1
         AND EXISTS (
           SELECT 1 FROM subscriptions s
           WHERE s.user_id = u.id AND s.enabled = 1
         )
       ORDER BY c.user_id ASC, c.id ASC`,
    )
    .all() as {
    user_id: number;
    channel_id: number;
    kind: string;
    name: string;
    webhook: string;
    secret: string;
    channel_key: string;
  }[];

  const credKey = channelCredentialKey();
  return rows.map((row) => ({
    userId: row.user_id,
    channelId: row.channel_id,
    kind: row.kind as ChannelKind,
    name: row.name,
    webhook: openSecret(row.webhook, credKey),
    secret: openSecret(row.secret, credKey),
    channelKey: openSecret(row.channel_key, credKey),
  }));
}

export interface DigestByToken {
  token: string;
  kind: 'overflow' | 'site' | 'follow';
  digestDate: string;
  title: string;
  lines: string[];
  items: DigestItem[];
  itemCount: number;
  createdAt: string;
}

/**
 * 按 token 读取一份摘要（给推送里的网页链接用）。
 * token 是 24 位十六进制随机串，无法枚举；非法格式直接返回 null。
 */
export function getDigestByToken(token: string): DigestByToken | null {
  if (!/^[0-9a-f]{24}$/i.test(token)) return null;

  const row = getDb()
    .prepare(
      `SELECT token, kind, digest_date, title, lines, items, item_count, created_at
       FROM daily_digests WHERE token = ?`,
    )
    .get(token) as
    | {
        token: string;
        kind: string;
        digest_date: string;
        title: string;
        lines: string;
        items: string;
        item_count: number;
        created_at: string;
      }
    | undefined;

  if (!row) return null;
  return {
    token: row.token,
    kind:
      row.kind === 'site'
        ? 'site'
        : row.kind === 'follow'
          ? 'follow'
          : 'overflow',
    digestDate: row.digest_date,
    title: row.title,
    lines: parseDigestLines(row.lines),
    items: parseDigestItems(row.items),
    itemCount: row.item_count,
    createdAt: row.created_at,
  };
}

export function insertDailyDigest(input: {
  userId: number;
  channelId: number;
  kind: 'overflow' | 'site' | 'follow';
  date: string;
  title: string;
  lines: string[];
  items: DigestItem[];
}): boolean {
  const token = randomBytes(12).toString('hex');
  const result = getDb()
    .prepare(
      `INSERT OR IGNORE INTO daily_digests
         (user_id, channel_id, kind, digest_date, token, title, lines, items,
          item_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.userId,
      input.channelId,
      input.kind,
      input.date,
      token,
      input.title,
      JSON.stringify(input.lines),
      JSON.stringify(input.items),
      input.items.length,
      new Date().toISOString(),
    );
  return result.changes > 0;
}

function parseDigestLines(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (line): line is string => typeof line === 'string' && Boolean(line.trim()),
    );
  } catch {
    return [];
  }
}

function parseDigestItems(value: string): DigestItem[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const record = item as Record<string, unknown>;
        const dealId = Number(record.dealId);
        const title = typeof record.title === 'string' ? record.title : '';
        const url = typeof record.url === 'string' ? record.url : '';
        if (!Number.isInteger(dealId) || dealId <= 0 || !title || !url) {
          return null;
        }
        return { dealId, title, url };
      })
      .filter((item): item is DigestItem => Boolean(item));
  } catch {
    return [];
  }
}

export function listPendingDigests(limit = 30): PendingDigest[] {
  const rows = getDb()
    .prepare(
      `SELECT g.id, g.user_id, g.channel_id, g.kind, g.token, g.digest_date,
              g.title, g.lines, g.items, g.attempts,
              c.kind AS channel_kind, c.name AS channel_name,
              c.webhook, c.secret, c.channel_key
       FROM daily_digests g
       JOIN channels c ON c.id = g.channel_id AND c.enabled = 1
       JOIN users u ON u.id = g.user_id AND u.disabled = 0
       WHERE g.status = 'pending' AND g.attempts < 3
         AND g.digest_date = ?
       ORDER BY g.id ASC
       LIMIT ?`,
    )
    .all(todayKey(), Math.min(Math.max(limit, 1), 200)) as {
    id: number;
    user_id: number;
    channel_id: number;
    kind: string;
    token: string;
    digest_date: string;
    title: string;
    lines: string;
    items: string;
    attempts: number;
    channel_kind: string;
    channel_name: string;
    webhook: string;
    secret: string;
    channel_key: string;
  }[];

  const credKey = channelCredentialKey();
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    channelId: row.channel_id,
    kind:
      row.kind === 'site'
        ? 'site'
        : row.kind === 'follow'
          ? 'follow'
          : 'overflow',
    token: row.token,
    digestDate: row.digest_date,
    title: row.title,
    lines: parseDigestLines(row.lines),
    items: parseDigestItems(row.items),
    attempts: row.attempts,
    channelKind: row.channel_kind as ChannelKind,
    channelName: row.channel_name,
    webhook: openSecret(row.webhook, credKey),
    secret: openSecret(row.secret, credKey),
    channelKey: openSecret(row.channel_key, credKey),
  }));
}

export function markDigestSent(id: number): void {
  getDb()
    .prepare(
      "UPDATE daily_digests SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?",
    )
    .run(new Date().toISOString(), id);
}

export function markDigestFailed(id: number, error: string): void {
  getDb()
    .prepare(
      `UPDATE daily_digests
       SET attempts = attempts + 1,
           status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'pending' END,
           error = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(error.slice(0, 300), id);
}

export function markDeliveriesDigested(
  userId: number,
  channelId: number,
  dealIds: number[],
): void {
  if (dealIds.length === 0) return;
  getDb()
    .prepare(
      `UPDATE deliveries SET status = 'digested'
       WHERE user_id = ? AND channel_id = ? AND status = 'pending'
         AND deal_id IN (${dealIds.map(() => '?').join(', ')})`,
    )
    .run(userId, channelId, ...dealIds);
}

export function markDeliveriesSkipped(
  userId: number,
  channelId: number,
  dealIds: number[],
): void {
  if (dealIds.length === 0) return;
  getDb()
    .prepare(
      `UPDATE deliveries SET status = 'skipped'
       WHERE user_id = ? AND channel_id = ? AND status = 'pending'
         AND deal_id IN (${dealIds.map(() => '?').join(', ')})`,
    )
    .run(userId, channelId, ...dealIds);
}

/** 按投递记录 id 批量标记为跳过（AI 判定与他人已推内容重复时使用）。 */
export function markDeliveriesSkippedByIds(ids: number[], reason = ''): number {
  if (ids.length === 0) return 0;
  return getDb()
    .prepare(
      `UPDATE deliveries SET status = 'skipped', error = ?
       WHERE status = 'pending'
         AND id IN (${ids.map(() => '?').join(', ')})`,
    )
    .run(reason, ...ids).changes;
}

/** 入库判重候选池：最近 N 天入库条目的标题与链接。 */
export function listRecentDealTitles(
  days = 7,
  limit = 400,
): { id: number; title: string; link: string; source: string }[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return getDb()
    .prepare(
      // 已折叠的重复条目不进候选池：它们的标题与保留行相同，占位只会挤掉真正的新候选。
      `SELECT id, title, link, source FROM deals
       WHERE COALESCE(NULLIF(first_seen_at, ''), last_seen_at) >= ?
         AND dup_of IS NULL
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(since, limit) as {
    id: number;
    title: string;
    link: string;
    source: string;
  }[];
}

/** 从一批链接里挑出库里已经存在的，用于跳过重复判定的条目。 */
export function pickExistingLinks(links: string[]): Set<string> {
  const existing = new Set<string>();
  if (links.length === 0) return existing;
  const stmt = getDb().prepare('SELECT 1 AS hit FROM deals WHERE link = ?');
  for (const link of links) {
    if (stmt.get(link)) existing.add(link);
  }
  return existing;
}

/**
 * 按「规范化标题」精确召回同标题的既有条目。
 * 小红书/微博这类来源经常把同一条优惠换个账号再发一次，标题一字不差、链接不同，
 * 光靠最近的候选池容易漏掉，这里按标题精确匹配补一轮候选。
 */
export function pickDealsByTitle(
  titles: string[],
  limitPerTitle = 2,
  days = 7,
): { id: number; title: string }[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const title of titles) {
    // 与入库时的 title_key 使用同一套归一化，避免「库里带标点、查询去空格」对不上。
    const key = normalizeDealTitle(title);
    if (key.length < 6 || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  if (keys.length === 0) return [];

  const stmt = getDb().prepare(
    `SELECT id, title FROM deals
     WHERE title_key = ?
       AND dup_of IS NULL
       AND COALESCE(NULLIF(first_seen_at, ''), last_seen_at) >= ?
     ORDER BY id DESC
     LIMIT ?`,
  );

  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const matches: { id: number; title: string }[] = [];
  const ids = new Set<number>();
  for (const key of keys) {
    const rows = stmt.all(key, since, limitPerTitle) as {
      id: number;
      title: string;
    }[];
    for (const row of rows) {
      if (ids.has(row.id)) continue;
      ids.add(row.id);
      matches.push(row);
    }
  }
  return matches;
}

/** 某个用户近 N 天已经推送过的条目标题，作为推送前复核的历史上下文。 */
export function listRecentDeliveredTitles(
  userId: number,
  days = 7,
  limit = 200,
): string[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = getDb()
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(deals.ai_title), ''), deals.title) AS title
       FROM deliveries d
       JOIN deals ON deals.id = d.deal_id
       WHERE d.user_id = ? AND d.status = 'sent' AND d.sent_at >= ?
       ORDER BY d.id DESC
       LIMIT ?`,
    )
    .all(userId, since, limit) as { title: string }[];
  return rows.map((row) => row.title).filter(Boolean);
}

/**
 * 跨天、已过期或历史重复的待投递条目直接跳过，避免补推旧内容或重复推送。
 *
 * 曾经另有一个按用户清空 pending 的 `skipUserPendingDeliveries`，全仓零调用：
 * 真正在用的入口是下面这个全局版本，它同时覆盖跨天、过期、来源停用与重复四条
 * 分支。两个名字并存只会让人以为「按用户跳过」也被某处调用，故删除。
 */
export function skipStalePendingDeliveries(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const stale = db
    .prepare(
      `UPDATE deliveries SET status = 'skipped'
       WHERE status = 'pending'
         AND (
           created_at < ?
           OR deal_id IN (
             SELECT id FROM deals
             WHERE expires_at IS NOT NULL AND expires_at <= ?
           )
           OR deal_id IN (
             SELECT d.id FROM deals d
             WHERE NOT EXISTS (
               SELECT 1 FROM sources s
               WHERE s.id = d.source AND s.state = 'active' AND s.enabled = 1
             )
           )
           OR deal_id IN (
             -- 文档承诺的「历史重复」分支：去重迁移之外，运行期判重标记也要立即停止推送。
             SELECT id FROM deals WHERE dup_of IS NOT NULL
           )
         )`,
    )
    .run(todayStartIso(), now).changes;

  // 同一用户、同一渠道、同一优惠只保留最早的一条待投递记录。
  const duplicated = db
    .prepare(
      `UPDATE deliveries SET status = 'skipped'
       WHERE status = 'pending'
         AND id NOT IN (
           SELECT MIN(id) FROM deliveries
           WHERE status = 'pending'
           GROUP BY user_id, channel_id, deal_id
         )`,
    )
    .run().changes;

  return stale + duplicated;
}

export function getSiteDigestStats(): SiteDigestStats {
  const sources = visibleSourceIds();
  if (sources.length === 0) {
    return { newCount: 0, activeCount: 0, topTags: [] };
  }

  const placeholders = sources.map(() => '?').join(', ');
  const db = getDb();
  const now = new Date().toISOString();
  const start = todayStartIso();

  const activeCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM deals
         WHERE (expires_at IS NULL OR expires_at > ?)
           AND dup_of IS NULL
           AND source IN (${placeholders})`,
      )
      .get(now, ...sources) as { count: number }
  ).count;

  const newCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM deals
         WHERE dup_of IS NULL
           AND first_seen_at >= ?
           AND (expires_at IS NULL OR expires_at > ?)
           AND source IN (${placeholders})`,
      )
      .get(start, now, ...sources) as { count: number }
  ).count;

  const topTags = (
    db
      .prepare(
        `SELECT json_each.value AS tag, COUNT(*) AS count
         FROM deals d, json_each(
           CASE WHEN json_valid(d.tags) THEN d.tags ELSE '[]' END
         )
         WHERE ${DEAL_IN_RETENTION}
           AND ${DEAL_ACTIVE}
           AND ${DEAL_NOT_DUPLICATE}
           AND d.source IN (${placeholders})
           AND length(json_each.value) BETWEEN 2 AND 12
         GROUP BY json_each.value
         ORDER BY count DESC, tag ASC
         LIMIT 5`,
      )
      .all(start, now, ...sources) as { tag: string; count: number }[]
  ).map((row) => row.tag);

  return { newCount, activeCount, topTags };
}

export interface FollowedDeal {
  dealId: number;
  title: string;
  link: string;
  tags: string[];
}

/**
 * 今日 0 点到现在，每个用户因订阅命中而入队的优惠，按用户聚合。
 * 同一条优惠命中同一用户的多个订阅时只保留一条（按 dealId 去重）。
 */
export function listTodayFollowedDeals(): Map<number, FollowedDeal[]> {
  const rows = getDb()
    .prepare(
      `SELECT d.user_id, dl.id AS deal_id,
              COALESCE(NULLIF(TRIM(dl.ai_title), ''), dl.title) AS title,
              dl.link, dl.tags
       FROM deliveries d
       JOIN deals dl ON dl.id = d.deal_id
       WHERE d.created_at >= ?
         AND dl.dup_of IS NULL
         AND (dl.expires_at IS NULL OR dl.expires_at > ?)
       ORDER BY d.user_id ASC, dl.first_seen_at DESC, dl.id DESC`,
    )
    .all(todayStartIso(), new Date().toISOString()) as {
    user_id: number;
    deal_id: number;
    title: string;
    link: string;
    tags: string | null;
  }[];

  const byUser = new Map<number, FollowedDeal[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.user_id}:${row.deal_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byUser.get(row.user_id) ?? [];
    list.push({
      dealId: row.deal_id,
      title: row.title.trim(),
      link: row.link,
      tags: parseStoredTags(row.tags),
    });
    byUser.set(row.user_id, list);
  }
  return byUser;
}

export function listTodayDealsForDigest(limit = 40): SiteDigestDeal[] {
  const sources = visibleSourceIds();
  if (sources.length === 0) return [];

  const rows = getDb()
    .prepare(
      `SELECT id, COALESCE(NULLIF(TRIM(ai_title), ''), title) AS title, link, tags,
              first_seen_at
       FROM deals
       WHERE first_seen_at >= ?
         AND (expires_at IS NULL OR expires_at > ?)
         AND dup_of IS NULL
         AND source IN (${sources.map(() => '?').join(', ')})
       ORDER BY first_seen_at DESC, id DESC
       LIMIT ?`,
    )
    .all(
      todayStartIso(),
      new Date().toISOString(),
      ...sources,
      Math.min(Math.max(limit, 1), 200),
    ) as { id: number; title: string; link: string; tags: string | null; first_seen_at: string }[];

  return rows.map((row) => ({
    id: row.id,
    title: row.title.trim(),
    link: row.link,
    tags: parseStoredTags(row.tags),
    firstSeenAt: row.first_seen_at,
  }));
}

export function getDigestLastRun(
  kind: 'overflow' | 'site' | 'follow',
): string | null {
  return getSetting(`digest:last:${kind}`);
}

export function setDigestLastRun(
  kind: 'overflow' | 'site' | 'follow',
  date: string,
): void {
  setSetting(`digest:last:${kind}`, date);
}

export function pruneDailyDigests(days = 30): void {
  const cutoff = new Date(
    Date.now() - Math.min(Math.max(days, 1), 365) * 24 * 60 * 60 * 1000,
  ).toISOString();
  getDb()
    .prepare('DELETE FROM daily_digests WHERE created_at < ?')
    .run(cutoff);
}

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function getPublicDigest(date: string): PublicDigest | null {
  const row = getDb()
    .prepare(
      `SELECT digest_date, title, stats, tags, groups
       FROM public_digests WHERE digest_date = ?`,
    )
    .get(date) as
    | {
        digest_date: string;
        title: string;
        stats: string;
        tags: string;
        groups: string;
      }
    | undefined;
  if (!row) return null;

  return {
    date: row.digest_date,
    title: row.title,
    stats: parseJsonArray<string>(row.stats),
    tags: parseJsonArray<{ tag: string; count: number }>(row.tags),
    groups: parseJsonArray<{
      tag: string;
      count: number;
      items: PublicDigest['groups'][number]['items'];
    }>(row.groups),
  };
}

export function savePublicDigest(digest: PublicDigest): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO public_digests
         (digest_date, title, stats, tags, groups, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(digest_date) DO UPDATE SET
         title = excluded.title,
         stats = excluded.stats,
         tags = excluded.tags,
         groups = excluded.groups,
         updated_at = excluded.updated_at`,
    )
    .run(
      digest.date,
      digest.title,
      JSON.stringify(digest.stats),
      JSON.stringify(digest.tags),
      JSON.stringify(digest.groups),
      now,
      now,
    );
}

/** 读取某天（北京时间）收录的优惠，用于生成公开汇总快照。 */
export function listDealsForPublicDigest(date: string): PublicDigestDeal[] {
  const start = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(start.getTime())) return [];
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const rows = getDb()
    .prepare(
      `SELECT d.id, COALESCE(NULLIF(TRIM(d.ai_title), ''), d.title) AS title,
              d.source, d.tags, d.expires_at, d.first_seen_at
       FROM deals d
       JOIN sources s ON s.id = d.source AND s.enabled = 1 AND s.state = 'active'
       WHERE ${DEAL_IN_RETENTION} AND d.first_seen_at < ?
         AND ${DEAL_NOT_DUPLICATE}
       ORDER BY d.first_seen_at DESC, d.id DESC
       LIMIT 1500`,
    )
    .all(start.toISOString(), end.toISOString()) as {
    id: number;
    title: string;
    source: string;
    tags: string | null;
    expires_at: string | null;
    first_seen_at: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    title: row.title.trim(),
    source: row.source,
    tags: parseStoredTags(row.tags),
    expiresAt: row.expires_at,
    firstSeenAt: row.first_seen_at,
  }));
}

/** 详情页「相关优惠」：同标签、未到期，并且排除被判重隐藏的条目。 */
export function getRelatedDeals(
  dealId: number,
  tags: string[],
  limit = 3,
): RelatedDeal[] {
  if (tags.length === 0) return [];

  const params: (string | number)[] = [
    dealId,
    new Date().toISOString(),
    ...tags,
  ];

  const rows = getDb()
    .prepare(
      `SELECT deals.id,
              COALESCE(NULLIF(TRIM(deals.ai_title), ''), deals.title) AS title,
              deals.source
       FROM deals
       JOIN sources s ON s.id = deals.source AND s.enabled = 1 AND s.state = 'active'
       WHERE deals.id != ?
         AND (deals.expires_at IS NULL OR deals.expires_at > ?)
         AND deals.dup_of IS NULL
         AND EXISTS (
           SELECT 1 FROM json_each(
             CASE WHEN json_valid(deals.tags) THEN deals.tags ELSE '[]' END
           ) WHERE value IN (${tags
             .map(() => '?')
             .join(', ')})
         )
       ORDER BY deals.first_seen_at DESC, deals.id DESC
       LIMIT ?`,
    )
    .all(...params, Math.min(Math.max(limit, 1), 6)) as {
    id: number;
    title: string;
    source: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    title: row.title.trim(),
    source: row.source,
  }));
}
