import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseStore } from './db.ts';
import { createSessionStore, type SessionStore } from './stores/sharedStores.ts';
import {
  decryptSecret,
  encryptSecret,
  resolveSecretsMasterKey,
  sha256Hex,
  timingSafeHashMatch,
  timingSafeStringEqual,
  type ApiAuthScope,
} from './security.ts';
import {
  hasValidProxyAuthSecret,
  isProductionRuntime,
  PROXY_AUTH_SECRET_HEADER,
} from './config/runtimeEnv.ts';
import { DEFAULT_SECURITY_POLICY, type SecurityPolicy } from './config/securityPolicy.ts';
import {
  ADMIN_FULL_POLICY,
  ALL_APP_VIEWS,
  DEFAULT_ROLE_PERMISSIONS,
  findForbiddenGrants,
  findForbiddenViews,
} from './config/rolePolicy.ts';
import { logger } from './logger.ts';
import { metricsRegistry } from './observability.ts';
import { LoginThrottle } from './loginThrottle.ts';
import { atomicWriteJson } from './utils/persistence.ts';
import {
  buildTokenLifecycleEvent,
  registerAuditLogTokenSubscriber,
  SecretManagementEventBus,
  type TokenLifecycleListener,
} from './secretManagementEvents.ts';
import type {
  ApiTokenPublic,
  ApiTokenScope,
  ApiTokenStatus,
  AppViewId,
  AuditLogEntry,
  RolePermissionPolicy,
  RolePermissionsMatrix,
  RolePermissionsResponse,
  SessionUserInfo,
  UserAccountPublic,
  UserRole,
} from './types/pipeline.ts';

export { ADMIN_FULL_POLICY, ALL_APP_VIEWS, DEFAULT_ROLE_PERMISSIONS };

const VALID_VIEW_SET = new Set<string>(ALL_APP_VIEWS);

function clonePolicy(p: RolePermissionPolicy): RolePermissionPolicy {
  return {
    allowedViews: [...p.allowedViews],
    canControlSimulation: Boolean(p.canControlSimulation),
    canWriteConfig: Boolean(p.canWriteConfig),
    canManageAlerts: Boolean(p.canManageAlerts),
    canManageUsers: Boolean(p.canManageUsers),
  };
}

function sanitizeRolePolicy(
  input: Partial<RolePermissionPolicy> | undefined,
  fallback: RolePermissionPolicy
): RolePermissionPolicy {
  if (!input || typeof input !== 'object') {
    return clonePolicy(fallback);
  }
  const rawViews = Array.isArray(input.allowedViews)
    ? input.allowedViews.filter((v): v is AppViewId => typeof v === 'string' && VALID_VIEW_SET.has(v))
    : fallback.allowedViews;
  const dedupedViews = Array.from(new Set(rawViews));
  return {
    allowedViews: dedupedViews.length > 0 ? dedupedViews : ['workbench'],
    canControlSimulation:
      typeof input.canControlSimulation === 'boolean'
        ? input.canControlSimulation
        : fallback.canControlSimulation,
    canWriteConfig:
      typeof input.canWriteConfig === 'boolean' ? input.canWriteConfig : fallback.canWriteConfig,
    canManageAlerts:
      typeof input.canManageAlerts === 'boolean'
        ? input.canManageAlerts
        : fallback.canManageAlerts,
    canManageUsers:
      typeof input.canManageUsers === 'boolean' ? input.canManageUsers : fallback.canManageUsers,
  };
}

/** A submitted role matrix that breaks a matrix rule (reported to the caller as HTTP 400). */
export class RolePermissionsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RolePermissionsValidationError';
  }
}

/**
 * Rejects a matrix patch that grants an admin-only capability (canManageUsers) to operator or
 * viewer. The server would deny those routes to a non-admin anyway; refusing the grant keeps the
 * matrix truthful instead of showing a permission that has no effect.
 */
function assertNoForbiddenGrants(patch: Partial<Record<UserRole, Partial<RolePermissionPolicy>>>): void {
  for (const role of ['operator', 'viewer'] as const) {
    const policy = patch[role];
    if (!policy || typeof policy !== 'object') continue;
    const forbiddenViews = findForbiddenViews(role, policy);
    if (forbiddenViews.length > 0) {
      throw new RolePermissionsValidationError(
        `Views ${forbiddenViews.join(', ')} are reserved to the admin role (requested for '${role}'): ` +
          'their operations require user-management rights.'
      );
    }
    const forbidden = findForbiddenGrants(role, policy);
    if (forbidden.length > 0) {
      throw new RolePermissionsValidationError(
        `${forbidden.join(', ')} can only be granted to the admin role (requested for '${role}'): ` +
          'user management includes issuing API keys and editing this matrix. ' +
          'Assign the admin role to accounts that must manage users.'
      );
    }
  }
}

/** Drops admin-only grants from a stored non-admin policy, logging each one it removes. */
function dropForbiddenGrants(role: 'operator' | 'viewer', policy: RolePermissionPolicy): RolePermissionPolicy {
  const forbidden = findForbiddenGrants(role, policy);
  const forbiddenViews = findForbiddenViews(role, policy);
  if (forbidden.length === 0 && forbiddenViews.length === 0) return policy;
  const removed = [...forbidden, ...forbiddenViews.map((view) => `view:${view}`)];
  logger.warn('security', `Stored role matrix granted ${removed.join(', ')} to '${role}': grant removed`, {
    event: 'auth.role_matrix_sanitized',
    role,
    removed,
  });
  const sanitized = clonePolicy(policy);
  for (const key of forbidden) sanitized[key] = false;
  sanitized.allowedViews = sanitized.allowedViews.filter((view) => !forbiddenViews.includes(view));
  return sanitized;
}

interface StoredUserAccount extends UserAccountPublic {
  passwordHash: string;
  passwordSalt: string;
  /** When someone else last set this account's password (absent: never reset by others). */
  passwordResetAt?: string;
}

interface ActiveSession {
  tokenHash: string;
  userId: string;
  expiresAtMs: number;
  /** Last request made with the session: it expires after the idle timeout without use. */
  lastSeenMs: number;
}

const MAX_LOCAL_AUDIT_ENTRIES = 2000;
interface CreateUserInput {
  email: string;
  fullName: string;
  role: UserRole;
  password: string;
}

type UserPatch = { role?: UserRole; active?: boolean; password?: string; fullName?: string };

/** State key of the user accounts (control_plane_state, and the users.json file copy). */
const USERS_STATE_KEY = 'auth_users';
/** How often the server checks whether another writer changed the user accounts. */
export const USER_STORE_WATCH_MS = 10_000;

/**
 * The user accounts were changed outside this process (admin-reset-password, another replica)
 * after it read them: the change was not saved. Retrying works, on the reloaded accounts.
 */
export class UserStoreConflictError extends Error {
  constructor() {
    super('The user accounts were changed outside this server in the meantime: the change was not saved. Retry it.');
    this.name = 'UserStoreConflictError';
  }
}
export { MIN_USER_PASSWORD_LENGTH } from './config/passwordPolicy.ts';

/** Built-in accounts. Passwords are never hard-coded: they come from the environment. */
const BUILT_IN_ACCOUNTS = {
  admin: { id: 'usr-admin', fullName: 'Plant Administrator', passwordEnv: 'AUTH_ADMIN_PASSWORD' },
  operator: {
    id: 'usr-operator',
    email: 'operator@plant.local',
    fullName: 'Shift Line Operator',
    passwordEnv: 'AUTH_DEMO_OPERATOR_PASSWORD',
  },
  viewer: {
    id: 'usr-viewer',
    email: 'controller@plant.local',
    fullName: 'BI & Controllo Gestione',
    passwordEnv: 'AUTH_DEMO_VIEWER_PASSWORD',
  },
} as const;

/**
 * Async scrypt so password hashing (deliberately CPU-expensive) runs on the libuv thread
 * pool instead of blocking the event loop for every login.
 */
function hashPasswordScrypt(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived.toString('hex'));
    });
  });
}

// Constant-cost decoy used when the email is unknown, so response time does not reveal
// which accounts exist.
const DECOY_PASSWORD_SALT = crypto.randomBytes(16).toString('hex');

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function toPublicUser(u: StoredUserAccount): UserAccountPublic {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    active: u.active,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
    mustChangePassword: u.mustChangePassword === true,
  };
}

function secretsMatch(presented: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(presented).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function roleToApiScope(role: UserRole): ApiAuthScope {
  if (role === 'admin') return 'admin';
  if (role === 'operator') return 'admin';
  return 'read';
}

interface StoredApiToken {
  id: string;
  name: string;
  description: string;
  tokenPrefix: string;
  /** AES-256-GCM encrypted SHA-256 digest (`enc:v1:...`) — plaintext token is never stored. */
  tokenHashEncrypted: string;
  scopes: ApiTokenScope[];
  ownerUserId: string;
  ownerEmail: string;
  ownerRole: UserRole;
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
  ttlHours: number | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  usageCount: number;
  revokedAt: string | null;
  revokedBy: string | null;
  revokedReason: string | null;
  isSandbox: boolean;
}

interface RuntimeApiToken extends StoredApiToken {
  /** Decrypted SHA-256 digest kept strictly in memory for constant-time verification. */
  tokenHashRuntime: string;
}

export interface ResolvedApiTokenResult {
  authorized: boolean;
  deniedReason?: 'invalid' | 'revoked' | 'expired' | 'owner_disabled';
  record?: ApiTokenPublic;
  scopes?: ApiTokenScope[];
  ownerUser?: SessionUserInfo;
}

const VALID_TOKEN_SCOPES = new Set<ApiTokenScope>(['read', 'edge', 'admin']);
const EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

function computeTokenStatus(tok: StoredApiToken, nowMs = Date.now()): ApiTokenStatus {
  if (tok.revokedAt) return 'revoked';
  if (tok.expiresAt) {
    const expMs = Date.parse(tok.expiresAt);
    if (Number.isFinite(expMs)) {
      if (nowMs >= expMs) return 'expired';
      if (expMs - nowMs <= EXPIRING_SOON_MS) return 'expiring_soon';
    }
  }
  return 'active';
}

function toPublicApiToken(tok: StoredApiToken): ApiTokenPublic {
  return {
    id: tok.id,
    name: tok.name,
    description: tok.description,
    tokenPrefix: tok.tokenPrefix,
    scopes: [...tok.scopes],
    ownerUserId: tok.ownerUserId,
    ownerEmail: tok.ownerEmail,
    ownerRole: tok.ownerRole,
    createdBy: tok.createdBy,
    createdAt: tok.createdAt,
    expiresAt: tok.expiresAt,
    lastUsedAt: tok.lastUsedAt,
    lastUsedIp: tok.lastUsedIp,
    usageCount: tok.usageCount,
    revokedAt: tok.revokedAt,
    revokedBy: tok.revokedBy,
    revokedReason: tok.revokedReason,
    isSandbox: tok.isSandbox,
    status: computeTokenStatus(tok),
  };
}

function stripRuntimeToken(tok: RuntimeApiToken): StoredApiToken {
  const { tokenHashRuntime: _omitted, ...stored } = tok;
  return stored;
}

export class AuthAuditManager {
  private rootDir: string;
  private usersFile: string;
  private auditFile: string;
  private rolePermissionsFile: string;
  private apiTokensFile: string;
  private dbStore: DatabaseStore | null;
  private masterKey: Buffer = crypto.randomBytes(32);
  private users: StoredUserAccount[] = [];
  /**
   * Write counter of the stored user accounts as this process last read or wrote them
   * (PostgreSQL: control_plane_state.version; file store: modification time of users.json).
   */
  private usersVersion = 0;
  /** User writes in progress: the store is never reloaded under them. */
  private userWritesInFlight = 0;
  /** A write found the store changed by someone else: reload once the writes in progress end. */
  private usersReloadPending = false;
  private usersWatchTimer: NodeJS.Timeout | null = null;
  private apiTokens: RuntimeApiToken[] = [];
  /**
   * Stored keys that the current encryption key cannot read, kept unchanged: they are refused
   * while unreadable, and become valid again when the key that encrypted them is set back.
   */
  private unreadableApiTokens: StoredApiToken[] = [];
  private lastTokenUsagePersistMs = 0;
  private auditLogs: AuditLogEntry[] = [];
  private rolePermissions: RolePermissionsMatrix = {
    admin: clonePolicy(DEFAULT_ROLE_PERMISSIONS.admin),
    operator: clonePolicy(DEFAULT_ROLE_PERMISSIONS.operator),
    viewer: clonePolicy(DEFAULT_ROLE_PERMISSIONS.viewer),
  };
  private rolePermissionsUpdatedAt = new Date().toISOString();
  private sessionStore: SessionStore;
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly secretEventBus = new SecretManagementEventBus();

  private readonly policy: SecurityPolicy;
  private readonly loginThrottle: LoginThrottle;

  constructor(rootDir: string, dbStore?: DatabaseStore, policy: SecurityPolicy = DEFAULT_SECURITY_POLICY) {
    this.rootDir = rootDir;
    this.policy = policy;
    this.loginThrottle = new LoginThrottle({
      freeAttempts: policy.loginFreeAttempts,
      maxDelaySec: policy.loginMaxDelaySec,
    });
    this.usersFile = path.resolve(rootDir, '.state', 'users.json');
    this.auditFile = path.resolve(rootDir, '.state', 'audit-log.json');
    this.rolePermissionsFile = path.resolve(rootDir, '.state', 'role-permissions.json');
    this.apiTokensFile = path.resolve(rootDir, '.state', 'api-tokens.json');
    this.dbStore = dbStore ?? null;
    this.sessionStore = createSessionStore(this.dbStore);

    // Automated SecretManagement -> AuditLogSystem subscriber for all token lifecycle events
    registerAuditLogTokenSubscriber(this.secretEventBus, this);
  }

  getSessionStoreMode(): 'memory' | 'postgres' {
    return this.sessionStore.mode;
  }

  isSharedSessionStoreActive(): boolean {
    return this.sessionStore.mode === 'postgres';
  }

  getSecretEventBus(): SecretManagementEventBus {
    return this.secretEventBus;
  }

  subscribeTokenLifecycle(listener: TokenLifecycleListener): () => void {
    return this.secretEventBus.subscribe(listener);
  }

  /**
   * Loads users, audit trail, role matrix and API tokens from the state store.
   * `seedIfEmpty: false` is for maintenance tools (admin CLI) that must never create accounts.
   */
  /**
   * @param options.watchUserStore the server sets it: every USER_STORE_WATCH_MS the accounts are
   * reloaded if another writer (admin-reset-password) changed them, so a reset applies, and ends
   * the sessions of that account, without a restart.
   */
  async init(options: { seedIfEmpty?: boolean; watchUserStore?: boolean } = {}): Promise<void> {
    this.masterKey = await resolveSecretsMasterKey(this.rootDir);
    await this.loadUsers();
    await this.loadAuditLogs();
    await this.maintainAuditLog();
    await this.loadRolePermissions();
    await this.loadApiTokens();
    this.sessionStore = createSessionStore(this.dbStore);
    await this.sessionStore.hydrate(Date.now(), this.sessionIdleMs());

    if (this.users.length === 0 && options.seedIfEmpty !== false) {
      await this.seedBuiltInUsers();
    }
    if (options.watchUserStore) {
      this.usersWatchTimer = setInterval(() => {
        if (this.userWritesInFlight === 0) void this.track(this.syncUsersFromStore());
      }, USER_STORE_WATCH_MS);
      this.usersWatchTimer.unref();
    }
  }

  /** Stops the user store watch started by init({ watchUserStore: true }). */
  stopWatchingUserStore(): void {
    if (this.usersWatchTimer) clearInterval(this.usersWatchTimer);
    this.usersWatchTimer = null;
  }

  /**
   * First-boot accounts. Production requires AUTH_ADMIN_PASSWORD here, on an empty installation
   * only (its length is validated at boot), and never seeds demo users. Outside production, missing passwords are generated randomly and written
   * once to an owner-only file instead of being logged or hard-coded.
   */
  private async seedBuiltInUsers(): Promise<void> {
    const now = new Date().toISOString();
    const generated: string[] = [];
    const resolvePassword = (envName: string, email: string): string => {
      const fromEnv = process.env[envName];
      if (fromEnv) return fromEnv;
      if (isProductionRuntime()) {
        throw new Error(
          `${envName} is required in production to create the first accounts of an empty installation.`
        );
      }
      const random = crypto.randomBytes(18).toString('base64url');
      generated.push(`${email}  ${random}`);
      return random;
    };
    const buildAccount = async (
      spec: { id: string; fullName: string },
      email: string,
      role: UserRole,
      password: string
    ): Promise<StoredUserAccount> => {
      const salt = crypto.randomBytes(16).toString('hex');
      // A generated password sits in a file: it must be replaced at the first sign-in. A password
      // from the environment was chosen by whoever installs the plant and is kept.
      const generatedHere = generated.some((line) => line.startsWith(`${email}  `));
      return {
        mustChangePassword: generatedHere,
        id: spec.id,
        email,
        fullName: spec.fullName,
        role,
        active: true,
        createdAt: now,
        lastLoginAt: null,
        passwordSalt: salt,
        passwordHash: await hashPasswordScrypt(password, salt),
      };
    };

    const adminEmail = (process.env.AUTH_ADMIN_EMAIL || 'admin@plant.local').trim().toLowerCase();
    const { admin, operator, viewer } = BUILT_IN_ACCOUNTS;
    const users: StoredUserAccount[] = [
      await buildAccount(admin, adminEmail, 'admin', resolvePassword(admin.passwordEnv, adminEmail)),
    ];
    if (!isProductionRuntime() && process.env.AUTH_SEED_DEMO_USERS === 'true') {
      users.push(
        await buildAccount(
          operator,
          operator.email,
          'operator',
          resolvePassword(operator.passwordEnv, operator.email)
        ),
        await buildAccount(viewer, viewer.email, 'viewer', resolvePassword(viewer.passwordEnv, viewer.email))
      );
    }
    this.users = users;
    await this.persistUsers();

    if (generated.length > 0) {
      const credentialsFile = path.resolve(this.rootDir, '.state', 'initial-credentials.txt');
      await fs.mkdir(path.dirname(credentialsFile), { recursive: true });
      await fs.writeFile(
        credentialsFile,
        `# Generated at first boot (non-production). Change these passwords and delete this file.\n${generated.join('\n')}\n`,
        { encoding: 'utf-8', mode: 0o600 }
      );
      logger.warn('security', 'Generated random passwords for built-in accounts', {
        event: 'auth.initial_credentials_generated',
        file: credentialsFile,
        accounts: generated.length,
      });
    }
  }

  private async loadUsers(): Promise<void> {
    let loaded: StoredUserAccount[] | null = null;
    if (this.dbStore?.isPostgresActive()) {
      try {
        const stored = await this.dbStore.getStateWithVersion<StoredUserAccount[]>(USERS_STATE_KEY);
        this.usersVersion = stored.version;
        loaded = stored.payload;
      } catch (err) {
        logger.error('database', `Reading ${USERS_STATE_KEY} from PostgreSQL failed: using the local file`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (!loaded) {
      try {
        loaded = JSON.parse(await fs.readFile(this.usersFile, 'utf-8')) as StoredUserAccount[];
      } catch {
        loaded = null;
      }
      if (!this.dbStore?.isPostgresActive()) this.usersVersion = await this.readUsersFileVersion();
    }
    if (Array.isArray(loaded) && loaded.length > 0) {
      this.users = loaded;
    }
  }

  private async readUsersFileVersion(): Promise<number> {
    try {
      return (await fs.stat(this.usersFile)).mtimeMs;
    } catch {
      return 0;
    }
  }

  private async readUsersStoreVersion(): Promise<number> {
    return this.dbStore?.isPostgresActive()
      ? this.dbStore.getStateVersion(USERS_STATE_KEY)
      : this.readUsersFileVersion();
  }

  /**
   * Saves the accounts only if nobody else wrote them since this process read them (compare and
   * set on the write counter). The server and admin-reset-password both write this document;
   * without the check the later writer would silently erase the other's change (a password
   * reset, a new user). On a conflict nothing is saved, the accounts are reloaded once the writes
   * in progress end, and UserStoreConflictError tells the caller to retry.
   */
  private async persistUsers(): Promise<void> {
    if (this.dbStore?.isPostgresActive()) {
      let saved: number | null;
      try {
        saved = await this.dbStore.saveStateIfVersion(USERS_STATE_KEY, this.users, this.usersVersion);
      } catch (err) {
        metricsRegistry.recordPersistenceFailure(USERS_STATE_KEY);
        logger.error('database', `Saving ${USERS_STATE_KEY} to PostgreSQL failed: the change is not durable`, {
          error: err instanceof Error ? err.message : String(err),
        });
        await this.writeLocalCopy(USERS_STATE_KEY, this.usersFile, this.users, 0o600);
        return;
      }
      if (saved === null) this.failOnUsersConflict();
      this.usersVersion = saved as number;
      await this.writeLocalCopy(USERS_STATE_KEY, this.usersFile, this.users, 0o600);
      return;
    }
    if ((await this.readUsersFileVersion()) !== this.usersVersion) this.failOnUsersConflict();
    await this.writeLocalCopy(USERS_STATE_KEY, this.usersFile, this.users, 0o600);
    this.usersVersion = await this.readUsersFileVersion();
  }

  private failOnUsersConflict(): never {
    this.usersReloadPending = true;
    metricsRegistry.recordPersistenceFailure(`${USERS_STATE_KEY}_conflict`);
    logger.error('database', 'User accounts were changed outside this server: this change was not saved', {
      event: 'auth.users_write_conflict',
    });
    throw new UserStoreConflictError();
  }

  /**
   * Brackets a change to the accounts. The first write of a quiet period reloads the store if
   * someone else changed it; the store is never reloaded while a write is in progress, because
   * the writer holds references to the account objects it is changing.
   */
  private async beginUserWrite(): Promise<void> {
    if (this.userWritesInFlight === 0) await this.syncUsersFromStore();
    this.userWritesInFlight += 1;
  }

  private async endUserWrite(): Promise<void> {
    this.userWritesInFlight -= 1;
    if (this.userWritesInFlight === 0 && this.usersReloadPending) await this.syncUsersFromStore();
  }

  /**
   * Reloads the accounts when the stored copy changed since this process read or wrote it, and
   * ends the sessions of accounts whose password changed or that were disabled or removed.
   * Returns true when it reloaded.
   */
  async syncUsersFromStore(): Promise<boolean> {
    let stored: number;
    try {
      stored = await this.readUsersStoreVersion();
    } catch (err) {
      logger.warn('database', 'Checking the user accounts for outside changes failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
    if (stored === this.usersVersion && !this.usersReloadPending) return false;
    this.usersReloadPending = false;
    const before = new Map(this.users.map((u) => [u.id, u]));
    await this.loadUsers();
    for (const user of this.users) {
      const previous = before.get(user.id);
      before.delete(user.id);
      if (previous && (previous.passwordHash !== user.passwordHash || (previous.active && !user.active))) {
        this.revokeSessionsForUser(user.id);
      }
    }
    for (const removedId of before.keys()) this.revokeSessionsForUser(removedId);
    logger.info('security', 'User accounts changed outside this server: reloaded', {
      event: 'auth.users_reloaded',
    });
    return true;
  }

  /**
   * Reads a state document from PostgreSQL when it is active, else from its local file. A
   * failed database read is logged (the local file may be older than the database) instead of
   * being ignored; a missing or unreadable file means a fresh workspace.
   */
  private async loadMirroredState<T>(key: string, file: string): Promise<T | null> {
    if (this.dbStore?.isPostgresActive()) {
      try {
        const stored = await this.dbStore.getState<T>(key);
        if (stored) return stored;
      } catch (err) {
        logger.error('database', `Reading ${key} from PostgreSQL failed: using the local file`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    try {
      return JSON.parse(await fs.readFile(file, 'utf-8')) as T;
    } catch {
      return null;
    }
  }

  /**
   * Writes a state document to PostgreSQL when it is active and mirrors it to its local file.
   * A failed write is logged: with PostgreSQL active the change is otherwise lost at the next
   * restart, which reads the database.
   */
  private async persistMirroredState(key: string, file: string, payload: unknown, mode?: number): Promise<void> {
    if (this.dbStore?.isPostgresActive()) {
      try {
        await this.dbStore.saveState(key, payload);
      } catch (err) {
        metricsRegistry.recordPersistenceFailure(key);
        logger.error('database', `Saving ${key} to PostgreSQL failed: the change is not durable`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await this.writeLocalCopy(key, file, payload, mode);
  }

  private async writeLocalCopy(key: string, file: string, payload: unknown, mode?: number): Promise<void> {
    try {
      await atomicWriteJson(file, payload, true, mode);
    } catch (err) {
      // Without PostgreSQL the file is the only store: the change is lost at the next restart.
      const isPrimary = !this.dbStore?.isPostgresActive();
      if (isPrimary) metricsRegistry.recordPersistenceFailure(`${key}_file`);
      logger[isPrimary ? 'error' : 'warn']('database', `Writing the local copy of ${key} failed`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async loadAuditLogs(): Promise<void> {
    try {
      const raw = await fs.readFile(this.auditFile, 'utf-8');
      const parsed = JSON.parse(raw) as AuditLogEntry[];
      if (Array.isArray(parsed)) {
        this.auditLogs = parsed.slice(0, MAX_LOCAL_AUDIT_ENTRIES);
      }
    } catch {
      this.auditLogs = [];
    }
  }

  private auditPersistInFlight: Promise<void> | null = null;
  private auditPersistQueued = false;

  /**
   * Writes the local audit mirror. Bursts of writes are coalesced: while one write is in flight
   * at most one more is queued, and it saves the latest state, so a flood of audited requests
   * costs a bounded number of file rewrites instead of one per request.
   */
  private persistAuditLogs(): Promise<void> {
    if (this.auditPersistInFlight) {
      this.auditPersistQueued = true;
      return this.auditPersistInFlight;
    }
    const run = async (): Promise<void> => {
      do {
        this.auditPersistQueued = false;
        try {
          await atomicWriteJson(this.auditFile, this.auditLogs.slice(0, MAX_LOCAL_AUDIT_ENTRIES), false);
        } catch (err) {
          // Without PostgreSQL this file is the audit log itself; with it, only a local copy.
          const isPrimary = !this.dbStore?.isPostgresActive();
          if (isPrimary) metricsRegistry.recordPersistenceFailure('audit_log_file');
          logger[isPrimary ? 'error' : 'warn']('database', 'Writing the local audit file failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } while (this.auditPersistQueued);
    };
    this.auditPersistInFlight = run().finally(() => {
      this.auditPersistInFlight = null;
    });
    return this.auditPersistInFlight;
  }

  private async loadRolePermissions(): Promise<void> {
    const loaded = await this.loadMirroredState<{
      matrix?: Partial<RolePermissionsMatrix>;
      updatedAt?: string;
    }>('role_permissions', this.rolePermissionsFile);
    if (loaded?.matrix) {
      // Matrices saved by earlier versions may grant canManageUsers to a non-admin role: that
      // grant never had an effect on the user routes and is now invalid, so it is dropped.
      this.rolePermissions = {
        admin: clonePolicy(ADMIN_FULL_POLICY),
        operator: dropForbiddenGrants(
          'operator',
          sanitizeRolePolicy(loaded.matrix.operator, DEFAULT_ROLE_PERMISSIONS.operator)
        ),
        viewer: dropForbiddenGrants('viewer', sanitizeRolePolicy(loaded.matrix.viewer, DEFAULT_ROLE_PERMISSIONS.viewer)),
      };
      if (loaded.updatedAt) {
        this.rolePermissionsUpdatedAt = loaded.updatedAt;
      }
    }
  }

  private async persistRolePermissions(): Promise<void> {
    const payload: RolePermissionsResponse = {
      matrix: this.getRolePermissions().matrix,
      updatedAt: this.rolePermissionsUpdatedAt,
    };
    await this.persistMirroredState('role_permissions', this.rolePermissionsFile, payload);
  }

  getRolePermissions(): RolePermissionsResponse {
    return {
      matrix: {
        admin: clonePolicy(ADMIN_FULL_POLICY),
        operator: clonePolicy(this.rolePermissions.operator),
        viewer: clonePolicy(this.rolePermissions.viewer),
      },
      updatedAt: this.rolePermissionsUpdatedAt,
    };
  }

  getPermissionsForRole(role: UserRole): RolePermissionPolicy {
    if (role === 'admin') return clonePolicy(ADMIN_FULL_POLICY);
    if (role === 'operator') return clonePolicy(this.rolePermissions.operator);
    return clonePolicy(this.rolePermissions.viewer);
  }

  async updateRolePermissions(
    patch: Partial<Record<UserRole, Partial<RolePermissionPolicy>>>
  ): Promise<RolePermissionsResponse> {
    assertNoForbiddenGrants(patch);
    this.rolePermissions = {
      admin: clonePolicy(ADMIN_FULL_POLICY),
      operator: sanitizeRolePolicy(patch.operator, this.rolePermissions.operator),
      viewer: sanitizeRolePolicy(patch.viewer, this.rolePermissions.viewer),
    };
    this.rolePermissionsUpdatedAt = new Date().toISOString();
    await this.persistRolePermissions();
    return this.getRolePermissions();
  }

  listUsers(): UserAccountPublic[] {
    const nowMs = Date.now();
    return this.users.map((u) => ({ ...toPublicUser(u), activeSessions: this.countActiveSessions(u.id, nowMs) }));
  }

  async createUser(input: CreateUserInput): Promise<UserAccountPublic> {
    await this.beginUserWrite();
    try {
      return await this.applyCreateUser(input);
    } finally {
      await this.endUserWrite();
    }
  }

  private async applyCreateUser(input: CreateUserInput): Promise<UserAccountPublic> {
    const email = input.email.trim().toLowerCase();
    if (!email?.includes('@')) {
      throw new Error('Valid email address is required.');
    }
    this.assertPasswordStrength(input.password);
    if (this.users.some((u) => u.email === email)) {
      throw new Error(`User with email '${email}' already exists.`);
    }
    const role: UserRole =
      input.role === 'admin' || input.role === 'operator' || input.role === 'viewer'
        ? input.role
        : 'viewer';
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = await hashPasswordScrypt(input.password, salt);
    // Checked again after the asynchronous hash: two requests for the same address can both pass
    // the first check while hashing, and only one account may own an email address.
    if (this.users.some((u) => u.email === email)) {
      throw new Error(`User with email '${email}' already exists.`);
    }
    const created: StoredUserAccount = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      email,
      fullName: input.fullName.trim().slice(0, 80) || email.split('@')[0],
      role,
      active: true,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      // The administrator knows this initial password: the user replaces it at the first sign-in.
      mustChangePassword: true,
      passwordSalt: salt,
      passwordHash,
    };
    this.users.push(created);
    await this.persistUsers();
    return toPublicUser(created);
  }

  async updateUser(
    userId: string,
    patch: UserPatch,
    context?: { actor?: string; actorRole?: string; requestId?: string }
  ): Promise<UserAccountPublic | null> {
    await this.beginUserWrite();
    try {
      return await this.applyUserUpdate(userId, patch, context);
    } finally {
      await this.endUserWrite();
    }
  }

  private async applyUserUpdate(
    userId: string,
    patch: UserPatch,
    context?: { actor?: string; actorRole?: string; requestId?: string }
  ): Promise<UserAccountPublic | null> {
    const target = this.users.find((u) => u.id === userId);
    if (!target) return null;
    // Validate before mutating anything, so a rejected patch leaves the account untouched.
    if (patch.password !== undefined) this.assertPasswordStrength(patch.password);

    const losesAdmin =
      target.role === 'admin' &&
      target.active &&
      ((patch.role !== undefined && patch.role !== 'admin') || patch.active === false);
    if (losesAdmin && !this.users.some((u) => u.id !== target.id && u.role === 'admin' && u.active)) {
      // In production users are only seeded on an empty store: losing the last active admin
      // would leave the installation without any way to administer it.
      throw new Error('At least one active administrator must remain.');
    }

    const cascadeRevokedTokens: ApiTokenPublic[] = [];

    if (patch.role === 'admin' || patch.role === 'operator' || patch.role === 'viewer') {
      target.role = patch.role;
    }
    if (typeof patch.active === 'boolean') {
      target.active = patch.active;
      if (!target.active) {
        // Revoke active sessions and managed API keys for disabled user
        await this.sessionStore.deleteByUserAsync(target.id);
        const revokedAt = new Date().toISOString();
        const revokedBy = context?.actor || 'system:user-disabled';
        for (const tok of this.apiTokens) {
          if (tok.ownerUserId === target.id && !tok.revokedAt) {
            tok.revokedAt = revokedAt;
            tok.revokedBy = revokedBy;
            tok.revokedReason = 'owner_account_disabled';
            cascadeRevokedTokens.push(toPublicApiToken(tok));
          }
        }
        if (cascadeRevokedTokens.length > 0) {
          await this.persistApiTokens();
        }
      }
    }
    if (typeof patch.fullName === 'string' && patch.fullName.trim()) {
      target.fullName = patch.fullName.trim().slice(0, 80);
    }
    if (typeof patch.password === 'string') {
      const salt = crypto.randomBytes(16).toString('hex');
      target.passwordSalt = salt;
      target.passwordHash = await hashPasswordScrypt(patch.password, salt);
      // A password set by someone else (an administrator, the reset command) is temporary, and
      // the personal keys created before it are suspended until the owner chooses a new one.
      target.mustChangePassword = context?.actor !== target.email;
      target.passwordResetAt = target.mustChangePassword ? new Date().toISOString() : undefined;
      // A password change invalidates every existing session of that account.
      await this.sessionStore.deleteByUserAsync(target.id);
    }
    await this.persistUsers();

    // Emit automated token.revoked events for every cascade-revoked key
    for (const revokedRecord of cascadeRevokedTokens) {
      await this.secretEventBus.publish(
        buildTokenLifecycleEvent({
          type: 'token.revoked',
          record: revokedRecord,
          actor: context?.actor || 'system:user-disabled',
          actorRole: context?.actorRole || 'system',
          requestId: context?.requestId,
          reason: 'owner_account_disabled',
        })
      );
    }

    return toPublicUser(target);
  }

  /**
   * Out-of-band password reset (admin CLI): sets a new password, re-activates a disabled account,
   * ends its sessions in this process and records an audit entry. Returns null for an unknown
   * email. Tokens revoked when the account was disabled stay revoked.
   */
  async resetPassword(
    emailInput: string,
    password: string,
    context: { actor: string; actorRole: string; requestId: string }
  ): Promise<{ user: UserAccountPublic; reactivated: boolean } | null> {
    const email = emailInput.trim().toLowerCase();
    const target = this.users.find((u) => u.email === email);
    if (!target) return null;
    const reactivated = !target.active;
    const user = await this.updateUser(target.id, { password, ...(reactivated ? { active: true } : {}) }, context);
    if (!user) return null;
    await this.recordAudit({
      actor: context.actor,
      actorRole: context.actorRole,
      action: 'user.password_reset',
      resource: `user:${user.id}`,
      status: 'ok',
      requestId: context.requestId,
      details: { email: user.email, role: user.role, reactivated },
    });
    return { user, reactivated };
  }

  getSecurityPolicy(): SecurityPolicy {
    return this.policy;
  }

  private assertPasswordStrength(password: string | undefined): void {
    if (!password || password.length < this.policy.passwordMinLength) {
      throw new Error(`Password must be at least ${this.policy.passwordMinLength} characters long.`);
    }
  }

  /**
   * Login with per-account throttling: after repeated failures for one email, further attempts
   * (from any address) are refused with a retry delay before the password is even checked.
   */
  async authenticateLoginThrottled(
    emailInput: string,
    password: string
  ): Promise<
    | { status: 'ok'; result: { token: string; user: UserAccountPublic; expiresAt: string } }
    | { status: 'invalid' }
    | { status: 'throttled'; retryAfterSec: number }
  > {
    const retryAfterSec = this.loginThrottle.begin(emailInput);
    if (retryAfterSec > 0) {
      logger.warn('security', 'Login attempt throttled for account', {
        event: 'auth.login_throttled',
        email: emailInput.trim().toLowerCase().slice(0, 254),
        retryAfterSec,
      });
      return { status: 'throttled', retryAfterSec };
    }
    try {
      const result = await this.authenticateLogin(emailInput, password);
      if (!result) {
        this.loginThrottle.recordFailure(emailInput);
        logger.warn('security', 'Login failed', {
          event: 'auth.login_failed',
          email: emailInput.trim().toLowerCase().slice(0, 254),
        });
        return { status: 'invalid' };
      }
      this.loginThrottle.recordSuccess(emailInput);
      return { status: 'ok', result };
    } finally {
      this.loginThrottle.finish(emailInput);
    }
  }

  async authenticateLogin(
    emailInput: string,
    password: string
  ): Promise<{ token: string; user: UserAccountPublic; expiresAt: string } | null> {
    // A write bracket: it reloads accounts changed outside (a password reset made with
    // admin-reset-password is usable at once) and saves the last sign-in time.
    await this.beginUserWrite();
    try {
      return await this.applyLogin(emailInput, password);
    } finally {
      await this.endUserWrite();
    }
  }

  private async applyLogin(
    emailInput: string,
    password: string
  ): Promise<{ token: string; user: UserAccountPublic; expiresAt: string } | null> {
    const email = emailInput.trim().toLowerCase();
    const user = this.users.find((u) => u.email === email && u.active);
    if (!user) {
      await hashPasswordScrypt(password, DECOY_PASSWORD_SALT);
      return null;
    }

    const candidateHash = await hashPasswordScrypt(password, user.passwordSalt);
    if (!timingSafeStringEqual(candidateHash, user.passwordHash)) {
      return null;
    }

    this.pruneExpiredSessions();

    const token = `sess_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = sha256(token);
    const expiresAtMs = Date.now() + this.policy.sessionTtlHours * 60 * 60 * 1000;
    await this.sessionStore.set({ tokenHash, userId: user.id, expiresAtMs, lastSeenMs: Date.now() });

    user.lastLoginAt = new Date().toISOString();
    try {
      await this.persistUsers();
    } catch (err) {
      // Only the sign-in time was not saved: the sign-in itself is valid.
      if (!(err instanceof UserStoreConflictError)) throw err;
    }

    return {
      token,
      user: toPublicUser(user),
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  private revokeSessionsForUser(userId: string, keepTokenHash?: string): number {
    return this.sessionStore.deleteByUser(userId, keepTokenHash);
  }

  /** Active console sessions of one user (expired ones are not counted). */
  countActiveSessions(userId: string, nowMs = Date.now()): number {
    let count = 0;
    for (const sess of this.sessionStore.listByUser(userId)) {
      if (nowMs <= sess.expiresAtMs && !this.isSessionIdle(sess, nowMs)) count += 1;
    }
    return count;
  }

  /**
   * Ends every console session of a user, from another administrator's console (remote session
   * termination). API keys are not touched: they are revoked from the key list. Returns null for
   * an unknown user.
   */
  async endUserSessions(
    userId: string,
    context: { actor: string; actorRole: string; requestId: string }
  ): Promise<{ user: UserAccountPublic; ended: number } | null> {
    const target = this.users.find((u) => u.id === userId);
    if (!target) return null;
    const ended = await this.sessionStore.deleteByUserAsync(target.id);
    await this.recordAudit({
      actor: context.actor,
      actorRole: context.actorRole,
      action: 'user.sessions_ended',
      resource: `user:${target.id}`,
      status: 'ok',
      requestId: context.requestId,
      details: { email: target.email, ended },
    });
    return { user: toPublicUser(target), ended };
  }

  /**
   * A signed-in user replaces their own password. The current password is checked again, the
   * other sessions of the account end, and the session making the change stays open.
   */
  async changeOwnPassword(
    sessionToken: string,
    currentPassword: string,
    newPassword: string,
    context: { requestId: string }
  ): ReturnType<AuthAuditManager['applyOwnPasswordChange']> {
    await this.beginUserWrite();
    try {
      return await this.applyOwnPasswordChange(sessionToken, currentPassword, newPassword, context);
    } finally {
      await this.endUserWrite();
    }
  }

  private async applyOwnPasswordChange(
    sessionToken: string,
    currentPassword: string,
    newPassword: string,
    context: { requestId: string }
  ): Promise<
    | { status: 'ok' }
    | { status: 'invalid_session' | 'wrong_password' | 'same_password' }
    | { status: 'weak'; error: string }
    | { status: 'throttled'; retryAfterSec: number }
  > {
    if (!sessionToken.startsWith('sess_')) return { status: 'invalid_session' };
    const tokenHash = sha256(sessionToken);
    const session = await this.resolveSessionTokenAsync(sessionToken);
    const target = session ? this.users.find((u) => u.id === session.id && u.active) : undefined;
    if (!target) return { status: 'invalid_session' };
    // Guessing the current password from a stolen session costs the same as guessing it at login.
    const retryAfterSec = this.loginThrottle.begin(target.email);
    if (retryAfterSec > 0) return { status: 'throttled', retryAfterSec };
    let currentHash: string;
    try {
      currentHash = await hashPasswordScrypt(currentPassword, target.passwordSalt);
      if (!timingSafeStringEqual(currentHash, target.passwordHash)) {
        this.loginThrottle.recordFailure(target.email);
      }
    } finally {
      this.loginThrottle.finish(target.email);
    }
    if (!timingSafeStringEqual(currentHash, target.passwordHash)) {
      await this.recordAudit({
        actor: target.email,
        actorRole: target.role,
        action: 'user.password_change',
        resource: `user:${target.id}`,
        status: 'denied',
        requestId: context.requestId,
        details: { reason: 'wrong_current_password' },
      });
      return { status: 'wrong_password' };
    }
    try {
      this.assertPasswordStrength(newPassword);
    } catch (err) {
      return { status: 'weak', error: err instanceof Error ? err.message : String(err) };
    }
    this.loginThrottle.recordSuccess(target.email);
    if (newPassword === currentPassword) return { status: 'same_password' };
    const salt = crypto.randomBytes(16).toString('hex');
    target.passwordSalt = salt;
    target.passwordHash = await hashPasswordScrypt(newPassword, salt);
    target.mustChangePassword = false;
    target.passwordResetAt = undefined;
    const ended = await this.sessionStore.deleteByUserAsync(target.id, tokenHash);
    await this.persistUsers();
    await this.recordAudit({
      actor: target.email,
      actorRole: target.role,
      action: 'user.password_change',
      resource: `user:${target.id}`,
      status: 'ok',
      requestId: context.requestId,
      details: { otherSessionsEnded: ended },
    });
    return { status: 'ok' };
  }

  private sessionIdleMs(): number {
    return this.policy.sessionIdleMinutes > 0 ? this.policy.sessionIdleMinutes * 60_000 : 0;
  }

  /**
   * A session nobody has used for AUTH_SESSION_IDLE_MINUTES ends on the server too (a closed
   * browser, a token copied elsewhere and left unused). The console signs out on its own after
   * the same time without input, even while it keeps polling.
   */
  private isSessionIdle(sess: ActiveSession, nowMs: number): boolean {
    const idleMs = this.sessionIdleMs();
    return idleMs > 0 && nowMs - sess.lastSeenMs > idleMs;
  }

  /** Drops expired and idle sessions so the session store stays bounded by active sessions only. */
  private pruneExpiredSessions(nowMs = Date.now()): void {
    this.sessionStore.prune(nowMs, this.sessionIdleMs());
  }

  revokeSessionToken(token: string): boolean {
    if (!token.startsWith('sess_')) return false;
    return this.sessionStore.delete(sha256(token));
  }

  async revokeSessionTokenAsync(token: string): Promise<boolean> {
    if (!token.startsWith('sess_')) return false;
    return this.sessionStore.deleteAsync(sha256(token));
  }

  private resolveSessionRecord(tokenHash: string, sess: ActiveSession | null): SessionUserInfo | null {
    if (!sess) return null;
    const nowMs = Date.now();
    if (nowMs > sess.expiresAtMs || this.isSessionIdle(sess, nowMs)) {
      this.sessionStore.delete(tokenHash);
      return null;
    }
    this.sessionStore.touch(tokenHash, nowMs);
    const user = this.users.find((u) => u.id === sess.userId && u.active);
    if (!user) {
      this.sessionStore.delete(tokenHash);
      return null;
    }
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      authSource: 'session',
      mustChangePassword: user.mustChangePassword === true,
    };
  }

  resolveSessionToken(token: string): SessionUserInfo | null {
    if (!token?.startsWith('sess_')) return null;
    const tokenHash = sha256(token);
    return this.resolveSessionRecord(tokenHash, this.sessionStore.get(tokenHash));
  }

  /** Multi-replica authoritative session lookup (queries PostgreSQL auth_sessions when active). */
  async resolveSessionTokenAsync(token: string): Promise<SessionUserInfo | null> {
    if (!token?.startsWith('sess_')) return null;
    const tokenHash = sha256(token);
    const sess = await this.sessionStore.getAsync(tokenHash);
    return this.resolveSessionRecord(tokenHash, sess);
  }

  resolveOidcProxyHeaders(headers: Record<string, string | string[] | undefined>): SessionUserInfo | null {
    if (process.env.TRUST_PROXY_AUTH_HEADERS !== 'true') return null;
    // Identity headers are only trusted when the request also carries the secret that only the
    // authenticating proxy knows: a client that reaches PLCLake directly cannot forge them.
    if (!hasValidProxyAuthSecret()) return null;
    const presented = headers[PROXY_AUTH_SECRET_HEADER];
    const presentedSecret = Array.isArray(presented) ? presented[0] : presented;
    if (!presentedSecret || !secretsMatch(presentedSecret, process.env.TRUST_PROXY_AUTH_SECRET ?? '')) {
      return null;
    }
    const emailRaw = headers['x-auth-request-email'] || headers['x-forwarded-email'];
    const email = Array.isArray(emailRaw) ? emailRaw[0] : emailRaw;
    if (!email?.includes('@')) return null;

    const normalized = email.trim().toLowerCase();
    const matched = this.users.find((u) => u.email === normalized && u.active);
    if (matched) {
      return {
        id: matched.id,
        email: matched.email,
        fullName: matched.fullName,
        role: matched.role,
        authSource: 'oidc-proxy',
      };
    }
    return {
      id: `oidc-${sha256(normalized).slice(0, 8)}`,
      email: normalized,
      fullName: normalized.split('@')[0],
      role: 'viewer',
      authSource: 'oidc-proxy',
    };
  }

  /**
   * Registers a background persistence operation so `flush()` can await it.
   * Callers that cannot await (response `finish` hooks, hot auth paths) must go
   * through here instead of a bare `void` to avoid losing writes on shutdown.
   */
  private track<T>(operation: Promise<T>): Promise<T> {
    this.inFlight.add(operation);
    operation
      .finally(() => this.inFlight.delete(operation))
      .catch(() => undefined);
    return operation;
  }

  /** Resolves once every tracked audit / token persistence operation has settled. */
  async flush(): Promise<void> {
    while (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  private lastAuditMaintenanceMs = 0;

  /**
   * Applies AUDIT_RETENTION_DAYS and refreshes the telemetry_audit_log_entries gauge. Runs at start
   * and then at most once an hour, when a new entry is written. A purge is itself recorded.
   */
  private async maintainAuditLog(): Promise<void> {
    this.lastAuditMaintenanceMs = Date.now();
    const days = this.policy.auditRetentionDays;
    try {
      let deleted = 0;
      if (days > 0) {
        const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
        const before = this.auditLogs.length;
        this.auditLogs = this.auditLogs.filter((e) => Date.parse(e.timestamp) >= cutoffMs);
        deleted = await (this.dbStore?.pruneAuditLog(days) ?? Promise.resolve(0));
        if (this.auditLogs.length !== before) await this.persistAuditLogs();
        deleted = Math.max(deleted, before - this.auditLogs.length);
      }
      metricsRegistry.setAuditLogEntries((await this.dbStore?.countAuditLog()) ?? this.auditLogs.length);
      if (deleted > 0) {
        logger.info('security', 'Audit entries older than the retention period deleted', {
          event: 'audit.retention_purge',
          deleted,
          retentionDays: days,
        });
        await this.writeAuditEntry({
          actor: 'system:audit-retention',
          actorRole: 'system',
          action: 'audit.retention_purge',
          resource: 'audit_log',
          status: 'ok',
          requestId: 'audit-retention',
          details: { deleted, retentionDays: days },
        });
      }
    } catch (err) {
      metricsRegistry.recordPersistenceFailure('audit_retention');
      logger.error('database', 'Audit log maintenance failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  recordAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): Promise<AuditLogEntry> {
    return this.track(this.writeAuditEntry(entry));
  }

  private async writeAuditEntry(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): Promise<AuditLogEntry> {
    const fullEntry: AuditLogEntry = {
      id: `aud-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      ...entry,
      // Request URLs are client-controlled: keep entries bounded.
      resource: entry.resource.length > 512 ? `${entry.resource.slice(0, 512)}...` : entry.resource,
    };

    this.auditLogs.unshift(fullEntry);
    if (this.auditLogs.length > MAX_LOCAL_AUDIT_ENTRIES) {
      this.auditLogs.length = MAX_LOCAL_AUDIT_ENTRIES;
    }

    if (this.dbStore?.isPostgresActive()) {
      try {
        await this.dbStore.insertAuditLog(fullEntry);
      } catch (err) {
        // The request is not refused for this, but the entry is missing from the table the
        // console and the export read: report it so that an alert can fire.
        metricsRegistry.recordPersistenceFailure('audit_log');
        logger.error('database', 'Writing an audit entry to PostgreSQL failed: kept in the local file only', {
          action: fullEntry.action,
          requestId: fullEntry.requestId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await this.persistAuditLogs();
    if (Date.now() - this.lastAuditMaintenanceMs >= 60 * 60 * 1000) {
      void this.track(this.maintainAuditLog());
    }
    return fullEntry;
  }

  async queryAuditLogs(filters?: {
    action?: string;
    actor?: string;
    status?: string;
    limit?: number;
  }): Promise<AuditLogEntry[]> {
    const limit = Math.min(Math.max(1, Number(filters?.limit) || 100), 500);
    if (this.dbStore?.isPostgresActive()) {
      try {
        const pgRows = await this.dbStore.queryAuditLogs({ ...filters, limit });
        if (pgRows.length > 0) return pgRows;
      } catch {
        // Fallback to in-memory/file entries
      }
    }

    let items = this.auditLogs;
    if (filters?.action) {
      const q = filters.action.trim().toLowerCase();
      items = items.filter((e) => e.action.toLowerCase().includes(q));
    }
    if (filters?.actor) {
      const q = filters.actor.trim().toLowerCase();
      items = items.filter((e) => e.actor.toLowerCase().includes(q));
    }
    if (filters?.status) {
      items = items.filter((e) => e.status === filters.status);
    }
    return items.slice(0, limit);
  }

  private async loadApiTokens(): Promise<void> {
    const loaded = await this.loadMirroredState<StoredApiToken[]>('api_tokens', this.apiTokensFile);
    if (!Array.isArray(loaded)) {
      this.apiTokens = [];
      return;
    }

    const hydrated: RuntimeApiToken[] = [];
    const unreadable: StoredApiToken[] = [];
    for (const item of loaded) {
      if (!item || typeof item.tokenHashEncrypted !== 'string') continue;
      let decryptedHash = '';
      try {
        decryptedHash = decryptSecret(item.tokenHashEncrypted, this.masterKey);
      } catch {
        decryptedHash = '';
      }
      if (/^[0-9a-f]{64}$/i.test(decryptedHash)) {
        hydrated.push({ ...item, tokenHashRuntime: decryptedHash });
      } else {
        unreadable.push(item);
      }
    }
    this.apiTokens = hydrated;
    this.unreadableApiTokens = unreadable;
    if (unreadable.length > 0) {
      // Usually SECRETS_ENCRYPTION_KEY (or .state/.master.key) differs from the one that wrote
      // the keys, for example after a restore with a new .env. Dropping them would delete every
      // integration key at the next write: they are kept, refused, and reported.
      logger.error(
        'security',
        `${unreadable.length} stored API key(s) cannot be decrypted with the current SECRETS_ENCRYPTION_KEY: they are refused until the key that encrypted them is set again, and kept unchanged`,
        { unreadableApiKeys: unreadable.length, readableApiKeys: hydrated.length }
      );
    }
  }

  private async persistApiTokens(): Promise<void> {
    // A lost revocation would bring a revoked key back at the next restart: failures are reported.
    await this.persistMirroredState(
      'api_tokens',
      this.apiTokensFile,
      [...this.apiTokens.map(stripRuntimeToken), ...this.unreadableApiTokens],
      0o600
    );
  }

  listApiTokens(): {
    tokens: ApiTokenPublic[];
    summary: {
      total: number;
      active: number;
      expiringSoon: number;
      revokedOrExpired: number;
      totalUsageCount: number;
    };
  } {
    const tokens = this.apiTokens
      .map(toPublicApiToken)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    let active = 0;
    let expiringSoon = 0;
    let revokedOrExpired = 0;
    let totalUsageCount = 0;

    for (const t of tokens) {
      totalUsageCount += t.usageCount;
      if (t.status === 'active') active += 1;
      else if (t.status === 'expiring_soon') {
        active += 1;
        expiringSoon += 1;
      } else {
        revokedOrExpired += 1;
      }
    }

    return {
      tokens,
      summary: {
        total: tokens.length,
        active,
        expiringSoon,
        revokedOrExpired,
        totalUsageCount,
      },
    };
  }

  async issueApiToken(input: {
    name: string;
    description?: string;
    scopes: ApiTokenScope[];
    ownerUserId?: string;
    ownerEmail?: string;
    createdBy: string;
    actorRole?: string;
    requestId?: string;
    ttlHours?: number | null;
    isSandbox?: boolean;
    suppressCreatedEvent?: boolean;
  }): Promise<{ token: string; record: ApiTokenPublic }> {
    const cleanName = input.name.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Token name is required.');
    }

    const sanitizedScopes = Array.from(
      new Set(
        (Array.isArray(input.scopes) ? input.scopes : []).filter((s): s is ApiTokenScope =>
          VALID_TOKEN_SCOPES.has(s)
        )
      )
    );
    if (sanitizedScopes.length === 0) {
      throw new Error('At least one valid scope (read, edge, or admin) is required.');
    }

    let owner = input.ownerUserId
      ? this.users.find((u) => u.id === input.ownerUserId)
      : undefined;
    if (!owner && input.ownerEmail) {
      const normEmail = input.ownerEmail.trim().toLowerCase();
      owner = this.users.find((u) => u.email === normEmail);
    }
    if (!owner && (input.ownerUserId || input.ownerEmail)) {
      // An explicitly requested owner that does not exist is an error, never a silent
      // fallback to an administrator (a typo would otherwise mint an admin-owned key).
      throw new Error('Target owner account does not exist or is disabled.');
    }
    if (!owner) {
      owner = this.users.find((u) => u.role === 'admin' && u.active) ?? this.users[0];
    }
    if (!owner?.active) {
      throw new Error('Target owner account does not exist or is disabled.');
    }

    const ttlHours =
      input.ttlHours === null
        ? null
        : typeof input.ttlHours === 'number' && Number.isFinite(input.ttlHours) && input.ttlHours > 0
        ? Math.min(input.ttlHours, 24 * 365 * 2)
        : 24 * 30;

    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = ttlHours !== null ? new Date(nowMs + ttlHours * 3600_000).toISOString() : null;

    const rawSecret = crypto.randomBytes(24).toString('hex');
    const rawToken = `pat_live_${rawSecret}`;
    const tokenPrefix = `pat_live_${rawSecret.slice(0, 6)}...${rawSecret.slice(-4)}`;
    const digest = sha256Hex(rawToken);
    const encryptedDigest = encryptSecret(digest, this.masterKey);

    const runtimeRecord: RuntimeApiToken = {
      id: `tok-${crypto.randomUUID().slice(0, 10)}`,
      name: cleanName,
      description: (input.description ?? '').trim().slice(0, 240),
      tokenPrefix,
      tokenHashEncrypted: encryptedDigest,
      tokenHashRuntime: digest,
      scopes: sanitizedScopes,
      ownerUserId: owner.id,
      ownerEmail: owner.email,
      ownerRole: owner.role,
      createdBy: input.createdBy,
      createdAt,
      expiresAt,
      ttlHours,
      lastUsedAt: null,
      lastUsedIp: null,
      usageCount: 0,
      revokedAt: null,
      revokedBy: null,
      revokedReason: null,
      isSandbox: Boolean(input.isSandbox),
    };

    this.apiTokens.unshift(runtimeRecord);
    await this.persistApiTokens();

    const publicRecord = toPublicApiToken(runtimeRecord);
    if (!input.suppressCreatedEvent) {
      await this.secretEventBus.publish(
        buildTokenLifecycleEvent({
          type: 'token.created',
          record: publicRecord,
          actor: input.createdBy,
          actorRole: input.actorRole || owner.role,
          requestId: input.requestId,
        })
      );
    }

    return {
      token: rawToken,
      record: publicRecord,
    };
  }

  async rotateApiToken(
    tokenId: string,
    actor: string,
    context?: { actorRole?: string; requestId?: string }
  ): Promise<{ token: string; record: ApiTokenPublic; previousId: string } | null> {
    const existing = this.apiTokens.find((t) => t.id === tokenId);
    if (!existing) return null;

    if (!existing.revokedAt) {
      existing.revokedAt = new Date().toISOString();
      existing.revokedBy = actor;
      existing.revokedReason = 'rotated';
    }

    const issued = await this.issueApiToken({
      name: existing.name,
      description: existing.description,
      scopes: [...existing.scopes],
      ownerUserId: existing.ownerUserId,
      createdBy: actor,
      actorRole: context?.actorRole,
      requestId: context?.requestId,
      ttlHours: existing.ttlHours,
      isSandbox: existing.isSandbox,
      suppressCreatedEvent: true,
    });

    await this.secretEventBus.publish(
      buildTokenLifecycleEvent({
        type: 'token.rotated',
        record: issued.record,
        actor,
        actorRole: context?.actorRole || 'admin',
        requestId: context?.requestId,
        previousTokenId: existing.id,
        reason: 'rotated',
      })
    );

    return {
      ...issued,
      previousId: existing.id,
    };
  }

  async revokeApiToken(
    tokenId: string,
    revokedBy: string,
    reason = 'manual_revocation',
    context?: { actorRole?: string; requestId?: string }
  ): Promise<ApiTokenPublic | null> {
    const existing = this.apiTokens.find((t) => t.id === tokenId);
    if (!existing) return null;
    const wasActive = !existing.revokedAt;
    if (wasActive) {
      existing.revokedAt = new Date().toISOString();
      existing.revokedBy = revokedBy;
      existing.revokedReason = reason;
      await this.persistApiTokens();
    }

    const publicRecord = toPublicApiToken(existing);
    if (wasActive) {
      await this.secretEventBus.publish(
        buildTokenLifecycleEvent({
          type: 'token.revoked',
          record: publicRecord,
          actor: revokedBy,
          actorRole: context?.actorRole || 'admin',
          requestId: context?.requestId,
          reason,
        })
      );
    }

    return publicRecord;
  }

  /**
   * @param options.recordUse count this call as a use of the key (default). A lookup that only
   * attributes a request already authorized elsewhere (audit actor) passes false, so one request
   * counts once.
   */
  resolveApiToken(
    rawToken: string,
    clientIp?: string,
    options: { recordUse?: boolean } = {}
  ): ResolvedApiTokenResult {
    if (!rawToken?.startsWith('pat_live_')) {
      return { authorized: false, deniedReason: 'invalid' };
    }

    let matched: RuntimeApiToken | null = null;
    for (const candidate of this.apiTokens) {
      if (timingSafeHashMatch(rawToken, candidate.tokenHashRuntime)) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      return { authorized: false, deniedReason: 'invalid' };
    }
    if (matched.revokedAt) {
      return { authorized: false, deniedReason: 'revoked', record: toPublicApiToken(matched) };
    }
    if (matched.expiresAt && Date.now() >= Date.parse(matched.expiresAt)) {
      return { authorized: false, deniedReason: 'expired', record: toPublicApiToken(matched) };
    }

    const owner = this.users.find((u) => u.id === matched.ownerUserId);
    if (!owner?.active) {
      return { authorized: false, deniedReason: 'owner_disabled', record: toPublicApiToken(matched) };
    }

    if (options.recordUse !== false) {
      matched.usageCount += 1;
      matched.lastUsedAt = new Date().toISOString();
      if (clientIp) {
        matched.lastUsedIp = clientIp.slice(0, 64);
      }

      const nowMs = Date.now();
      if (matched.usageCount === 1 || nowMs - this.lastTokenUsagePersistMs > 5_000) {
        this.lastTokenUsagePersistMs = nowMs;
        void this.track(this.persistApiTokens());
      }
    }

    return {
      authorized: true,
      record: toPublicApiToken(matched),
      scopes: [...matched.scopes],
      ownerUser: {
        id: owner.id,
        email: owner.email,
        fullName: owner.fullName,
        role: owner.role,
        authSource: 'session',
        mustChangePassword: owner.mustChangePassword === true,
        keysSuspendedBefore: owner.mustChangePassword ? owner.passwordResetAt : undefined,
      },
    };
  }
}
