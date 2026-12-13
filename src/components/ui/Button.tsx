import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'danger' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'text-white bg-brand hover:bg-brand-hover border border-transparent shadow-[0_1px_2px_rgba(11,22,34,0.08)] dark:shadow-none',
  secondary:
    'text-slate-700 bg-surface hover:bg-[#f4f6f9] border border-hairline-strong shadow-[0_1px_2px_rgba(11,22,34,0.03)] dark:shadow-none',
  subtle:
    'text-brand bg-brand-subtle hover:bg-[#e2eaf2] border border-brand-border',
  danger:
    'text-red-700 bg-surface hover:bg-red-50 border border-red-200',
  ghost:
    'text-slate-600 bg-transparent hover:bg-slate-100 hover:text-ink border border-transparent',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'min-h-8 sm:h-8 px-2.5 py-1 sm:py-0 text-[11px] rounded',
  sm: 'min-h-10 sm:min-h-9 sm:h-9 px-3 sm:px-3.5 py-1.5 sm:py-0 text-xs rounded-md',
  md: 'min-h-10 px-4 py-1.5 sm:py-0 text-xs rounded-md',
};

export function buttonStyles(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'sm',
  extraClass = ''
): string {
  return [
    'inline-flex items-center justify-center gap-1.5 text-center leading-snug font-medium transition-colors duration-150 cursor-pointer whitespace-normal sm:whitespace-nowrap [&>svg]:shrink-0 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    extraClass,
  ]
    .filter(Boolean)
    .join(' ');
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Span both columns inside a 2-column mobile ActionBar grid (auto width on sm+). */
  fullWidthMobile?: boolean;
  children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'sm',
  fullWidthMobile = false,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const responsiveSpan = fullWidthMobile ? 'col-span-2 sm:col-span-1 w-full sm:w-auto' : '';
  return (
    <button
      type={type}
      className={buttonStyles(variant, size, [responsiveSpan, className].filter(Boolean).join(' '))}
      {...rest}
    >
      {children}
    </button>
  );
}
