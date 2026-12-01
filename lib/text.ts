/**
 * 判重用的文本归一化工具。
 *
 * 目的：把「看起来是同一件事」的标题与链接归一成同一个 key，
 * 让入库前可以用一次等值查询挡住绝大部分重复，且不花 AI token。
 */

/** 常见追踪参数，判重时应忽略。 */
const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'spm',
  'scm',
  'from',
  'from_source',
  'share',
  'share_token',
  'share_from',
  'ref',
  'referrer',
  'fbclid',
  'gclid',
  'yclid',
  'scene',
  'srcid',
  'tt_from',
  'isappinstalled',
  'clicktime',
  'enterid',
]);

/**
 * 标题归一化：
 * - NFKC 统一全角/半角（（）→()、ｍ→m）
 * - 转小写、去掉所有空白
 * - 去掉标点、符号、emoji，只留文字与数字
 *
 * 例：「【Crab ai】狂送 10,000+ 刀」与「Crab ai 狂送 10000+ 刀」
 * 归一后只差数字写法，能命中同一条；而价格不同的两条会保留差异，不会被误合并。
 */
export function normalizeDealTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 链接归一化：去掉 #锚点、追踪参数、www 前缀、末尾斜杠，参数排序。 */
export function canonicalLinkKey(link: string): string {
  const raw = link.trim();
  try {
    const url = new URL(raw);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');

    const params: [string, string][] = [];
    for (const [key, value] of url.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) continue;
      params.push([key, value]);
    }
    params.sort((left, right) => left[0].localeCompare(right[0]));

    const search = new URLSearchParams();
    for (const [key, value] of params) search.append(key, value);

    let path = url.pathname.replace(/\/+$/, '');
    if (!path) path = '/';
    const port = url.port ? `:${url.port}` : '';
    const query = search.toString();
    return `${url.protocol}//${url.hostname}${port}${path}${query ? `?${query}` : ''}`;
  } catch {
    // 不是标准 URL（极少见）时退回原始字符串，至少能保证完全相同的链接能判重。
    return raw.toLowerCase();
  }
}

/** 归一化标题达到这个长度才参与判重，避免「红包」「优惠」这类短标题误杀。 */
export const MIN_TITLE_KEY_LENGTH = 10;

/** 从标题里抽价格（元），用于相似判重时避免把不同价位的商品合并。 */
export function extractPrice(title: string): number | null {
  const text = title.normalize('NFKC');
  const patterns = [
    /[¥￥]\s*(\d+(?:\.\d+)?)/,
    /(\d+(?:\.\d+)?)\s*(?:元|块钱|块)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/** 标题的字符二元组，用于相似度计算（中文标题上比分词更稳）。 */
export function titleBigrams(key: string): Set<string> {
  const grams = new Set<string>();
  for (let index = 0; index < key.length - 1; index += 1) {
    grams.add(key.slice(index, index + 2));
  }
  return grams;
}

export function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  for (const gram of small) {
    if (large.has(gram)) shared += 1;
  }
  return shared / (left.size + right.size - shared);
}
