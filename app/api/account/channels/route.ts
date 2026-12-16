import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import {
  addChannel,
  countChannelsByKind,
  deleteChannel,
  getChannelSecret,
  listChannels,
  updateChannel,
} from '@/lib/db';
import { CHANNEL_LABELS, sendNotification, validateWebhook } from '@/lib/notify';
import {
  getAccountLimits,
  getRuntimeBool,
  getSiteSettings,
} from '@/lib/runtime-settings';
import { checkRateLimit } from '@/lib/rate-limit';
import type { ChannelKind } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const KINDS: ChannelKind[] = ['wecom', 'feishu', 'dingtalk', 'bark'];

function parseKind(value: unknown): ChannelKind | null {
  return typeof value === 'string' && KINDS.includes(value as ChannelKind)
    ? (value as ChannelKind)
    : null;
}

function validateTarget(
  kind: ChannelKind,
  webhook: string,
  key: string,
): string | null {
  if (kind === 'bark') {
    const raw = webhook || key;
    if (!raw) return '请填写 Bark 设备 Key';
    if (/^https?:\/\//i.test(raw)) {
      const error = validateWebhook('bark', raw);
      if (error) return error;
    }
    return null;
  }

  if (!webhook) return '请填写机器人 Webhook 地址';
  return validateWebhook(kind, webhook);
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });
  return NextResponse.json({ channels: listChannels(user.id) });
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | {
        kind?: unknown;
        name?: unknown;
        webhook?: unknown;
        secret?: unknown;
        key?: unknown;
      }
    | null;

  const kind = parseKind(body?.kind);
  if (!kind) return NextResponse.json({ error: '渠道类型错误' }, { status: 400 });

  const webhook =
    typeof body?.webhook === 'string' ? body.webhook.trim().slice(0, 500) : '';
  const secret =
    typeof body?.secret === 'string' ? body.secret.trim().slice(0, 200) : '';
  const key = typeof body?.key === 'string' ? body.key.trim().slice(0, 300) : '';

  const name =
    typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 20)
      : CHANNEL_LABELS[kind];

  const error = validateTarget(kind, webhook, key);
  if (error) return NextResponse.json({ error }, { status: 400 });

  const limits = getAccountLimits();
  if (countChannelsByKind(user.id, kind) >= limits.channelsPerKind) {
    return NextResponse.json(
      {
        error: `${CHANNEL_LABELS[kind]}最多绑定 ${limits.channelsPerKind} 个`,
      },
      { status: 400 },
    );
  }

  const channel = addChannel(user.id, {
    kind,
    name,
    webhook,
    secret,
    key,
  });
  if (!channel) {
    return NextResponse.json({ error: '保存失败' }, { status: 500 });
  }

  return NextResponse.json({ channel });
}

export async function PATCH(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | {
        id?: unknown;
        name?: unknown;
        enabled?: unknown;
        webhook?: unknown;
        secret?: unknown;
        key?: unknown;
      }
    | null;

  const id = Number(body?.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json({ error: '参数错误' }, { status: 400 });
  }

  const current = getChannelSecret(user.id, id);
  if (!current) {
    return NextResponse.json({ error: '渠道不存在' }, { status: 404 });
  }

  // 三态语义（DD-SEC 本轮修复）：字段缺省 = 不改；传空字符串 = 显式清空；
  // 非空值 = 覆盖并过原校验。此前 `&& body.webhook.trim()` 把空串折成
  // undefined，updateChannel 再当作「不改」，导致 webhook 永远清不掉。
  const webhook =
    typeof body?.webhook === 'string'
      ? body.webhook.trim().slice(0, 500)
      : undefined;
  const secret =
    typeof body?.secret === 'string'
      ? body.secret.trim().slice(0, 200)
      : undefined;
  const key =
    typeof body?.key === 'string' ? body.key.trim().slice(0, 300) : undefined;

  // 只在确实要写入「非空目标」时跑既有的必填 / 白名单校验；
  // 显式清空（空串）不适用必填规则，否则清空请求会被 400 拦死。
  const nextWebhook = webhook ?? '';
  const nextKey = key ?? '';
  if (nextWebhook || nextKey) {
    const error = validateTarget(current.kind, nextWebhook, nextKey);
    if (error) return NextResponse.json({ error }, { status: 400 });
  }

  const name =
    typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 20)
      : undefined;

  const ok = updateChannel(user.id, id, {
    name,
    enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
    webhook,
    secret,
    key,
  });
  if (!ok) return NextResponse.json({ error: '渠道不存在' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | { id?: unknown }
    | null;
  const id = Number(body?.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json({ error: '参数错误' }, { status: 400 });
  }

  if (!deleteChannel(user.id, id)) {
    return NextResponse.json({ error: '渠道不存在' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

/** 测试推送：使用当前保存的渠道配置发送一条测试消息。 */
export async function PUT(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | { id?: unknown }
    | null;
  const id = Number(body?.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json({ error: '参数错误' }, { status: 400 });
  }

  if (getRuntimeBool('RATE_LIMIT_ENABLED', true)) {
    const limit = checkRateLimit(`push-test:${user.id}`, 5);
    if (!limit.ok) {
      return NextResponse.json(
        { error: '测试过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfter) },
        },
      );
    }
  }

  const channel = getChannelSecret(user.id, id);
  if (!channel) {
    return NextResponse.json({ error: '渠道不存在' }, { status: 404 });
  }

  try {
    await sendNotification(
      {
        kind: channel.kind,
        webhook: channel.webhook,
        secret: channel.secret,
        key: channel.key,
      },
      {
        title: `${getSiteSettings().title} · 测试推送`,
        lines: [
          `渠道：${channel.name}（${CHANNEL_LABELS[channel.kind]}）`,
          '收到这条消息说明配置已生效，命中关键词后会在这里提醒你。',
        ],
      },
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    // 不透传上游/内部错误文案：既含渠道返回体也可能暴露服务端细节。
    console.error('[channels/test] 发送失败', error);
    return NextResponse.json(
      { error: '推送失败，请检查 Webhook 与服务端网络' },
      { status: 502 },
    );
  }
}
