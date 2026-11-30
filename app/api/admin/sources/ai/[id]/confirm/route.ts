import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { createSource, getSource } from '@/lib/db';
import { getAdminPayload } from '@/lib/runtime-settings';
import { getImportJob, suggestSourceId } from '@/lib/source-ai';
import type { SourceKind } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

function normalizeRefresh(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  const rounded = Math.round(parsed);
  if (rounded < 5 || rounded > 1440) return undefined;
  return rounded;
}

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
      ? normalizeRefresh(body.refreshMinutes)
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
