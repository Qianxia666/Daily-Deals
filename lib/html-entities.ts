/**
 * HTML 字符实体解码（文本归一化用的最小实现）。
 *
 * 为什么需要它：AI 抽取页面列表时，`<a>` 里的标题常常写成 `Bob&#8217;s Burgers`；
 * 若不解数字实体，标题会带着 "8217" 进入 `normalizeDealTitle` 生成 `title_key`，
 * 而同一活动从 RSS 侧进来时已被解析器解成 `’`（归一化时被当标点丢弃），
 * 两个来源的 title_key 不一致 → 入库判重失效 → 同一活动重复推送。
 *
 * 与浏览器一致的要点：
 * 1. 单次扫描：`&amp;lt;` 只解一层，得到 `&lt;`，不会解成 `<`；
 * 2. 数字实体支持十进制 `&#8217;`、十六进制 `&#x2019;` 与 `&#X2019;`（x 大小写均可）；
 * 3. 分号可省略：`&#8217` 也能解（浏览器容错行为）；命名实体同理，但无分号且后面紧跟
 *    `=` 时保留原文——抽取的正文里常见裸 URL，`?a=1&copy=2` 若解成 `?a=1©=2`
 *    既破坏链接也污染 title_key。当前命名部分是贪婪匹配，`&nameX` 会把 `nameX`
 *    整体吞进 body 后查表失败并原样返回，故「后接 ASCII 字母数字」的抑制分支不可达，
 *    仅作将来改用非贪婪匹配时的防御保留；
 * 4. 非法码点（0、代理区 0xD800–0xDFFF、> 0x10FFFF）与未知命名实体原样保留，宁可不解也不产坏字符。
 */

/** 命名实体表。`nbsp` 解成普通空格，与本模块替换掉的原实现保持一致。 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  bull: '•',
  copy: '©',
  deg: '°',
  euro: '€',
  gt: '>',
  hellip: '…',
  laquo: '«',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  para: '¶',
  plusmn: '±',
  pound: '£',
  quot: '"',
  raquo: '»',
  rdquo: '”',
  reg: '®',
  rsquo: '’',
  sect: '§',
  times: '×',
  trade: '™',
  yen: '¥',
};

/** `&#…` / `&#x…` / `&name`，分号可有可无；数字与名字分别由回调判定合法性。 */
const ENTITY_PATTERN = /&(#[xX][\da-fA-F]+|#\d+|[a-zA-Z][a-zA-Z\d]*);?/g;

const UNICODE_MAX = 0x10ffff;

function decodeNumeric(body: string, raw: string): string {
  const isHex = body[1] === 'x' || body[1] === 'X';
  const digits = body.slice(isHex ? 2 : 1);
  const point = Number.parseInt(digits, isHex ? 16 : 10);
  if (!Number.isFinite(point) || point <= 0 || point > UNICODE_MAX) return raw;
  // 代理区单独出现不是合法字符，解码只会得到乱码，保持原文。
  if (point >= 0xd800 && point <= 0xdfff) return raw;
  return String.fromCodePoint(point);
}

/** 把 HTML 文本里的命名实体与数字实体解码成原字符；未知实体与非法码点原样返回。 */
export function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  // 单次 replace 回调：替换结果不会被再次扫描，天然避免二次解码。
  return input.replace(
    ENTITY_PATTERN,
    (raw: string, body: string, offset: number, whole: string) => {
      if (body.startsWith('#')) return decodeNumeric(body, raw);
      const decoded = NAMED_ENTITIES[body.toLowerCase()];
      if (decoded === undefined) return raw;
      // 无分号实体后紧跟 `=` 或 ASCII 字母数字时按原文保留（WHATWG 属性值规则）。
      // ① `next === '='` 是实际生效的分支：抽取正文里的裸 URL `?a=1&copy=2` 若不拦，
      //    会解成 `?a=1©=2`，既破坏链接也污染 title_key；保留原文与旧 rss 实现一致。
      // ② 当前 ENTITY_PATTERN 的命名部分 `[a-zA-Z][a-zA-Z\d]*` 是贪婪匹配，`&nameX`
      //    会把 `nameX` 整体吞进 body 后查表失败并原样返回，因此
      //    `/[A-Za-z0-9]/.test(next)` 在当前模式下不可达；保留它仅作将来改用非贪婪
      //    pattern 时的防御。
      // ③ `&copy` 后接空白或结尾时仍按 WHATWG 规则解码为 `©`。
      if (!raw.endsWith(';')) {
        const next = whole.charAt(offset + raw.length);
        if (next === '=' || /[A-Za-z0-9]/.test(next)) return raw;
      }
      return decoded;
    },
  );
}
