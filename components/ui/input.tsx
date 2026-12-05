import * as React from 'react';
import { cn } from '@/lib/utils';

/** iOS 填充式输入框：无边框、浅灰底、圆角 12。 */
export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        'field h-11 w-full px-3.5 text-[16px] text-ink transition-colors placeholder:text-slate-400 hover:bg-slate-100 focus:bg-slate-100 md:text-[15px]',
        className,
      )}
      {...props}
    />
  );
});
