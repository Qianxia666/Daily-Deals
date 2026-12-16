import { NextResponse, type NextRequest } from 'next/server';
import { checkGlobalRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * CSP 违反上报接收端。
 * 上报内容由浏览器生成、任何站点都能伪造，因此这里只做三件事：
 * 限流、限制体积、读取后丢弃。不落库、不回显、不写日志，
 * 避免日志注入与磁盘被灌满。
 */
const MAX_BODY_BYTES = 8_192;

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!checkGlobalRateLimit('csp-report', 60).ok) {
    return new NextResponse(null, { status: 429 });
  }

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) {
      return new NextResponse(null, { status: 413 });
    }
  } catch {
    // 读取失败同样直接丢弃：上报端点不向客户端暴露任何信息。
  }

  return new NextResponse(null, { status: 204 });
}
