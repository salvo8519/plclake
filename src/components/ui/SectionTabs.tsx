import type { ReactNode } from 'react';

export interface SectionTabItem<T extends string> {
  id: T;
  label: ReactNode;
  badge?: ReactNode;
  badgeTone?: 'neutral' | 'warn' | 'danger' | 'accent';
}

export interface SectionTabsProps<T extends string> {
  tabs: ReadonlyArray<SectionTabItem<T>>;
  activeTab: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  className?: string;
}

const BADGE_TONE_CLASSES: Record<NonNullable<SectionTabItem<string>['badgeTone']>, string> = {
  neutral: 'bg-slate-100 text-slate-600 border-hairline',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-red-50 text-red-700 border-red-200',
  accent: 'bg-brand-subtle text-brand border-brand-border',
};

export function SectionTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  ariaLabel,
  className = '',
}: SectionTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`bg-surface border border-hairline rounded-md shadow-[0_1px_2px_rgba(11,22,34,0.03)] dark:shadow-none px-2 flex items-center gap-1 overflow-x-auto ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        const badgeTone = tab.badgeTone ?? 'neutral';
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`relative h-11 sm:h-10 px-3.5 inline-flex items-center gap-2 text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${
              isActive
                ? 'text-ink font-semibold'
                : 'text-slate-600 hover:text-ink font-medium'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && (
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums leading-none ${
                  isActive && badgeTone === 'neutral'
                    ? 'bg-brand-subtle text-brand border-brand-border'
                    : BADGE_TONE_CLASSES[badgeTone]
                }`}
              >
                {tab.badge}
              </span>
            )}
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute left-2 right-2 bottom-0 h-[2px] bg-brand rounded-t-sm"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
