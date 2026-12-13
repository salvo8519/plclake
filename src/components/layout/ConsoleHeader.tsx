import { memo } from 'react';
import { LogOut, Menu, Moon, Settings, Sun, UserCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AppViewId, SessionUserInfo } from '../../types/pipeline';
import type { ConsoleTheme } from '../PreferencesDrawer';

export interface ConsoleHeaderProps {
  activeGroupKey: 'operations' | 'configuration' | 'administration';
  activeViewId: AppViewId;
  environment: string;
  currentUser: SessionUserInfo | null;
  consoleTheme: ConsoleTheme;
  onOpenMobileMenu: () => void;
  onToggleTheme: () => void;
  onOpenPreferences: () => void;
  onSignOutOrLogin: () => void;
}

/**
 * Memoized sticky top ERP header bar, decoupled from high-frequency SSE ticks.
 */
export const ConsoleHeader = memo(({
  activeGroupKey,
  activeViewId,
  environment,
  currentUser,
  consoleTheme,
  onOpenMobileMenu,
  onToggleTheme,
  onOpenPreferences,
  onSignOutOrLogin,
}: ConsoleHeaderProps) => {
  const { t } = useTranslation('common');

  const themeToggleLabel =
    consoleTheme === 'dark' ? t('auth.switchToLight') : t('auth.switchToDark');

  return (
    <header className="h-14 bg-surface border-t-2 border-t-accent border-b border-b-hairline px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label={t('nav.openMenu')}
          className="md:hidden w-10 h-10 -ml-2 inline-flex items-center justify-center rounded-md text-slate-600 hover:text-ink hover:bg-[#f4f6f9] cursor-pointer"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
            {t(`nav.groups.${activeGroupKey}`)}
          </span>
          <span aria-hidden="true" className="text-accent text-xs font-semibold select-none">
            /
          </span>
          <span className="text-[13px] font-semibold tracking-tight text-ink truncate">
            {t(`nav.views.${activeViewId}`)}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500 whitespace-nowrap">
          <span>{t('header.env')}:</span>
          <strong className="font-semibold text-ink">{environment}</strong>
        </span>

        <div className="h-4 w-px bg-hairline hidden xl:block" />

        <div className="flex items-center gap-2.5">
          {currentUser ? (
            <div className="flex items-center gap-2 text-xs mr-0.5">
              <UserCircle2 className="w-4 h-4 text-brand shrink-0" />
              <div className="leading-tight hidden sm:block">
                <div className="font-semibold text-ink">{currentUser.fullName}</div>
                <div className="text-[11px] font-mono text-slate-500">{currentUser.email}</div>
              </div>
              <span className="sm:hidden text-xs font-medium text-ink truncate max-w-[110px]">
                {currentUser.fullName}
              </span>
            </div>
          ) : (
            <span className="text-[11px] font-mono text-slate-500 hidden sm:inline">
              {t('header.localDevUnauth')}
            </span>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={themeToggleLabel}
              title={themeToggleLabel}
              className="hidden md:inline-flex w-9 h-9 items-center justify-center text-slate-600 hover:text-ink bg-surface hover:bg-[#f4f6f9] border border-hairline-strong rounded-md cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
            >
              {consoleTheme === 'dark' ? (
                <Sun className="w-4 h-4 text-accent" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenPreferences}
              aria-label={t('header.preferences')}
              title={t('header.preferences')}
              className="w-10 h-10 sm:w-9 sm:h-9 inline-flex items-center justify-center text-slate-600 hover:text-ink bg-surface hover:bg-[#f4f6f9] border border-hairline-strong rounded-md cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onSignOutOrLogin}
              aria-label={t('header.signOut')}
              title={t('header.signOut')}
              className="w-10 h-10 sm:w-9 sm:h-9 inline-flex items-center justify-center text-slate-600 hover:text-ink bg-surface hover:bg-[#f4f6f9] border border-hairline-strong rounded-md cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
});
