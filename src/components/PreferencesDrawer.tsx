import { Check, Globe, KeyRound, Moon, PanelLeft, Pin, Sun, UserCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { setAppLanguage } from '../i18n';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../i18n/types';
import type { SessionUserInfo } from '../types/pipeline';
import type { AppTheme } from '../utils/theme';
import { SlideOverDrawer } from './SlideOverDrawer';
import { Button } from './ui';

export type ConsoleTheme = AppTheme;

interface PreferencesDrawerProps {
  open: boolean;
  onClose: () => void;
  activeLang: SupportedLanguage;
  theme: ConsoleTheme;
  onSetTheme: (theme: ConsoleTheme) => void;
  sidebarPinned: boolean;
  onSetSidebarPinned: (pinned: boolean) => void;
  currentUser: SessionUserInfo | null;
  environment: string;
  onOpenChangePassword: () => void;
}

const LANG_META: Record<SupportedLanguage, { labelKey: 'preferences.langEn' | 'preferences.langIt'; code: string }> = {
  en: { labelKey: 'preferences.langEn', code: 'EN' },
  it: { labelKey: 'preferences.langIt', code: 'IT' },
};

export function PreferencesDrawer({
  open,
  onClose,
  activeLang,
  theme,
  onSetTheme,
  sidebarPinned,
  onSetSidebarPinned,
  currentUser,
  environment,
  onOpenChangePassword,
}: PreferencesDrawerProps) {
  const { t } = useTranslation('common');

  const roleAlreadyInName =
    currentUser != null &&
    currentUser.fullName.toLowerCase().includes(currentUser.role.toLowerCase());

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title={t('preferences.title')}
      subtitle={t('preferences.subtitle')}
      size="sm"
    >
      <div className="space-y-6">
        {/* Interface Language */}
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Globe className="w-3.5 h-3.5 text-brand" />
            <span>{t('preferences.languageSection')}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {t('preferences.languageDesc')}
          </p>
          <div
            role="group"
            aria-label={t('header.language')}
            className="grid grid-cols-2 gap-2"
          >
            {SUPPORTED_LANGUAGES.map((lang) => {
              const selected = activeLang === lang;
              const meta = LANG_META[lang];
              return (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setAppLanguage(lang)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${
                    selected
                      ? 'border-brand bg-brand/[0.08] text-ink font-semibold'
                      : 'border-hairline-strong bg-surface text-slate-700 hover:bg-[#f4f6f9] hover:text-ink'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-xs leading-tight">{t(meta.labelKey)}</span>
                    <span className="block font-mono text-[10px] text-slate-500 mt-0.5">
                      {meta.code}
                    </span>
                  </span>
                  {selected && <Check className="w-4 h-4 text-brand shrink-0" />}
                </button>
              );
            })}
          </div>
        </section>

        <div className="border-t border-hairline" />

        {/* Appearance (Light / Dark theme — primary control on mobile, mirrored in desktop header) */}
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            {theme === 'dark' ? (
              <Moon className="w-3.5 h-3.5 text-accent" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-brand" />
            )}
            <span>{t('preferences.themeSection')}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {t('preferences.themeDesc')}
          </p>
          <div
            role="group"
            aria-label={t('preferences.themeSection')}
            className="grid grid-cols-2 gap-2"
          >
            <button
              type="button"
              aria-pressed={theme === 'light'}
              onClick={() => onSetTheme('light')}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${
                theme === 'light'
                  ? 'border-brand bg-brand/[0.08] text-ink font-semibold'
                  : 'border-hairline-strong bg-surface text-slate-700 hover:bg-[#f4f6f9] hover:text-ink'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs">
                <Sun className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{t('preferences.themeLight')}</span>
              </span>
              {theme === 'light' && <Check className="w-4 h-4 text-brand shrink-0" />}
            </button>
            <button
              type="button"
              aria-pressed={theme === 'dark'}
              onClick={() => onSetTheme('dark')}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${
                theme === 'dark'
                  ? 'border-brand bg-brand/[0.08] text-ink font-semibold'
                  : 'border-hairline-strong bg-surface text-slate-700 hover:bg-[#f4f6f9] hover:text-ink'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs">
                <Moon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{t('preferences.themeDark')}</span>
              </span>
              {theme === 'dark' && <Check className="w-4 h-4 text-brand shrink-0" />}
            </button>
          </div>
        </section>

        {/* Desktop Sidebar Behavior (desktop only) */}
        <div className="hidden md:block border-t border-hairline" />

        <section className="hidden md:block space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <PanelLeft className="w-3.5 h-3.5 text-brand" />
            <span>{t('preferences.layoutSection')}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {t('preferences.sidebarDesc')}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={!sidebarPinned}
              onClick={() => onSetSidebarPinned(false)}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${
                !sidebarPinned
                  ? 'border-brand bg-brand/[0.08] text-ink font-semibold'
                  : 'border-hairline-strong bg-surface text-slate-700 hover:bg-[#f4f6f9] hover:text-ink'
              }`}
            >
              <span className="text-xs">{t('preferences.sidebarAuto')}</span>
              {!sidebarPinned && <Check className="w-4 h-4 text-brand shrink-0" />}
            </button>
            <button
              type="button"
              aria-pressed={sidebarPinned}
              onClick={() => onSetSidebarPinned(true)}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-md border text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${
                sidebarPinned
                  ? 'border-brand bg-brand/[0.08] text-ink font-semibold'
                  : 'border-hairline-strong bg-surface text-slate-700 hover:bg-[#f4f6f9] hover:text-ink'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs">
                <Pin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{t('preferences.sidebarPinned')}</span>
              </span>
              {sidebarPinned && <Check className="w-4 h-4 text-brand shrink-0" />}
            </button>
          </div>
        </section>

        <div className="border-t border-hairline" />

        {/* Account & Session */}
        <section className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <UserCircle2 className="w-3.5 h-3.5 text-brand" />
            <span>{t('preferences.sessionSection')}</span>
          </div>

          <div className="rounded-md border border-hairline bg-[#f8f9fb] p-3 space-y-2 text-xs">
            <div className="flex items-start justify-between gap-3">
              <span className="text-slate-500">{t('preferences.accountLabel')}</span>
              <span className="font-medium text-ink text-right break-all">
                {currentUser ? currentUser.fullName : t('preferences.unauthenticated')}
              </span>
            </div>
            {currentUser && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Email</span>
                  <span className="font-mono text-[11px] text-slate-700 truncate">
                    {currentUser.email}
                  </span>
                </div>
                {!roleAlreadyInName && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">{t('preferences.roleLabel')}</span>
                    <span className="text-xs font-medium text-ink capitalize">
                      {currentUser.role}
                    </span>
                  </div>
                )}
              </>
            )}
            <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-hairline">
              <span className="text-slate-500">{t('preferences.environmentLabel')}</span>
              <span className="font-mono text-[11px] font-semibold text-ink">{environment}</span>
            </div>
          </div>

          {currentUser?.authSource === 'session' && (
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => {
                onClose();
                onOpenChangePassword();
              }}
            >
              <KeyRound className="w-3.5 h-3.5 text-brand" />
              <span>{t('header.changePassword')}</span>
            </Button>
          )}
        </section>
      </div>
    </SlideOverDrawer>
  );
}
