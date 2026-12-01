import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import {
  getRuntimeEnvRaw,
  getSource,
  listSources,
  markRecentDealsForRetag,
  saveAnnouncement,
  saveSourceSettings,
  type SourceSettingsInput,
} from '@/lib/db';
import {
  getAdminPayload,
  getRuntimeBool,
  getRuntimeEnvNumber,
  saveRuntimeSettings,
} from '@/lib/runtime-settings';
import { startTagBackfill } from '@/lib/llm';
import type { SourceKind, SourceState } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const KINDS: SourceKind[] = [
  'rss',
  'epic',
  'linuxdo',
  'xianbao',
  'sina_weibo',
  'ai_html',
];
const STATES: SourceState[] = ['active', 'paused', 'removed'];

interface SourceBody {
  id?: unknown;
  state?: unknown;
  hidden?: unknown;
  refreshMinutes?: unknown;
  name?: unknown;
  url?: unknown;
  kind?: unknown;
  proxy?: unknown;
}

interface SettingsBody {
  announcement?: { enabled?: unknown; text?: unknown };
  sources?: SourceBody[];
  runtimeEnv?: Record<string, unknown>;
}

function normalizeRefresh(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  const rounded = Math.round(parsed);
  if (rounded < 5 || rounded > 1440) return undefined;
  return rounded;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | SettingsBody
    | null;

  if (!body) {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }

  if (body.announcement) {
    const enabled = body.announcement.enabled === true;
    const text =
      typeof body.announcement.text === 'string'
        ? body.announcement.text
        : '';
    saveAnnouncement(enabled, text);
  }

  if (Array.isArray(body.sources)) {
    const existing = new Set(listSources().map((source) => source.id));
    const seen = new Set<string>();
    const cleaned: SourceSettingsInput[] = [];

    for (const item of body.sources) {
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!existing.has(id) || seen.has(id)) continue;
      seen.add(id);

      const refreshMinutes = normalizeRefresh(item.refreshMinutes);
      if (refreshMinutes === undefined) {
        return NextResponse.json(
          { error: '刷新间隔需为 5–1440 分钟，或留空使用全局间隔' },
          { status: 400 },
        );
      }

      const stored = getSource(id)!;
      const name =
        typeof item.name === 'string' ? item.name.trim() : undefined;
      if (name !== undefined && (name.length < 1 || name.length > 30)) {
        return NextResponse.json(
          { error: '来源名称需为 1–30 个字符' },
          { status: 400 },
        );
      }

      const url = typeof item.url === 'string' ? item.url.trim() : undefined;
      if (url !== undefined && !isHttpUrl(url)) {
        return NextResponse.json(
          { error: '来源链接必须是 http/https 地址' },
          { status: 400 },
        );
      }

      const kind =
        typeof item.kind === 'string' &&
        KINDS.includes(item.kind as SourceKind)
          ? (item.kind as SourceKind)
          : undefined;

      if (
        kind &&
        stored.builtin &&
        (stored.kind === 'linuxdo' ||
          stored.kind === 'xianbao' ||
          stored.kind === 'sina_weibo') &&
        kind !== stored.kind
      ) {
        return NextResponse.json(
          { error: '该内置来源使用专用解析器，不能修改类型' },
          { status: 400 },
        );
      }

      // 兼容旧版只传 hidden 的请求；否则以 state 为准。
      const state: SourceState =
        typeof item.state === 'string' &&
        STATES.includes(item.state as SourceState)
          ? (item.state as SourceState)
          : item.hidden === true
            ? 'paused'
            : 'active';

      const proxy =
        item.proxy === 'inherit' || item.proxy === 'on' || item.proxy === 'off'
          ? item.proxy
          : undefined;

      cleaned.push({
        id,
        state,
        refreshMinutes,
        name,
        url,
        kind,
        proxy,
      });
    }

    if (cleaned.length !== existing.size) {
      return NextResponse.json(
        { error: '来源配置不完整，请刷新后台后重试' },
        { status: 400 },
      );
    }

    saveSourceSettings(cleaned);
  }

  if (body.runtimeEnv && typeof body.runtimeEnv === 'object') {
    const previousVocabulary = (getRuntimeEnvRaw('AI_TAG_VOCABULARY') ?? '').trim();
    const error = saveRuntimeSettings(body.runtimeEnv);
    if (error) {
      return NextResponse.json({ error }, { status: 400 });
    }

    // 词表变了就把最近一批条目标记为待重标：新加的品类词才会逐渐有内容，
    // 否则主页「猜你喜欢」里新词永远是 0 条，看起来像没更新。
    const nextVocabulary = (getRuntimeEnvRaw('AI_TAG_VOCABULARY') ?? '').trim();
    if (
      nextVocabulary !== previousVocabulary &&
      getRuntimeBool('AI_TAGS_RETAG_ON_VOCAB_CHANGE', true)
    ) {
      const limit = getRuntimeEnvNumber('AI_TAGS_RETAG_LIMIT', 300, 50, 2000);
      const queued = markRecentDealsForRetag(limit);
      if (queued > 0) {
        startTagBackfill();
        console.log(
          `[tags] 词表更新，重新打标 ${queued} 条（上限 ${limit}）`,
        );
      }
    }
  }

  return NextResponse.json(getAdminPayload());
}
