export type AppTheme = 'light' | 'dark';

export const APP_THEME_STORAGE_KEY = 'plclake.theme';
const LEGACY_LOGIN_THEME_STORAGE_KEY = 'plclake.loginTheme';

export function readStoredTheme(): AppTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(APP_THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;

    const legacy = window.localStorage.getItem(LEGACY_LOGIN_THEME_STORAGE_KEY);
    if (legacy === 'dark' || legacy === 'light') {
      window.localStorage.setItem(APP_THEME_STORAGE_KEY, legacy);
      return legacy;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return 'light';
}

export function writeStoredTheme(theme: AppTheme): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APP_THEME_STORAGE_KEY, theme);
    window.localStorage.removeItem(LEGACY_LOGIN_THEME_STORAGE_KEY);
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}
