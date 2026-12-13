import type { ReactNode } from 'react';

export interface ActionBarProps {
  children: ReactNode;
  align?: 'end' | 'start' | 'between';
  className?: string;
}

const ALIGN_CLASSES: Record<NonNullable<ActionBarProps['align']>, string> = {
  end: 'sm:justify-end',
  start: 'sm:justify-start',
  between: 'sm:justify-between',
};

/**
 * Responsive action container:
 * - Mobile (< 640px): clean 2-column equal-width button grid (single child spans full width).
 * - Desktop (>= 640px): tidy inline flex row with uniform spacing and natural button widths.
 */
export function ActionBar({ children, align = 'end', className = '' }: ActionBarProps) {
  return (
    <div
      className={`grid grid-cols-2 items-stretch gap-2 w-full sm:w-auto sm:flex sm:flex-wrap sm:items-center ${ALIGN_CLASSES[align]} [&>button]:w-full [&>a]:w-full sm:[&>button]:w-auto sm:[&>a]:w-auto [&>:only-child]:col-span-2 sm:[&>:only-child]:col-span-1 ${className}`}
    >
      {children}
    </div>
  );
}
