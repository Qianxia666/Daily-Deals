import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { createSource, getSource } from '@/lib/db';
import { assertPublicUrl } from '@/lib/http';
import { getAdminPayload } from '@/lib/runtime-settings';
import { getImportJob, suggestSourceId } from '@/lib/source-ai';
import { normalizeRefreshMinutes } from '@/lib/sources';
import type { SourceKind } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** resolveTarget 抛出的、可以原样回显给管理员的校验原因（不含主机名/IP）。 */
const SAFE_URL_ERRORS = new Set([
  '不支持的协议',
  '目标主机不允许',
  '目标地址位于内网或保留网段',
]);

/** 确认添加：按预览结果落库成正式来源。 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const { id } = await context.params;
  const job = getImportJob(id);
  if (!job) {
    return NextResponse.json({ error: '任务不存在或已过期' }, { status: 404 });
  }
  if (job.status !== 'done' || !job.result) {
    return NextResponse.json({ error: '任务还没有完成，无法添加' }, { status: 409 });
  }

  const body = (await request.json().catch(() => null)) as
    | {
        name?: unknown;
        id?: unknown;
        refreshMinutes?: unknown;
        url?: unknown;
        fetchUrl?: unknown;
        kind?: unknown;
        config?: unknown;
      }
    | null;

  const result = job.result;
  const name =
    (typeof body?.name === 'string' ? body.name.trim() : '') || result.name;
  if (name.length < 1 || name.length > 30) {
    return NextResponse.json({ error: '来源名称需为 1–30 个字符' }, { status: 400 });
  }

  const refreshMinutes =
    body && 'refreshMinutes' in body
      ? normalizeRefreshMinutes(body.refreshMinutes)
      : result.refreshMinutes;
  if (refreshMinutes === undefined) {
    return NextResponse.json(
      { error: '刷新间隔需为 5–1440 分钟，或留空使用全局间隔' },
      { status: 400 },
    );
  }

  const fetchUrl =
    (typeof body?.fetchUrl === 'string' && body.fetchUrl.trim()) ||
    result.fetchUrl;

  // DD-SEC 修复：写库前先过一遍出站 URL 校验。原先这里完全没有校验，
  // 像 `fetch://x`、`http://127.0.0.1:8080` 这类地址会被原样 createSource 落库，
  // 直到抓取调度（lib/http.ts:resolveTarget）才报错，留下一条永远抓不到数据的来源。
  // 这里复用同一个 assertPublicUrl（协议 + 主机黑名单 + 全部 A/AAAA 解析结果），
  // 非法则 400 且不写库；抓取期 resolveTarget 仍会再校验并 pin 地址，
  // 防护层次只增不减（DNS 重绑定窗口仍由抓取期的 pin 兜住）。
  try {
    await assertPublicUrl(fetchUrl);
  } catch (error) {
    const reason =
      error instanceof Error && SAFE_URL_ERRORS.has(error.message)
        ? error.message
        : '';
    return NextResponse.json(
      {
        error: reason
          ? `抓取地址不可用：${reason}`
          : '抓取地址不可用，需要可公网访问的 http(s) 地址',
      },
      { status: 400 },
    );
  }

  const kind: SourceKind = result.kind;
  const config = kind === 'ai_html' ? result.config : null;

  let sourceId =
    (typeof body?.id === 'string' && body.id.trim().toLowerCase()) ||
    suggestSourceId({ ...result, fetchUrl, url: fetchUrl });
  if (!SLUG_PATTERN.test(sourceId)) {
    sourceId = `site-${Date.now().toString(36)}`;
  }

  // 标识被占用（且不是「已移除」可恢复的那种）时自动追加后缀，避免直接报错。
  const existing = getSource(sourceId);
  if (existing && existing.state !== 'removed') {
    sourceId = `${sourceId.slice(0, 30)}-${Date.now().toString(36).slice(-4)}`;
  }

  const created = createSource({
    id: sourceId,
    name,
    url: fetchUrl,
    kind,
    refreshMinutes,
    state: 'active',
    proxy: 'inherit',
    config,
  });
  if (!created) {
    return NextResponse.json({ error: '标识已存在，请换一个' }, { status: 409 });
  }

  return NextResponse.json({ source: created, ...getAdminPayload() });
}
