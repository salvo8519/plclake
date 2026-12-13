import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';

export type StatusTone = 'ok' | 'warn' | 'danger' | 'neutral';

export interface StatusIndicatorProps {
  tone: StatusTone;
  label: string;
  /** Render the label in monospace font (recommended for protocol/system codes like RUNNING, ERROR, OK). */
  mono?: boolean;
  /** Optional subtle title tooltip for extra operational detail. */
  title?: string;
  className?: string;
}

const TONE_CLASS: Record<StatusTone, string> = {
  ok: 'text-status-ok',
  warn: 'text-status-warn',
  danger: 'text-status-danger',
  neutral: 'text-slate-600 dark:text-[#cbd5e1]',
};

/**
 * Accessible ERP status indicator designed for colorblind clarity and high contrast
 * in both light and dark modes. Always pairs a distinct geometric icon shape with
 * a high-luminance semantic color and an explicit text label.
 */
export function StatusIndicator({
  tone,
  label,
  mono = true,
  title,
  className = '',
}: StatusIndicatorProps) {
  const Icon =
    tone === 'ok'
      ? CheckCircle2
      : tone === 'warn'
        ? AlertTriangle
        : tone === 'danger'
          ? XCircle
          : MinusCircle;

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${
        mono ? 'font-mono text-[11px]' : 'text-xs'
      } ${TONE_CLASS[tone]} ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
