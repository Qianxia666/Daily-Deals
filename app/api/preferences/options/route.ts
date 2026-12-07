import { NextResponse } from 'next/server';
import { getPreferenceOptions } from '@/lib/preference-options';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * 「猜你喜欢」品类选项。每次打开面板都现取，后台改了词表不需要重启或刷新首页。
 */
export async function GET() {
  const options = getPreferenceOptions();

  return NextResponse.json(
    { options },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
