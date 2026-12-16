import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

/*
 * 按钮沿用 iOS 的四种样式：prominent（实心）、tinted（浅底）、bordered、plain。
 * 实心只用单色 label，品牌色留给状态与内容层。
 */
export const buttonVariants = cva(
  'inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium transition-[background-color,opacity,transform] duration-200 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-40',
  {
    variants: {
      variant: {
        default: 'bg-ink text-paper hover:opacity-90',
        outline:
          'border border-slate-300 bg-transparent text-ink hover:bg-slate-100',
        ghost: 'bg-slate-100 text-ink hover:bg-slate-200',
        secondary: 'bg-slate-100 text-ink hover:bg-slate-200',
        plain: 'text-ink hover:bg-slate-100',
      },
      size: {
        default: 'h-11 px-5 text-body',
        sm: 'h-9 px-3.5 text-sm',
        icon: 'h-11 w-11',
        'icon-sm': 'h-9 w-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { className, variant, size, type = 'button', ...props },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
