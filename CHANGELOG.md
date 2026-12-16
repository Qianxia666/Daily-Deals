# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-12

首个公开版本。自托管部署：单容器 + 本地 SQLite，所有状态落在 `./data/app.db`；
运行时基于 Next.js 15.5.29、React 19.3.1、Tailwind CSS 4.3.5 与 better-sqlite3 13.0.3。

### Added

- 聚合 11 个内置来源：linux.do、V2EX、Epic 免费游戏、NodeSeek、Appinn、ghxi、iplaysoft、LowEndBox、52pojie、线报（xianbao）、KUAN；支持 RSS、Epic 官方 JSON 接口、HTML 列表页三种抓取方式。
- AI 改写：标题精简、摘要生成与品类标签，由 `LLM_ENABLED` 单独开关，关闭后抓取、浏览与普通搜索不受影响。
- AI 搜索链路：FTS5 全文召回 → 本地二次排序 → 模型精排 → 零结果改写 → 标签建议；普通搜索覆盖标题、摘要、描述、来源与分类，默认最近 30 天。
- 三层判重（`lib/ai-dedupe.ts`），减少跨来源重复条目。
- 账号体系：注册开关、邀请码准入、每用户每日 AI 搜索配额、HttpOnly 会话。
- 关键词订阅与推送：飞书、企业微信、钉钉、Bark；订阅按可信度打分（实体 4 / 标签 3 / 标题 2 / 摘要 1），支持节流与每日汇总。
- 管理后台：来源增删改与 AI 生成来源的确认流程、运行时配置热更新、用户与配额管理、公告、订阅与推送记录。
- SEO 与公开输出：sitemap、RSS feed、标签落地页、canonical，过期详情页自动 noindex。
- 运维能力：SQLite 每日自动备份（默认保留 7 份）、来源连续失败告警、`/api/health` 健康检查、容器日志轮转。
- 可选 Resin 代理池联动（`docker-compose.resin.yml`），用于改善国内访问抓取成功率。
- 单容器部署：GitHub Actions 构建并推送 GHCR 镜像，`docker-compose.yml` 只拉取不编译，支持按 `IMAGE_TAG` 固定版本与回滚。
- 移动端适配：底部 Tab 栏、iOS 式分段控件、开关与搜索框交互。
- 121 项运行时配置，全部在 `.env.example` 内逐项注释，并支持后台覆盖。

### Changed

- 内置来源仅在数据库首次初始化时写入 `sources` 表，之后以后台保存的数据为准，环境变量只覆盖初始地址。
- linux.do 默认走第三方 RSS 镜像，抓取失败时自动降级到直连与 Jina。
- 搜索与后台登录按 IP 限流，可配置反代真实 IP 头。
- 容器以 root 启动，由 entrypoint 修正 `./data` 属主后降权到 `nextjs` 用户运行。

### Fixed

- 首个公开版本，没有更早的对外版本，因此不存在可追溯的历史缺陷修复记录。

### Security

- 用户密码使用 scrypt 派生，校验走 `timingSafeEqual` 常量时间比较（`lib/auth.ts`）。
- 后台口令与令牌比对同样使用 `timingSafeEqual`（`lib/admin.ts`）。
- 会话 Cookie 为 HttpOnly，改 `SESSION_SECRET` 即令全部会话失效。
- 注册邀请码与每日 AI 搜索配额限制滥用；搜索与后台登录按 IP 限流。
- 容器启用 `no-new-privileges`，`cap_drop: ALL` 后仅回加 `CHOWN`/`SETUID`/`SETGID`。
- `.env` 与本地数据库被 `.gitignore`、`.dockerignore` 排除，不会进入镜像或仓库。

[1.0.0]: https://github.com/Qianxia666/Daily-Deals/releases/tag/v1.0.0
