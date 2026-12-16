import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getDealsList, getDealsMeta } from '@/lib/db';
import {
  getAiSearchDays,
  getKeywordSearchDays,
  getRuntimeBool,
  getRuntimeEnvNumber,
  getSiteSettings,
} from '@/lib/runtime-settings';
import { checkGlobalRateLimit, checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { isFetching } from '@/lib/scheduler';
import { TAG_MAX_LENGTH, TAG_MIN_LENGTH } from '@/lib/text-limits';

/** 单次请求最多解析的品类偏好标签数，多余部分直接丢弃，避免超长 querystring 放大查询。 */
const REQUEST_TAGS_MAX = 8;

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function parseList(value: string | null, max: number): string[] | null {
  if (!value) return null;
  const list = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);
  return list.length > 0 ? list : null;
}

function parseIds(value: string | null): number[] | null {
  if (!value) return null;

  const ids: number[] = [];
  const seen = new Set<number>();
  for (const raw of value.split(',')) {
    const id = Number(raw.trim());
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= 500) break;
  }

  return ids;
}

/** 品类偏好标签：去重、限制长度与数量，异常值直接丢弃。 */
function parseTags(raw: string | null): string[] | null {
  if (!raw) return null;

  const tags: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const tag = part.trim();
    if (tag.length < TAG_MIN_LENGTH || tag.length > TAG_MAX_LENGTH || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= REQUEST_TAGS_MAX) break;
  }

  return tags.length > 0 ? tags : null;
}

export async function GET(request: NextRequest) {
  // 公开读接口此前既无限流也无限流兜底，
  // 单个客户端即可高频触发 getDealsMeta + getDealsList 的 SQLite 查询（DB 放大 / 刷取）。
  // 与 /api/search 同构：先全站兜底桶（防指纹轮换），再客户端桶（默认 120 次/分钟）。
  if (getRuntimeBool('RATE_LIMIT_ENABLED', true)) {
    const limit = getRuntimeEnvNumber(
      'DEALS_RATE_LIMIT_PER_MINUTE',
      120,
      1,
      3000,
    );
    const global = checkGlobalRateLimit('deals', Math.max(limit * 10, 600));
    if (!global.ok) {
      return NextResponse.json(
        { error: '请求过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(global.retryAfter) },
        },
      );
    }
    const perClient = checkRateLimit(`deals:${getClientIp(request)}`, limit);
    if (!perClient.ok) {
      return NextResponse.json(
        { error: '请求过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(perClient.retryAfter) },
        },
      );
    }
  }

  const params = request.nextUrl.searchParams;
  const metaOnly = params.get('metaOnly') === '1';

  const meta = getDealsMeta();
  const list = metaOnly
    ? { items: [], total: 0, hasMore: false, nextCursor: null }
    : getDealsList({
        limit: Number(params.get('limit')) || 40,
        cursor: params.get('cursor'),
        sources: parseList(params.get('sources'), 50),
        onlyNew: params.get('onlyNew') === '1',
        ids: parseIds(params.get('ids')),
        preferTags: parseTags(params.get('preferTags')),
      });

  const body = JSON.stringify({
    ...meta,
    fetching: isFetching(),
    site: getSiteSettings(),
    searchWindows: {
      ai: getAiSearchDays(),
      keyword: getKeywordSearchDays(),
    },
    ...list,
  });

  const etag = `W/"${createHash('sha1').update(body).digest('base64url')}"`;

  if (
    getRuntimeBool('API_ETAG_ENABLED', true) &&
    request.headers.get('if-none-match') === etag
  ) {
    return new NextResponse(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'no-store' },
    });
  }

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ETag: etag,
    },
  });
}
