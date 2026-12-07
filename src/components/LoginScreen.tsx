import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { APP_NAME, APP_VERSION_TAG } from '../config/appMeta';
import type { PublicSecurityPolicy } from '../config/securityPolicy';
import { setAppLanguage } from '../i18n';
import { normalizeLanguage, SUPPORTED_LANGUAGES } from '../i18n/types';
import type {
  RolePermissionPolicy,
  RolePermissionsResponse,
  SessionUserInfo,
  UserAccountPublic,
  UserRole,
} from '../types/pipeline';
import { apiFetch, getSessionApiKey, setSessionApiKey } from '../utils/apiAuth';
import { extractErrorMessage } from '../utils/formatters';
import { useIdleTimeout } from '../utils/idleTimeout';
import { ChangePasswordForm } from './ChangePasswordForm';

interface LoginScreenProps {
  authEnforced: boolean;
  policy: PublicSecurityPolicy;
  /** Why the user is back on this page (for example an idle sign-out), shown above the form. */
  info?: string | null;
  onAuthenticated: (payload: {
    user: SessionUserInfo;
    permissions: RolePermissionPolicy;
  }) => void;
  /** Present when returning to the console is allowed (Switch User or unauthenticated local dev). */
  onCancel?: () => void;
}

type LoginTheme = 'dark' | 'light';
const LOGIN_THEME_STORAGE_KEY = 'plclake.loginTheme';

const SIMULATED_ROLES: ReadonlyArray<{
  role: UserRole;
  email: string;
}> = [
  { role: 'admin', email: 'admin@plant.local' },
  { role: 'operator', email: 'operator@plant.local' },
  { role: 'viewer', email: 'controller@plant.local' },
];

function readStoredTheme(): LoginTheme {
  try {
    const saved = window.localStorage.getItem(LOGIN_THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access failures in restricted contexts
  }
  return 'dark';
}

// Minimal permissions if the server does not send them: nothing beyond the workbench.
const FALLBACK_PERMISSIONS: RolePermissionPolicy = {
  allowedViews: ['workbench'],
  canControlSimulation: false,
  canWriteConfig: false,
  canManageAlerts: false,
  canManageUsers: false,
};

export function LoginScreen({ authEnforced, policy, info, onAuthenticated, onCancel }: LoginScreenProps) {
  const { i18n, t } = useTranslation('common');
  const activeLang = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [theme, setTheme] = useState<LoginTheme>(readStoredTheme);
  // Suggest the default admin email only on a local, unauthenticated setup.
  const [email, setEmail] = useState(authEnforced ? '' : 'admin@plant.local');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [simulatingRole, setSimulatingRole] = useState<UserRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ user: SessionUserInfo; permissions: RolePermissionPolicy } | null>(null);
  const [idleNotice, setIdleNotice] = useState<string | null>(null);

  useEffect(() => {
    if (authEnforced) setEmail((prev) => (prev === 'admin@plant.local' ? '' : prev));
  }, [authEnforced]);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: LoginTheme = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem(LOGIN_THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const abandonPending = () => {
    void apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    setSessionApiKey(null);
    setPending(null);
  };

  // The temporary session of a mandatory password change follows the same idle rule.
  useIdleTimeout(policy.sessionIdleMinutes, pending !== null, () => {
    abandonPending();
    setIdleNotice(
      t('header.signedOutIdle', { count: policy.sessionIdleMinutes, minutes: policy.sessionIdleMinutes })
    );
  });

  const handleSimulateRole = async (target: (typeof SIMULATED_ROLES)[number]) => {
    // Strictly disabled whenever the server enforces authentication.
    if (authEnforced) return;
    setSimulatingRole(target.role);
    setError(null);
    setIdleNotice(null);
    try {
      const previousToken = getSessionApiKey();
      setSessionApiKey(null);
      if (previousToken) {
        void fetch('/api/v1/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${previousToken}` },
        }).catch(() => undefined);
      }
      let rolePermissions = FALLBACK_PERMISSIONS;
      const resp = await apiFetch('/api/v1/roles/permissions');
      if (resp.ok) {
        const data = (await resp.json()) as Partial<RolePermissionsResponse>;
        const matrixPolicy = data.matrix?.[target.role];
        if (matrixPolicy) {
          rolePermissions = matrixPolicy;
        }
      }
      onAuthenticated({
        user: {
          id: `preview-${target.role}`,
          email: target.email,
          fullName: t(`auth.roles.${target.role}`),
          role: target.role,
          authSource: 'local-preview',
        },
        permissions: rolePermissions,
      });
    } catch (err) {
      setError(extractErrorMessage(err, t('auth.errors.unableToAuth')));
    } finally {
      setSimulatingRole(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);
    setIdleNotice(null);
    // Session of the user signed in before (Switch User): ended on the server once the new
    // sign-in succeeds, so it does not stay valid until it expires.
    const previousToken = getSessionApiKey();
    try {
      const resp = await apiFetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        token?: string;
        user?: UserAccountPublic;
        permissions?: RolePermissionPolicy;
        error?: string;
      };
      if (!resp.ok || !payload.token || !payload.user) {
        throw new Error(
          payload.error || t('auth.errors.authFailed', { status: resp.status })
        );
      }

      setSessionApiKey(payload.token);
      if (previousToken && previousToken !== payload.token) {
        void fetch('/api/v1/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${previousToken}` },
        }).catch(() => undefined);
      }
      const authenticated = {
        user: {
          id: payload.user.id,
          email: payload.user.email,
          fullName: payload.user.fullName,
          role: payload.user.role,
          authSource: 'session' as const,
        },
        permissions: payload.permissions ?? FALLBACK_PERMISSIONS,
      };
      if (payload.user.mustChangePassword) {
        // The server refuses everything else until the password set by someone else is replaced.
        setPassword('');
        setPending(authenticated);
        return;
      }
      onAuthenticated(authenticated);
    } catch (err) {
      setError(extractErrorMessage(err, t('auth.errors.unableToAuth')));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isDark = theme === 'dark';

  const inputClass =
    'w-full h-11 px-3.5 text-[13.5px] font-mono rounded-xl border transition-colors duration-150 ' +
    'bg-[#f8fafc] border-[#cbd5e1] text-ink placeholder:text-slate-400 ' +
    'focus:outline-none focus:bg-white focus:border-brand focus:ring-2 focus:ring-brand/15 ' +
    'dark:bg-[#0B1622] dark:border-[#243A52] dark:text-slate-100 dark:placeholder:text-slate-500 ' +
    'dark:focus:bg-[#09131D] dark:focus:border-[#C88A1E] dark:focus:ring-[#C88A1E]/25';

  return (
    <div
      className={`${isDark ? 'dark login-bg-dark' : 'login-bg-light'} min-h-screen flex flex-col transition-colors duration-200`}
    >
      {/* Single top-right Dark / Light theme switch (non-overlapping on mobile & desktop) */}
      <div className="w-full flex justify-end px-4 pt-4 sm:px-6 sm:pt-5 shrink-0">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? t('auth.switchToLight') : t('auth.switchToDark')}
          title={isDark ? t('auth.switchToLight') : t('auth.switchToDark')}
          className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 bg-white/90 text-slate-700 border border-slate-200/90 shadow-sm hover:bg-white hover:text-ink dark:bg-[#101F30]/90 dark:text-slate-200 dark:border-[#22364C] dark:hover:bg-[#16293E] dark:hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:focus-visible:outline-[#C88A1E]"
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-[#E0A944] shrink-0" />
          ) : (
            <Moon className="w-4 h-4 text-brand shrink-0" />
          )}
          <span>{isDark ? t('auth.themeLight') : t('auth.themeDark')}</span>
        </button>
      </div>

      <main className="flex-1 w-full max-w-[420px] mx-auto flex flex-col items-center justify-center px-4 pt-2 pb-8">
        {/* Centered official PLCLake mark + wordmark */}
        <div className="flex flex-col items-center text-center mb-6 select-none">
          <div className="p-0.5 rounded-[18px] shadow-md dark:shadow-[0_10px_30px_rgba(0,0,0,0.45)] ring-1 ring-slate-900/10 dark:ring-[#273E56]">
            <svg
              viewBox="0 0 64 64"
              className="w-12 h-12 block"
              role="img"
              aria-label={APP_NAME}
            >
              <rect
                x="2"
                y="2"
                width="60"
                height="60"
                rx="14"
                fill={isDark ? '#122334' : '#0B1622'}
              />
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
          </div>
          <span className="mt-3.5 font-display text-[22px] font-semibold tracking-tight text-ink dark:text-slate-50">
            {APP_NAME}
          </span>
        </div>

        {/* Material 3 elevated sign-in card */}
        <section className="w-full rounded-2xl bg-white dark:bg-[#0F1E2E] border border-slate-200/90 dark:border-[#1E3348] shadow-[0_18px_48px_-14px_rgba(11,22,34,0.14)] dark:shadow-[0_24px_60px_-14px_rgba(0,0,0,0.6)] p-7 sm:p-8">
          <div className="mb-6">
            <h1 className="text-[19px] font-semibold tracking-tight text-ink dark:text-slate-50">
              {pending ? t('password.mandatoryTitle') : t('auth.operatorSignIn')}
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">
              {t('auth.operatorSignInDesc')}
            </p>
          </div>

          {pending ? (
            <ChangePasswordForm
              minLength={policy.passwordMinLength}
              mandatory
              onChanged={() => onAuthenticated(pending)}
              onCancel={abandonPending}
            />
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {(idleNotice ?? info) && (
                <div
                  role="status"
                  className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/45 border border-amber-200/90 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
                >
                  {idleNotice ?? info}
                </div>
              )}

              {policy.loginNotice && (
                <div
                  data-testid="login-notice"
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#132539] border border-slate-200 dark:border-[#243A52] text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed"
                >
                  {policy.loginNotice}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-xs text-red-900 dark:text-red-200 leading-relaxed"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="erp-login-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {t('auth.workEmail')}
                </label>
                <input
                  id="erp-login-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@plant.local"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="erp-login-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <input
                    id="erp-login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    title={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="pt-2 space-y-2.5">
                <button
                  type="submit"
                  disabled={isSubmitting || simulatingRole !== null}
                  className="w-full h-11 rounded-xl text-[13.5px] font-semibold tracking-tight cursor-pointer transition-colors duration-150 disabled:opacity-55 disabled:cursor-not-allowed bg-brand text-white hover:bg-brand-hover dark:bg-[#C88A1E] dark:text-[#0B1622] dark:hover:bg-[#D69B32] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:focus-visible:outline-[#C88A1E]"
                >
                  {isSubmitting ? t('auth.verifying') : t('auth.signInButton')}
                </button>

                {onCancel && (
                  <button
                    type="button"
                    onClick={onCancel}
                    disabled={isSubmitting || simulatingRole !== null}
                    className="w-full h-10 rounded-xl text-[13px] font-medium cursor-pointer transition-colors duration-150 disabled:opacity-50 text-slate-600 hover:text-ink hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-[#16293E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand dark:focus-visible:outline-[#C88A1E]"
                  >
                    {t('actions.cancel')}
                  </button>
                )}
              </div>

              {!authEnforced && (
                <div className="pt-4 mt-1 border-t border-slate-200/80 dark:border-[#1E3348]">
                  <div
                    role="group"
                    aria-label={t('auth.simulateRoleAria')}
                    className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1622] border border-slate-200/80 dark:border-[#1E3348]"
                  >
                    {SIMULATED_ROLES.map((item) => {
                      const isLoading = simulatingRole === item.role;
                      return (
                        <button
                          key={item.role}
                          type="button"
                          data-testid={`simulate-role-${item.role}`}
                          disabled={isSubmitting || simulatingRole !== null}
                          onClick={() => void handleSimulateRole(item)}
                          className="h-9 px-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 disabled:opacity-55 disabled:cursor-not-allowed text-slate-700 hover:bg-white hover:text-ink hover:shadow-xs dark:text-slate-300 dark:hover:bg-[#16293E] dark:hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand dark:focus-visible:outline-[#C88A1E]"
                        >
                          {isLoading ? '...' : t(`auth.roleTabs.${item.role}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </form>
          )}
        </section>

        {/* Quiet unboxed version & language metadata */}
        <div className="mt-6 flex items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400">
          <span>
            {APP_NAME} {APP_VERSION_TAG}
          </span>
          <span aria-hidden="true" className="opacity-45">
            ·
          </span>
          <div role="group" aria-label={t('header.language')} className="inline-flex items-center gap-1.5">
            {SUPPORTED_LANGUAGES.map((lang, idx) => {
              const isSelected = activeLang === lang;
              return (
                <span key={lang} className="inline-flex items-center gap-1.5">
                  {idx > 0 && (
                    <span aria-hidden="true" className="opacity-35">
                      /
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setAppLanguage(lang)}
                    aria-pressed={isSelected}
                    className={`uppercase tracking-wider cursor-pointer transition-colors ${
                      isSelected
                        ? 'text-ink dark:text-slate-100 font-semibold'
                        : 'text-slate-500 hover:text-ink dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {lang}
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
