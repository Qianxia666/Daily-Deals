import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import {
  getRuntimeEnvRaw,
  getSource,
  listSources,
  markRecentDealsForRetag,
  retainPromotedTags,
  saveAnnouncement,
  saveSourceSettings,
  type SourceSettingsInput,
} from '@/lib/db';
import {
  getAdminPayload,
  getRuntimeBool,
  getRuntimeEnvNumber,
  getSavedTagVocabulary,
  saveRuntimeSettings,
} from '@/lib/runtime-settings';
import { startTagBackfill } from '@/lib/llm';
import { isAbsoluteHttpUrl } from '@/lib/safe-href';
import { normalizeRefreshMinutes } from '@/lib/sources';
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

  // 公告只做解析，不在校验前落库：否则后续 sources / runtimeEnv 校验失败返回
  // 400 时公告已经被提前发布（一次请求部分生效的半成品状态）。
  let announcement: { enabled: boolean; text: string } | null = null;
  if (body.announcement) {
    announcement = {
      enabled: body.announcement.enabled === true,
      text:
        typeof body.announcement.text === 'string'
          ? body.announcement.text
          : '',
    };
  }

  // 来源同样只做校验与规整，落库留到所有校验通过之后。
  let pendingSources: SourceSettingsInput[] | null = null;
  if (Array.isArray(body.sources)) {
    const existing = new Set(listSources().map((source) => source.id));
    const seen = new Set<string>();
    const cleaned: SourceSettingsInput[] = [];

    for (const item of body.sources) {
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!existing.has(id) || seen.has(id)) continue;
      seen.add(id);

      const refreshMinutes = normalizeRefreshMinutes(item.refreshMinutes);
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
      if (url !== undefined && !isAbsoluteHttpUrl(url)) {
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

    pendingSources = cleaned;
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

    // 词表以管理员这次提交的为准：不在其中的转正标签一并移除，
    // 否则旧词会被合并回来，看起来像「词表改不过来」。
    if (nextVocabulary !== previousVocabulary) {
      const dropped = retainPromotedTags(getSavedTagVocabulary());
      if (dropped > 0) {
        console.log(`[tags] 词表已更新，移除 ${dropped} 个不在新词表里的转正标签`);
      }
    }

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

  // 校验全部通过后才落库：来源、公告都放在运行时设置之后，保证一次请求要么
  // 整体生效、要么整体不生效（运行时设置本身也是先全量校验再写入）。
  if (pendingSources) {
    saveSourceSettings(pendingSources);
  }
  if (announcement) {
    saveAnnouncement(announcement.enabled, announcement.text);
  }

  return NextResponse.json(getAdminPayload());
}
