<div align="center">

# Daily Deals · 每日优惠情报

**自托管的优惠情报聚合站**：定时抓取 11 个公开来源，用 AI 精简标题、生成摘要并打品类标签，提供 AI 搜索、关键词订阅推送、Resin 代理池与完整管理后台。单容器 + 本地 SQLite，不依赖任何外部数据库。

[![Build](https://img.shields.io/github/actions/workflow/status/Qianxia666/Daily-Deals/docker-publish.yml?label=build&logo=github)](https://github.com/Qianxia666/Daily-Deals/actions/workflows/docker-publish.yml)
[![Node](https://img.shields.io/badge/node-22.x-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![GHCR](https://img.shields.io/badge/ghcr.io-daily--deals-2496ED?logo=docker&logoColor=white)](https://github.com/Qianxia666/Daily-Deals/pkgs/container/daily-deals)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](./LICENSE)

[功能](#功能) · [快速开始](#快速开始) · [配置](#配置) · [AI 能力](#ai-能力) · [API](#api) · [部署与升级](#部署与升级) · [常见问题](#常见问题)

</div>

> 只展示真实抓取到的数据：不生成示例优惠，不用假数据填充。某个来源抓取失败时会在后台标记异常并按策略重试，不影响其他来源。

| 桌面端首页 | 关键词搜索 |
| --- | --- |
| <img src="screenshots/desktop-home.png" width="420" alt="桌面端首页" /> | <img src="screenshots/desktop-search.png" width="420" alt="关键词搜索结果页" /> |

| 标签落地页 | 优惠详情页 |
| --- | --- |
| <img src="screenshots/desktop-tag.png" width="420" alt="标签落地页" /> | <img src="screenshots/desktop-deal.png" width="420" alt="优惠详情页" /> |

| 移动端首页 | 移动端详情页 |
| --- | --- |
| <img src="screenshots/mobile-home.png" width="330" alt="移动端首页" /> | <img src="screenshots/mobile-deal.png" width="330" alt="移动端详情页" /> |

## 目录

- [功能](#功能)
- [快速开始](#快速开始)
- [架构](#架构)
- [配置](#配置)
- [AI 能力](#ai-能力)
- [用户与订阅推送](#用户与订阅推送)
- [国内访问：Resin 代理池](#国内访问resin-代理池)
- [SEO 与公开输出](#seo-与公开输出)
- [管理后台](#管理后台)
- [数据来源](#数据来源)
- [API](#api)
- [目录结构](#目录结构)
- [本地开发](#本地开发)
- [部署与升级](#部署与升级)
- [常见问题](#常见问题)
- [已知限制](#已知限制)
- [参与贡献](#参与贡献)
- [许可证与免责声明](#许可证与免责声明)

## 功能

**抓取与清洗**

- 内置 11 个真实来源：RSS、Epic 官方 JSON 接口、HTML 列表页
- 各来源并行抓取，单源超时/失败不阻塞其他来源，后台标记异常并按轮次重试
- 正文补全、类别自动归类（免费白嫖 / 限免 / 低价 / 会员 / 游戏 / 其他）
- 超过保留期的条目自动清理，已过期 Epic 限免单独清理

**判重（三层，逐层兜底）**

- 链接归一化 + 标题归一化：确定性判重，零成本，跨来源生效
- 标题相似度（字符二元组 Jaccard）+ 价格指纹：纯本地计算，不花 token
- AI 判重：入库前判「是不是同一个活动」，推送前再复核一次
- 历史重复自动折叠为一条，不物理删行，旧汇总链接不失效

**AI 精简**

- 批量改写标题、生成一句话摘要，默认每批 20 条合并为一次请求
- 同一次请求顺带产出品类标签、品牌/产品实体，不额外计费
- 输出有校验：URL 丢弃、数字必须在原文出现、绝对化表述必须有原文依据
- 任何一步失败都放行，不因模型抖动丢内容

**搜索**

- AI 搜索：FTS5 全文召回 → 本地二次排序 → 模型精排 → 零结果改写 → 标签建议
- 同义词扩展（白嫖→免费、云服务器→VPS…），结果缓存与 ETag 304
- 普通搜索：标题/摘要/描述/来源/分类，默认最近 30 天
- 搜索与后台登录按 IP 限流，可选用反代真实 IP

**账号与订阅推送**

- 注册开关、邀请码、每日 AI 搜索配额、HttpOnly 会话
- 关键词订阅按可信度打分（实体 4 / 标签 3 / 标题 2 / 摘要 1）
- 推送到飞书 / 企业微信 / 钉钉 / Bark，每用户可绑多种渠道
- 每人每日推送上限，超出合并为一条摘要；另有全站每日汇总
- 汇总按热度排序（命中人数 → 品类热度 → 入库时间）

**运维与访问**

- 可选 Resin 代理池：被墙来源自动换出口重试，国内来源继续直连
- 来源级三态代理（跟随全局 / 强制走 Resin / 强制直连），改完即生效
- 后台改配置即时生效，无需重启容器
- SQLite 自动备份、来源连续失败告警、健康检查、日志轮转
- SEO：sitemap、RSS、标签落地页、canonical、过期页 noindex

**界面**

- Apple HIG 风格：系统字体与语义色、玻璃顶栏与大标题折叠
- 移动端底部 Tab 栏、iOS 式分段控件/开关/搜索框
- 瀑布流响应式：移动端 1 列、md 2 列、2xl 3 列，触底自动加载
- 骨架屏、亮暗色自动跟随

## 快速开始

### 方式一：直接用镜像（推荐）

镜像由 GitHub Actions 自动构建并推送到 GHCR，支持 `linux/amd64` 与 `linux/arm64`。

```bash
git clone https://github.com/Qianxia666/Daily-Deals.git
cd Daily-Deals
cp .env.example .env
# 编辑 .env，至少设置 ADMIN_PASSWORD
docker compose up -d
```

`docker-compose.yml` 里已固定 `image: ghcr.io/qianxia666/daily-deals:latest` 与 `pull_policy: always`，服务器上**不编译**，只拉镜像。

可用标签：

| 标签 | 含义 |
| --- | --- |
| `latest` | 默认分支最新构建 |
| `main` | 分支名标签 |
| `sha-xxxxxxx` | 对应提交，可用于精确回滚 |
| `YYYYMMDD` | 当天构建 |
| `1.2.3` / `1.2` | 打 `v1.2.3` tag 时自动生成 |

### 方式二：从源码构建

```bash
git clone https://github.com/Qianxia666/Daily-Deals.git
cd Daily-Deals
cp .env.example .env
docker build -t daily-deals-app:latest .
docker run -d --name daily-deals --restart unless-stopped \
  -p 3000:3000 --env-file .env \
  -v "$PWD/data:/app/data" \
  daily-deals-app:latest
```

需要 Docker 24+ 与 Compose v2。镜像基于 `node:22-alpine`，多阶段构建，运行用户 `nextjs`（uid 1001），入口脚本会先修正 `/app/data` 属主再降权。

### 首次访问

| 地址 | 说明 |
| --- | --- |
| <http://localhost:3000> | 首页 |
| <http://localhost:3000/admin> | 管理后台（用 `ADMIN_PASSWORD` 登录） |
| <http://localhost:3000/api/health> | 健康检查，正常返回 `{"status":"ok"}` |

启动后很快开始第一轮抓取，之后按来源间隔（全局默认 120 分钟）自动运行。

```bash
docker compose ps
docker compose logs -f app
```

### 可选：连 AI

三项缺一不可，任一为空则自动关闭 AI 改写（抓取、浏览、普通搜索不受影响）：

```env
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=<your-api-key>
LLM_MODEL=gpt-4o-mini
```

任何 OpenAI 兼容接口都可以（One API、new-api、DeepSeek、通义、Ollama 等）。

### 可选：一起跑 Resin 代理池

```env
RESIN_ADMIN_TOKEN=换成随机长口令   # Resin 面板登录
RESIN_TOKEN=换成随机长口令         # 抓取时的代理认证
```

```bash
docker compose -f docker-compose.yml -f docker-compose.resin.yml up -d
```

详见 [国内访问：Resin 代理池](#国内访问resin-代理池)。

## 架构

```mermaid
flowchart LR
  subgraph SRC["11 个公开来源"]
    A1[RSS]
    A2[Epic JSON]
    A3[HTML 列表页]
    A4[AI 抽取规则]
  end

  SRC -->|"调度器并行抓取<br/>来源级代理分流"| P[proxy.ts<br/>直连 / Resin 回退]
  P --> D1[确定性判重<br/>link_key / title_key]
  D1 --> D2[相似判重<br/>Jaccard + 价格]
  D2 --> D3[AI 判重<br/>入库前]
  D3 --> DB[(SQLite<br/>deals / sources / users)]
  DB --> AI[AI 摘要 · 标签 · 实体]
  AI --> DB
  DB --> IDX[FTS5 索引]
  IDX --> WEB[Next.js 前台<br/>首页 / 详情 / 标签 / 汇总]
  DB --> PUSH[关键词订阅<br/>飞书 / 企微 / 钉钉 / Bark]
  DB --> SEO[sitemap · RSS · robots]
  ADMIN[管理后台 /admin] --> DB
  ADMIN --> CFG[运行时配置<br/>后台值 > .env > 默认值]
  CFG --> P
  CFG --> AI
```

- **单进程**：Next.js standalone 服务 + 进程内调度器（`lib/scheduler.ts`），不需要 Redis、队列或额外 worker。
- **单文件数据**：所有状态在 `./data/app.db`，备份就是复制文件。
- **配置三级优先**：后台保存值 > `.env` 非空值 > 代码默认值，后台保存即时生效。

## 配置

### 优先级

```text
管理后台保存的值  >  .env 中显式填写的非空值  >  代码默认值
```

- 后台「运行时配置」保存后**立即生效**，无需重启。
- 想让某项重新跟随 `.env`：在后台清空该项并保存。
- `TZ`、`PORT`、`LOG_MAX_SIZE`、`LOG_MAX_FILE`、`DATABASE_PATH` 属于容器级参数，改 `.env` 后需要 `docker compose up -d` 重建容器。
- 121 个运行时配置项都可在后台改；其中容器级参数（`TZ` / `PORT` / `DATABASE_PATH` / 日志轮转）保存后需重建容器才真正生效。下表分组与后台页面一一对应。

### 最小可用 `.env`

```env
# 管理后台登录密码；留空则后台无法登录
ADMIN_PASSWORD=请换成强密码

# 必填：会话签名密钥，至少 32 个字符的随机串（openssl rand -base64 48）
ADMIN_SESSION_SECRET=请换成32位以上随机串

# 建议填写：站点公开地址，用于 canonical / sitemap / RSS / 推送链接
SITE_URL=https://example.com
```

### 常用变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 空 | 后台密码，至少 4 位；留空后台不可登录 |
| `ADMIN_SESSION_SECRET` | 空 | **必填**，会话签名密钥，至少 32 个字符；与密码独立，修改后已登录会话全部失效 |
| `SESSION_TTL_DAYS` | `7` | 前台用户会话有效期（天），上限 30 |
| `COOKIE_SECURE` | 自动 | Cookie 的 `Secure` 标记；留空按请求自动判断，`1` / `0` 强制开启或关闭 |
| `BIND_ADDR` | `127.0.0.1` | Docker 端口绑定地址；默认只监听回环，需直接对外时设为 `0.0.0.0` 并配好 TLS |
| `SITE_URL` | 空 | 站点公开地址；未填时回退请求头 |
| `SITE_TITLE` / `SITE_TAGLINE` / `SITE_LABEL` | 见默认值 | 首页标题、副标题、顶部标识 |
| `PORT` | `3000` | 宿主机映射端口（容器内固定 3000） |
| `TZ` | `Asia/Shanghai` | 容器时区，影响汇总/推送时间与展示 |
| `FETCH_INTERVAL_MINUTES` | `120` | 全局抓取间隔；单个来源可在后台单独设 |
| `DATA_RETENTION_DAYS` | `30` | 数据保留天数，超期自动清理 |
| `LLM_ENABLED` | `true` | 是否生成 AI 标题与摘要 |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | 空 | OpenAI 兼容接口，任一为空即关闭 AI |
| `LLM_MAX_ITEMS_PER_RUN` | `80` | 每轮最多改写条数（控制成本） |
| `AI_SUMMARY_BATCH_SIZE` | `20` | 每批合并请求条数，范围 5–30 |
| `AI_SEARCH_ENABLED` | `true` | 前台是否可用 AI 搜索 |
| `AI_SEARCH_DAILY_LIMIT` | `50` | 每个登录用户每天 AI 搜索次数，`0` 不限 |
| `AI_TAGS_ENABLED` | `true` | 是否打品类标签（关闭后退回字面匹配） |
| `AI_TAG_VOCABULARY` | 内置词表 | 品类+品牌词表，逗号或换行分隔 |
| `DEDUPE_AI_ENABLED` | `true` | 入库前 AI 判重 |
| `DEDUPE_AI_PUSH_ENABLED` | `true` | 推送前 AI 复核 |
| `NEAR_DUP_ENABLED` | `true` | 相似标题 + 价格指纹判重（本地计算） |
| `RESIN_ENABLED` | `false` | 启用 Resin 代理池 |
| `RESIN_MODE` | `auto` | `auto` 直连失败自动回退，`always` 全部走代理 |
| `RESIN_HOST` / `RESIN_PORT` | `127.0.0.1` / `2260` | 同 compose 网络时填 `resin` |
| `RESIN_TOKEN` | 空 | Resin 的代理口令（`RESIN_PROXY_TOKEN`），不是面板密码 |
| `REGISTRATION_OPEN` | `true` | 是否开放注册 |
| `REGISTRATION_INVITE_REQUIRED` | `false` | 注册是否必须填邀请码 |
| `ACCOUNT_MAX_SUBSCRIPTIONS` | `20` | 每用户订阅数上限 |
| `ACCOUNT_DAILY_PUSH_LIMIT` | `20` | 每用户每日推送条数上限 |
| `DIGEST_SITE_ENABLED` | `true` | 全站每日汇总 |
| `BACKUP_ENABLED` / `BACKUP_KEEP` | `true` / `7` | 自动备份与保留份数 |
| `OUTBOUND_PROXY` | 空 | 全局出站代理，如 `http://127.0.0.1:7890` |

### 全部运行时配置（130 项）

与后台「运行时配置」页面分组一致，全部可在后台修改。

<details>
<summary><b>管理员</b>（2 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | （空） | 至少 4 位；留空表示保持当前密码不变。 |
| `ADMIN_SESSION_SECRET` | （空） | 修改后所有已登录会话会失效；留空表示保持当前值不变。 |

</details>

<details>
<summary><b>容器</b>（5 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TZ` | `Asia/Shanghai` | 容器级参数，请在服务器 .env 中修改并重建容器；后台保存仅作记录。 |
| `PORT` | `3000` | 容器级参数，请在服务器 .env 中修改并重建容器；后台保存仅作记录。 |
| `DATABASE_PATH` | `./data/app.db` | 容器级参数，请在服务器 .env 中修改并重建容器；后台保存仅作记录。 |
| `LOG_MAX_SIZE` | `10m` | 容器级参数，例如 10m；请在服务器 .env 中修改并重建容器。 |
| `LOG_MAX_FILE` | `3` | 容器级参数，默认 3；请在服务器 .env 中修改并重建容器。 |

</details>

<details>
<summary><b>站点显示</b>（4 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SITE_LABEL` | `Daily Deals` | 首页顶部的小号英文标识，默认 Daily Deals。 |
| `SITE_TITLE` | `每日优惠情报` | 首页顶部的大标题，默认「每日优惠情报」。 |
| `SITE_TAGLINE` | `AI 精简 · 定时自动聚合 · 只收录真实来源` | 主标题下方的一行说明，默认「AI 精简 · 定时自动聚合 · 只收录真实来源」。 |
| `SITE_URL` | （空） | 用于生成推送里的详情页链接，例如 https://your.site；留空则回退到优惠原始链接。 |

</details>

<details>
<summary><b>抓取</b>（2 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATA_RETENTION_DAYS` | `30` | 超过该天数的条目会在下一轮抓取时清理，默认 30 天。搜索时间范围不会超过该值。 |
| `FETCH_INTERVAL_MINUTES` | `120` | 未单独设置刷新间隔的来源使用该值，允许 5–1440 分钟。修改后下一轮调度立即按新间隔判断。 |

</details>

<details>
<summary><b>网络</b>（4 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TRUST_PROXY` | `false` | 放在 Nginx / Cloudflare 后面时开启，取 X-Forwarded-For 作为客户端 IP；直连暴露时关闭以免伪造 IP。 |
| `ALLOW_PRIVATE_FETCH` | `false` | 默认关闭：拒绝抓取本机与内网地址，避免 SSRF。只有来源确实在内网时才开启。 |
| `OUTBOUND_PROXY` | （空） | 例如 http://127.0.0.1:7890。直连失败时可在此配置代理，保存后下一次抓取生效。已启用 Resin 时，标记为走代理的来源优先使用 Resin。 |
| `HTTPS_PROXY` | （空） | 未填写「出站代理」时使用，优先级高于 HTTP 代理；例如 http://127.0.0.1:7890。 |
| `HTTP_PROXY` | （空） | 前两项都为空时的兜底代理，例如 http://127.0.0.1:7890。 |
| `JINA_API_KEY` | （空） | linux.do 镜像与直连都失败时用于兜底抓取。留空表示保持当前值不变。 |

</details>

<details>
<summary><b>网络代理（Resin）</b>（7 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `RESIN_ENABLED` | `false` | 开启后可按模式把国内访问不了的来源交给 Resin 出站；Resin 没装或没节点时保持关闭，不影响直连抓取。 可选：true / false。 |
| `RESIN_MODE` | `auto` | 自动回退：先直连，被墙或超时后再走 Resin 重试一次（推荐，省节点流量）；全部走代理：所有来源都从 Resin 出口抓取。单个来源还可以在「来源管理」里强制开启或关闭代理。 可选：auto / always。 |
| `RESIN_HOST` | `127.0.0.1` | Resin 的 HTTP 代理地址。同机部署填 127.0.0.1；同 compose 网络填服务名（如 resin）。 |
| `RESIN_PORT` | `2260` | Resin 监听的端口，默认 2260。 |
| `RESIN_PLATFORM` | `Default` | Resin 里的 Platform（节点池），默认 Default。想只走某个地区节点时可在 Resin 建平台后填平台名。 |
| `RESIN_ACCOUNT` | `dailydeals` | 粘性会话用的业务身份，默认 dailydeals；同名请求会尽量固定同一个出口 IP。 |
| `RESIN_TOKEN` | （空） | Resin 的 RESIN_PROXY_TOKEN，用于代理认证。留空表示保持当前值不变。 |

</details>

<details>
<summary><b>AI 改写与搜索</b>（43 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LLM_ENABLED` | `true` | 关闭后不再生成 AI 标题与摘要；不影响 AI 搜索，两个开关互相独立。 可选：true / false。 |
| `AI_SEARCH_ENABLED` | `true` | 关闭后前台只提供普通搜索，AI 搜索入口会被禁用；不影响 AI 标题与摘要。 可选：true / false。 |
| `AI_SEARCH_SCOPE` | `active` | 所有在架：只要未过期就能搜到；按天数：只查最近 N 天。 可选：active / days。 |
| `AI_SEARCH_DAYS` | `3` | 仅当「AI 搜索范围」选择按天数时生效；实际范围不会超过数据保留天数。 |
| `AI_SEARCH_RECALL_LIMIT` | `60` | 先由全文索引筛出多少条候选，再交给 AI 精排；默认 60，数据量大时可调到 80–100。 |
| `AI_SEARCH_RERANK_LIMIT` | `20` | AI 从候选中最多选出多少条结果，默认 20。 |
| `AI_SEARCH_RERANK_ENABLED` | `true` | 关闭后直接返回全文索引排序结果，不调用 AI，速度更快但语义理解较弱。 可选：true / false。 |
| `AI_TAGS_ENABLED` | `true` | 生成 AI 摘要时顺带为每条优惠打 1–3 个品类标签。开启后搜「奶茶」可以命中蜜雪冰城、茶百道等品牌条目。 可选：true / false。 |
| `AI_TAG_VOCABULARY` | （空） | 每行或用逗号分隔。词表同时包含品类标签与品牌标签，模型只会从词表里选；转正的新标签会自动并入这里。存量数据可在「品类标签」区域补全。 |
| `AI_TAGS_MAX` | `5` | 默认 5，范围 2–6。模型优先使用词表标签；词表没有更精确的类目时，可直接输出精确类目词与品牌。 |
| `AI_TAGS_PROPOSE_ENABLED` | `true` | 词表都不合适时，允许模型提出 0–3 个新品类词并进入候选池；候选不会直接影响前台标签建议。 可选：true / false。 |
| `AI_TAGS_PROPOSE_MAX` | `4` | 默认 4，设为 0 表示不提议新标签；提议的具体类目和品牌会进入候选池，达到晋升阈值后才出现在标签建议中。 |
| `AI_TAGS_PROMOTE_THRESHOLD` | `3` | 同一提议标签被多少条优惠使用后标记为「可转正」，默认 3。仅用于后台标记和零结果标签建议，不会自动转正，也不限制候选进入候选池。 |
| `AI_TAGS_RETAG_ON_VOCAB_CHANGE` | `false` | 默认关闭：保存词表只影响之后新入库的优惠，存量条目的旧标签保持不动。开启后保存词表会自动挑最近一批优惠重新打标（会覆盖这批条目的旧标签）。 可选：true / false。 |
| `AI_TAGS_RETAG_LIMIT` | `300` | 词表变更后自动重打多少条，默认 300，范围 50–2000。按每批 20 条计费，300 条约 15 次请求；想全量重标请到「品类标签」里手动点补全。 |
| `AI_TAGS_CANDIDATE_LIMIT` | `500` | 候选池最多保留多少个待审核标签，默认 500；超出后先淘汰只出现过一次的。 |
| `AI_TAGS_CANDIDATE_MIN_COUNT` | `2` | 待处理候选的使用次数低于该值时不在后台显示，默认 2；设为 0 表示全部显示。只影响列表展示，不删除记录，次数涨上来后会自动出现。 |
| `AI_TAGS_BRAND_EXTRACT_ENABLED` | `true` | 从标题与描述中抽取 brands、products 写入独立索引；抽取结果必须能在原文找到，权重低于标题。 可选：true / false。 |
| `SEARCH_SUGGEST_TAGS` | `6` | 搜索无结果时最多推荐多少个可点击的标签，默认 6；设为 0 表示不推荐。 |
| `SEARCH_REWRITE_ON_EMPTY_RERANK` | `true` | 召回有候选但 AI 精排全部过滤时，再改写一次搜索词重新精排；默认开启。 可选：true / false。 |
| `AI_SEARCH_USE_SUMMARY` | `true` | 开启后把 AI 摘要一起交给模型，比只看标题更准；关闭则只发标题。 可选：true / false。 |
| `AI_SEARCH_FTS_ENABLED` | `true` | 关闭后回退到旧的关键词粗筛逻辑；仅在索引异常时临时关闭。 可选：true / false。 |
| `AI_SEARCH_SYNONYM_ENABLED` | `true` | 例如白嫖→免费、云服务器→VPS/主机，提升口语化搜索的命中率。 可选：true / false。 |
| `AI_SEARCH_REWRITE_ENABLED` | `true` | AI 搜索没有召回任何候选时，让模型把口语改写成品类词再搜一次；只影响未命中的请求。 可选：true / false。 |
| `AI_SEARCH_REWRITE_TIMEOUT_MS` | `8000` | 改写请求的等待上限，超时直接返回空结果，避免拖慢搜索；默认 8000。 |
| `AI_SEARCH_REWRITE_PER_MINUTE` | `20` | 全站每分钟最多触发多少次改写，控制额外模型成本；默认 20。 |
| `AI_SEARCH_INDEX_MAX_CHARS` | `400` | 每条优惠进入全文索引时最多截取多少字符，默认 400；修改后需在后台重建索引。 |
| `AI_SEARCH_MAX_PER_SOURCE` | `0` | AI 搜索召回阶段，同一个来源最多保留多少条结果，0 表示不限制；用于避免大来源占满搜索结果。只作用于站内搜索，与标签候选池无关。 |
| `AI_SEARCH_MODEL` | （空） | 留空则沿用上方 AI 模型；可单独为搜索精排配置更强的模型。 |
| `KEYWORD_SEARCH_MAX_RESULTS` | `100` | 普通搜索最多返回多少条匹配结果，默认 100。 |
| `AI_SEARCH_MAX_ITEMS` | `500` | 仅在「启用全文索引」关闭时生效；新版全文索引使用上面的召回条数。 |
| `AI_SEARCH_COARSE_STRATEGY` | `balanced` | 仅在「启用全文索引」关闭时生效：均衡按来源轮流取样，或只保留最新条目。 可选：balanced / recent。 |
| `AI_SEARCH_CACHE_ENABLED` | `true` | 相同搜索词在缓存时间内直接复用结果，减少重复 AI 请求。 可选：true / false。 |
| `AI_SEARCH_CACHE_MINUTES` | `5` | 搜索结果缓存多久，默认 5 分钟。 |
| `KEYWORD_SEARCH_DAYS` | `30` | 普通搜索匹配最近多少天的优惠，默认 30 天；实际范围不会超过数据保留天数。 |
| `LLM_BASE_URL` | （空） | OpenAI 兼容地址，需包含 /v1；留空则关闭 AI 改写。 |
| `LLM_API_KEY` | （空） | 留空表示保持当前值不变。 |
| `LLM_MODEL` | （空） | 例如 GLM-4-Flash-250414；留空则关闭 AI 改写。 |
| `LLM_FALLBACK_MODEL` | （空） | 主模型调用失败（网络错误或非 2xx）时自动改用该模型重试一次；留空则关闭备用。 |
| `LLM_FALLBACK_BASE_URL` | （空） | 备用模型所在服务商的 OpenAI 兼容地址；留空沿用主模型地址。 |
| `LLM_FALLBACK_API_KEY` | （空） | 备用模型的 Key；留空沿用主模型 Key。留空表示保持当前值不变。 |
| `LLM_MAX_ITEMS_PER_RUN` | `80` | 控制单轮 AI 改写耗时与成本。 |
| `AI_SUMMARY_BATCH_SIZE` | `20` | 每次请求合并多少条一起生成，默认 20；建议 20–30，过大可能输出截断。 |
| `AI_SUMMARY_RETRY_SIZE` | `10` | 一批里若有缺失条目，同一轮只再请求一次，最多补这么多条，默认 10。 |
| `AI_SUMMARY_MAX_ATTEMPTS` | `3` | 同一条失败达到该次数后不再重试，保留原标题，默认 3 次。 |
| `LLM_CONCURRENCY` | `3` | 建议 2–3，过高可能被接口限流。 |

</details>

<details>
<summary><b>AI 调用超时</b>（6 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LLM_TIMEOUT_MS` | `120000` | 兜底超时：下面各用途未单独填写时沿用此值，默认 120000（2 分钟）。 |
| `AI_SUMMARY_TIMEOUT_MS` | `120000` | 生成摘要、标题、标签、实体的单次批量请求超时，默认 120000。 |
| `AI_TAG_TIMEOUT_MS` | `120000` | 后台手动补标任务的单次批量请求超时，默认 120000。 |
| `AI_SEARCH_RERANK_TIMEOUT_MS` | `20000` | 用户搜索时把候选交给模型精排的超时，默认 20000。设置过长会明显拖慢搜索。 |
| `AI_SEARCH_TAG_SUGGEST_TIMEOUT_MS` | `8000` | 两次召回都为空时让模型推荐标签的超时，默认 8000。 |
| `AI_KEYWORD_EXPAND_TIMEOUT_MS` | `60000` | 为订阅词生成品牌与别名的单次批量请求超时，默认 60000。 |

</details>

<details>
<summary><b>AI 判重</b>（7 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DEDUPE_AI_ENABLED` | `true` | 开启后，新抓到的条目在写库前先交给 AI 判断是否与已有条目重复（不同来源转发同一活动的情况）。关闭则按链接去重，逻辑同旧版。 可选：true / false。 |
| `DEDUPE_AI_BATCH_SIZE` | `100` | 一次请求交给模型多少条新条目，默认 100。条数越大单次耗时与 token 越高，判错概率也会上升；建议 50–150。 |
| `DEDUPE_AI_CANDIDATE_LIMIT` | `300` | 每次判重时附带多少条最近入库的标题作为比对池，默认 300。越大越不容易漏判，但请求更慢更贵。 |
| `DEDUPE_AI_PUSH_ENABLED` | `true` | 开启后，命中订阅的条目在发消息前先由 AI 复核一遍：与本人近期已推内容重复的不再发送，避免同一活动换个来源又推一次。关闭则命中即推。 可选：true / false。 |
| `DEDUPE_AI_PUSH_BATCH_SIZE` | `50` | 推送前一次交给模型多少条候选，默认 50。推送对延迟敏感，建议 20–60。 |
| `DEDUPE_AI_MODEL` | （空） | 留空则沿用上面的全局模型（LLM_MODEL）。判重只需要稳定输出 JSON，用小模型更省钱。 |
| `DEDUPE_AI_TIMEOUT_MS` | `90000` | 单批判重的超时，默认 90000。超时会按失败处理，不阻断抓取与推送。 |

</details>

<details>
<summary><b>抓取与去重</b>（4 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `NEAR_DUP_ENABLED` | `true` | 入库时用标题相似度 + 价格指纹判断是否同一条优惠，纯本地计算不花 AI；关闭后只保留链接/标题完全一致的判重。 可选：true / false。 |
| `NEAR_DUP_SIMILARITY` | `0.86` | 两条都能解析出价格时，标题相似度达到该值且价差在容忍范围内才合并，默认 0.86。调高更保守（更少合并）。 |
| `NEAR_DUP_SIMILARITY_NO_PRICE` | `0.93` | 任一条没有价格时要求的相似度，默认 0.93；价格缺失时提高门槛，避免把不同商品误合并。 |
| `NEAR_DUP_PRICE_TOLERANCE` | `0.05` | 两条价格相对差在此范围内视为同价，默认 0.05（5%）。0.23 表示允许 23% 的价差。 |

</details>

<details>
<summary><b>用户与订阅</b>（13 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `REGISTRATION_OPEN` | `true` | 关闭后前台只能登录已有账号，注册接口会直接拒绝；后台账号不受影响。 可选：true / false。 |
| `REGISTRATION_INVITE_REQUIRED` | `false` | 开启后注册必须填写下方「邀请码管理」中生成的有效邀请码；关闭则无需邀请码。 可选：true / false。 |
| `REGISTRATION_INVITE_CODE` | （空） | 仅用于兼容旧配置：填写后，该固定码仍可无限次注册。新邀请码请在下方「邀请码管理」生成。 |
| `AI_SEARCH_DAILY_LIMIT` | `50` | 每个登录用户每天可用的 AI 搜索次数，默认 50；填 0 表示不限制。 |
| `ACCOUNT_MAX_SUBSCRIPTIONS` | `20` | 每个用户最多可创建多少个关键词订阅，默认 20。 |
| `ACCOUNT_MAX_CHANNELS_PER_KIND` | `2` | 每个用户每种推送渠道最多绑定几个机器人，默认 2。 |
| `ACCOUNT_DAILY_PUSH_LIMIT` | `20` | 每个用户每天最多收到多少条订阅推送，默认 20；超出后不再逐条推送，改为 20:30 的合并摘要，不会顺延到次日。 |
| `SESSION_TTL_DAYS` | `7` | 普通用户登录后多久需要重新登录，默认 7 天，范围 1–30。 |
| `DIGEST_OVERFLOW_ENABLED` | `true` | 达到每日推送上限后，把当天剩余条目合并成一条摘要推送；关闭后剩余条目不推送。 可选：true / false。 |
| `DIGEST_OVERFLOW_TIME` | `20:30` | 每天什么时候发送超限合并摘要，默认 20:30，格式 HH:mm，按北京时间执行。 |
| `DIGEST_FOLLOW_ENABLED` | `true` | 每天把 0 点到现在命中本人订阅的条目合并成一条个人关注汇总推送，不占用个人每日推送额度。 可选：true / false。 |
| `DIGEST_FOLLOW_TIME` | `20:30` | 每天什么时候发送个人关注汇总，默认 20:30，格式 HH:mm，按北京时间执行；排在超限合并推送之前。 |
| `DIGEST_FOLLOW_MAX_ITEMS` | `5` | 推送消息里最多列出多少条，默认 5；完整列表在消息链接的网页（`/d/{token}`）里展示全部条目。 |
| `DIGEST_SITE_ENABLED` | `true` | 每天向所有有启用订阅和渠道的用户发送一次全站优惠汇总，不占用个人每日推送额度。 可选：true / false。 |
| `DIGEST_SITE_TIME` | `21:00` | 每天什么时候发送全站优惠汇总，默认 21:00，格式 HH:mm，按北京时间执行。 |
| `DIGEST_SITE_MAX_ITEMS` | `8` | 每日全站汇总最多列出多少条优惠，默认 8；其余通过详情页查看。 |
| `DIGEST_SITE_MAX_PER_TAG` | `2` | 同一条汇总里一个品类最多出现几条，默认 2。整体仍按热度递减排列，配额只防止某一品类刷屏。 |

</details>

<details>
<summary><b>通知渠道</b>（16 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ALERTS_ENABLED` | `true` | 来源连续抓取失败时，向下方已启用的通知渠道推送提醒。 可选：true / false。 |
| `FEISHU_WEBHOOK_URL` | （空） | 旧版告警配置，后台已隐藏；仍会作为飞书渠道的兜底配置。 |
| `FEISHU_WEBHOOK_SECRET` | （空） | 旧版告警配置，后台已隐藏；仍会作为飞书渠道的兜底配置。 |
| `ALERT_FAILURE_THRESHOLD` | `3` | 同一来源连续失败多少轮后推送告警，默认 3 轮。 |
| `ALERT_COOLDOWN_MINUTES` | `60` | 同一来源两次告警之间的最小间隔，默认 60 分钟。 |
| `NOTIFY_WECOM_ENABLED` | `true` | 后台告警与用户订阅推送都可以使用企业微信群机器人。 可选：true / false。 |
| `NOTIFY_WECOM_WEBHOOK` | （空） | 形如 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxx；后台告警使用。 |
| `NOTIFY_FEISHU_ENABLED` | `true` | 未单独填写时，后台飞书告警沿用上方「飞书机器人 Webhook」。 可选：true / false。 |
| `NOTIFY_FEISHU_WEBHOOK` | （空） | 留空则沿用「告警」分组里的 Feishu Webhook；填写后优先使用这里。 |
| `NOTIFY_FEISHU_SECRET` | （空） | 机器人开启签名校验时填写；留空则沿用告警分组的签名密钥。 |
| `NOTIFY_DINGTALK_ENABLED` | `true` | 钉钉群自定义机器人，支持加签。 可选：true / false。 |
| `NOTIFY_DINGTALK_WEBHOOK` | （空） | 形如 https://oapi.dingtalk.com/robot/send?access_token=xxx；后台告警使用。 |
| `NOTIFY_DINGTALK_SECRET` | （空） | 机器人安全设置选择「加签」时填写，否则留空。 |
| `NOTIFY_BARK_ENABLED` | `true` | Bark iOS 推送服务，填设备 Key 或完整 https 地址。 可选：true / false。 |
| `NOTIFY_BARK_KEY` | （空） | 例如 abcdefg123；也可填写 https://api.day.app/abcdefg123。后台告警使用。 |
| `NOTIFY_ALLOW_ANY_HOST` | `0` | 关闭 webhook 域名白名单校验，仅用于自建推送服务调试；生产环境建议保持仅允许白名单。 可选：0 / 1。 |

</details>

<details>
<summary><b>限流</b>（3 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `RATE_LIMIT_ENABLED` | `true` | 按客户端 IP 限制搜索与后台登录频率；未取到 IP 时按全局计数。 可选：true / false。 |
| `SEARCH_RATE_LIMIT_PER_MINUTE` | `60` | 同一来源每分钟最多发起多少次搜索，默认 60 次。 |
| `ADMIN_LOGIN_RATE_LIMIT_PER_MINUTE` | `5` | 同一来源每分钟最多尝试登录后台多少次，默认 5 次。 |

</details>

<details>
<summary><b>备份</b>（4 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `BACKUP_ENABLED` | `true` | 按间隔把 SQLite 数据库快照到备份目录。 可选：true / false。 |
| `BACKUP_INTERVAL_HOURS` | `24` | 两次自动备份之间的间隔，默认 24 小时。 |
| `BACKUP_KEEP` | `7` | 最多保留多少份备份，超出后删除最旧的，默认 7 份。 |
| `BACKUP_DIR` | `./data/backups` | 容器内备份目录，默认 ./data/backups（会随 ./data 一起挂载到宿主机）。 |

</details>

<details>
<summary><b>接口与缓存</b>（1 项）</summary>

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `API_ETAG_ENABLED` | `true` | 首页数据未变化时返回 304，减少轮询流量；关闭后每次都返回完整数据。 可选：true / false。 |

</details>

### 只能写在 `.env` 的变量

以下变量没有后台界面，改动后需要 `docker compose up -d` 重建容器。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `LINUXDO_FEED_URL` | `https://linuxdorss.longpink.com/welfare.xml` | linux.do 福利 RSS |
| `V2EX_FEED_URL` | `https://www.v2ex.com/feed/promotions.xml` | V2EX 推广节点 |
| `NODESEEK_FEED_URL` | `https://rss.nodeseek.com/` | NodeSeek |
| `APPINN_FEED_URL` | `https://www.appinn.com/feed/` | 小众软件 |
| `GHXI_FEED_URL` | `https://www.ghxi.com/feed` | 果核剥壳 |
| `IPLAYSOFT_FEED_URL` | `https://www.iplaysoft.com/feed` | 异次元软件世界 |
| `LOWENDBOX_FEED_URL` | `https://lowendbox.com/feed/` | LowEndBox |
| `POJIE_FEED_URL` | `https://www.52pojie.cn/forum.php?mod=rss&fid=16` | 吾爱破解（GBK 自动解码） |
| `XIANBAO_FEED_URL` | `https://new.xianbao.fun/category-weibo/` | 线报酷列表页 |
| `KUAN_FEED_URL` | `https://new.xianbao.fun/category-kuan/` | 酷安列表页 |
| `EPIC_API_URL` | Epic 官方接口 | 免费游戏 JSON |
| `TRUST_PROXY` | 空 | 设为 `1` 时信任 `X-Forwarded-For`；反代后想按真实 IP 限流才开 |
| `ALLOW_PRIVATE_FETCH` | 空 | 设为 `1` 允许抓取内网地址（默认禁止，防 SSRF） |
| `SUBSCRIPTION_MATCH_MIN_SCORE` | `2` | 订阅命中阈值，范围 1–8 |
| `SUBSCRIPTION_MATCH_EXPAND_ENABLED` | `true` | 订阅命中时是否启用关键词扩展 |
| `RESIN_ADMIN_TOKEN` | 空 | 仅 `docker-compose.resin.yml`：Resin 面板登录口令 |
| `RESIN_IMAGE` | `ghcr.io/resinat/resin:latest` | 仅 compose：Resin 镜像 |
| `RESIN_PUBLISH` | `127.0.0.1:2260` | 仅 compose：Resin 面板监听地址 |
| `RESIN_MEM_LIMIT` | `256m` | 仅 compose：Resin 内存上限 |
| `IMAGE_TAG` | `latest` | 仅 compose：拉取哪个镜像标签，回滚时改它即可 |
| `LOG_MAX_SIZE` / `LOG_MAX_FILE` | `10m` / `3` | Docker 日志轮转 |
| `DATABASE_PATH` | `./data/app.db` | SQLite 路径（容器内相对 `/app`） |
| `SITE_BASE` / `CHROME_PATH` | 空 | 仅 `npm run screenshots` 用 |

## AI 能力

### 标题与摘要

抓取完成后，后台把待处理条目按批合并为一次请求（默认 20 条），结果按 `id` 回填；批次有缺漏时同轮补一个小批次，单条失败达上限后保留原标题。

提示词只允许基于已抓到的标题与正文改写，并做校验：输出中的 URL 丢弃、数字必须在原文出现、「永久 / 终身 / 无限」等绝对化表述必须有原文依据。

### 搜索

搜索不再把全量数据或大批标题塞给模型：

1. **查询预处理**：按空格与标点切分，展开同义词（白嫖→免费/限免、云服务器→VPS/主机等）。
2. **全文召回**：SQLite FTS5 按 BM25 召回 Top `AI_SEARCH_RECALL_LIMIT`（默认 60）；中文按二元词建索引，**单字查询不会命中**。
3. **本地二次排序**：叠加新鲜度，并按来源配额裁剪（`AI_SEARCH_MAX_PER_SOURCE`）。
4. **AI 精排**：只把候选的标题与摘要交给模型，最多返回 `AI_SEARCH_RERANK_LIMIT`（默认 20）条 id；模型不可用时回退索引排序。
5. **零结果改写**：召回为零时让模型把口语改写成品类词（「想喝点甜的」→ 奶茶/咖啡/甜品）再召回；召回有候选但精排全被过滤时，会再改写一次（`SEARCH_REWRITE_ON_EMPTY_RERANK`）。
6. **零结果标签建议**：仍为空时返回最多 `SEARCH_SUGGEST_TAGS`（默认 6）个可点击标签，点击走精确标签过滤，不再调用 AI。

- AI 搜索默认覆盖所有在架优惠，也可切到按天数（`AI_SEARCH_SCOPE=days`）；结果缓存 5 分钟。
- 普通搜索默认最近 `KEYWORD_SEARCH_DAYS`（30）天，最多 `KEYWORD_SEARCH_MAX_RESULTS`（100）条。
- 仅当 FTS5 被关闭或索引不可用时，才回退内存快照粗筛；不做全表 `LIKE` 扫描。
- 索引在启动时校验补建，抓取/摘要/清理时同步维护；后台可查看状态并手动重建。

### 品类标签

只靠标题字面匹配，搜「奶茶」找不到标题里只写「蜜雪冰城」「茶百道」的优惠。因此在生成摘要时顺带打标签，采用双层结构：

- **核心标签（1–`AI_TAGS_MAX`，默认 5 个）**：优先命中后台词表（内置 68 个品类：奶茶、咖啡、快餐、外卖、视频会员、云服务器、域名、游戏、键盘…），词表无精确类目时可直接输出精确类目词与品牌。
- **提议标签（0–`AI_TAGS_PROPOSE_MAX`，默认 4 个）**：补充更细的类目与品牌，立即入库并进索引，但只进候选池，不自动转正。
- **候选池与转正**：同一提议标签被 `AI_TAGS_PROMOTE_THRESHOLD`（默认 3）条以上使用后标记「可转正」（不自动转正）；后台可批量转正、合并或屏蔽。使用次数低于 `AI_TAGS_CANDIDATE_MIN_COUNT`（默认 2）的待处理候选不展示（只隐藏不删除）。候选池上限 `AI_TAGS_CANDIDATE_LIMIT`（默认 500），超出优先淘汰低使用次数。
- **品牌/产品实体**：模型从标题与描述抽取 `brands`、`products`，必须能在原文逐字找到，否则丢弃；实体单独建索引，权重低于标题。
- 标签与实体都写入全文索引，搜品类词即可命中对应品牌条目。
- 新抓取条目自动打标，不额外增加 AI 请求；存量数据可在后台一键补全并显示进度。
- **首页「猜你喜欢」跟着词表实时变**：候选词每次从词表读、按条数降序（同条数按词表顺序），暂无内容的品类可见但不可选；后台保存词表后以提交内容为准（不在其中的「转正标签」会被移除）。存量条目的旧标签不动，只有开启 `AI_TAGS_RETAG_ON_VOCAB_CHANGE` 才会把最近 `AI_TAGS_RETAG_LIMIT`（默认 300）条重新打标。
- 浏览器里存的偏好词若已从词表删除会自动清理，避免「猜你喜欢」长期筛不到内容。

### 判重（三层）

同一条优惠常被多个站点转发，标题和链接都不一样，只按 URL 去重会重复入库、重复推送。

**第一层：确定性判重（零成本）**

- **链接归一化**：去掉 `#锚点`、`utm_*`/`spm`/`from` 等追踪参数、`www.` 前缀与末尾斜杠，参数排序后比较。同一个帖子被不同回复引用（`v2ex.com/t/1260899#reply22`、`#reply23`）会合并。
- **标题归一化**：NFKC 统一全角半角，去掉空白、标点、emoji，只留文字与数字；等于同一个 key 且长度 ≥10 字即视为同一条（7 天窗口，跨来源生效）。`【Crab ai】狂送 10,000+ 刀` 与 `Crab ai 狂送 10000+ 刀` 会合并。
- 命中后只刷新原条目 `last_seen_at`，不新增行；`title_key`、`link_key` 带索引，历史数据首次启动自动回填。
- **历史重复折叠**：启动时把同 `title_key` 的重复条目标记 `dup_of`（保留最早一条），列表/快照/AI 队列只取 `dup_of IS NULL`，排队中的投递标 `skipped`。不物理删行，老汇总链接不失效。

**第二层：相似判重（本地计算）**

- 归一化标题做字符二元组 Jaccard，再叠加价格指纹：两条都能解析出价格时，相似度 ≥ `NEAR_DUP_SIMILARITY`（0.86）且价差 ≤ `NEAR_DUP_PRICE_TOLERANCE`（5%）才合并；任一条无价格时门槛提到 `NEAR_DUP_SIMILARITY_NO_PRICE`（0.93）。
- 相似标题池是最近 7 天标题的内存倒排索引，10 分钟重建一次。
- 阈值按线上 14 天真实标题校准：`双喜高压锅…79元` vs `双喜高压锅3.2L 79元…`（0.893）会合并；`一鸣大米乳…16.64元` vs `…21.64元`（价差 23%）和「炸鸡桶 vs 汉堡拼」不会。

**第三层：AI 判重（可关）**

- **入库前**：先跑确定性规则（标题完全一致 + ≥10 字 + 7 天内），剩下的按 `DEDUPE_AI_BATCH_SIZE`（100 条/批）交给模型，附最近候选标题池（`DEDUPE_AI_CANDIDATE_LIMIT`，300 条）。判为同一活动的链接不再写库。
- **推送前**：命中订阅的待推条目按用户分组，按 `DEDUPE_AI_PUSH_BATCH_SIZE`（50 条/批）与本人近 7 天已收标题比对，判重则标记 `skipped` 不再发。
- 判定规则写死在提示词：必须指向同一商品/活动/券，且价格、面额、套餐一致才算重复；只是措辞、站点前缀、emoji 不同不算。**宁可漏判也不错判**，输出只接受 `existing:<id>` / `new:<index>`，非法项丢弃。
- 模型留空时沿用 `LLM_MODEL`；任何一步失败（超时/限流/输出不可解析）都**放行**。

## 用户与订阅推送

前台 `/login` 注册登录，`/account` 管理订阅与推送渠道；后台可关闭注册、要求邀请码、调整配额。

### 账号与准入

- 注册开关 `REGISTRATION_OPEN`，邀请码开关 `REGISTRATION_INVITE_REQUIRED`（邀请码在后台生成，可设有效期与使用次数）。
- 登录态用 HttpOnly Cookie 会话，与后台管理会话相互独立。
- 每个登录用户每天 AI 搜索次数受 `AI_SEARCH_DAILY_LIMIT` 限制；普通搜索不受限。
- 未登录也能浏览、筛选、普通搜索与标签直达。

### 关键词订阅

每条订阅是一个关键词或短语，可单独启用/暂停，每用户最多 `ACCOUNT_MAX_SUBSCRIPTIONS`（20）条。

命中按可信度打分，达到 `SUBSCRIPTION_MATCH_MIN_SCORE`（默认 2）才推送：

| 命中来源 | 分值 |
| --- | --- |
| AI 抽取的品牌/产品实体 | 4 |
| 正式品类标签 | 3 |
| AI 标题 / 原始标题 | 2 |
| AI 摘要 / 正文 | 1 |

- 可选**关键词扩展**（`SUBSCRIPTION_MATCH_EXPAND_ENABLED`）：按词表与 AI 把品牌词与品类词关联（「喜茶」也能被「奶茶」类优惠命中）。
- 同一订阅 + 同一渠道不会重复推送同一条（`subscription_id + channel_id + deal_id` 唯一约束）；链接不同但内容相同的转发由推送前 AI 复核拦下。

### 推送渠道

每个用户在 `/account` 绑定自己的机器人，与系统告警渠道完全分开：

| 渠道 | 绑定方式 |
| --- | --- |
| 飞书 | 群机器人 Webhook（可选签名密钥） |
| 企业微信 | 群机器人 Webhook |
| 钉钉 | 群机器人 Webhook（可选加签密钥） |
| Bark | iOS 推送 Key |

- `NOTIFY_ALLOW_ANY_HOST=0`（默认）时只允许官方域名，避免把服务端当 SSRF 跳板；自建网关需改为 `1`。
- 每种渠道每用户最多 `ACCOUNT_MAX_CHANNELS_PER_KIND`（2）个。
- 绑定信息只存本地数据库，仅本人可查看与删除；管理员可强制解绑。

### 节流与每日汇总

- 每用户每天最多 `ACCOUNT_DAILY_PUSH_LIMIT`（20）条；超出后不再逐条发送，而是在 `DIGEST_OVERFLOW_TIME`（默认 20:30）合并为一条摘要（`DIGEST_OVERFLOW_ENABLED`）。
- 个人关注汇总由 `DIGEST_FOLLOW_ENABLED` / `DIGEST_FOLLOW_TIME`（默认 20:30）/ `DIGEST_FOLLOW_MAX_ITEMS`（消息里列几条，默认 5）控制：把当天 0 点到现在命中该用户订阅的条目按热度合并成一条，不占个人额度；完整列表在消息链接的 `/d/{token}` 网页里展示。
- 全站每日汇总由 `DIGEST_SITE_ENABLED` / `DIGEST_SITE_TIME`（21:00）/ `DIGEST_SITE_MAX_ITEMS` 控制，不占个人额度；历史汇总页 `/digest/{YYYY-MM-DD}`。
- **排序统一按热度递减**：①当天命中订阅人数 → ②品类热度 → ③入库时间 → ④id。全站汇总另用 `DIGEST_SITE_MAX_PER_TAG`（默认 2）限制单品类条数，避免刷屏。

## 国内访问：Resin 代理池

不少订阅源在国内直连会被墙、超时或返回 403。项目内置 [Resin](https://github.com/Resinat/Resin) 接入：Resin 把多个节点订阅聚合成一个稳定的 HTTP 代理入口，应用只认一个地址，被墙的请求自动换出口。

### 部署

```bash
# .env 里至少要有这两个口令（面板登录用、代理认证用，互相独立）
RESIN_ADMIN_TOKEN=换成随机长口令
RESIN_TOKEN=换成随机长口令

# 一起启动 app + resin（resin 数据落在 ./data/resin）
docker compose -f docker-compose.yml -f docker-compose.resin.yml up -d
```

面板默认只发布到宿主机 `127.0.0.1:2260`，本地看用 SSH 隧道：

```bash
ssh -L 2260:127.0.0.1:2260 root@你的服务器
# 浏览器打开 http://127.0.0.1:2260 ，用 RESIN_ADMIN_TOKEN 登录
```

进面板「订阅」粘贴节点订阅链接，等节点拉下来、可用率正常即可。

### 打开代理

后台「运行时配置 → 网络代理（Resin）」：

1. `启用 Resin 代理池` → 开启
2. `代理使用方式` → 「自动回退」（推荐，省流量）或「全部走代理」
3. `Resin 地址` → `resin`（同 compose 网络）或 `127.0.0.1`（同机部署），端口 `2260`
4. `Resin 代理密码` → 填 `RESIN_TOKEN` 的值
5. 点「测试 Resin 出口」，能显示出口 IP 就说明通了

### 分流规则

| 来源设置 | 全局 `RESIN_MODE=auto` | 全局 `RESIN_MODE=always` |
| --- | --- | --- |
| 跟随全局 | 先直连，失败/403/超时后换 Resin 重试一次 | 全部走 Resin |
| 强制走 Resin | 全部走 Resin | 全部走 Resin |
| 强制直连 | 只直连（若配了 `OUTBOUND_PROXY` 则走它） | 只直连 |

- 触发重试的状态码：`403 / 407 / 429 / 451 / 500 / 502 / 503 / 504`，以及超时、`ECONNRESET`、`EAI_AGAIN`、DNS 失败等网络层错误；校验类错误不重试。
- 回退时日志打印「直连失败，改走 Resin 重试」，后台来源状态记录错误原因。
- **按来源配置**：后台「来源管理」每行的「出站代理」下拉即三态，改完下一次抓取生效，不用重启；列表下方显示「强制走 Resin N 个 / 强制直连 N 个 / 跟随全局 N 个」。
- 推荐：被墙/被 403 的站点设「强制走 Resin」，国内站点设「强制直连」，其余「跟随全局」。
- 没有名单文件或 `RESIN_SOURCES` 之类的白名单变量，走不走代理完全由 `sources.proxy` 字段决定，也可直接改库：

```bash
sqlite3 data/app.db "update sources set proxy='on'  where id='github';"
sqlite3 data/app.db "update sources set proxy='off' where id='smzdm';"
```

## SEO 与公开输出

| 输出 | 路径 | 说明 |
| --- | --- | --- |
| 站点地图 | `/sitemap.xml` | 首页 + 搜索页 + 热门标签页 + 全部在架详情页；请求时动态生成，`lastmod` 取收录时间；未配置 `SITE_URL` 时不输出任何条目 |
| RSS | `/feed.xml`、`/rss.xml` | 最新 50 条在架优惠，实时读库；`SITE_URL` 有效时返回 `Cache-Control: public, max-age=600`，否则 `no-store` |
| 标签落地页 | `/tag/{标签}` | 服务端渲染，每页 60 条带分页，含相关标签入口 |
| 详情页 | `/deal/{id}` | 自指 canonical；过期后返回 `noindex, follow`，避免收录死链 |
| 日期汇总 | `/digest/{YYYY-MM-DD}` | 按天归档，服务端渲染 |
| robots | `/robots.txt` | 声明 sitemap 与 Host，屏蔽 `/admin` 与 `/api/` |

- canonical、`og:url`、sitemap、RSS 的域名统一取 `SITE_URL`；未配置时回退请求头，反代或 IP 直连也能输出正确链接。
- 首页页脚输出热门标签链接，形成「首页 → 标签页 → 详情页」的抓取层级。
- 想加快收录：绑定正式域名并启用 HTTPS，在 Search Console 提交 `sitemap.xml`，再对重点页手动请求编入索引。

## 管理后台

访问 `/admin` 登录后可：

- 查看来源状态、最近抓取时间、异常原因与在架条数
- 手动触发抓取、调整来源顺序、隐藏或显示来源、为单源设独立刷新间隔
- 新增/删除自定义来源，或用一句话让 AI 自动识别站点并生成来源（带分步进度）
- 为每个来源设置代理策略（跟随全局 / 强制走 Resin / 强制直连），一键测试 Resin 出口 IP
- 编辑首页公告并单独保存
- 查看搜索索引状态、条数与最近重建时间，手动重建
- 查看品类标签覆盖率与补全进度，一键补全历史数据
- 审核标签候选：转正、合并、屏蔽，支持全选本页与跨页批量
- 生成/删除邀请码（已使用过的也能删，不影响已注册账号）
- 查看每个用户的订阅、渠道与当日配额，强制解绑渠道
- 测试通知渠道（发一条测试消息）
- 修改站点文案、站点公开地址与全部 121 个运行时变量，保存即生效

内置来源不能删除，只能隐藏或改地址；删除自定义来源会同时删除其已入库条目。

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
| 吾爱破解 | `https://www.52pojie.cn/forum.php?mod=rss&fid=16` | RSS（GBK） |
| 线报酷 | `https://new.xianbao.fun/category-weibo/` | HTML |
| 酷安 | `https://new.xianbao.fun/category-kuan/` | HTML |

- 各来源并行抓取，单源超时不阻塞其他来源；失败按轮次重试并在后台标记。
- 按原文链接去重，链接首次出现时标记为本轮新增。
- 清理超过保留期的条目，以及已过期的 Epic 限免。
- 类别自动归类：免费白嫖、限免、低价优惠、会员订阅、游戏、其他。
- 除内置来源外，可在后台用一句话添加来源：有 RSS 的直接接订阅，没有 RSS 的由 AI 抽取列表页（类型显示「AI 网页抓取」，每次刷新调用一次模型，成本高于 RSS）。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，返回 `{"status":"ok"}` |
| GET | `/api/deals` | 在架条目、来源状态与统计。参数：`cursor`、`limit`、`sources`、`preferTags`、`onlyNew`、`ids`、`metaOnly`；支持 ETag 304 |
| POST | `/api/fetch` | 管理员手动触发抓取 |
| POST | `/api/search` | 搜索。Body：`{"query":"…","mode":"ai"\|"keyword","tag":"可选精确标签","days":可选}`；`keyword` 匿名可用，`ai` 需登录并消耗每日配额 |
| POST | `/api/auth/register` | 注册（受注册开关与邀请码约束） |
| POST | `/api/auth/login`、`/api/auth/logout` | 用户登录 / 退出 |
| GET | `/api/auth/me` | 当前用户与配额用量 |
| GET | `/api/account` | 当前账号信息、订阅与渠道、配额用量 |
| POST/PATCH/DELETE | `/api/account/subscriptions` | 新增 / 修改 / 删除关键词订阅 |
| GET/POST/PUT/PATCH/DELETE | `/api/account/channels` | 读取 / 新增 / 更新 / 删除自己的推送渠道 |
| POST | `/api/admin/login`、`/api/admin/logout` | 后台登录 / 退出 |
| GET | `/api/admin/data` | 后台总览数据（来源、统计、运行时配置等） |
| GET/POST | `/api/admin/users` | 用户列表 / 调整状态与配额 |
| GET/PATCH/DELETE | `/api/admin/users/[id]` | 单个用户详情 / 修改 / 删除 |
| PATCH | `/api/admin/users/[id]/channels` | 强制解绑该用户的渠道 |
| POST/PATCH/DELETE | `/api/admin/users/[id]/subscriptions` | 新增 / 修改 / 删除该用户的订阅 |
| GET/POST | `/api/admin/invites` | 邀请码列表 / 生成 |
| PATCH/DELETE | `/api/admin/invites/[id]` | 修改 / 删除邀请码（含已使用） |
| POST | `/api/admin/notify/test` | 发送测试消息验证渠道 |
| POST | `/api/admin/sources` | 新增 / 删除 / 调整来源 |
| POST | `/api/admin/sources/ai` | 一句话加来源：启动 AI 解析任务 |
| GET/DELETE | `/api/admin/sources/ai/[id]` | 查询进度 / 取消解析任务 |
| POST | `/api/admin/sources/ai/[id]/confirm` | 确认 AI 解析结果并落地为来源 |
| POST | `/api/admin/proxy/test` | 测试 Resin 出口 IP |
| POST | `/api/admin/settings` | 保存公告、来源配置与运行时变量 |
| GET/POST | `/api/admin/search-index` | 查询索引状态 / 重建索引 |
| GET/POST | `/api/admin/tags` | 标签覆盖率与进度 / 补全历史标签 |
| GET/POST | `/api/admin/tag-candidates` | 标签候选池 / 转正、合并、屏蔽 |
| GET | `/sitemap.xml`、`/feed.xml`、`/rss.xml`、`/robots.txt` | SEO 与订阅输出 |

鉴权约定：`/api/health`、`/api/deals`、`/api/search`（`mode=keyword`）匿名可用；`/api/search` 的 `mode=ai` 需要登录并消耗每日配额；`/api/account/*`、`/api/auth/me` 需要用户会话；`/api/fetch`、`/api/admin/*` 需要管理员会话。

## 目录结构

```text
app/                        Next.js App Router 页面与 API
  api/                      接口层（前台 / 账号 / 后台）
  deal/[id]/                优惠详情页（SSR + 自指 canonical）
  tag/[tag]/                标签落地页（SSR + 分页）
  digest/[date]/            每日汇总归档页
  search/                   搜索页
  sitemap.ts / robots.ts    SEO 输出
  feed.xml / rss.xml        RSS 输出
components/                 卡片流、搜索、后台面板、账号与通知设置
  deal-masonry.tsx          瀑布流（md 2 列 / 2xl 3 列）
  bottom-tab-bar.tsx        移动端底部 Tab 栏
  admin-*.tsx               后台各面板
  ui/                       基础组件（button / input / switch / badge …）
lib/
  db.ts                     SQLite schema、迁移、判重、查询
  scheduler.ts              抓取调度、摘要富化、推送任务
  http.ts                   统一请求出口（超时、重试、代理分流）
  proxy.ts                  Resin 代理池与来源级三态策略
  fetchers/                 各来源抓取与解析（RSS / JSON / HTML / AI 抽取）
  source-ai.ts              一句话加来源：解析、探测订阅、AI 抽取、进度
  llm.ts                    AI 标题/摘要、标签与实体抽取、精排
  ai-dedupe.ts              入库与推送前的 AI 判重
  ai-usage.ts               AI 调用量统计
  text.ts                   链接/标题归一化、价格指纹、相似度
  search-text.ts            中文二元分词、同义词、FTS 查询构造
  search-index.ts           FTS5 索引维护、召回与状态
  keyword-expand.ts         订阅词与标签的关联拓展
  delivery.ts               订阅命中判定与投递
  notify.ts                 飞书 / 企业微信 / 钉钉 / Bark
  digest.ts                 每日汇总与超限合并
  alerts.ts                 来源连续失败告警
  backup.ts                 SQLite 自动备份
  rate-limit.ts             IP 限流（可选信任反代头）
  runtime-settings.ts       130 项运行时配置与三级优先读取
  admin.ts / auth.ts        后台与前台登录态
middleware.ts               每请求 CSP nonce 与安全响应头
scripts/screenshots.mjs     重新生成 README 截图
data/                       数据库与备份（不提交）
.github/workflows/          GHCR 自动构建（多架构）
docker-compose.yml          单容器编排（拉取 GHCR 镜像）
docker-compose.resin.yml    可选：把 Resin 一起编排
```

## 本地开发

需要 Node.js 22+，以及编译 `better-sqlite3` 所需的构建工具（python3 / make / g++）。

```bash
npm ci
cp .env.example .env
npm run dev          # http://localhost:3000
```

```bash
npm run build        # 生产构建
npm start            # 以生产模式启动
npm run typecheck    # tsc --noEmit
```

### 重新生成截图

```bash
SITE_BASE=https://example.com CHROME_PATH=/path/to/chrome npm run screenshots
```

脚本只依赖 `playwright-core` + 本机 Chrome，会预置偏好缓存避免首访弹出品类遮罩，输出固定写到 `screenshots/`。

## 部署与升级

### 镜像从哪来

`.github/workflows/docker-publish.yml` 在以下时机自动构建并推送 GHCR：

| 触发 | 行为 |
| --- | --- |
| push 到 `main` | 构建并推送 `latest`、`main`、`sha-xxxxxxx`、`YYYYMMDD` |
| push tag `v*` | 额外推送 semver 标签（`1.2.3`、`1.2`） |
| Pull Request | 只构建验证，不推送 |
| 手动 `workflow_dispatch` | 立即构建 |
| 每周一 03:00 UTC | 定时重建，跟进 `node:22-alpine` 与系统包的安全更新 |

构建产物：`linux/amd64` + `linux/arm64`，带 provenance 与 SBOM，层缓存走 GitHub Actions Cache。

### 服务器更新

```bash
cd /path/to/Daily-Deals
docker compose pull
docker compose up -d
```

镜像 digest 未变时不会重建容器。想全自动，加一条 cron：

```cron
17 5 * * * cd /path/to/Daily-Deals && docker compose pull -q && docker compose up -d >> /var/log/daily-deals-update.log 2>&1
```

回滚到某个提交对应的镜像（compose 里的镜像名带 `${IMAGE_TAG:-latest}` 变量，改标签即可，无需改文件）：

```bash
# 查看可用标签
docker image ls ghcr.io/qianxia666/daily-deals --format '{{.Tag}}'

# 用 sha-xxxxxxx / YYYYMMDD / semver 任一个标签启动
IMAGE_TAG=sha-xxxxxxx docker compose up -d

# 回滚完记得改回 latest（或保持这个标签固定版本，避免被自动更新覆盖）
IMAGE_TAG=latest docker compose up -d
```

- 数据库 schema 变更在启动时自动迁移，`./data` 不需要手动处理。
- 修改 `.env` 后需 `docker compose up -d` 重建容器；后台配置保存即生效。
- 想清空重来：`docker compose down && rm -rf data`，下次启动重新建库并抓取。

### 备份与恢复

```bash
# 手动备份（容器内自带每日自动备份，默认保留 7 份于 ./data/backups）
docker compose stop
tar -czf "backup-$(date +%Y%m%d-%H%M%S).tar.gz" data
docker compose start

# 恢复
docker compose down
rm -rf data
tar -xzf backup-YYYYMMDD-HHMMSS.tar.gz
docker compose up -d
```

### 安全建议

- 设置强 `ADMIN_PASSWORD` 与随机 `ADMIN_SESSION_SECRET`，不要把 `.env` 提交到仓库。
- 放在 HTTPS 反代后，并设置 `SITE_URL`；如需按真实 IP 限流再设 `TRUST_PROXY=1`。
- 默认已启用：CSP（每请求 nonce）、HSTS、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy`、搜索与后台登录限流、容器内非 root 运行、SSRF 防护（默认禁止抓内网地址）。

## 常见问题

**搜不到某个品牌（如海底捞）怎么办？**
站内只展示已抓取入库的内容。品牌没出现在任何来源里时搜索返回空并推荐相关品类标签；可以补充对应来源，或在后台确认该来源抓取正常。

**为什么单字搜不到？**
中文索引按二元词构建，至少 2 个字才能命中；单字（如「茶」）会返回空。

**不配置 AI 还能用吗？**
可以。抓取、浏览、筛选、普通搜索与标签筛选都不依赖 AI；只有 AI 摘要、精排、零结果改写与 AI 判重会关闭。

**AI 调用很贵吗？**
默认每轮最多富化 `LLM_MAX_ITEMS_PER_RUN`（80）条，每批 20 条合并请求；标签与实体复用同一次调用，不额外计费。不配 `LLM_*` 时完全不调用模型。

**为什么不直接在服务器上 `docker compose build`？**
镜像由 CI 统一构建（多架构、层缓存、provenance/SBOM），服务器只拉取，避免小内存机器编译 `better-sqlite3` 时把整机拖慢，也保证「线上镜像 = 仓库某个 commit」。

**收藏会上传到服务端吗？**
不会，只写当前浏览器的 `localStorage`，换设备或清缓存不保留。

**订阅推送没收到消息怎么办？**
按顺序排查：`/account` 里渠道是否启用 → 后台「通知渠道」点测试是否成功 → 该关键词是否有命中（调高 `SUBSCRIPTION_MATCH_MIN_SCORE` 会更严格）→ 是否超出当日上限（超出会并入汇总时间发）。

**部署在反代后面，链接变成 127.0.0.1 或 IP 怎么办？**
在后台「站点公开地址」填正式域名（如 `https://example.com`），canonical、sitemap、RSS 与推送链接都会改用它。

**数据库能撑多少条？**
SQLite 单机跑十万级条目没有压力；默认保留 30 天，配合 FTS5 索引，列表与搜索都在百毫秒级。

**可以只跑抓取、不要账号和推送吗？**
可以。`REGISTRATION_OPEN=false` 关掉注册即可，浏览、搜索与标签页完全不依赖账号体系。

## 已知限制

- 中文全文索引按二元词构建，单字查询不会命中。
- 标签由模型生成，可能包含未审核的候选词（只进候选池，不进正式词表）。
- 「AI 网页抓取」类型的来源每次刷新调用一次模型，成本高于 RSS；能拿到 RSS 就别用它。
- Resin 的出口质量取决于你导入的节点订阅，出口不稳时先看面板里的节点可用率。
- 不内置登录鉴权以外的权限体系，多租户/团队场景需要自行扩展。
- 单机单进程设计，不做水平扩展；多实例会重复抓取与重复推送。

## 参与贡献

欢迎 Issue 与 Pull Request。提交前请确认：

1. `npm run typecheck` 与 `npm run build` 都能通过，不引入新的 TypeScript 报错；
2. PR 描述说明动机与行为变化，UI 改动附截图；
3. 不要提交 `.env`、`data/`、日志、`docker-compose.override.yml` 或任何密钥、真实 Webhook 地址。

### 新增一个来源

1. 在 `lib/fetchers/` 新增解析器，负责「抓取 → 条目数组（标题、链接、发布时间、正文）」；
2. 在 `lib/sources.ts` 注册来源 id、名称、分类与默认地址；
3. 在 `.env.example` 与本 README 补上对应 `*_URL` 变量；
4. 确认该来源允许抓取（robots 与使用条款），并验证链接去重与时间解析正确。

## 许可证与免责声明

本项目以 [GNU Affero General Public License v3.0](./LICENSE)（AGPL-3.0）发布。你可以自由使用、修改和分发；但修改后的程序若以网络服务形式对外提供，必须同样以 AGPL-3.0 开放对应源代码。如需闭源商用授权，请另行联系作者。

本项目仅用于聚合公开信息，所有优惠内容的版权归原站点所有。请遵守各来源站点的使用条款；本项目不保证信息的时效性与准确性，交易前请以原文为准。
