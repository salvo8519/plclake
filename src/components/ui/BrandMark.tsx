import { APP_NAME } from '../../config/appMeta';

interface BrandMarkProps {
  size?: 'sm' | 'md';
  showWordmark?: boolean;
  subtitle?: string;
}

function PlcLakeMarkSvg({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label={APP_NAME}
    >
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#122334" stroke="#273e56" strokeWidth="2" />
      <rect x="11.5" y="14" width="17" height="28" rx="3.5" fill="#FFFFFF" />
      <rect x="31.5" y="14" width="9" height="28" rx="3" fill="#FFFFFF" />
      <rect x="43.5" y="14" width="9" height="28" rx="3" fill="#FFFFFF" />
      <rect
        x="16.5"
        y="19.5"
        width="7"
        height="7"
        rx="1.2"
        transform="rotate(45 20 23)"
        fill="#C88A1E"
      />
      <rect x="9.5" y="46" width="45" height="4" rx="2" fill="#FFFFFF" fillOpacity="0.5" />
    </svg>
  );
}

export function BrandMark({
  size = 'md',
  showWordmark = false,
  subtitle,
}: BrandMarkProps) {
  const iconDim = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';

  if (!showWordmark) {
    return (
      <span className="inline-flex items-center justify-center shrink-0 select-none">
        <PlcLakeMarkSvg className={`${iconDim} block`} />
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2.5 min-w-0 select-none">
      <PlcLakeMarkSvg className={`${iconDim} block shrink-0`} />
      <span className="inline-flex flex-col min-w-0 leading-tight">
        <span className="block font-display text-[14.5px] font-semibold tracking-tight text-white whitespace-nowrap truncate">
          {APP_NAME}
        </span>
        {subtitle && (
          <span className="block text-[10px] font-mono uppercase tracking-[0.08em] text-accent whitespace-nowrap truncate">
            {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}
