// 固定东八区，避免服务端（UTC）与浏览器本地时区渲染不一致导致 hydration 报错。
const SHANGHAI_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function shanghaiParts(date: Date): Record<string, string> {
  const parts = SHANGHAI_FORMATTER.formatToParts(date);
  const result: Record<string, string> = {};
  for (const part of parts) result[part.type] = part.value;
  if (result.hour === '24') result.hour = '00';
  return result;
}

/**
 * 只有时分（「更新于 16:09」这类场合）。
 *
 * 与 formatPublishedAt / getExpiryInfo 同一契约：一律按东八区取值。
 * 之前直接用 `toLocaleTimeString` 跟随运行环境时区 —— 同一行里
 * 「到期 12月13日」（东八区）和「更新于 08:09」（UTC 容器 / 浏览器本地）
 * 会互相矛盾，出海用户的浏览器时区更是直接差出几个小时。
 */
export function formatUpdatedAt(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = shanghaiParts(date);
  return `${parts.hour}:${parts.minute}`;
}

/**
 * ISO 时间 → 「月/日 时:分」；缺省或非法输入返回「—」。
 *
 * 同样固定东八区。分隔符（`/`）沿用 zh-CN `toLocaleString` 的形状，
 * 所以东八区浏览器看到的输出与改动前一致，只是不再随地随时区漂移。
 */
export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = shanghaiParts(date);
  return `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

/**
 * ISO 时间 → 「年/月/日 时:分」（需要看清年份的场合：注册时间、邀请码有效期）。
 * 同样固定东八区，理由同 formatDateTime。
 */
export function formatDateTimeWithYear(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = shanghaiParts(date);
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

/** 原文发布时间：同年显示 MM-DD HH:mm，跨年补上年份。 */
export function formatPublishedAt(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const parts = shanghaiParts(date);
  const label = `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  const currentYear = shanghaiParts(new Date()).year;

  return parts.year === currentYear ? label : `${parts.year}-${label}`;
}

export interface ExpiryInfo {
  text: string;
  urgent: boolean;
  expired: boolean;
}

export function getExpiryInfo(iso: string | null): ExpiryInfo | null {
  if (!iso) return null;
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return null;

  const date = new Date(timestamp);
  // 与上方 SHANGHAI_FORMATTER / shanghaiParts 保持同一契约：一律按东八区取年月日。
  // 之前用 getMonth/getDate/getFullYear（跟随运行环境时区），服务器 TZ 不是上海时
  // 到期文案会比真实日期差一天，且与服务端渲染的其它时间文案不一致。
  const parts = shanghaiParts(date);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const dateLabel =
    parts.year === shanghaiParts(new Date()).year
      ? `${month}月${day}日`
      : `${parts.year}年${month}月${day}日`;

  if (timestamp <= Date.now()) {
    return { text: `${dateLabel} 已到期`, urgent: false, expired: true };
  }

  const urgent = timestamp - Date.now() <= 48 * 60 * 60 * 1000;
  return {
    text: urgent ? `即将到期 · ${dateLabel}` : `${dateLabel} 到期`,
    urgent,
    expired: false,
  };
}
