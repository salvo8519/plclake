import { memo } from 'react';
import { BookOpen, ExternalLink, Pin, PinOff, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { APP_CHANNEL, APP_NAME, APP_VERSION_TAG, type RuntimeVersionInfo } from '../../config/appMeta';
import type { NavGroupDefinition } from '../../config/uiSettings';
import type { AppViewId } from '../../types/pipeline';
import { BrandMark } from '../ui';
import { prefetchView } from './viewLoaders';

export interface ConsoleSidebarProps {
  visibleNavGroups: NavGroupDefinition[];
  activeView: AppViewId;
  isStreaming: boolean;
  sidebarPinned: boolean;
  sidebarHovered: boolean;
  mobileMenuOpen: boolean;
  showApiDocs: boolean;
  scalarDocsUrl: string;
  runtimeVersion: RuntimeVersionInfo | null;
  onSelectView: (viewId: AppViewId) => void;
  onSetSidebarHovered: (hovered: boolean) => void;
  onToggleSidebarPin: () => void;
  onCloseMobileMenu: () => void;
}

/**
 * Memoized desktop collapsible icon-rail / pinned sidebar and mobile drawer.
 * Prefetches view JS chunks + primary API payloads on hover/focus and stays
 * insulated from high-frequency SSE telemetry ticks.
 */
export const ConsoleSidebar = memo(({
  visibleNavGroups,
  activeView,
  isStreaming,
  sidebarPinned,
  sidebarHovered,
  mobileMenuOpen,
  showApiDocs,
  scalarDocsUrl,
  runtimeVersion,
  onSelectView,
  onSetSidebarHovered,
  onToggleSidebarPin,
  onCloseMobileMenu,
}: ConsoleSidebarProps) => {
  const { t } = useTranslation('common');
  const isDesktopExpanded = sidebarPinned || sidebarHovered;

  const renderSidebarNav = (expanded: boolean, onSelect?: () => void) => (
    <nav
      aria-label={t('nav.ariaLabel')}
      className={`flex-1 py-3 overflow-y-auto overflow-x-hidden ${
        expanded ? 'px-2.5 space-y-5' : 'px-2 space-y-2.5'
      }`}
    >
      {visibleNavGroups.map((group, groupIdx) => {
        const groupLabel = t(`nav.groups.${group.key}`);
        return (
          <div
            key={group.key}
            className={
              expanded
                ? 'space-y-0.5'
                : `space-y-1 ${groupIdx > 0 ? 'pt-2.5 border-t border-chrome-border' : ''}`
            }
          >
            {expanded && (
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#7c90a6] whitespace-nowrap">
                {groupLabel}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const itemLabel = t(`nav.views.${item.id}`);
              const active = activeView === item.id;
              const isStreamingNav = item.id === 'workbench' && isStreaming;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={!expanded ? `${groupLabel} — ${itemLabel}` : undefined}
                  aria-label={itemLabel}
                  aria-current={active ? 'page' : undefined}
                  onMouseEnter={() => prefetchView(item.id)}
                  onFocus={() => prefetchView(item.id)}
                  onClick={() => {
                    onSelectView(item.id);
                    onSelect?.();
                  }}
                  className={`relative w-full flex items-center rounded text-[12.5px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                    expanded ? 'justify-between gap-2 px-2.5 py-2' : 'justify-center px-0 py-2.5'
                  } ${
                    active
                      ? 'bg-chrome-active text-white font-semibold'
                      : 'text-slate-300 hover:bg-chrome-elevated hover:text-white'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-accent rounded-r-[1px]"
                    />
                  )}
                  <span className={`flex items-center min-w-0 ${expanded ? 'gap-2.5' : ''}`}>
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        active ? 'text-accent' : 'text-[#8ea1b5]'
                      }`}
                    />
                    {expanded && <span className="truncate tracking-[0.005em]">{itemLabel}</span>}
                  </span>
                  {expanded && isStreamingNav && (
                    <span className="text-[10px] font-mono font-semibold tracking-wider text-accent shrink-0">
                      {t('nav.liveBadge')}
                    </span>
                  )}
                  {!expanded && isStreamingNav && (
                    <span
                      className="w-1.5 h-1.5 rounded-[1px] bg-accent absolute top-1.5 right-1.5"
                      aria-hidden="true"
                      title={t('nav.liveStreamRunning')}
                    />
                  )}
                </button>
              );
            })}
          </div>
        );
      })}

      {showApiDocs && (
        <div
          className={
            expanded
              ? 'pt-3 border-t border-chrome-border space-y-0.5'
              : 'pt-2.5 border-t border-chrome-border'
          }
        >
          {expanded && (
            <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#7c90a6] whitespace-nowrap">
              {t('nav.groups.developer')}
            </div>
          )}
          <a
            href={scalarDocsUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={t('nav.scalarDocsTitle')}
            className={`w-full flex items-center rounded text-[12.5px] font-medium text-slate-300 hover:bg-chrome-elevated hover:text-white transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
              expanded ? 'justify-between gap-2 px-2.5 py-2' : 'justify-center px-0 py-2.5'
            }`}
          >
            <span className={`flex items-center min-w-0 ${expanded ? 'gap-2.5' : ''}`}>
              <BookOpen className="w-4 h-4 shrink-0 text-accent" />
              {expanded && <span className="truncate">{t('nav.scalarDocs')}</span>}
            </span>
            {expanded && <ExternalLink className="w-3 h-3 text-[#7c90a6] shrink-0" />}
          </a>
        </div>
      )}
    </nav>
  );

  return (
    <>
      <aside
        onMouseEnter={() => {
          if (!sidebarPinned) onSetSidebarHovered(true);
        }}
        onMouseLeave={() => {
          if (!sidebarPinned) onSetSidebarHovered(false);
        }}
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 z-40 bg-chrome text-slate-200 border-r border-chrome-border transition-[width,box-shadow] duration-200 ease-out motion-reduce:transition-none ${
          isDesktopExpanded ? `w-60 ${!sidebarPinned ? 'shadow-2xl' : ''}` : 'w-14'
        }`}
      >
        <div
          className={`h-14 flex items-center border-b border-chrome-border shrink-0 overflow-hidden ${
            isDesktopExpanded ? 'px-4 gap-2.5' : 'justify-center px-1'
          }`}
        >
          <BrandMark size={isDesktopExpanded ? 'md' : 'sm'} showWordmark={isDesktopExpanded} />
        </div>

        {renderSidebarNav(isDesktopExpanded)}

        <div
          className={`border-t border-chrome-border shrink-0 ${
            isDesktopExpanded
              ? 'px-3.5 py-2.5 flex items-center justify-between gap-2'
              : 'py-2 flex flex-col items-center gap-1.5'
          }`}
        >
          <div
            title={`${runtimeVersion?.fullName ?? APP_NAME} · ${runtimeVersion?.tag ?? APP_VERSION_TAG} (${runtimeVersion?.channel ?? APP_CHANNEL})${runtimeVersion?.buildSha ? ` · ${runtimeVersion.buildSha.slice(0, 8)}` : ''}`}
            className="flex items-center gap-1.5 font-mono text-[10px] text-[#7c90a6] select-none min-w-0 truncate"
          >
            {isDesktopExpanded ? (
              <>
                <span className="uppercase tracking-[0.08em]">{t('nav.versionLabel')}</span>
                <span className="text-slate-300 font-medium">
                  {runtimeVersion?.tag ?? APP_VERSION_TAG}
                  {runtimeVersion?.buildSha ? ` · ${runtimeVersion.buildSha.slice(0, 7)}` : ''}
                </span>
              </>
            ) : (
              <span className="text-[9.5px] tracking-tight">
                {runtimeVersion?.tag ?? APP_VERSION_TAG}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onToggleSidebarPin}
            aria-pressed={sidebarPinned}
            aria-label={sidebarPinned ? t('nav.unpinSidebarAria') : t('nav.pinSidebarAria')}
            title={sidebarPinned ? t('nav.unpinSidebarAria') : t('nav.pinSidebarAria')}
            className={`w-7 h-7 inline-flex items-center justify-center rounded transition-colors duration-150 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
              sidebarPinned
                ? 'text-accent/90 hover:text-accent hover:bg-chrome-elevated'
                : 'text-[#7c90a6] hover:text-slate-200 hover:bg-chrome-elevated'
            }`}
          >
            {sidebarPinned ? (
              <PinOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Pin className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-chrome/60" onClick={onCloseMobileMenu} />
          <aside className="relative w-64 max-w-full bg-chrome text-slate-200 h-full border-r border-chrome-border flex flex-col z-50">
            <div className="h-14 px-4 flex items-center justify-between border-b border-chrome-border">
              <BrandMark size="md" showWordmark />
              <button
                type="button"
                onClick={onCloseMobileMenu}
                aria-label={t('nav.closeMenu')}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarNav(true, onCloseMobileMenu)}
            <div className="px-4 py-2.5 border-t border-chrome-border flex items-center justify-between font-mono text-[10px] text-[#8ea1b5]">
              <span className="uppercase tracking-[0.08em] text-[#7c90a6]">
                {t('nav.versionLabel')}
              </span>
              <span className="text-slate-300 font-semibold">
                {runtimeVersion?.tag ?? APP_VERSION_TAG}
                {runtimeVersion?.buildSha ? ` · ${runtimeVersion.buildSha.slice(0, 7)}` : ''}
              </span>
            </div>
          </aside>
        </div>
      )}
    </>
  );
});
