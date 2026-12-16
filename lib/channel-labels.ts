import type { ChannelKind } from './types';

/**
 * 渠道（ChannelKind）展示文案的唯一来源。
 *
 * 去重前同一批文案在 4 个文件里各存一份：
 *   components/admin-user-manager.tsx     KIND_LABELS（短名）
 *   components/account-panel.tsx          CHANNEL_LABELS（全名）
 *   components/notification-settings.tsx  CHANNELS[].label（短名）
 *   lib/notify.ts                         CHANNEL_LABELS（全名，服务端）
 * 且已经分叉成「短名 / 全名」两套写法——这本身就是一次漂移。
 *
 * 两种形态的语义不同，不能合并成一份（合并必然改动其中一处的可见文案）：
 *   - 短名：与用户自定义名称并列展示（`企业微信 · 我的机器人`）
 *   - 全名：需要独立可读，作为默认渠道名 / 下拉项 / 通知正文与报错文案
 * 因此这里把两套表放在同一文件相邻位置，并用 `Record<ChannelKind, string>`
 * 约束：将来新增渠道时漏写任何一份都会直接在 `npx tsc --noEmit` 报错。
 *
 * 纯数据模块：本文件不得 import 任何运行时依赖（尤其 node:crypto），
 * 否则客户端组件引用它会把服务端模块打进浏览器包。
 */

/** 短名：只回答「是哪一类渠道」，用于与自定义名称并列的场景。 */
export const KIND_LABELS: Record<ChannelKind, string> = {
  wecom: '企业微信',
  feishu: '飞书',
  dingtalk: '钉钉',
  bark: 'Bark',
};

/**
 * 全名：需要单独成立、可读的渠道名。
 * 用于默认渠道名（落库的 `channel.name`）、下拉选项，以及通知正文与接口报错。
 */
export const KIND_LABELS_FULL: Record<ChannelKind, string> = {
  wecom: '企业微信机器人',
  feishu: '飞书机器人',
  dingtalk: '钉钉机器人',
  bark: 'Bark 推送',
};
