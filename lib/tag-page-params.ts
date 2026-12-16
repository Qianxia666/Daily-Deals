/**
 * `app/tag/[tag]/page.tsx` 的 `?page=` 解析。
 *
 * 放在 lib 而非 page 内：Next.js 的 page 模块只允许导出框架约定的符号，
 * 额外导出会被构建期校验拒绝；纯函数下沉后既能在 RSC 里调用，也能被探针直接 import 验证。
 */

/** 分页上限：远高于任何真实页数，仅用于挡住 Infinity / 1e400 这类越界值。 */
export const TAG_PAGE_MAX = 10000;

/**
 * 把 `searchParams.page` 归一化为 `[1, TAG_PAGE_MAX]` 内的整数。
 *
 * - 重复 query 时 Next 给出 string[]，取首个元素
 * - 非数字（`abc`、空串）→ 1
 * - `Infinity` / `1e400`（`Number` 后为非有限值）→ 上限/下限，**不**走 notFound，
 *   避免改变「无数据才 404」的既有语义
 * - 小数截断（`3.9` → 3）
 * - 小于 1（含负数、0）→ 1
 */
export function parseTagPageParam(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return 1;

  const parsed = Number(value);
  if (Number.isNaN(parsed)) return 1;
  // 非有限值必须在此拦下：否则 (page - 1) * PAGE_SIZE 会得到 Infinity 并被绑进 SQLite
  if (!Number.isFinite(parsed)) return parsed > 0 ? TAG_PAGE_MAX : 1;

  const page = Math.trunc(parsed);
  if (page < 1) return 1;
  if (page > TAG_PAGE_MAX) return TAG_PAGE_MAX;
  return page;
}
