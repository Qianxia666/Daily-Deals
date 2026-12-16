import Link from 'next/link';
import { getPopularTags } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { DealsApp } from '@/components/deals-app';
import { getPreferenceOptions } from '@/lib/preference-options';
import { getAiTagVocabulary, getSiteSettings } from '@/lib/runtime-settings';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await getCurrentUser();

  // 每次请求随机取一个品类标签做搜索占位词，刷新即换。
  const vocabulary = getAiTagVocabulary();
  const placeholderTag =
    vocabulary.length > 0
      ? vocabulary[Math.floor(Math.random() * vocabulary.length)]
      : '';

  // 「猜你喜欢」的可选品类来自后台词表，页面与 /api/preferences/options 共用同一份实现。
  const tagOptions = getPreferenceOptions();
  const popularTags = getPopularTags(1000);

  // 页脚分类入口：服务端渲染，方便搜索引擎顺着链接抓到标签页与详情页。
  const hotTags = popularTags
    .filter((item) => item.count >= 5)
    .slice(0, 30);

  return (
    <>
      <DealsApp
        initialSite={getSiteSettings()}
        placeholderTag={placeholderTag}
        tagOptions={tagOptions}
        currentUserEmail={user?.email ?? null}
      />
      <footer className="border-t border-line px-4 pb-32 pt-8 sm:px-6 md:pb-10">
        <div className="mx-auto w-full max-w-6xl">
          {hotTags.length > 0 ? (
            <>
              <h2 className="text-caption font-semibold text-slate-500">
                热门分类
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {hotTags.map((item) => (
                  <Link
                    key={item.tag}
                    href={`/tag/${encodeURIComponent(item.tag)}`}
                    className="rounded-full bg-slate-100 px-3.5 py-1.5 text-sm text-slate-600 transition-colors hover:bg-slate-200 hover:text-ink"
                  >
                    {item.tag}
                    <span className="ml-1.5 text-slate-600 tabular-nums">
                      {item.count}
                    </span>
                  </Link>
                ))}
              </div>
            </>
          ) : null}
          <p className="mt-8 text-caption text-slate-500">
            只展示真实抓取到的优惠，不生成示例数据。
            <a
              href="https://github.com/Qianxia666/Daily-Deals"
              target="_blank"
              rel="noopener noreferrer"
              className="ml-2 text-ink underline-offset-4 hover:underline"
            >
              GitHub 仓库 ↗
              <span className="sr-only">（在新窗口打开）</span>
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
