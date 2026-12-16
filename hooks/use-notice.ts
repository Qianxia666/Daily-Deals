import { useCallback, useEffect, useRef, useState } from 'react';

/** 提示条默认停留时长（毫秒）。 */
export const NOTICE_TTL_MS = 3000;

export interface NoticeController {
  notice: string | null;
  setNotice: (text: string | null, ttl?: number) => void;
}

/**
 * 一次性的浮层提示：设置文案后自动清空。
 * 定时器由 hook 统一持有，组件卸载时清掉，避免在已卸载组件上 setState。
 */
export function useNotice(defaultTtl: number = NOTICE_TTL_MS): NoticeController {
  const [notice, setNoticeText] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setNotice = useCallback(
    (text: string | null, ttl: number = defaultTtl) => {
      clearTimer();
      setNoticeText(text);
      if (text === null || ttl <= 0) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setNoticeText(null);
      }, ttl);
    },
    [clearTimer, defaultTtl],
  );

  useEffect(() => clearTimer, [clearTimer]);

  return { notice, setNotice };
}
