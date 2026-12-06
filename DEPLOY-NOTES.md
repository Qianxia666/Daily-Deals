# 本机部署说明（2026-11-30 更新）

## 这次改了什么
- 接入 Resin 代理池：来源可单独设置「跟随全局 / 强制走 Resin / 强制直连」，默认自动回退。
- 邀请码可以删除（含已使用过的）。
- 移除订阅向量功能（相关表与字段已在启动时清理）。
- 后台新增「用一句话添加来源（AI）」，带分步进度。
- 后台运行时配置新增「网络代理（Resin）」分组，并提供「测试 Resin 出口」。

## 本机特有配置
- Resin 沿用原有容器 `resin-test`（项目 /opt/resin，端口 7890），**没有重建**。
- `docker-compose.override.yml` 让 app 加入 `resin_default` 网络，因此 `.env` 里：
  - `RESIN_HOST=resin-test`
  - `RESIN_PORT=7890`
  - `RESIN_TOKEN=<RESIN_PROXY_TOKEN>`

## 常用命令
```bash
cd /root/daily-deals
docker compose up -d --build     # 改代码后重建并重启
docker compose logs -f app       # 看日志
curl -s http://127.0.0.1:3001/api/health
```

## 回滚
```bash
cd /root/daily-deals
OLD=$(cat /root/backups/image-id-before.txt)
docker tag "$OLD" daily-deals-app:latest
docker compose up -d
```

## 备份
- 数据：/root/backups/data-20261130-223448.tgz
- 环境变量：/root/backups/env-20261130-223448.bak

## 2026-11-30 晚：AI 判重 + 深色模式修复（镜像本地构建）

镜像来源：本地（Ubuntu + node:22-alpine 根文件系统 chroot）执行 `npm ci` + `next build`，
打包成 docker save 格式后 `docker load`，**没有在服务器上编译**。
镜像 tar：/root/daily-deals-image.tar（96 MB，sha256 见 scp 记录）。

改动：
- 新增 lib/ai-dedupe.ts：入库前判重 + 推送前复核。
  · 入库：标题去空白后完全一致且 ≥10 字、命中 7 天内条目 → 直接判重（不花 token）；
    其余新条目按 DEDUPE_AI_BATCH_SIZE（默认 100）一批交给模型，附候选池 300 条 + 同标题候选。
  · 推送：命中订阅后先按 DEDUPE_AI_PUSH_BATCH_SIZE（默认 50）与本人近 7 天已推标题比对，
    判重则把投递记录标记 skipped，不再发消息。
  · 任何一步失败都放行（fail-open），不阻断抓取与推送。
- 后台「刷新与运行时配置」新增「AI 判重」分组，7 项可改；.env 也可配，后台优先。
- app/globals.css 补 `bg-sky-50/40` 深色覆盖，「用一句话添加来源」卡片在深色下不再发亮。

配置（已写入 .env，后台可覆盖）：
DEDUPE_AI_ENABLED=true / DEDUPE_AI_BATCH_SIZE=100 / DEDUPE_AI_CANDIDATE_LIMIT=300
DEDUPE_AI_PUSH_ENABLED=true / DEDUPE_AI_PUSH_BATCH_SIZE=50 / DEDUPE_AI_MODEL=（空=全局）
DEDUPE_AI_TIMEOUT_MS=90000

实测记录：
- `[dedupe] 入库判重：新条目 12 条，判定重复 2 条（候选池 300 条）`
  → 其中「菌妍有机银耳40g 10元 — 标题完全一致」，该链接未入库（验证 0 条）。
- `[dedupe] 推送复核：候选 1 条，跳过 1 条` → 推送侧确实拦下了重复投递。
- 深色 CSS 已生效：`bg-sky-50\/40]{background-color:#0ea5e914}`。

回滚：旧镜像 ID 见 /root/backups/image-id-prev-*.txt
  docker tag $(cat /root/backups/image-id-prev-20261130-234959.txt) daily-deals-app:latest && docker compose up -d

## 2026-12-01 08:20 部署（来源出站代理说明 + 猜你喜欢词表）
- 镜像：daily-deals-app:latest（本地 chroot 构建，docker import 方式载入，366MB）
- 上一镜像：sha256:a2a29a1dfaf715aacee3f9b3ebccd51734ffda9bd081e6928586a2fb01ec59c4（备份在 /root/backups/image-id-prev-*.txt）
- 变更：①后台「来源管理」补出站代理说明 + 强制走 Resin / 强制直连 / 跟随全局 数量统计；②首页「猜你喜欢」候选词改为条数降序、同条数按词表顺序；③保存词表变化时自动把最近 AI_TAGS_RETAG_LIMIT(默认300) 条标记重标并触发补全（可用 AI_TAGS_RETAG_ON_VOCAB_CHANGE=false 关闭）。
- 验证：health 200；/api/admin/data 出现 AI_TAGS_RETAG_ON_VOCAB_CHANGE=true、AI_TAGS_RETAG_LIMIT=300；保存词表后日志出现「[tags] 词表更新，重新打标 N 条」，补全日志「[tags] done=7 failed=44 total=51」。
- 备注：本地 docker save 格式（单层 diff）校验 diffID 失败，改用 docker import 整机 rootfs 打包，宿主机无需编译。

## 2026-12-01 11:08 部署（汇总推送按热度排序）
- 镜像 67541c1abac9（366MB），上一镜像 6a64e2289843 已备份到 /root/backups/image-id-prev-*.txt
- 变更：全站汇总（21:00）、个人超限合并（20:30）、汇总页同品类内条目统一按热度递减：命中订阅人数 → 当日品类热度 → 入库时间 → id；全站汇总新增 DIGEST_SITE_MAX_PER_TAG（默认 2）单品类的条数上限。
- 验证：/digest/2026-12-01 重新生成，各组条目热度非递增（脚本校验 heat-desc True）；后台出现 DIGEST_SITE_MAX_PER_TAG=2。
- 回滚：docker tag <备份ID> daily-deals-app:latest && cd /root/daily-deals && docker compose up -d

## 2026-12-01 14:2x 部署（确定性判重 + 历史重复折叠）
- 镜像 37fa9cf3f6e8（366MB）；上一镜像 d77e580d92da / 67541c1abac9 均在 /root/backups/image-id-prev-*.txt
- 新增 lib/text.ts：链接归一化（去 #锚点、utm/spm/from 等追踪参数、www、尾斜杠，参数排序）与标题归一化（NFKC、去空白标点 emoji，只留文字数字）。
- deals 新增 title_key / link_key（含索引，启动时自动回填 35913 条）；重复条目新增 dup_of 标记。
- 入库：link_key 或 title_key（≥10 字、7 天内）命中即不再插入，只刷新 last_seen_at。
- 历史：启动时把同 title_key 的重复条目标记 dup_of（保留最早一条），列表/快照/摘要页/AI 队列只取 dup_of IS NULL，排队中的投递标 skipped。首次折叠 622 条，第二次 1 条。
- 推送：同一用户 7 天内同 title_key 已建过投递（跨订阅/渠道）不再重复建。
- 验证：v2ex 1260899#reply22/23/24 折叠为 1 条；xianbao 同日同标题两条折叠为 1；近 3 天可见重复组仅剩 6 组，均为 <10 字短标题（故意不折叠）。
- 回滚：docker tag <备份ID> daily-deals-app:latest && cd /root/daily-deals && docker compose up -d

## 2026-12-01 15:2x 部署（相似标题 + 价格指纹判重）
- 镜像 7d9e30dfb359（366MB）；上一镜像 37fa9cf3f6e8 已备份。
- 新增 lib/text.ts: extractPrice / titleBigrams / jaccard；lib/db.ts 增加近相似判重（内存倒排索引，最近 7 天标题，10 分钟重建）。
- 规则：两边都有价格 → 相似度 ≥0.86 且价差 ≤5% 合并；任一方无价格 → 相似度 ≥0.93 合并。开关 NEAR_DUP_ENABLED，阈值后台可调。
- 后台配置项：NEAR_DUP_ENABLED / NEAR_DUP_SIMILARITY / NEAR_DUP_SIMILARITY_NO_PRICE / NEAR_DUP_PRICE_TOLERANCE（已出现在 /api/admin/data）。
- 本地用真实标题验证：`双喜高压锅3.2L 79元…` vs `双喜高压锅压力锅3.2L 79元…`（0.893/同价）合并；`一鸣…16.64元` vs `…21.64元`（价差23%）不合并；「炸鸡桶 vs 汉堡拼」不合并。
- 线上抓取一轮：fetched=442，AI 入库判重 21 条；未出现误合并，近 3 天可见重复组仍只剩 8 组短标题（<10 字，按设计不折叠）。
- 回滚：docker tag <备份ID> daily-deals-app:latest && cd /root/daily-deals && docker compose up -d

## 2026-12-04 部署（Apple HIG 风格界面改版）
- 镜像：daily-deals-app:apple → daily-deals-app:latest（fdd62a0b71bb，562MB，本地 docker build 后 docker save/load 载入）
- 上一镜像：4dae929f81c1（已打标签 daily-deals-app:rollback-apple-20261204-150658，ID 见 /root/backups/image-id-pre-apple-20261204-150658.txt）
- 部署前备份：/root/backups/app-pre-apple-20261204-150658.db（sqlite .backup，integrity ok）、env-pre-apple-20261204-150658、override-pre-apple-20261204-150658.yml
- 变更（仅前端）：全站改为 Apple HIG 风格——系统字体/语义色 token（globals.css，亮暗自动）、玻璃顶栏 + 大标题随滚动折叠、移动端底部玻璃 Tab 栏、iOS 式搜索框/分段控件/开关/卡片、骨架屏替代启动动画、详情/汇总/标签/搜索/登录/账号/后台页统一卡片与 13px+ 文案、深色模式覆盖后台。
- 未改动：.env（md5 a35722343354845985e82e3bc904a38d）、docker-compose*.yml、data/（挂载 ./data:/app/data，数据库原地续用，部署后 deals=42021）。
- 验证：health 200；/、/deal/42005、/digest/2026-12-03、/login、/api/deals 均 200；容器 healthy，网络 daily-deals_default + resin_default。
- 注意：/root/daily-deals 源码目录仍是旧版本（未同步），请勿执行 docker compose up -d --build（会用旧源码重建）。镜像包在 /root/daily-deals-app-apple.tar.gz。
- 回滚：docker tag daily-deals-app:rollback-apple-20261204-150658 daily-deals-app:latest && cd /root/daily-deals && docker compose up -d

## 2026-12-04 第二次部署（Apple HIG 风格第二轮打磨）
- 镜像：daily-deals-app:latest ← daily-deals-app:apple（本地 docker save 上传，b6521e7c277c）
- 回滚镜像：daily-deals-app:rollback-apple2-20261204-235748（fdd62a0b71bb）
- 备份：/root/backups/app-pre-apple2-20261204-235748.db、env-pre-apple2-20261204-235748、override-pre-apple2-20261204-235748.yml、image-id-pre-apple2-20261204-235748.txt
- 回滚命令：cd /root/daily-deals && docker tag daily-deals-app:rollback-apple2-20261204-235748 daily-deals-app:latest && docker compose up -d
- 注意：服务器源码目录仍是旧版，禁止 docker compose up -d --build
