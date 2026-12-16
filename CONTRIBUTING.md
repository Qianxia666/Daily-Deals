# 贡献指南

感谢你愿意改进 **Daily Deals**（自托管的每日优惠情报聚合站）。本文覆盖本地开发环境、分支与提交规范、提交前自检和 PR 流程。全部命令均在仓库根目录执行。

## 1. 协议前提

- 仓库：<https://github.com/Qianxia666/Daily-Deals>
- 许可证：**AGPL-3.0**，全文见 [LICENSE](./LICENSE)。提交 PR 即表示你同意你的贡献以 AGPL-3.0 授权（inbound = outbound），并且你有权对该代码作出该授权。请勿提交来源不明或与 AGPL-3.0 不兼容的代码片段。
- 参与本项目（含 issue 讨论）须遵守 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## 2. 环境要求

| 组件 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | **22 LTS 或更高** | 与 `Dockerfile` 中的 `node:22-alpine` 保持一致；低于 22 未验证 |
| npm | 10+ | 随 Node 22 自带 |
| Python 3 / make / g++ | 任意可用版本 | `better-sqlite3` 无预编译产物时需要走 node-gyp 源码编译 |
| Chrome / Chromium | 任意较新版本 | 仅 `npm run screenshots` 需要 |

### 2.1 安装依赖

```bash
node -v          # 期望 v22.x 或更高
npm ci           # 有 package-lock.json，默认用它保证可复现
```

只有在**主动增删依赖**时才用 `npm install`，并**务必把 `package-lock.json` 一并提交**。

### 2.2 `better-sqlite3` 原生编译前置

`better-sqlite3` 是原生模块：多数平台会直接下载预编译二进制，若走到 node-gyp 编译，需要 Python 3 与 C++ 构建链。

```bash
# Debian / Ubuntu
sudo apt-get update && sudo apt-get install -y python3 make g++

# Alpine（与 Docker 镜像内一致）
apk add --no-cache python3 make g++

# macOS
xcode-select --install     # 自带 clang 与 make；Python 3 需自行安装

# Windows
# 建议在 WSL2 内开发；原生 Windows 需安装 Visual Studio Build Tools
# （勾选「使用 C++ 的桌面开发」）+ Python 3，然后在「x64 Native Tools 命令提示符」里执行
```

编译失败时按顺序排查：

```bash
rm -rf node_modules package-lock.json.bak && npm cache clean --force && npm ci
```

仍然失败时，把 `node -v`、`npm -v`、操作系统与完整报错贴到 issue（记得脱敏，见第 7 节）。

## 3. 本地配置

```bash
cp .env.example .env
```

`.env.example` 每一项都带注释，可选值留空即用默认值。本地开发至少确认管理后台口令已设置（变量名见 `.env.example` 的 `ADMIN_PASSWORD` 段），否则后台登录无法使用。

启动开发服务器：

```bash
npm run dev     # http://localhost:3000
```

- SQLite 数据文件位于 `data/`，已被 `.gitignore` 忽略；**不要提交 `data/`、`.env`、`*.db`**。
- 抓取与 AI 相关能力依赖外部服务，未配置 key 时对应功能会降级，不影响页面浏览与类型检查。

## 4. 常用命令

命令与 `package.json` 的 `scripts` 一一对应：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动开发服务器（`http://localhost:3000`） |
| `npm run build` | 生产构建，PR 前必须通过 |
| `npm run start` | 以生产模式启动已构建的产物 |
| `npm run typecheck` | 类型检查（`tsc --noEmit`） |
| `npm run screenshots` | 重新生成 `screenshots/*.png`（README 所用界面图） |

### 4.1 提交前自检（四条，逐条执行并保留输出）

```bash
npm run typecheck
npm run build
npm run screenshots
npx tsc --noEmit
```

说明：

- 第 1 条与第 4 条**等价**（`typecheck` 脚本就是 `tsc --noEmit` 的封装），两条都列出是为了让习惯直接调用 `tsc` 的贡献者也能对照复现，任选其一执行即可，但不得跳过。
- `npm run screenshots` 会连真实站点取图，需要：
  - 先让站点可访问：`npm run dev`（或 `npm run build && npm run start`）；
  - 指定浏览器可执行文件：`CHROME_PATH=/path/to/chrome npm run screenshots`；
  - 目标地址非本地时：`SITE_BASE=http://localhost:3000 npm run screenshots`。
  - **仅在改动界面时才必须重跑**，重跑后请把 `screenshots/` 的变更一并提交；纯后端/文档改动可跳过，并在 PR 中注明「未涉及界面」。
- `npm run build` 是唯一能覆盖 Next.js 服务端与静态路由完整性的检查，不允许用 `dev` 代替。

## 5. 分支与提交

分支必须从最新的 `main` 切出，命名遵循 `类型/简短描述`：

| 前缀 | 用途 | 示例 |
| --- | --- | --- |
| `feat/` | 新功能 | `feat/rss-category-filter` |
| `fix/` | 缺陷修复 | `fix/deal-detail-empty-summary` |
| `docs/` | 文档 | `docs/contributing-guide` |
| `refactor/` | 不改变行为的重构 | `refactor/deal-card-tokens` |

- 禁止直接向 `main` 提交，禁止 `force push` 到已开启 review 的分支。
- 提交信息：`type(scope): 摘要`，例如 `fix(deals): 详情页无摘要时不再渲染空白块`。正文说明「为什么改」，与「改了什么」分开写。
- 一个 PR 只做一件事：重构与功能改动、格式化与逻辑改动**不要混在同一个提交里**。
- 涉及数据库结构变更时，必须同时给出迁移方式与回滚方式。

## 6. 代码约定

- TypeScript `strict: true` 已开启，不允许用 `any`、`@ts-ignore` 绕过类型错误；确需例外时在同一行写明原因。
- 样式统一走 `app/globals.css` 中定义的 CSS 变量与 Tailwind 语义化类名（token），**不新增硬编码色值**（如 `#1f2937`、`rgb(...)`）与魔法数字间距。
- 默认写服务端组件，需要浏览器交互（状态、事件、`useEffect`）时才加 `'use client'`，并把客户端边界压到最小。
- 所有交互元素必须键盘可达、焦点可见；新增图标按钮要有可访问名称（`aria-label` 或可见文本）；新增图片要有 `alt`。
- 新增或修改用户可见行为时，同步更新 `README.md`；新增配置项时同步更新 `.env.example`（带注释）。

## 7. 安全与脱敏

- **不要**在 issue / PR / 截图 / 日志里出现：`.env` 内容、`ADMIN_PASSWORD`、AI 服务 key、Cookie / SessionID、容器内网地址与端口映射。
- 贴日志前先脱敏：把 key、令牌、邮箱、IP 替换为 `***`；`docker compose logs` 输出请截取相关片段而非全量。
- 发现安全漏洞请勿开公开 issue，走 [SECURITY.md](./SECURITY.md) 指定的私密渠道。

## 8. PR 流程

1. Fork 仓库并新建分支（见第 5 节）。
2. 完成改动，本地跑完第 4.1 节的四条自检，保留关键输出。
3. 按 `.github/PULL_REQUEST_TEMPLATE.md` 填写 PR 描述，并写 `Closes #123` 关联 issue。
4. 在 PR 描述里贴出验证方式：执行了哪些命令、关键输出、涉及界面时附改动前后截图。
5. 等待 review。维护者可能要求补充测试、拆分提交或收敛样式；请在同一分支追加提交，不要强推覆盖评审记录。
6. 合并后删除远端分支。

## 9. 文档改动

- `README.md` 的目标是「3 秒看懂这是什么 / 解决什么问题 / 长什么样」，新增功能不要塞进开头简介，按现有目录归位。
- 行为变更同时更新 `CHANGELOG.md`（Keep a Changelog 格式 + SemVer）。
- 文档里的命令必须可直接复制执行，禁止写入占位主机名或未验证的参数。
