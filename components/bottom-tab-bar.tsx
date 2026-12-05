'use client';

import { Bookmark, LayoutGrid, Sparkles, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type HomeTab = 'all' | 'forYou' | 'favorites';

interface TabItem {
  value: HomeTab | 'account';
  label: string;
  icon: ReactNode;
  active: boolean;
  badge?: number;
  onClick?: () => void;
  href?: string;
}

function TabButton({ item }: { item: TabItem }) {
  const className =
    'flex h-14 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-medium transition-colors';
  const content = (
    <>
      <span className="relative">
        {item.icon}
        {item.badge ? (
          <span
            aria-label={`${item.badge} 条`}
            className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1 text-xs font-semibold leading-none text-white tabular-nums"
          >
            {item.badge > 99 ? '99+' : item.badge}
          </span>
        ) : null}
      </span>
      {item.label}
    </>
  );

  if (item.href) {
    return (
      <a
        href={item.href}
        aria-current={item.active ? 'page' : undefined}
        className={cn(className, item.active ? 'text-ink' : 'text-slate-500')}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      role="tab"
      aria-selected={item.active}
      onClick={item.onClick}
      className={cn(className, item.active ? 'text-ink' : 'text-slate-500')}
    >
      {content}
    </button>
  );
}

/**
 * 移动端标签栏：顶层导航放在拇指可及的位置，用玻璃材质悬浮在内容之上。
 * 只在 md 以下显示，桌面端由顶栏的分段控制承担同样的切换。
 */
export function BottomTabBar({
  tab,
  onTabChange,
  favoriteCount,
  accountHref,
  accountActive,
}: {
  tab: HomeTab;
  onTabChange: (tab: HomeTab) => void;
  favoriteCount: number;
  accountHref: string;
  accountActive: boolean;
}) {
  const items: TabItem[] = [
    {
      value: 'all',
      label: '全部',
      icon: <LayoutGrid className="h-6 w-6" aria-hidden="true" />,
      active: tab === 'all',
      onClick: () => onTabChange('all'),
    },
    {
      value: 'forYou',
      label: '猜你喜欢',
      icon: (
        <Sparkles
          className={cn('h-6 w-6', tab === 'forYou' && 'fill-current')}
          aria-hidden="true"
        />
      ),
      active: tab === 'forYou',
      onClick: () => onTabChange('forYou'),
    },
    {
      value: 'favorites',
      label: '收藏',
      icon: (
        <Bookmark
          className={cn('h-6 w-6', tab === 'favorites' && 'fill-current')}
          aria-hidden="true"
        />
      ),
      active: tab === 'favorites',
      badge: favoriteCount,
      onClick: () => onTabChange('favorites'),
    },
    {
      value: 'account',
      label: '我的',
      icon: <UserRound className="h-6 w-6" aria-hidden="true" />,
      active: accountActive,
      href: accountHref,
    },
  ];

  return (
    <nav
      aria-label="主导航"
      className="glass hairline fixed inset-x-0 bottom-0 z-40 border-t border-line md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="mx-auto flex w-full max-w-6xl items-stretch px-2">
        {items.map((item) => (
          <TabButton key={item.value} item={item} />
        ))}
      </div>
    </nav>
  );
}
