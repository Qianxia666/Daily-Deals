import { randomBytes } from 'node:crypto';
import { getRuntimeEnv } from './runtime-settings';
import { readResponseText, request, fetchText } from './http';
import { recordAiCall } from './ai-usage';
import { parseRssFeed } from './rss';
import type { RawDeal } from './fetchers/types';

/**
 * 「用一句话添加来源」：
 * 1. 模型把自然语言解析成站点名 / 地址 / 刷新间隔；
 * 2. 探测站点真实可用的 RSS / Atom 订阅；
 * 3. 没有订阅时退回 AI 抽取页面列表；
 * 4. 每一步都写进度，前端轮询显示。
 */

export type ImportStep =
  | 'parse'
  | 'discover'
  | 'probe'
  | 'extract'
  | 'preview'
  | 'done';

export const STEP_LABELS: Record<ImportStep, string> = {
  parse: '解析你的描述',
  discover: '探测订阅地址',
  probe: '验证订阅内容',
  extract: '抓取页面列表',
  preview: '生成预览',
  done: '完成',
};

export interface ImportLog {
  at: string;
  text: string;
}

export interface PreviewItem {
  title: string;
  link: string;
  publishedAt: string | null;
}

export interface ImportResult {
  name: string;
  url: string;
  /** 实际抓取地址：有订阅时是订阅地址，否则是页面地址。 */
  fetchUrl: string;
  kind: 'rss' | 'ai_html';
  refreshMinutes: number | null;
  config: string | null;
  items: PreviewItem[];
  notes: string;
}

export interface ImportJob {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  step: ImportStep;
  progress: number;
  logs: ImportLog[];
  result: ImportResult | null;
  error: string | null;
}

/* ------------------------------ 任务存储 ------------------------------ */

const jobs = new Map<string, ImportJob>();
const JOB_TTL_MS = 60 * 60 * 1000;

function pruneJobs(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    const created = Number(id.split('-')[1]);
    if (Number.isFinite(created) && created < cutoff && job.status !== 'running') {
      jobs.delete(id);
    }
  }
}

export function getImportJob(id: string): ImportJob | null {
  return jobs.get(id) ?? null;
}

export function cancelImportJob(id: string): boolean {
  const job = jobs.get(id);
  if (!job || job.status !== 'running') return false;
  job.status = 'cancelled';
  job.error = '已取消';
  return true;
}

/** 任务可能被外部取消（DELETE 接口），这里读运行时的真实状态。 */
function isCancelled(job: ImportJob): boolean {
  return (job.status as string) === 'cancelled';
}

function log(job: ImportJob, text: string): void {
  job.logs.push({ at: new Date().toISOString(), text });
  if (job.logs.length > 60) job.logs.splice(0, job.logs.length - 60);
}

function step(job: ImportJob, next: ImportStep, percent: number, text?: string): void {
  job.step = next;
  job.progress = percent;
  if (text) log(job, text);
}

/* ------------------------------ 模型调用 ------------------------------ */

interface AiConfig {
  endpoint: string;
  apiKey: string;
  model: string;
}

function chatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (/\/v\d+$/.test(trimmed)) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

/** 复用后台「AI 接口地址 / Key / 模型」这组全局配置。 */
function readAiConfig(): AiConfig | null {
  const baseUrl = getRuntimeEnv('LLM_BASE_URL').trim();
  const apiKey = getRuntimeEnv('LLM_API_KEY').trim();
  const model = getRuntimeEnv('LLM_MODEL').trim();
  if (!baseUrl || !apiKey || !model) return null;
  return { endpoint: chatEndpoint(baseUrl), apiKey, model };
}

async function askJson(
  config: AiConfig,
  system: string,
  user: string,
  maxTokens = 1200,
): Promise<Record<string, unknown> | null> {
  try {
    const startedAt = Date.now();
    const response = await request(
      config.endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          temperature: 0.1,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
        }),
      },
      45_000,
    );
    recordAiCall({
      purpose: '来源解析',
      model: config.model,
      ok: response.ok,
      ms: Date.now() - startedAt,
      note: response.ok ? undefined : `HTTP ${response.status}`,
    });
    const body = await readResponseText(response);
    if (!response.ok) return null;
    const data = JSON.parse(body) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    return parseJsonObject(content);
  } catch {
    return null;
  }
}

/** 模型偶尔会包一层 ```json 代码块或前后带解释文字，这里做一次宽松提取。 */
function parseJsonObject(content: string): Record<string, unknown> | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // 继续尝试下一种形态。
    }
  }
  return null;
}

const PARSE_PROMPT = `你是订阅源识别助手。用户会用自然语言描述想添加的网站，你需要输出一份抓取方案。

规则：
1. url 必须是用户描述里出现的网址；用户只给了站点名时，给出该站点最可能的真实首页地址，不确定就留空字符串。
2. refreshMinutes 是刷新间隔（分钟），从描述里解析（如「每 30 分钟」「一小时两次」「每天」），没提到就用 60；范围 5–1440。
3. name 是站点简称，2–12 个汉字或英文品牌名，不要带「网站」「订阅」等后缀。
4. feedCandidates 列出该站点常见的订阅地址候选，最多 5 条，可以按惯例推测（如 /feed、/rss.xml、/atom.xml、?feed=rss2），只要 URL 形态合理即可。
5. notes 用一句话说明你的判断依据。

只输出 JSON：
{"name":"什么值得买","url":"https://post.smzdm.com/","refreshMinutes":60,"feedCandidates":["https://post.smzdm.com/feed/"],"notes":"用户给的是好价频道列表页"}`;

function absoluteUrl(value: string, base: string): string | null {
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeKey(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    return `${url.host}${url.pathname}${url.search}`.replace(/\/+$/, '');
  } catch {
    return value;
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** 探测页面里声明的 RSS/Atom 订阅地址。 */
function declaredFeeds(html: string, base: string): string[] {
  const found: string[] = [];
  const regex = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const tag = match[0];
    if (!/rel=["']?alternate/i.test(tag)) continue;
    if (!/application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    const absolute = absoluteUrl(href, base);
    if (absolute) found.push(absolute);
  }
  return found;
}

const COMMON_FEED_PATHS = [
  '/feed',
  '/feed/',
  '/rss',
  '/rss.xml',
  '/atom.xml',
  '/index.xml',
  '/feed.xml',
  '/?feed=rss2',
  '/feeds/posts/default?alt=rss',
];

interface ProbeResult {
  url: string;
  count: number;
  items: RawDeal[];
}

/** 逐个候选地址试抓，用真实解析结果判断是不是订阅。 */
async function probeFeed(url: string): Promise<ProbeResult | null> {
  try {
    const xml = await fetchText(url, {
      headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.5' },
    }, 15_000);
    if (xml.length < 200) return null;
    if (!/<(rss|feed|rdf:RDF)\b/i.test(xml.slice(0, 2000))) return null;
    const parsed = parseRssFeed(xml, url);
    if (parsed.length === 0) return null;
    const items: RawDeal[] = parsed.slice(0, 40).map((item) => ({
      title: item.title,
      link: item.link,
      description: item.description,
      publishedAt: item.publishedAt,
      expiresAt: null,
      source: 'probe',
    }));
    return { url, count: items.length, items };
  } catch {
    return null;
  }
}

interface Anchor {
  title: string;
  url: string;
}

/** 从列表页里抽出所有可点击的标题，作为 AI 抽取的候选集。 */
function extractAnchors(html: string, base: string): Anchor[] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  const anchors: Anchor[] = [];
  const seen = new Set<string>();
  const regex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const attrs = match[1];
    const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    if (/^(javascript:|mailto:|tel:|#)/i.test(href)) continue;
    const url = absoluteUrl(href, base);
    if (!url) continue;
    const title = stripTags(match[2]).slice(0, 90);
    if (title.length < 4) continue;
    if (/^(首页|登录|注册|更多|下一页|上一页|关于我们|联系我们|广告|隐私|条款)$/.test(title)) {
      continue;
    }
    const key = normalizeKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    anchors.push({ title, url });
    if (anchors.length >= 400) break;
  }
  return anchors;
}

const EXTRACT_PROMPT = `你是优惠信息抽取助手。给你一个网页列表页的链接清单（title + url），请挑出其中真正的「优惠/免费/限免/低价/福利」条目。

规则：
1. 只从给定清单里挑选，url 必须原样复制，禁止改写或拼造。
2. 跳过导航、分类页、标签页、登录注册、广告、纯新闻资讯。
3. 最多返回 25 条，按页面顺序排列。
4. 标题保持原文，不要自己概括。

只输出 JSON：
{"items":[{"url":"https://example.com/p/123","title":"原文标题"}]}`;

/**
 * 用模型从链接清单里挑出条目。
 * 返回的 link 必须能在原始清单里找到，防止模型编造链接。
 */
async function extractByAi(
  config: AiConfig,
  pageUrl: string,
  anchors: Anchor[],
): Promise<PreviewItem[]> {
  const compact = anchors.slice(0, 200).map((item) => `${item.title}\t${item.url}`);
  const parsed = await askJson(
    config,
    EXTRACT_PROMPT,
    `页面地址：${pageUrl}\n链接清单：\n${compact.join('\n')}`,
    2000,
  );
  const rawItems = Array.isArray(parsed?.items) ? (parsed?.items as unknown[]) : [];
  const byUrl = new Map(anchors.map((item) => [item.url, item]));
  const result: PreviewItem[] = [];
  const seen = new Set<string>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    const anchor = byUrl.get(url);
    if (!anchor) continue;
    const title = (typeof record.title === 'string' && record.title.trim()) || anchor.title;
    if (seen.has(url)) continue;
    seen.add(url);
    result.push({ title: title.slice(0, 120), link: url, publishedAt: null });
    if (result.length >= 25) break;
  }
  return result;
}

function slugFromUrl(url: string, fallback: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const base = host.split('.').slice(0, -1).join('-') || host;
    const slug = base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    return slug.slice(0, 30) || fallback;
  } catch {
    return fallback;
  }
}

/** 从导入结果推导来源标识，冲突时追加随机后缀。 */
export function suggestSourceId(result: ImportResult): string {
  return slugFromUrl(result.fetchUrl || result.url, `site-${Date.now().toString(36)}`);
}

/* ------------------------------ 主流程 ------------------------------ */

export function startImportJob(text: string): ImportJob {
  pruneJobs();
  const id = `job-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const job: ImportJob = {
    id,
    status: 'running',
    step: 'parse',
    progress: 5,
    logs: [],
    result: null,
    error: null,
  };
  jobs.set(id, job);
  void runImport(job, text).catch((error: unknown) => {
    job.status = 'failed';
    job.error = error instanceof Error ? error.message : String(error);
    log(job, `失败：${job.error}`);
  });
  return job;
}

async function runImport(job: ImportJob, text: string): Promise<void> {
  const config = readAiConfig();
  if (!config) {
    job.status = 'failed';
    job.error = '未配置 AI 接口（后台「AI 接口地址 / Key / 模型」）';
    log(job, job.error);
    return;
  }

  step(job, 'parse', 10, '开始解析你的描述…');
  const parsed = await askJson(
    config,
    PARSE_PROMPT,
    `用户描述：${text.slice(0, 500)}`,
    600,
  );
  if (isCancelled(job)) return;
  if (!parsed) {
    job.status = 'failed';
    job.error = 'AI 解析失败，请检查接口配置或换个说法';
    log(job, job.error);
    return;
  }

  const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : '';
  const pageUrl = rawUrl ? absoluteUrl(rawUrl, rawUrl) : null;
  if (!pageUrl) {
    job.status = 'failed';
    job.error = '没有识别出网址，请在描述里带上站点链接';
    log(job, job.error);
    return;
  }

  const name =
    (typeof parsed.name === 'string' && parsed.name.trim().slice(0, 30)) ||
    new URL(pageUrl).hostname;
  const refreshRaw = Number(parsed.refreshMinutes);
  const refreshMinutes = Number.isFinite(refreshRaw)
    ? Math.min(Math.max(Math.round(refreshRaw), 5), 1440)
    : null;
  log(job, `识别为「${name}」 ${pageUrl}${refreshMinutes ? ` · 每 ${refreshMinutes} 分钟` : ' · 跟随全局间隔'}`);

  const candidates: string[] = [];
  const declared = Array.isArray(parsed.feedCandidates)
    ? (parsed.feedCandidates as unknown[])
    : [];
  for (const item of declared) {
    if (typeof item !== 'string') continue;
    const absolute = absoluteUrl(item, pageUrl);
    if (absolute) candidates.push(absolute);
  }

  step(job, 'discover', 25, '抓取站点首页，寻找订阅入口…');
  let pageHtml = '';
  try {
    pageHtml = await fetchText(pageUrl, {}, 20_000);
  } catch (error) {
    log(
      job,
      `页面抓取失败：${error instanceof Error ? error.message : String(error)}，继续尝试常见订阅地址`,
    );
  }
  if (isCancelled(job)) return;

  if (pageHtml) {
    for (const feed of declaredFeeds(pageHtml, pageUrl)) candidates.push(feed);
    const origin = new URL(pageUrl).origin;
    for (const path of COMMON_FEED_PATHS) candidates.push(`${origin}${path}`);
    // 直接给了列表页时，也把当前地址当作候选（有些站点整页就是 XML）。
    candidates.push(pageUrl);
  }

  const uniqueCandidates = [...new Set(candidates)];
  log(job, `找到 ${uniqueCandidates.length} 个候选地址，开始验证`);

  step(job, 'probe', 45);
  let best: ProbeResult | null = null;
  let index = 0;
  for (const candidate of uniqueCandidates) {
    if (isCancelled(job)) return;
    index += 1;
    const probed = await probeFeed(candidate);
    if (probed && (!best || probed.count > best.count)) {
      best = probed;
      log(job, `✓ ${candidate} 解析到 ${probed.count} 条`);
    }
    job.progress = 45 + Math.round((index / uniqueCandidates.length) * 25);
  }

  if (best) {
    step(job, 'preview', 85, `使用订阅地址 ${best.url}`);
    finish(job, {
      name,
      url: pageUrl,
      fetchUrl: best.url,
      kind: 'rss',
      refreshMinutes,
      config: null,
      items: best.items.slice(0, 8).map((item) => ({
        title: item.title,
        link: item.link,
        publishedAt: item.publishedAt,
      })),
      notes: `识别到可用的 RSS/Atom 订阅，共 ${best.count} 条`,
    });
    return;
  }

  if (!pageHtml) {
    job.status = 'failed';
    job.error = '页面打不开，也没有找到可用的订阅地址';
    log(job, job.error);
    return;
  }

  step(job, 'extract', 60, '没有找到订阅，改为用 AI 从页面列表抽取条目…');
  const anchors = extractAnchors(pageHtml, pageUrl);
  log(job, `页面里找到 ${anchors.length} 个链接，交给模型筛选`);
  if (anchors.length === 0) {
    job.status = 'failed';
    job.error = '页面里没有可抽取的链接，可能依赖 JavaScript 渲染';
    log(job, job.error);
    return;
  }

  const items = await extractByAi(config, pageUrl, anchors);
  if (isCancelled(job)) return;
  if (items.length === 0) {
    job.status = 'failed';
    job.error = '模型没有从页面里筛出条目，可以换个列表页地址再试';
    log(job, job.error);
    return;
  }
  log(job, `模型筛出 ${items.length} 条`);

  step(job, 'preview', 88);
  finish(job, {
    name,
    url: pageUrl,
    fetchUrl: pageUrl,
    kind: 'ai_html',
    refreshMinutes,
    config: JSON.stringify({ mode: 'ai' }),
    items: items.slice(0, 8),
    notes: `站点没有可用订阅，改用 AI 抽取页面列表（每次刷新消耗一次模型调用）`,
  });
}

function finish(job: ImportJob, result: ImportResult): void {
  job.result = result;
  job.status = 'done';
  job.step = 'done';
  job.progress = 100;
  log(job, `完成：${result.items.length} 条预览`);
}

/** 供 ai_html 抓取器复用的 AI 抽取（按链接清单）。 */
export async function extractPageItems(
  pageUrl: string,
  html: string,
): Promise<PreviewItem[]> {
  const config = readAiConfig();
  if (!config) return [];
  const anchors = extractAnchors(html, pageUrl);
  if (anchors.length === 0) return [];
  return extractByAi(config, pageUrl, anchors);
}
