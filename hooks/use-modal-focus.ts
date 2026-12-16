import { useEffect, useRef, type RefObject } from 'react';

/**
 * 面板内可聚焦元素的候选集，与浏览器原生 Tab 顺序同源。
 * 面板自身是 tabIndex={-1}，被最后一条选择器排除，因此循环首尾只会落在真实控件上。
 */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * 模态弹窗的焦点与滚动约定，供所有 aria-modal 弹窗共用（偏好选择、账号详情…）。
 *
 * 打开时：焦点移进面板（首个可聚焦元素，没有则面板自身），锁住背景滚动；
 * 打开期间：ESC 走 onClose，Tab / Shift+Tab 在面板内首尾回绕——`aria-modal="true"`
 * 对外声明了「背景不可交互」，焦点就不允许借 Tab 走回背景页面；
 * 关闭时：解除滚动锁，把焦点还给打开它的元素。
 *
 * 返回的 ref 必须挂到面板元素（并给它 tabIndex={-1}，作为无控件时的兜底焦点）。
 * returnFocusRef 用于记住更精确的触发元素（例如列表行的「管理」按钮）：
 * 它优先于「打开时的 activeElement」，用后置空，避免指向已卸载节点。
 */
export function useModalFocus<T extends HTMLElement>(
  active: boolean,
  onClose: () => void,
  returnFocusRef?: RefObject<HTMLElement | null>,
): RefObject<T | null> {
  const containerRef = useRef<T | null>(null);

  // onClose 常是父组件里的内联箭头函数，每次渲染都换身份。
  // 直接进依赖数组会让「聚焦 + 锁滚动」在每个父渲染上重跑一遍，
  // 表现为焦点莫名跳回面板首个控件；用 ref 转发即可只保留最新实现。
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!active) return undefined;

    const container = containerRef.current;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    // 不用 requestAnimationFrame 延后：面板在 effect 之前已完成挂载，直接聚焦不会闪。
    const initialFocusables = getFocusableElements(container);
    (initialFocusables[0] ?? container)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !container) return;

      // 每次按键重新取：面板内容会随加载状态增删按钮，缓存的列表会过期。
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;
      const inside =
        current instanceof HTMLElement && container.contains(current);

      // 首尾回绕：焦点不许借 Tab 走出面板回到背景页。
      if (event.shiftKey) {
        if (!inside || current === first) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (!inside || current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    // 用 window 捕获层：面板内的输入控件也不会把 ESC 吞掉。
    window.addEventListener('keydown', handleKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      const trigger = returnFocusRef?.current ?? previousFocus;
      if (returnFocusRef) returnFocusRef.current = null;
      // 触发元素可能已随列表刷新卸载，focus 到游离节点会让焦点掉回 body。
      if (trigger?.isConnected) trigger.focus();
    };
  }, [active, returnFocusRef]);

  return containerRef;
}
