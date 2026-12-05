import { cn } from '@/lib/utils';

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** 无障碍名称；传入了 aria-label 时可省略 */
  label?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** iOS 开关：51×31，圆钮始终为白色，轨道用品牌色表示「已打开」。 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled,
  className,
  'aria-label': ariaLabel,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'inline-flex min-h-11 cursor-pointer items-center gap-3 rounded-full text-[15px] text-ink disabled:pointer-events-none disabled:opacity-40',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200',
          checked ? 'bg-gold' : 'bg-slate-300',
        )}
      >
        <span
          className={cn(
            'switch-thumb absolute left-[2px] top-[2px] h-[27px] w-[27px] rounded-full bg-[#ffffff] shadow-[0_3px_8px_rgb(0_0_0/0.15),0_3px_1px_rgb(0_0_0/0.06)] transition-transform duration-200',
            checked && 'translate-x-5',
          )}
        />
      </span>
      {label ? <span className="font-medium">{label}</span> : null}
    </button>
  );
}
