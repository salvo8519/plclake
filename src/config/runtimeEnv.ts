/**
 * Single source of truth for runtime-environment decisions that affect security posture.
 *
 * Production always fails closed: insecure development conveniences (anonymous API access,
 * demo accounts, default passwords, per-container encryption keys) are refused even if an
 * environment variable asks for them.
 */

import { MIN_USER_PASSWORD_LENGTH } from './passwordPolicy.ts';
import { resolveSecurityPolicy } from './securityPolicy.ts';

/** Floor of the admin password length; AUTH_PASSWORD_MIN_LENGTH can raise it. */
export const MIN_ADMIN_PASSWORD_LENGTH = MIN_USER_PASSWORD_LENGTH;

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * API authentication is mandatory in production. Outside production it is enforced when
 * `API_ENFORCE_AUTH=true` or when the operator enabled strict gateway mode in the console.
 */
export function isApiAuthEnforced(strictGatewayMode: boolean): boolean {
  return isProductionRuntime() || strictGatewayMode || process.env.API_ENFORCE_AUTH === 'true';
}

/**
 * Collects configuration errors that must stop a production boot. Returns an empty list
 * outside production or when the configuration is safe.
 */
export function collectProductionConfigErrors(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const errors: string[] = [];

  // Used only to create the first administrator on an empty installation (checked there); once
  // set it must be strong, but it can be removed from the environment after the first boot.
  const adminPassword = env.AUTH_ADMIN_PASSWORD ?? '';
  const minLength = resolveSecurityPolicy(env).policy.passwordMinLength;
  if (adminPassword !== '' && adminPassword.length < minLength) {
    errors.push(`AUTH_ADMIN_PASSWORD must be at least ${minLength} characters in production.`);
  }
  if (!env.SECRETS_ENCRYPTION_KEY?.trim()) {
    errors.push(
      'SECRETS_ENCRYPTION_KEY must be set in production: an auto-generated per-container key makes encrypted API tokens and alert secrets unreadable after a restart or across replicas.'
    );
  }
  if (env.TRUST_PROXY_AUTH_HEADERS === 'true' && !hasValidProxyAuthSecret(env)) {
    errors.push(
      `TRUST_PROXY_AUTH_HEADERS=true requires TRUST_PROXY_AUTH_SECRET (at least ${MIN_PROXY_AUTH_SECRET_LENGTH} characters), injected by the authenticating proxy as the ${PROXY_AUTH_SECRET_HEADER} header.`
    );
  }
  return errors;
}

/**
 * `/metrics` exposes operational data (connections, throughput, fault windows): in production it
 * requires a credential unless `METRICS_AUTH_REQUIRED=false` is set explicitly; outside
 * production it stays open unless `METRICS_AUTH_REQUIRED=true`.
 */
export function isMetricsAuthRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.METRICS_AUTH_REQUIRED?.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return env.NODE_ENV === 'production';
}

/** Minimum length of the secret shared between PLCLake and the authenticating proxy. */
export const MIN_PROXY_AUTH_SECRET_LENGTH = 32;
/** Header the authenticating proxy must set to the shared secret on every forwarded request. */
export const PROXY_AUTH_SECRET_HEADER = 'x-plclake-proxy-secret';

export function hasValidProxyAuthSecret(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.TRUST_PROXY_AUTH_SECRET ?? '').length >= MIN_PROXY_AUTH_SECRET_LENGTH;
}

/**
 * Express `trust proxy` setting from `TRUST_PROXY` (hop count, `true`/`false`, or a
 * comma-separated list of trusted subnets such as `loopback,10.0.0.0/8`).
 * Defaults to `false` so `X-Forwarded-For` cannot be spoofed by direct clients.
 */
export function resolveTrustProxySetting(raw = process.env.TRUST_PROXY): boolean | number | string {
  const value = raw?.trim();
  if (!value || value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}
