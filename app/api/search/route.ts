/**
 * POST /api/search
 *
 * 只做五件事：限流 → 校验 body 体积 → 解析 body → 调三段流水线 → 包装响应。
 * 具体逻辑见 lib/search/：
 *   plan.ts      请求解析与配置快照（parseSearchQuery）
 *   recall.ts    全文/改写召回（recallCandidates）
 *   rank.ts      新鲜度排序、来源配额、空态与标签建议
 *   pipeline.ts  编排（限流、标签分支、AI 鉴权配额、排序分页）
 *
 * 为什么拆：原文件 936 行把限流、配额、召回、排序、文案全部挤在 POST 里，
 * 纯函数既不能单独测，也没有边界。现在每段都能脱离 HTTP 单测，
 * 而 HTTP 契约由 tests/search-route.test.ts 的 12 个用例继续钉住。
 */
import { NextResponse, type NextRequest } from 'next/server';

import {
  authorizeAiSearch,
  enforceSearchRateLimit,
  errorOutcome,
  parseSearchQuery,
  rankAndPaginate,
  recallCandidates,
  runTagSearch,
  type SearchBody,
  type SearchOutcome,
} from '@/lib/search/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * 请求体上限。
 * 这个接口的字段只有 query/mode/tag/windowDays，query 还会被截断到 80 字符，
 * 16KB 对正常请求已极度宽松；超过即 413，避免未认证请求用超大 body 撑爆内存。
 */
const MAX_SEARCH_BODY_BYTES = 16 * 1024;

const TOO_LARGE_PAYLOAD = { error: '请求体过大' } as const;

/**
 * 有上限地读取 body：按块累计字节数，一超过 limit 立刻 cancel 整个流，
 * 因此 chunked（无 content-length）请求也只会被缓冲到 limit 附近，不会整包进内存。
 */
async function readBodyWithLimit(
  request: NextRequest,
  limit: number,
): Promise<{ text: string; tooLarge: boolean }> {
  const stream = request.body;
  if (!stream) return { text: '', tooLarge: false };

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return { text: '', tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    // 读流异常（客户端中断等）等价于 body 不可解析，交给上层按非法 JSON 处理。
    return { text: '', tooLarge: false };
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(merged), tooLarge: false };
}

/** SearchOutcome → HTTP 响应；headers 缺省时不再拼 Cache-Control。 */
function send(outcome: SearchOutcome): NextResponse {
  return NextResponse.json(outcome.payload, {
    status: outcome.status,
    ...(outcome.headers ? { headers: outcome.headers } : {}),
  });
}

export async function POST(request: NextRequest) {
  const limited = enforceSearchRateLimit(request);
  if (limited) return send(limited);

  // 体积判断必须在解析之前：
  // 1) 有 content-length 就先用它快速拒绝，连 body 都不读；
  // 2) chunked 请求没有 content-length，由 readBodyWithLimit 边读边计数兜底。
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null && Number(declaredLength) > MAX_SEARCH_BODY_BYTES) {
    return send(errorOutcome(413, TOO_LARGE_PAYLOAD));
  }
  const { text, tooLarge } = await readBodyWithLimit(
    request,
    MAX_SEARCH_BODY_BYTES,
  );
  if (tooLarge) return send(errorOutcome(413, TOO_LARGE_PAYLOAD));

  // 非法 JSON body 与空 body 等价：交给 parseSearchQuery 判空后统一返回 400。
  let body: SearchBody | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as SearchBody;
    } catch {
      body = null;
    }
  }
  const plan = parseSearchQuery(body);
  if (!plan) {
    // 走 send() + errorOutcome：错误响应同样带 Cache-Control: no-store，
    // 与其他分支共用同一套响应包装，避免出现「唯一一条绕过包装」的路径。
    return send(errorOutcome(400, { error: '请输入搜索内容' }));
  }

  const tagOutcome = runTagSearch(plan);
  if (tagOutcome) return send(tagOutcome);

  // AI 搜索需登录 + 配额；命中缓存或配额用尽时直接返回。
  const auth = await authorizeAiSearch(plan);
  if (auth.outcome) return send(auth.outcome);

  const recall = await recallCandidates(plan);
  return send(await rankAndPaginate(plan, recall, auth.actor));
}
