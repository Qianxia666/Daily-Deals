import Link from 'next/link';
import { getPopularTags } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { DealsApp } from '@/components/deals-app';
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

  // 「猜你喜欢」按库内实际条数排序，0 条的品类排在后面。
  const popularTags = getPopularTags(1000);
  const countMap = new Map(
    popularTags.map((item) => [item.tag, item.count]),
  );
  // 「猜你喜欢」按库内实际条数排序；条数相同（尤其是 0 条的新词）按词表顺序，
  // 这样后台新增的品类词不会因为字典序被挤到最后，看起来像没生效。
  const vocabularyIndex = new Map(vocabulary.map((tag, index) => [tag, index]));
  const tagOptions = vocabulary
    .map((tag) => ({ tag, count: countMap.get(tag) ?? 0 }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        (vocabularyIndex.get(a.tag) ?? 0) -
          (vocabularyIndex.get(b.tag) ?? 0),
    );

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
              <h2 className="text-[13px] font-semibold text-slate-500">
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
                    <span className="ml-1.5 text-slate-400 tabular-nums">
                      {item.count}
                    </span>
                  </Link>
                ))}
              </div>
            </>
          ) : null}
          <p className="mt-8 text-[13px] text-slate-500">
            只展示真实抓取到的优惠，不生成示例数据。
            <a
              href="https://github.com/Qianxia666/Daily-Deals"
              target="_blank"
              rel="noreferrer"
              className="ml-2 text-ink underline-offset-4 hover:underline"
            >
              GitHub 仓库 ↗
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
