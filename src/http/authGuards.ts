import type express from 'express';
import type { Request, Response } from 'express';
import { roleToApiScope, type AuthAuditManager } from '../authAudit.ts';
import type { OptionalFeature } from '../config/features.ts';
import type { RoleCapabilityKey } from '../config/rolePolicy.ts';
import type { AppViewId, UserRole } from '../types/pipeline.ts';
import type { ConnectionManager } from '../connectionManager.ts';
import { logger } from '../logger.ts';
import { extractRequestCredential, type ApiAuthScope } from '../security.ts';
import { withName } from '../utils/asyncRouter.ts';
import { getRequestContext } from './requestInput.ts';

/** Drops the `admin` scope from a personal token whose owner no longer holds an admin-level role. */
export function capScopesToRole<S extends string>(scopes: readonly S[], role: UserRole): S[] {
  return roleToApiScope(role) === 'admin' ? [...scopes] : scopes.filter((s) => s !== 'admin');
}

/** Boolean capabilities of the role permission matrix that guard API operations. */
export type RoleCapability = RoleCapabilityKey;

/** What an operation requires beyond the API scope. */
export interface ScopeRequirement {
  /** Capability the caller's role must hold (people only; machine keys follow their scope). */
  capability?: RoleCapability;
  /**
   * Console view the caller's role must have in the matrix (`allowedViews`), for data that the
   * matrix shows only to some roles. Machine keys are not tied to a role: only the admin machine
   * key passes, the read (BI) and edge keys are refused.
   */
  view?: AppViewId;
  /** Refuse anonymous callers even when API authentication is not enforced (development). */
  credentialRequired?: boolean;
}

function describeRequirement(scopes: readonly ApiAuthScope[], requirement: ScopeRequirement): string {
  const parts = [
    scopes.join('|'),
    ...(requirement.capability ? [requirement.capability] : []),
    ...(requirement.view ? [`view:${requirement.view}`] : []),
    ...(requirement.credentialRequired ? ['credential'] : []),
  ];
  return `requireScope(${parts.join(', ')})`;
}

export interface AuthGuardDependencies {
  authAuditManager: AuthAuditManager;
  connectionManager: ConnectionManager;
}

/**
 * Authentication and authorization guards shared by every router:
 * - `resolveActor`: who is calling (session, OIDC proxy, managed API token, scoped key, anonymous);
 * - `requireScope`: middleware enforcing an API scope (`read`, `edge`, `admin`, or any of several)
 *   and, for callers that act as a person (session, OIDC proxy, personal API token), the
 *   capability and the console view that the role permission matrix must grant. The `admin`
 *   scope satisfies every scope. Machine keys (`adm_live_`, `gw_live_`, `bi_live_`) are not tied
 *   to a role: they are governed by their scope, and only the admin key reaches view-restricted
 *   data.
 */
/**
 * A password set by someone else (administrator, reset command, first start) gives access to
 * nothing but its own replacement: sessions, personal API keys and sandbox keys of that account
 * are refused with this answer until POST /auth/password succeeds.
 */
export function sendPasswordChangeRequired(res: Response, tier: string, requestId: string): void {
  res.status(403).json({
    error: 'Change your password before using the platform.',
    code: 'password_change_required',
    tier,
    requestId,
  });
}

export function createAuthGuards({ authAuditManager, connectionManager }: AuthGuardDependencies) {
  const resolveActor = (req: Request): {
    actor: string;
    actorRole: string;
    sessionUser: ReturnType<AuthAuditManager['resolveSessionToken']>;
    tokenId?: string;
  } => {
    const credential = extractRequestCredential(req);
    const sessionUser =
      authAuditManager.resolveSessionToken(credential) ??
      authAuditManager.resolveOidcProxyHeaders(req.headers);
    if (sessionUser) {
      return { actor: sessionUser.email, actorRole: sessionUser.role, sessionUser };
    }
    if (credential.startsWith('pat_live_')) {
      const tokRes = authAuditManager.resolveApiToken(credential, undefined, { recordUse: false });
      if (tokRes.authorized && tokRes.record) {
        return {
          actor: `token:${tokRes.record.name} (${tokRes.record.ownerEmail})`,
          actorRole: tokRes.ownerUser?.role ?? tokRes.record.ownerRole,
          sessionUser: tokRes.ownerUser ?? null,
          tokenId: tokRes.record.id,
        };
      }
    }
    const apiScope = connectionManager.resolveCredentialScope(credential);
    if (apiScope) {
      return { actor: `api-key:${apiScope}`, actorRole: apiScope, sessionUser: null };
    }
    return { actor: 'console-anonymous', actorRole: 'anonymous', sessionUser: null };
  };

  /** Returns the error message when `role` misses a matrix requirement, null when it passes. */
  const roleRequirementError = (role: UserRole, requirement: ScopeRequirement): string | null => {
    const policy = authAuditManager.getPermissionsForRole(role);
    if (requirement.capability && !policy[requirement.capability]) {
      return `Role '${role}' lacks the '${requirement.capability}' permission required by this operation.`;
    }
    if (requirement.view && !policy.allowedViews.includes(requirement.view)) {
      return `Role '${role}' lacks the '${requirement.view}' view required by this operation.`;
    }
    return null;
  };

  /**
   * @param scope accepted API scope, or list of accepted scopes (any one is enough)
   * @param requirement capability name (shorthand) or full requirement
   */
  const requireScope = (
    scope: ApiAuthScope | readonly ApiAuthScope[],
    requirement: RoleCapability | ScopeRequirement = {}
  ) => {
    const accepted: readonly ApiAuthScope[] = typeof scope === 'string' ? [scope] : scope;
    const required: ScopeRequirement = typeof requirement === 'string' ? { capability: requirement } : requirement;
    const scopeLabel = accepted.map((s) => `'${s}'`).join(' or ');
    const satisfies = (granted: readonly string[]) =>
      granted.includes('admin') || accepted.some((s) => granted.includes(s));

    return withName(async (req: Request, res: Response, next: express.NextFunction) => {
      const { requestId, tier } = getRequestContext(req, res);
      const credential = extractRequestCredential(req);
      const deny = (status: 401 | 403, error: string) => {
        res.status(status).json({ error, tier, requestId });
      };

      // 1. Human session token (sess_...) or trusted OIDC proxy headers
      const sessionUser =
        (credential.startsWith('sess_') && authAuditManager.isSharedSessionStoreActive()
          ? await authAuditManager.resolveSessionTokenAsync(credential)
          : authAuditManager.resolveSessionToken(credential)) ??
        authAuditManager.resolveOidcProxyHeaders(req.headers);
      if (sessionUser) {
        if (sessionUser.mustChangePassword) {
          sendPasswordChangeRequired(res, tier, requestId);
          return;
        }
        const granted = roleToApiScope(sessionUser.role);
        if (!satisfies([granted])) {
          deny(403, `Role '${sessionUser.role}' lacks required ${scopeLabel} scope.`);
          return;
        }
        const roleError = roleRequirementError(sessionUser.role, required);
        if (roleError) {
          deny(403, roleError);
          return;
        }
        res.setHeader('X-Auth-Scope', granted);
        res.setHeader('X-Auth-User', sessionUser.email);
        next();
        return;
      }

      // 2. Managed Encrypted-at-Rest API Keys (pat_live_... via X-API-Key or Authorization: Bearer)
      if (credential.startsWith('pat_live_')) {
        const clientIp = req.ip || req.socket.remoteAddress || undefined;
        const resolved = authAuditManager.resolveApiToken(credential, clientIp);
        if (!resolved.authorized || !resolved.record || !resolved.scopes) {
          const reason = resolved.deniedReason ?? 'invalid';
          logger.warn('security', `API token rejected (${reason})`, {
            event: 'token.auth_denied',
            reason,
            requiredScope: accepted.join('|'),
            tokenId: resolved.record?.id ?? null,
            tokenPrefix: resolved.record?.tokenPrefix ?? null,
            path: req.originalUrl,
            requestId,
          });
          deny(
            401,
            reason === 'revoked'
              ? 'API key has been revoked.'
              : reason === 'expired'
              ? 'API key has expired.'
              : reason === 'owner_disabled'
              ? 'API key owner account is disabled.'
              : 'Invalid API key.'
          );
          return;
        }

        // After a password reset by someone else, the keys that existed before it stop working
        // until the owner has chosen a new password (containment of a compromised account); a key
        // an administrator issues afterwards, for example for an integration, works.
        const suspendedBefore = resolved.ownerUser?.keysSuspendedBefore;
        if (suspendedBefore && Date.parse(resolved.record.createdAt) <= Date.parse(suspendedBefore)) {
          sendPasswordChangeRequired(res, tier, requestId);
          return;
        }

        // A personal token never carries more than its owner holds *now*: a demoted owner's
        // tokens lose the admin scope and the capabilities of the old role immediately.
        const ownerRole = resolved.ownerUser?.role ?? resolved.record.ownerRole;
        const grantedScopes = capScopesToRole(resolved.scopes, ownerRole);
        if (!satisfies(grantedScopes)) {
          logger.warn('security', `API token insufficient scope (${accepted.join('|')} required)`, {
            event: 'token.scope_denied',
            requiredScope: accepted.join('|'),
            grantedScopes,
            tokenId: resolved.record.id,
            tokenPrefix: resolved.record.tokenPrefix,
            ownerEmail: resolved.record.ownerEmail,
            path: req.originalUrl,
            requestId,
          });
          deny(
            403,
            `API key '${resolved.record.name}' lacks required ${scopeLabel} scope (granted: ${grantedScopes.join(', ') || 'none'}).`
          );
          return;
        }

        const roleError = roleRequirementError(ownerRole, required);
        if (roleError) {
          deny(403, roleError);
          return;
        }

        const effectiveScope: ApiAuthScope = grantedScopes.includes('admin')
          ? 'admin'
          : (accepted.find((s) => grantedScopes.includes(s)) as ApiAuthScope);
        res.setHeader('X-Auth-Scope', effectiveScope);
        res.setHeader('X-Auth-User', resolved.record.ownerEmail);
        res.setHeader('X-Auth-Token-Id', resolved.record.id);
        next();
        return;
      }

      // 3. Gateway Machine-to-Machine API Keys (adm_live_, bi_live_, gw_live_) and env tokens
      const matched = connectionManager.resolveCredentialScope(credential);
      const checkedScope = matched && accepted.includes(matched) ? matched : accepted[0];
      const auth = connectionManager.authorizeRequest(checkedScope, credential);
      if (!auth.authorized) {
        deny(auth.grantedScope !== 'anonymous' ? 403 : 401, auth.reason ?? 'Unauthorized API credential');
        return;
      }
      if (auth.grantedScope === 'anonymous' && required.credentialRequired) {
        deny(401, `Missing credential (Authorization: Bearer <token> or X-API-Key) for ${scopeLabel} scope.`);
        return;
      }
      if (required.view && auth.grantedScope !== 'admin' && auth.grantedScope !== 'anonymous') {
        // The read (BI) and edge keys are integration credentials, often stored in third-party
        // tools: they never reach data that the role matrix restricts to some people.
        deny(
          403,
          `A '${auth.grantedScope}' machine key cannot access this operation: it requires a personal credential whose role has the '${required.view}' view, or the admin key.`
        );
        return;
      }
      res.setHeader('X-Auth-Scope', auth.grantedScope);
      next();
    }, describeRequirement(accepted, required));
  };

  /**
   * Refuses a function the plant switched off with PLCLAKE_DISABLED_FEATURES, before any other
   * check, so a disabled function answers the same to every caller.
   */
  const requireFeature = (feature: OptionalFeature) =>
    withName((req: Request, res: Response, next: express.NextFunction) => {
      if (!authAuditManager.getSecurityPolicy().disabledFeatures.includes(feature)) {
        next();
        return;
      }
      const { requestId, tier } = getRequestContext(req, res);
      res.status(403).json({
        error: `The '${feature}' function is disabled on this installation (PLCLAKE_DISABLED_FEATURES).`,
        code: 'feature_disabled',
        tier,
        requestId,
      });
    }, `feature(${feature})`);

  return { resolveActor, requireScope, requireFeature };
}

export type AuthGuards = ReturnType<typeof createAuthGuards>;
