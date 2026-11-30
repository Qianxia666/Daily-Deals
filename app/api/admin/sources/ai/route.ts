import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { startImportJob } from '@/lib/source-ai';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** 用一句话添加来源：创建一个分析任务，立即返回任务 id 供前端轮询进度。 */
export async function POST(request: NextRequest) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { text?: unknown }
    | null;
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (text.length < 4) {
    return NextResponse.json(
      { error: '请用一句话描述要添加的网站，例如「添加什么值得买 https://post.smzdm.com/ 每 60 分钟」' },
      { status: 400 },
    );
  }
  if (text.length > 500) {
    return NextResponse.json({ error: '描述太长了，请控制在 500 字以内' }, { status: 400 });
  }

  const job = startImportJob(text);
  return NextResponse.json({ job });
}
