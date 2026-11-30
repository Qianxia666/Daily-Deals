import { NextResponse, type NextRequest } from 'next/server';
import { isAdmin } from '@/lib/admin';
import { cancelImportJob, getImportJob } from '@/lib/source-ai';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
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
  return NextResponse.json(
    { job },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/** 取消正在分析的任务。 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const { id } = await context.params;
  const cancelled = cancelImportJob(id);
  return NextResponse.json({ cancelled, job: getImportJob(id) });
}
