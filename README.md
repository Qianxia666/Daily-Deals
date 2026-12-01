# Daily Deals · 每日优惠情报

自托管的免费 / 限免 / 低价优惠聚合站。服务端定时抓取公开 RSS 与官方接口，前端以移动端优先的卡片流展示，支持 AI 标题与摘要、AI 搜索、标签直达、关键词订阅推送、来源筛选与收藏。单个容器即可运行，数据落在本地 SQLite，不依赖任何外部数据库。

只展示真实抓取到的数据：不生成示例优惠，不用假数据填充。某个来源抓取失败时会在后台标记异常并自动重试，不会影响其他来源。

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

| 桌面端首页 | 关键词搜索 |
| --- | --- |
| ![桌面端首页](screenshots/desktop-home.png) | ![关键词搜索](screenshots/desktop-search.png) |

| 标签落地页 | 优惠详情页 |
| --- | --- |
| ![标签落地页](screenshots/desktop-tag.png) | ![优惠详情页](screenshots/desktop-deal.png) |

| 移动端首页 | 移动端详情页 |
| --- | --- |
| <img src="screenshots/mobile-home.png" width="330" alt="移动端首页" /> | <img src="screenshots/mobile-deal.png" width="330" alt="移动端详情页" /> |

## 目录

- [功能](#功能)
- [快速开始](#快速开始)
- [配置说明](#配置说明)
- [AI 能力](#ai-能力)
- [用户与订阅推送](#用户与订阅推送)
- [SEO 与公开输出](#seo-与公开输出)
- [管理后台](#管理后台)
- [数据来源](#数据来源)
- [国内访问：Resin 代理池](#国内访问resin-代理池)
- [数据、备份与安全](#数据备份与安全)
- [API](#api)
- [本地开发](#本地开发)
- [升级与维护](#升级与维护)
- [目录结构](#目录结构)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [免责声明](#免责声明)
- [许可证](#许可证)

## 功能

- **多来源聚合**：内置 11 个真实来源，支持 RSS、Epic 官方接口与 HTML 列表解析。
- **AI 精简**：批量改写标题、生成一句话摘要，每批默认 20 条；同一次请求顺带生成品类标签与品牌实体。
- **双搜索模式**：AI 搜索先用 SQLite FTS5 全文索引召回候选，再由模型精排并返回命中 id；普通搜索匹配标题、摘要、描述、来源与分类。
- **后台可配置**：来源增删、排序、隐藏、单源刷新间隔、首页公告、站点文案与全部运行时变量。
- **响应式卡片流**：移动端单列、桌面端双列、超宽屏三列，滚动触底自动加载下一批。
- **标签直达**：卡片上的品类标签可点击，点击后按标签筛选站内优惠；地址栏同步 `?tag=`，支持刷新、分享与前进后退。
- **本地状态**：收藏与筛选条件只保存在当前浏览器，不上传服务端，不影响其他用户。
- **运维能力**：全屏加载动画、ETag 304、搜索与登录限流、SQLite 自动备份、来源失败多渠道告警。
- **国内访问**：可选接入 [Resin](https://github.com/Resinat/Resin) 代理池，被墙的来源自动换出口重试，国内来源继续直连；支持按来源单独强制走代理或强制直连。
- **一句话加来源**：在后台用自然语言描述站点，AI 解析名称/地址/刷新间隔，自动探测可用的 RSS；没有订阅就改用 AI 抽取页面列表，全过程有分步进度。
- **账号与订阅**：可开关注册、邀请码、每日 AI 搜索配额；登录后可创建关键词订阅，按可信度打分匹配后推送到自己的飞书 / 企业微信 / 钉钉 / Bark 机器人。
- **推送节流与汇总**：每用户每日推送条数上限，超出部分合并为一条摘要；另有全站每日汇总，不占个人额度。
- **SEO 输出**：服务端渲染的标签落地页、动态 `sitemap.xml`、RSS（`/feed.xml` 与 `/rss.xml`）、每页自指 canonical 与过期页 `noindex`。

## 快速开始

### 1. 准备

- Docker 24+ 与 Docker Compose v2
- 能访问各来源站点的网络环境

### 2. 配置

```bash
cp .env.example .env
```

至少建议设置：

```env
# 管理后台登录密码；留空则后台不可登录
ADMIN_PASSWORD=请换成强密码

# 可选：AI 相关配置；三项缺一不可，否则自动关闭 AI 改写
LLM_BASE_URL=
LLM_API_KEY=
LLM_MODEL=
```

除 AI 接口相关的三项外，其余变量都有默认值；不配置 AI 也能正常抓取和浏览。

### 3. 启动

```bash
docker compose up -d --build
```

首次启动后会很快开始第一轮抓取，之后由调度器按来源间隔自动运行。

### 4. 访问

- 首页：<http://localhost:3000>
- 管理后台：<http://localhost:3000/admin>
- 健康检查：<http://localhost:3000/api/health>，正常返回 `{"status":"ok"}`

查看状态与日志：

```bash
docker compose ps
docker compose logs -f app
```

## 配置说明

所有运行时变量都可以在 `.env` 和管理后台「运行时配置」中修改。优先级为：

```text
管理后台保存的值  >  .env 中显式填写的非空值  >  代码默认值
```

管理后台保存后立即生效；`.env` 用于首次部署或为未在后台修改过的项提供默认值，修改后需重建容器。

- 修改 `.env` 后执行 `docker compose up -d` 重建容器生效。
- 修改后台配置保存后立即生效。
- 后台保存的值优先于 `.env`；未在后台保存过的项才读取 `.env`。想让某项重新跟随 `.env`，在后台清空该项并保存即可。
- `TZ`、`PORT`、日志轮转等容器级参数需要重建容器。

### 常用变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 空 | 管理后台密码，留空时后台不可登录 |
| `ADMIN_SESSION_SECRET` | 空 | 会话签名密钥，建议填写随机字符串 |
| `PORT` | `3000` | 宿主机访问端口 |
| `FETCH_INTERVAL_MINUTES` | `120` | 全局抓取间隔（分钟） |
| `DATA_RETENTION_DAYS` | `30` | 数据保留天数 |
| `LLM_ENABLED` | `true` | 是否生成 AI 标题与摘要 |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口地址，留空关闭 AI |
| `LLM_API_KEY` | 空 | AI 接口密钥，留空关闭 AI |
| `LLM_MODEL` | 空 | 模型名称，留空关闭 AI |
| `AI_TAGS_ENABLED` | `true` | 是否在生成摘要时自动打品类标签 |
| `AI_TAG_VOCABULARY` | 空 | 标签词表（品类+品牌），逗号或换行分隔；留空使用内置词表 |
| `AI_TAGS_MAX` | `5` | 每条优惠最多保留几个标签，范围 2–6 |
| `AI_TAGS_RETAG_ON_VOCAB_CHANGE` | `true` | 后台保存词表后，是否自动把最近一批条目标记为待重标 |
| `AI_TAGS_RETAG_LIMIT` | `300` | 每次自动重标的上限条数，范围 50–2000（每条仍会消耗一次 AI 请求） |
| `AI_TAGS_PROPOSE_ENABLED` | `true` | 是否允许 AI 提出词表外的新标签 |
| `AI_TAGS_PROPOSE_MAX` | `4` | 每条最多提出几个新标签，`0` 表示不提议 |
| `AI_TAGS_PROMOTE_THRESHOLD` | `3` | 提议标签被多少条优惠使用后可转正 |
| `AI_TAGS_CANDIDATE_LIMIT` | `500` | 待审核候选池上限 |
| `AI_TAGS_BRAND_EXTRACT_ENABLED` | `true` | 是否抽取品牌/产品实体写入索引 |
| `SEARCH_SUGGEST_TAGS` | `6` | 零结果时最多推荐几个可点击标签 |
| `SEARCH_REWRITE_ON_EMPTY_RERANK` | `true` | 精排为空时是否再次改写搜索词 |
| `AI_SEARCH_ENABLED` | `true` | 是否允许前台使用 AI 搜索 |
| `AI_SEARCH_SCOPE` | `active` | AI 搜索范围：`active` 所有在架优惠，`days` 按天数 |
| `AI_SEARCH_DAYS` | `3` | AI 搜索按天数模式的时间范围（天） |
| `AI_SEARCH_RECALL_LIMIT` | `60` | 全文索引召回候选条数 |
| `AI_SEARCH_RERANK_LIMIT` | `20` | AI 精排最多返回条数 |
| `AI_SEARCH_FTS_ENABLED` | `true` | 是否启用 FTS5 全文索引 |
| `KEYWORD_SEARCH_DAYS` | `30` | 普通搜索时间范围（天） |
| `KEYWORD_SEARCH_MAX_RESULTS` | `100` | 普通搜索最多返回条数 |
| `SITE_LABEL` | `Daily Deals` | 首页顶部标识与加载屏底部文字 |
| `SITE_TITLE` | `每日优惠情报` | 首页主标题 |
| `SITE_TAGLINE` | `AI 精简 · 定时自动聚合 · 只收录真实来源` | 首页副标题 |
| `OUTBOUND_PROXY` | 空 | 出站代理，例如 `http://127.0.0.1:7890` |
| `SITE_URL` | 空 | 站点公开地址，用于推送详情页链接、canonical、sitemap 与 RSS；建议填正式域名 |
| `REGISTRATION_OPEN` | `true` | 是否开放注册 |
| `REGISTRATION_INVITE_REQUIRED` | `false` | 注册是否必须填写邀请码 |
| `AI_SEARCH_DAILY_LIMIT` | `50` | 每个登录用户每天的 AI 搜索次数，`0` 不限制 |
| `ACCOUNT_MAX_SUBSCRIPTIONS` | `20` | 每个用户最多创建多少个关键词订阅 |
| `ACCOUNT_DAILY_PUSH_LIMIT` | `20` | 每个用户每天最多收到多少条订阅推送 |
| `DIGEST_SITE_ENABLED` | `true` | 是否发送全站每日优惠汇总 |
| `SUBSCRIPTION_MATCH_MIN_SCORE` | `2` | 订阅命中阈值（实体 4 分、标签 3 分、标题 2 分、摘要 1 分） |
| `RESIN_ENABLED` | `false` | 是否启用 Resin 代理池出站 |
| `RESIN_MODE` | `auto` | `auto` 直连失败自动回退 Resin，`always` 全部走 Resin |
| `RESIN_HOST` | `127.0.0.1` | Resin 地址；同 compose 网络填 `resin` |
| `RESIN_PORT` | `2260` | Resin 监听端口 |
| `RESIN_PLATFORM` | `Default` | Resin 平台（节点池）名 |
| `RESIN_ACCOUNT` | `dailydeals` | 粘性会话账号名 |
| `RESIN_TOKEN` | 空 | Resin 的代理口令（`RESIN_PROXY_TOKEN`），不是面板密码 |

<details>
<summary>展开全部环境变量</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LINUXDO_FEED_URL` | `https://linuxdorss.longpink.com/welfare.xml` | linux.do 福利 RSS，失败时自动尝试直连 |
| `JINA_API_KEY` | 空 | linux.do 最后兜底通道，可选 |
| `V2EX_FEED_URL` | `https://www.v2ex.com/feed/promotions.xml` | V2EX 推广节点 |
| `NODESEEK_FEED_URL` | `https://rss.nodeseek.com/` | NodeSeek RSS |
| `APPINN_FEED_URL` | `https://www.appinn.com/feed/` | 小众软件 RSS |
| `GHXI_FEED_URL` | `https://www.ghxi.com/feed` | 果核剥壳 RSS |
| `IPLAYSOFT_FEED_URL` | `https://www.iplaysoft.com/feed` | 异次元软件世界 RSS |
| `LOWENDBOX_FEED_URL` | `https://lowendbox.com/feed/` | LowEndBox RSS |
| `POJIE_FEED_URL` | `https://www.52pojie.cn/forum.php?mod=rss&fid=16` | 吾爱破解精品软件区（GBK 自动解码） |
| `XIANBAO_FEED_URL` | `https://new.xianbao.fun/category-weibo/` | 线报酷列表页 |
| `KUAN_FEED_URL` | `https://new.xianbao.fun/category-kuan/` | 酷安列表页 |
| `EPIC_API_URL` | Epic 官方接口 | Epic 免费游戏接口 |
| `LLM_MAX_ITEMS_PER_RUN` | `80` | 每轮最多生成摘要的条数 |
| `AI_SUMMARY_BATCH_SIZE` | `20` | 每批合并请求的条数，有效范围 5–30 |
| `AI_SUMMARY_RETRY_SIZE` | `10` | 批次缺漏时补漏小批次的最大条数 |
| `AI_SUMMARY_MAX_ATTEMPTS` | `3` | 单条摘要失败多少次后放弃 |
| `LLM_CONCURRENCY` | `3` | AI 并发请求数 |
| `LLM_TIMEOUT_MS` | `120000` | 单次批量摘要请求超时（毫秒） |
| `AI_SEARCH_RERANK_ENABLED` | `true` | 是否调用 AI 精排；关闭后直接返回索引排序结果 |
| `AI_SEARCH_USE_SUMMARY` | `true` | AI 精排时是否参考摘要 |
| `AI_SEARCH_SYNONYM_ENABLED` | `true` | 是否启用同义词扩展（白嫖→免费、云服务器→VPS 等） |
| `AI_SEARCH_REWRITE_ENABLED` | `true` | 零结果时是否让 AI 改写搜索词再召回 |
| `AI_SEARCH_REWRITE_TIMEOUT_MS` | `8000` | 改写请求超时（毫秒） |
| `AI_SEARCH_REWRITE_PER_MINUTE` | `20` | 全站每分钟最多触发多少次改写 |
| `AI_SEARCH_INDEX_MAX_CHARS` | `400` | 每条优惠进入索引时截取的最大字符数，修改后需重建索引 |
| `AI_SEARCH_MAX_PER_SOURCE` | `0` | AI 搜索召回阶段每个来源最多保留多少条结果，`0` 表示不限制；与标签候选池无关 |
| `AI_SEARCH_MODEL` | 空 | AI 搜索专用模型，留空沿用 `LLM_MODEL` |
| `AI_SEARCH_MAX_ITEMS` | `500` | 仅旧回退逻辑使用：最多提交的标题条数 |
| `AI_SEARCH_COARSE_STRATEGY` | `balanced` | 仅旧回退逻辑使用：`balanced` 按来源均衡，`recent` 只取最新 |
| `AI_SEARCH_CACHE_ENABLED` | `true` | 是否缓存 AI 搜索结果 |
| `AI_SEARCH_CACHE_MINUTES` | `5` | 搜索缓存时间（分钟） |
| `RATE_LIMIT_ENABLED` | `true` | 是否启用搜索与后台登录限流 |
| `SEARCH_RATE_LIMIT_PER_MINUTE` | `60` | 单 IP 每分钟搜索次数上限 |
| `ADMIN_LOGIN_RATE_LIMIT_PER_MINUTE` | `5` | 单 IP 每分钟后台登录尝试上限 |
| `ALERTS_ENABLED` | `true` | 是否启用来源连续失败告警 |
| `FEISHU_WEBHOOK_URL` | 空 | 飞书自定义机器人 Webhook，留空不推送 |
| `FEISHU_WEBHOOK_SECRET` | 空 | 飞书机器人签名密钥，可选 |
| `ALERT_FAILURE_THRESHOLD` | `3` | 连续失败多少轮后告警 |
| `ALERT_COOLDOWN_MINUTES` | `60` | 同一来源两次告警的最小间隔 |
| `BACKUP_ENABLED` | `true` | 是否自动备份 SQLite |
| `BACKUP_INTERVAL_HOURS` | `24` | 备份间隔（小时） |
| `BACKUP_KEEP` | `7` | 最多保留备份份数 |
| `BACKUP_DIR` | `./data/backups` | 备份目录 |
| `API_ETAG_ENABLED` | `true` | 数据未变化时返回 304 |
| `LOG_MAX_SIZE` | `10m` | Docker 日志单文件上限 |
| `LOG_MAX_FILE` | `3` | Docker 日志保留文件数 |
| `DATABASE_PATH` | `./data/app.db` | SQLite 文件路径 |

</details>

## AI 能力

### 标题与摘要

抓取完成后，后台会把待处理条目按批合并为一次请求，默认每批 20 条，结果按 `id` 回填到对应优惠。批次有缺漏时，同一轮会再发一个小批次补漏；单条失败达到上限后保留原标题，不再重复消耗额度。

提示词只允许基于已抓到的标题与正文改写，并做校验：输出中的 URL 丢弃、数字必须在原文中出现、「永久 / 终身 / 无限」等绝对化表述必须有原文依据。

### 搜索

搜索不再把全量数据或大批标题直接交给模型，流程为：

1. **查询预处理**：按空格与标点切分，展开同义词（白嫖→免费/限免、云服务器→VPS/主机等）。
2. **全文召回**：SQLite FTS5 全文索引按 BM25 召回 Top 120；中文按二元词（bigram）建索引，单字查询（如「茶」）不会命中，建议至少输入 2 个字。
3. **本地二次排序**：叠加新鲜度，并按来源配额裁剪，默认取前 60 条候选。
4. **AI 精排**：只把候选的标题与摘要交给模型，最多返回 20 条命中 id；模型不可用时回退为索引排序结果。
5. **零结果改写**：第一次召回为零时，让模型把口语改写成品类词（如「想喝点甜的」→ 奶茶、咖啡、甜品）再召回一次；若召回有候选但 AI 精排全部过滤，会再改写一次重新精排（可用 `SEARCH_REWRITE_ON_EMPTY_RERANK` 关闭）。
6. **零结果标签建议**：改写后仍为空时，返回最多 6 个可点击的标签（仅正式标签与使用次数达到阈值的提议标签）；点击后走精确标签过滤，不再调用 AI。

- **AI 搜索**：默认搜索所有在架优惠，也可在后台切换为按天数；结果默认缓存 5 分钟。
- **普通搜索**：默认最近 30 天，匹配标题、摘要、描述、来源与分类，最多返回 100 条。
- 仅当 FTS5 被关闭或索引不可用时，才会回退到内存快照粗筛；不再做全表 `LIKE` 扫描。

索引会在启动时自动校验并补建，抓取、摘要更新与清理时同步维护；后台「搜索索引」区域可查看索引状态并手动重建。两种模式都只筛选已入库内容，不会虚构优惠。

### 品类标签

只靠标题字面匹配时，搜「奶茶」找不到标题里只写「蜜雪冰城」「茶百道」的优惠。为此在生成 AI 摘要时会顺带为每条优惠打标签，并采用双层结构：

- **核心标签（1–5 个）**：优先使用后台词表（默认包含奶茶、咖啡、红包、视频会员、云服务器、域名、游戏、键盘等 60 多个品类），词表没有精确类目时可直接输出精确类目词与品牌；上限由 `AI_TAGS_MAX` 控制。
- **提议标签（0–4 个）**：用于补充更细的类目与品牌。提议词会立即入库并进入搜索索引，但只进入候选池，不会自动进入正式词表。
- **候选池与转正**：同一提议标签被 3 条以上优惠使用后会标记为「可转正」（不会自动转正），后台「标签候选」区域可批量转正、合并到已有标签或屏蔽，达到阈值的候选会排在最前面。使用次数低于 `AI_TAGS_CANDIDATE_MIN_COUNT`（默认 2，0 为全部显示）的待处理候选不在后台展示，只隐藏不删除。转正后并入受控词表；候选池默认上限 500，超出后优先淘汰使用次数低的。
- **品牌/产品实体**：模型还会从标题与描述中抽取 `brands`、`products`，必须能在原文中逐字找到，否则丢弃；实体单独建索引，权重低于标题。
- 标签与实体都会写入全文索引，搜索品类词即可命中对应品牌条目；品牌词仍通过标题直接匹配。
- 新抓取的优惠自动打标，不额外增加 AI 请求；存量数据可在后台「品类标签」区域一键补全，并显示进度。
- **首页「猜你喜欢」跟着词表实时变**：首页的偏好候选词每次都从词表读，不做缓存。但新加的品类词在已有条目里还没有对应标签时，条数是 0，按条数排序会沉到后面，看起来像「没更新」。因此：①候选词按条数降序、条数相同时按词表顺序排列，后台排在前面/新加的词不会被字典序挤走；②后台保存词表、且词表确实发生变化时，自动把最近 `AI_TAGS_RETAG_LIMIT`（默认 300 条）标记为待重标并启动补全，新词几十秒到几分钟内就会有内容。不想自动消耗 AI 额度就把 `AI_TAGS_RETAG_ON_VOCAB_CHANGE` 设为 `false`，改为手动点「补全历史数据」。
- 浏览器里存的偏好词若已从词表删除，会自动清理，避免「猜你喜欢」一直筛不到内容。
- 关闭 `AI_TAGS_ENABLED` 后不再生成标签，搜索退回纯字面匹配。

### 判重（入库与推送）

除 AI 判重外，还有一层**确定性判重**，不花 token、失败也不会漏：

- **链接归一化**：去掉 `#锚点`、`utm_*`/`spm`/`from` 等追踪参数、`www.` 前缀和末尾斜杠，参数排序后再比较。同一个帖子被不同回复链接引用（如 `v2ex.com/t/1260899#reply22`、`#reply23`）会合并成一条。
- **标题归一化**：NFKC 统一全角半角，去掉空白、标点、emoji，只留文字与数字后比较，等于同一个 key 且长度 ≥10 字即视为同一条（7 天窗口，跨来源也生效）。`【Crab ai】狂送 10,000+ 刀` 与 `Crab ai 狂送 10000+ 刀` 会合并。
- 命中后只刷新原条目的 `last_seen_at`，不再新增行；`deals` 上的 `title_key`、`link_key` 有索引，历史数据首次启动自动回填。
- **历史重复自动折叠**：启动时把已存在的同 `title_key` 重复条目标记为 `dup_of`（保留最早一条），列表、快照、AI 待处理队列都只取 `dup_of IS NULL`；它们排队中的投递标为 `skipped`，不会再推一遍。不物理删行，老汇总链接不会失效。
- **相似判重（本地计算，不花 token）**：归一化标题做字符二元组 Jaccard 相似度，再叠加价格指纹。两条都能解析出价格时，相似度 ≥ `NEAR_DUP_SIMILARITY`（默认 0.86）且价差 ≤ `NEAR_DUP_PRICE_TOLERANCE`（默认 5%）才合并；任一条没有价格时门槛提高到 `NEAR_DUP_SIMILARITY_NO_PRICE`（默认 0.93），避免把不同商品误合并。相似标题池是最近 7 天的标题，内存倒排索引，10 分钟自动重建，日志打印 `[dedupe] 相似判重：N 条…`。开关 `NEAR_DUP_ENABLED`。
- 阈值是按线上 14 天标题实测校准的：`双喜高压锅…79元` vs `双喜高压锅3.2L 79元…`（0.893）、`桃园建民大花生…19.8元` vs `建民大花生…19.8元`（0.875）会合并；而 `一鸣大米乳…16.64元` vs `…21.64元`（价差 23%）和「炸鸡桶 vs 汉堡拼」这类不同商品不会被合并。
- **推送侧**：同一用户 7 天内已为同一条内容建过投递（不论来自哪个订阅或渠道），不再重复建投递，避免同款商品标题略有差异被推两次。


同一条优惠经常被多个站点转发，标题和链接都不一样，只按 URL 去重会重复入库、重复推送。这里用 AI 做「是不是同一个活动」的判定，分两个位置介入：

- **入库前**：先走一条确定性规则——标题去掉空白后完全一致、且长度 ≥ 10 字、命中 7 天内既有条目，直接判重复（同一条优惠换个账号重发时标题通常一字不差，这条规则零成本且稳定）。剩下的新条目按 `DEDUPE_AI_BATCH_SIZE`（默认 100 条一组）分批交给模型，附上最近入库的候选标题池（`DEDUPE_AI_CANDIDATE_LIMIT`，默认 300 条）与同标题候选。判定为同一活动的链接不再写库，日志里会打印被跳过的标题与理由。
- **推送前**：命中订阅的待推条目先不发出，按用户分组、按 `DEDUPE_AI_PUSH_BATCH_SIZE`（默认 50 条一组）与本人近 7 天已收到的标题比对，判定重复的投递记录标记为 `skipped`，不再发消息；不看这一层的话，同一活动换个来源就会再推一次。

判定规则写死在提示词里：必须指向同一商品/活动/券且价格、面额、套餐一致才算重复；只是标题措辞、站点前缀、emoji 不同不算。**宁可漏判也不错判**，模型输出只接受 `existing:<id>` / `new:<index>` 两种引用格式，非法项直接丢弃。

两层都可以单独关闭（`DEDUPE_AI_ENABLED`、`DEDUPE_AI_PUSH_ENABLED`），模型留空时沿用全局 `LLM_MODEL`。任何一步失败（超时、限流、输出不可解析）都**放行**：抓到的内容照常入库、到点的推送照常发出，只是这一轮没有 AI 判重，不会因为模型抖动丢内容。

## 用户与订阅推送

前台 `/login` 注册登录，`/account` 管理订阅与推送渠道；后台可关闭注册、要求邀请码、调整配额。

### 账号与准入

- 注册开关 `REGISTRATION_OPEN`，邀请码开关 `REGISTRATION_INVITE_REQUIRED`（邀请码在后台生成，可设置有效期与使用次数）。
- 登录态使用 HttpOnly Cookie 会话，与后台管理会话相互独立。
- 每个登录用户每天的 AI 搜索次数受 `AI_SEARCH_DAILY_LIMIT` 限制，普通搜索不受限。
- 未登录也可以浏览、筛选、普通搜索与使用标签直达。

### 关键词订阅

每条订阅就是一个关键词或短语，可单独启用/暂停；每个用户最多 `ACCOUNT_MAX_SUBSCRIPTIONS` 条。

命中判定按可信度打分，达到 `SUBSCRIPTION_MATCH_MIN_SCORE`（默认 2）才推送：

| 命中来源 | 分值 |
| --- | --- |
| AI 抽取的品牌/产品实体 | 4 |
| 正式品类标签 | 3 |
| AI 标题 / 原始标题 | 2 |
| AI 摘要 / 正文 | 1 |

- 可选**关键词扩展**：按词表与 AI 拓展把品牌词和品类词关联（如「喜茶」也能被「奶茶」类优惠命中）。
- 同一订阅 + 同一渠道不会重复推送同一条优惠（按 `subscription_id + channel_id + deal_id` 唯一约束去重）。链接不同但内容相同的转发由「推送前 AI 复核」拦下，见上文「判重（入库与推送）」。

### 推送渠道

每个用户在 `/account` 绑定自己的机器人，与系统告警用的渠道完全分开：

| 渠道 | 绑定方式 |
| --- | --- |
| 飞书 | 群机器人 Webhook（可选签名密钥） |
| 企业微信 | 群机器人 Webhook |
| 钉钉 | 群机器人 Webhook（可选加签密钥） |
| Bark | iOS 推送 Key |

- `NOTIFY_ALLOW_ANY_HOST=false` 时只允许官方域名，避免把服务端当成 SSRF 跳板。
- 绑定信息只存在本地数据库，仅本人可查看与删除；后台管理员可为用户解绑。

### 节流与每日汇总

- 每用户每天最多 `ACCOUNT_DAILY_PUSH_LIMIT` 条推送；超出后不再逐条发送，而是在 `DIGEST_OVERFLOW_TIME` 合并成一条摘要（`DIGEST_OVERFLOW_ENABLED`）。
- 全站每日汇总由 `DIGEST_SITE_ENABLED` / `DIGEST_SITE_TIME` / `DIGEST_SITE_MAX_ITEMS` 控制，不占个人额度；历史汇总页为 `/digest/{YYYY-MM-DD}`。
- **汇总排序（全站汇总 / 个人超限合并 / 汇总页同一品类内）统一按热度递减，不再随机**：①当天命中订阅人数（多少个不同用户的订阅命中了这条，越多越前）；②品类热度（当天该标签出现次数之和）；③入库时间（越新越前）；④id。全站汇总另外用 `DIGEST_SITE_MAX_PER_TAG`（默认 2）限制单一品类条数，避免某个品类刷屏，但整体仍是热度递减。

## SEO 与公开输出

| 输出 | 路径 | 说明 |
| --- | --- | --- |
| 站点地图 | `/sitemap.xml` | 首页 + 搜索页 + 热门标签页 + 全部在架详情页；`lastmod` 取条目收录时间，15 分钟缓存 |
| RSS | `/feed.xml`、`/rss.xml` | 最新 50 条在架优惠，请求时实时读库，10 分钟缓存 |
| 标签落地页 | `/tag/{标签}` | 服务端渲染，每页 60 条并带分页，含相关标签入口 |
| 详情页 | `/deal/{id}` | 自指 canonical；过期后返回 `noindex, follow`，避免收录死链 |
| 日期汇总 | `/digest/{YYYY-MM-DD}` | 按天归档，服务端渲染 |
| robots | `/robots.txt` | 声明 sitemap 与 Host |

- canonical、`og:url`、sitemap、RSS 中的域名统一取 `SITE_URL`（后台「站点公开地址」）；未配置时回退请求头，反代或 IP 直连也能输出正确链接。
- 首页页脚输出热门标签链接，形成「首页 → 标签页 → 详情页」的抓取层级，爬虫不必只依赖 sitemap。
- 想加快收录：绑定正式域名并启用 HTTPS，在 Search Console 提交 `sitemap.xml`，再对重点页面手动请求编入索引。

## 管理后台

访问 `/admin` 登录后可：

- 查看来源状态、最近抓取时间、异常原因与在架条数
- 手动触发抓取、调整来源顺序、隐藏或显示来源
- 新增 / 删除自定义来源，或用一句话让 AI 自动识别站点并生成来源
- 单独设置每个来源的代理策略（跟随全局 / 强制走 Resin / 强制直连），并可一键测试 Resin 出口 IP
- 为单个来源设置独立刷新间隔
- 编辑首页公告，并单独保存
- 查看搜索索引状态、索引条数与最近重建时间，并可手动重建
- 查看品类标签覆盖率、补全进度，并一键补全历史数据
- 审核标签候选：转正、合并或屏蔽 AI 提出的新标签，支持全选本页、跨页批量处理
- 生成与删除邀请码（已使用过的也能删，不影响已注册账号），查看每个用户的订阅、推送渠道与当日配额，可强制解绑渠道
- 测试通知渠道是否可用（发送一条测试消息）
- 修改站点文案、站点公开地址与全部运行时变量，保存后立即生效

内置来源不能删除，只能隐藏或修改地址；删除自定义来源会同时删除其已入库条目。

## 数据来源

| 来源 | 地址 | 格式 |
| --- | --- | --- |
| linux.do 福利 | `https://linuxdorss.longpink.com/welfare.xml` | RSS |
| V2EX 推广 | `https://www.v2ex.com/feed/promotions.xml` | RSS |
| Epic 免费游戏 | Epic 官方 `freeGamesPromotions` 接口 | JSON |
| NodeSeek | `https://rss.nodeseek.com/` | RSS |
| 小众软件 | `https://www.appinn.com/feed/` | RSS |
| 果核剥壳 | `https://www.ghxi.com/feed` | RSS |
| 异次元软件世界 | `https://www.iplaysoft.com/feed` | RSS |
| LowEndBox | `https://lowendbox.com/feed/` | RSS |
| 吾爱破解 | `https://www.52pojie.cn/forum.php?mod=rss&fid=16` | RSS |
| 线报酷 | `https://new.xianbao.fun/category-weibo/` | HTML |
| 酷安 | `https://new.xianbao.fun/category-kuan/` | HTML |

- 各来源并行抓取，单源超时不会阻塞其他来源。
- 按原文链接去重，链接首次出现时标记为本轮新增。
- 清理超过保留天数的条目，以及已过期的 Epic 限免。
- 类别自动归类：免费白嫖、限免、低价优惠、会员订阅、游戏、其他。
- 除内置来源外，还可以在后台用一句话添加来源：有 RSS 的直接接订阅，没有 RSS 的由 AI 抽取列表页（类型显示为「AI 网页抓取」）。

## 国内访问：Resin 代理池

很多订阅源在国内直连会被墙、超时或返回 403。项目内置了 [Resin](https://github.com/Resinat/Resin) 代理池接入：Resin 把一堆节点订阅聚合成一个稳定的 HTTP 代理入口，应用只认一个地址��被墙的请求自动换出口。

### 部署

Resin 自带面板，最小化跑起来只要两条命令：

```bash
# .env 里至少要有这两个口令（面板登录用、代理认证用，互相独立）
RESIN_ADMIN_TOKEN=换成随机长口令
RESIN_TOKEN=换成随机长口令

# 一起启动 app + resin（resin 数据落在 ./data/resin）
docker compose -f docker-compose.yml -f docker-compose.resin.yml up -d
```

面板默认只在宿主机 `127.0.0.1:2260` 上，本地看用 SSH 隧道：

```bash
ssh -L 2260:127.0.0.1:2260 root@你的服务器
# 浏览器打开 http://127.0.0.1:2260 ，用 RESIN_ADMIN_TOKEN 登录
```

进面板后到「订阅」里粘贴你的节点订阅链接，等节点拉下来、显示可用率正常即可。

### 打开代理

在后台「运行时配置 → 网络代理（Resin）」里：

1. `启用 Resin 代理池` 选「开启」；
2. `代理使用方式` 选「自动回退」（先直连，失败或被拦才走 Resin，省流量）或「全部走代理」；
3. 地址填 `resin`（同一 compose 网络）或 `127.0.0.1`（同机部署），端口 `2260`；
4. `Resin 代理密码` 填 `RESIN_TOKEN` 的值；
5. 点「测试 Resin 出口」，能显示出口 IP 就说明通了。

单个来源可以在「来源管理」里单独指定：**跟随全局 / 强制走 Resin / 强制直连**。国内能直连的来源保持直连，速度更快也不浪费节点流量。

### 抓取时的分流规则

| 来源设置 | 全局 `RESIN_MODE=auto` | 全局 `RESIN_MODE=always` |
| --- | --- | --- |
| 跟随全局 | 先直连，失败/403/超时后自动换 Resin 重试一次 | 全部走 Resin |
| 强制走 Resin | 全部走 Resin | 全部走 Resin |
| 强制直连 | 只直连（若配了 `OUTBOUND_PROXY` 则走它） | 只直连 |

回退时后台来源状态会记录错误原因，日志里能看到「直连失败，改走 Resin 重试」。

**按来源配置（后台「来源管理」每个来源一行）**：来源列表里的「出站代理」下拉就是干这个的，三态含义见上表；改完立即生效，下一次抓取就按新规则走，不用重启容器。列表下方会显示「强制走 Resin N 个 / 强制直连 N 个 / 跟随全局 N 个」，方便确认现在是怎么分的。

推荐做法：把被墙或被 403 的站点（如 GitHub 类、Reddit 类、境外折扣站）设成「强制走 Resin」，国内站点设成「强制直连」，其余保持「跟随全局」——既省节点流量，也不会让国内站点白白绕一圈代理。

没有单独的名单文件或 `RESIN_SOURCES` 之类的白名单变量，走不走代理完全由 `sources` 表每行的 `proxy` 字段决定，后台下拉就是在改这个字段；也可以直接改库：

```bash
sqlite3 data/app.db "update sources set proxy='on'  where key='github';"   # 强制走 Resin
sqlite3 data/app.db "update sources set proxy='off' where key='smzdm';"    # 强制直连
```


## 数据、备份与安全

- 抓取数据保存在 `./data/app.db`，该目录通过 Docker volume 持久化。
- 默认每天自动备份一次，保留 7 份，位置 `./data/backups`。
- 收藏与筛选条件只存在浏览器 `localStorage`，不写入服务端。
- 首页只展示标题、摘要与原文链接，不复制来源全文。
- 请务必设置强 `ADMIN_PASSWORD`，不要把 `.env` 提交到公开仓库。

手动备份：

```bash
docker compose stop
tar -czf "backup-$(date +%Y%m%d-%H%M%S).tar.gz" data
docker compose start
```

恢复：

```bash
docker compose down
rm -rf data
tar -xzf backup-YYYYMMDD-HHMMSS.tar.gz
docker compose up -d
```

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/deals` | 在架条目、来源状态与统计；支持游标分页、筛选、`ids` 批量读取、`metaOnly` 与 ETag |
| POST | `/api/fetch` | 管理员手动触发抓取 |
| POST | `/api/search` | 搜索，Body：`{"query":"...","mode":"ai"\|"keyword","tag":"可选，精确标签筛选"}` |
| POST | `/api/auth/register` | 注册（受注册开关与邀请码约束） |
| POST | `/api/auth/login` / `/api/auth/logout` | 用户登录 / 退出 |
| GET | `/api/auth/me` | 当前登录用户与配额用量 |
| GET/POST | `/api/account/subscriptions` | 读取 / 新增或修改关键词订阅 |
| GET/POST | `/api/account/channels` | 读取 / 绑定或删除自己的推送渠道 |
| POST | `/api/admin/login` / `/api/admin/logout` | 后台登录 / 退出 |
| GET/POST | `/api/admin/users` | 用户列表 / 调整用户状态与配额 |
| GET/POST | `/api/admin/invites` | 邀请码列表 / 生成邀请码 |
| POST | `/api/admin/notify/test` | 发送测试消息验证渠道 |
| POST | `/api/admin/sources` | 新增 / 删除来源 |
| POST | `/api/admin/settings` | 保存公告、来源配置与运行时变量 |
| GET/POST | `/api/admin/search-index` | 查询搜索索引状态 / 后台重建索引 |
| GET/POST | `/api/admin/tags` | 查询标签覆盖率与进度 / 补全历史标签 |
| GET/POST | `/api/admin/tag-candidates` | 查询标签候选池 / 转正、合并或屏蔽候选 |
| GET | `/sitemap.xml`、`/feed.xml`、`/rss.xml` | 站点地图与订阅输出（见上文 SEO 一节） |

## 本地开发

需要 Node.js 22+，以及构建 `better-sqlite3` 所需的系统工具。

```bash
npm install
cp .env.example .env
npm run dev
```

生产构建：

```bash
npm run build
npm start
```

### 重新生成界面截图

README 里的截图由 `scripts/screenshots.mjs` 生成（只依赖 `playwright-core` + 本机 Chrome）：

```bash
SITE_BASE=https://example.com CHROME_PATH=/path/to/chrome npm run screenshots
```

脚本会预置偏好缓存，避免首页首次访问弹出「选择感兴趣的品类」遮罩；输出固定写到 `screenshots/`。

## 升级与维护

```bash
git pull
docker compose up -d --build
```

- 数据库 schema 变更会在启动时自动迁移，数据卷 `./data` 不需要手动处理。
- 升级前建议先停容器并备份 `data` 目录（见上一节）。
- 修改 `.env` 后需要 `docker compose up -d` 重建容器；后台「运行时配置」保存后立即生效。
- 想清空重来：`docker compose down && rm -rf data`，下次启动会重新建库并抓取。

## 目录结构

```text
app/                 Next.js App Router 页面与 API
  api/               接口层（前台 / 账号 / 后台）
  deal/[id]/         优惠详情页（服务端渲染 + 自指 canonical）
  tag/[tag]/         标签落地页（服务端渲染 + 分页）
  digest/[date]/     每日汇总归档页
  sitemap.ts         sitemap 生成
  feed.xml / rss.xml RSS 输出
components/          卡片流、搜索、后台面板、账号与通知设置等 UI
lib/fetchers/        各来源抓取与解析（RSS / JSON / HTML / AI 抽取）
lib/proxy.ts         出站代理策略（Resin 代理池、按来源分流）
lib/source-ai.ts     一句话添加来源：解析、探测订阅、AI 抽取与进度
lib/db.ts            SQLite schema、迁移、去重与查询
lib/search-text.ts   中文二元分词、同义词与 FTS 查询构造
lib/search-index.ts  FTS5 索引维护、召回与状态
lib/llm.ts           AI 标题/摘要、标签与实体抽取、搜索精排
lib/keyword-expand.ts 订阅词与标签的关联拓展
lib/delivery.ts      订阅命中判定与推送投递
lib/notify.ts        飞书 / 企业微信 / 钉钉 / Bark 渠道
lib/digest.ts        每日汇总与超限合并
lib/scheduler.ts     抓取调度、摘要富化与推送任务
lib/admin.ts         后台登录态与权限
scripts/             开发辅助脚本（截图生成等）
data/                数据库与备份（不提交）
docker-compose.yml   单容器编排
docker-compose.resin.yml  可选：把 Resin 一起编排起来
```

## 常见问题

**搜不到某个品牌（如海底捞）怎么办？**
站内只展示已经抓取入库的内容。品牌没有出现在任何来源里时，搜索会返回空结果，并推荐相关品类标签；可以补充对应来源，或在后台确认该来源抓取正常。

**为什么单字搜不到？**
中文索引按二元词（bigram）构建，至少需要 2 个字才能命中；单字查询（如「茶」）会返回空结果。

**不配置 AI 还能用吗？**
可以。抓取、浏览、筛选、普通搜索和标签筛选都不依赖 AI；只有 AI 摘要、AI 精排和零结果改写会关闭。

**收藏会上传到服务端吗？**
不会，只写入当前浏览器的 `localStorage`，换设备或清缓存后不会保留。

**数据是真实的吗？**
是。所有条目都来自公开 RSS 或官方接口，只保留标题、摘要和原文链接，不生成示例数据。

**订阅推送没收到消息怎么办？**
按顺序排查：`/account` 里渠道是否处于启用状态；后台「通知渠道」点测试是否成功；该关键词是否有命中（阈值 `SUBSCRIPTION_MATCH_MIN_SCORE` 调高会更严格）；是否已超出当日推送上限（超出会合并到汇总时间里发）。

**部署在反代后面，链接变成 127.0.0.1 或 IP 怎么办？**
在后台「站点公开地址」填写正式域名（如 `https://example.com`），canonical、sitemap、RSS 与推送链接都会改用它。

**数据库能撑多少条？**
SQLite 单机跑十万级条目没有压力；当前默认保留 30 天（`DATA_RETENTION_DAYS`），配合 FTS5 索引，搜索与列表都在百毫秒级。

**AI 调用很贵吗？**
默认每轮最多富化 80 条（`LLM_MAX_ITEMS_PER_RUN`），每批 20 条合并请求；标签与实体复用同一次调用，不额外计费。不配置 `LLM_*` 时完全不调用模型。

**可以只跑抓取、不要账号和推送吗？**
可以。把 `REGISTRATION_OPEN=false` 关掉注册即可，首页浏览、搜索与标签页完全不依赖账号体系。

## 免责声明

本项目仅用于聚合公开信息，所有优惠内容的版权归原站点所有。请遵守各来源站点的使用条款；本项目不保证信息的时效性与准确性，交易前请以原文为准。

## 参与贡献

欢迎提交 Issue 或 Pull Request。提交前请确认：

1. `npm run build` 能通过，不引入新的 TypeScript 报错；
2. PR 描述里说明动机与行为变化，UI 改动附截图；
3. 不要提交 `.env`、`data/`、日志或任何密钥、真实 Webhook 地址。

### 新增一个来源

1. 在 `lib/fetchers/` 下新增解析器，负责「抓取 → 条目数组（标题、链接、发布时间、正文）」；
2. 在 `lib/sources.ts` 注册来源 id、名称、分类与默认地址；
3. 在 `.env.example` 与本文档补上对应的 `*_URL` 变量；
4. 确认该来源允许抓取（robots 与使用条款），并验证链接去重与时间解析正确。

### 已知限制

- 中文全文索引按二元词构建，单字查询不会命中；
- 标签由模型生成，可能包含未审核的候选词（只进候选池，不进正式词表）；
- 不内置登录鉴权以外的权限体系，多租户场景需要自行扩展。
- 「AI 网页抓取」类型的来源每次刷新会调用一次模型（按刷新间隔计），成本比 RSS 高；能拿到 RSS 就不要用它。
- Resin 的节点质量取决于你导入的订阅，出口不稳时先看面板里的节点可用率。

## 许可证

本项目以 [GNU Affero General Public License v3.0](./LICENSE)（AGPL-3.0）发布。

你可以自由使用、修改和分发；但如果修改后的程序以网络服务的形式对外提供，必须同样以 AGPL-3.0 开放对应的源代码。如需闭源商用授权，需另行联系作者。
