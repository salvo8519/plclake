import type { ReactNode } from 'react';
import { ActionBar } from './ActionBar';

export interface SectionCardProps {
  children: ReactNode;
  className?: string;
  ariaLabelledBy?: string;
  borderless?: boolean;
}

export function SectionCard({
  children,
  className = '',
  ariaLabelledBy,
  borderless = false,
}: SectionCardProps) {
  return (
    <section
      aria-labelledby={ariaLabelledBy}
      className={`bg-surface overflow-hidden ${
        borderless
          ? ''
          : 'border border-hairline rounded-md shadow-[0_1px_2px_rgba(11,22,34,0.04)] dark:shadow-none'
      } ${className}`}
    >
      {children}
    </section>
  );
}

export interface SectionHeaderProps {
  id?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  muted?: boolean;
  className?: string;
}

export function SectionHeader({
  id,
  title,
  subtitle,
  icon,
  actions,
  as = 'h2',
  muted = false,
  className = '',
}: SectionHeaderProps) {
  const HeadingTag = as;
  const headingSize =
    as === 'h1'
      ? 'text-[16px] font-semibold tracking-tight text-ink leading-snug'
      : 'text-[13.5px] font-semibold tracking-tight text-ink';

  return (
    <div
      className={`px-4 sm:px-5 py-4 border-b border-hairline flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
        muted ? 'bg-[#f8f9fb]' : 'bg-surface'
      } ${className}`}
    >
      <div className="min-w-0">
        <HeadingTag id={id} className={`${headingSize} flex items-center gap-2`}>
          {icon && <span className="shrink-0 text-brand">{icon}</span>}
          <span className="truncate">{title}</span>
        </HeadingTag>
        {subtitle && (
          <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</div>
        )}
      </div>

      {actions && <ActionBar className="shrink-0">{actions}</ActionBar>}
    </div>
  );
}
