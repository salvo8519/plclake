/**
 * Centralized Design Tokens & Semantic Table/Status Classes for PLCLake Console.
 *
 * CSS custom properties in `src/index.css` act as the single source of truth for
 * both Light and Dark themes so components never hardcode theme-breaking hex values.
 */

export const ERP_FONTS = {
  display: 'var(--font-display)',
  sans: 'var(--font-sans)',
  mono: 'var(--font-mono)',
} as const;

export const ERP_COLORS = {
  brand: '#16324f',
  brandHover: '#0f243b',
  brandSubtle: '#eef3f7',
  brandBorder: '#c7d5e2',
  accent: '#c9a45c',
  accentHover: '#b38e46',
  accentInk: '#8f6d2c',
  accentSubtle: '#f8f4ea',
  accentBorder: '#e2d4b3',
  chrome: '#0b1622',
  chromeElevated: '#122334',
  chromeActive: '#162b41',
  chromeBorder: '#1a2c3f',
  canvas: '#f3f5f8',
  surface: '#ffffff',
  ink: '#101b26',
  hairline: '#e2e8f0',
  hairlineStrong: '#cbd5e1',
  tableHead: '#f8fafc',
  statusOk: '#0f6b54',
  statusWarn: '#b45309',
  statusDanger: '#b4232c',
  statusNeutral: '#475569',
} as const;

export const ERP_DARK_TABLE_COLORS = {
  tableHead: '#14283e',
  tableHeadInk: '#d2e0ee',
  rowOdd: '#0f1e2e',
  rowEven: '#132539',
  rowHover: '#1b3450',
  rowSelected: '#193654',
  rowSelectedAccent: '#60a5fa',
  rowWarn: 'rgba(217, 119, 6, 0.16)',
  rowWarnHover: 'rgba(217, 119, 6, 0.24)',
  rowWarnAccent: '#fbbf24',
  rowDanger: 'rgba(220, 38, 38, 0.17)',
  rowDangerHover: 'rgba(220, 38, 38, 0.25)',
  rowDangerAccent: '#f87171',
  rowDisabled: '#0c1824',
  link: '#7cc0ff',
  statusOk: '#5eead4',
  statusWarn: '#fde047',
  statusDanger: '#fda4af',
  statusNeutral: '#cbd5e1',
} as const;

export const ERP_INPUT_CLASS =
  'w-full min-h-10 sm:min-h-9 px-3 py-2 text-xs bg-surface border border-hairline-strong hover:border-slate-400 rounded-md text-ink placeholder:text-slate-400 transition-colors duration-150 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:hover:border-hairline-strong';

export const ERP_INPUT_COMPACT_CLASS =
  'w-full min-h-10 sm:min-h-9 px-3 py-1.5 text-xs bg-surface border border-hairline-strong hover:border-slate-400 rounded-md text-ink placeholder:text-slate-400 transition-colors duration-150 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:hover:border-hairline-strong';

export const ERP_TABLE_HEAD_ROW_CLASS =
  'bg-table-head border-y border-hairline text-[11px] font-semibold text-slate-500 tracking-[0.02em] whitespace-nowrap';

export const ERP_SEGMENTED_GROUP_CLASS =
  'inline-flex items-stretch min-h-10 sm:min-h-9 rounded-md border border-hairline-strong bg-surface overflow-hidden divide-x divide-hairline';

export type TableRowTone = 'default' | 'warn' | 'danger' | 'selected' | 'disabled';

export const ERP_TABLE_ROW_TONE_CLASS: Record<TableRowTone, string> = {
  default: 'erp-row-base transition-colors',
  warn: 'erp-row-warn transition-colors',
  danger: 'erp-row-danger transition-colors',
  selected: 'erp-row-selected transition-colors',
  disabled: 'erp-row-disabled transition-colors',
};

export const ERP_TABLE_CUE_CLASS =
  'erp-table-cue text-[11px] font-semibold underline-offset-2 group-hover:underline';

export type ScopeBadgeTone = 'admin' | 'edge' | 'read' | 'sandbox' | 'neutral';

export const ERP_SCOPE_BADGE_CLASS: Record<ScopeBadgeTone, string> = {
  admin: 'erp-scope-badge erp-scope-badge-admin',
  edge: 'erp-scope-badge erp-scope-badge-edge',
  read: 'erp-scope-badge erp-scope-badge-read',
  sandbox: 'erp-scope-badge erp-scope-badge-sandbox',
  neutral: 'erp-scope-badge erp-scope-badge-neutral',
};
