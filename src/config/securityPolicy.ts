import { type OptionalFeature, resolveDisabledFeatures } from './features.ts';
import { MIN_USER_PASSWORD_LENGTH } from './passwordPolicy.ts';

/**
 * Login, session and password rules that each plant can tune to its own security policy. Read
 * once at startup from the environment; a value out of range stops the server (fail closed)
 * instead of being silently replaced by a default.
 */
export interface SecurityPolicy {
  /** Absolute lifetime of a console session, in hours. */
  sessionTtlHours: number;
  /** Minutes without keyboard or pointer activity before the console signs out (0 = never). */
  sessionIdleMinutes: number;
  /** Minimum length of user passwords; never below MIN_USER_PASSWORD_LENGTH. */
  passwordMinLength: number;
  /** Failed logins against one account before each further attempt must wait. */
  loginFreeAttempts: number;
  /** Longest wait imposed between login attempts on one account, in seconds. */
  loginMaxDelaySec: number;
  /** Days an audit entry is kept in PostgreSQL (0 = forever). */
  auditRetentionDays: number;
  /** Text shown on the sign-in page (system use notification); empty = none. */
  loginNotice: string;
  /** Optional functions switched off with PLCLAKE_DISABLED_FEATURES (least functionality). */
  disabledFeatures: readonly OptionalFeature[];
}

/** The part of the policy the sign-in page needs before anyone is authenticated. */
export interface PublicSecurityPolicy {
  loginNotice: string;
  sessionIdleMinutes: number;
  passwordMinLength: number;
  disabledFeatures: readonly OptionalFeature[];
}

interface IntegerSetting {
  env: string;
  key: Exclude<keyof SecurityPolicy, 'loginNotice' | 'disabledFeatures'>;
  defaultValue: number;
  min: number;
  max: number;
}

const INTEGER_SETTINGS: readonly IntegerSetting[] = [
  { env: 'AUTH_SESSION_TTL_HOURS', key: 'sessionTtlHours', defaultValue: 12, min: 1, max: 168 },
  { env: 'AUTH_SESSION_IDLE_MINUTES', key: 'sessionIdleMinutes', defaultValue: 30, min: 0, max: 1440 },
  {
    env: 'AUTH_PASSWORD_MIN_LENGTH',
    key: 'passwordMinLength',
    defaultValue: MIN_USER_PASSWORD_LENGTH,
    min: MIN_USER_PASSWORD_LENGTH,
    max: 128,
  },
  { env: 'AUTH_LOGIN_FREE_ATTEMPTS', key: 'loginFreeAttempts', defaultValue: 5, min: 1, max: 50 },
  { env: 'AUTH_LOGIN_MAX_DELAY_SEC', key: 'loginMaxDelaySec', defaultValue: 900, min: 1, max: 86_400 },
  { env: 'AUDIT_RETENTION_DAYS', key: 'auditRetentionDays', defaultValue: 0, min: 0, max: 3650 },
];

export const MAX_LOGIN_NOTICE_LENGTH = 2000;

export const DEFAULT_SECURITY_POLICY: SecurityPolicy = Object.freeze({
  ...(Object.fromEntries(INTEGER_SETTINGS.map((s) => [s.key, s.defaultValue])) as Omit<
    SecurityPolicy,
    'loginNotice' | 'disabledFeatures'
  >),
  loginNotice: '',
  disabledFeatures: [],
});

/** Reads the policy from the environment and lists every invalid value. */
export function resolveSecurityPolicy(env: NodeJS.ProcessEnv = process.env): {
  policy: SecurityPolicy;
  errors: string[];
} {
  const errors: string[] = [];
  const policy: SecurityPolicy = { ...DEFAULT_SECURITY_POLICY };
  for (const setting of INTEGER_SETTINGS) {
    const raw = env[setting.env]?.trim();
    if (!raw) continue;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < setting.min || value > setting.max) {
      errors.push(`${setting.env} must be a whole number between ${setting.min} and ${setting.max} (got '${raw}').`);
      continue;
    }
    policy[setting.key] = value;
  }
  // Literal "\n" in an environment file becomes a line break, so a notice can have paragraphs.
  const notice = (env.AUTH_LOGIN_NOTICE ?? '').replace(/\\n/g, '\n').trim();
  if (notice.length > MAX_LOGIN_NOTICE_LENGTH) {
    errors.push(`AUTH_LOGIN_NOTICE must be at most ${MAX_LOGIN_NOTICE_LENGTH} characters (got ${notice.length}).`);
  } else {
    policy.loginNotice = notice;
  }
  const features = resolveDisabledFeatures(env.PLCLAKE_DISABLED_FEATURES);
  errors.push(...features.errors);
  policy.disabledFeatures = features.disabled;
  return { policy, errors };
}

export function toPublicSecurityPolicy(policy: SecurityPolicy): PublicSecurityPolicy {
  return {
    loginNotice: policy.loginNotice,
    sessionIdleMinutes: policy.sessionIdleMinutes,
    passwordMinLength: policy.passwordMinLength,
    disabledFeatures: [...policy.disabledFeatures],
  };
}
