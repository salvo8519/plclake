import type { DatabaseStore, StoredAuthSession, StoredRateLimitResult } from '../db.ts';
import { logger } from '../logger.ts';

export type SharedSessionRecord = StoredAuthSession;

/**
 * Storage contract for active console sessions (Issue #4).
 * Uses in-memory storage when running single-node without PostgreSQL, and writes through to
 * PostgreSQL `auth_sessions` so multiple server replicas share login/logout/revocation state.
 */
export interface SessionStore {
  readonly mode: 'memory' | 'postgres';
  hydrate(nowMs: number, idleMs: number): Promise<void>;
  get(tokenHash: string): SharedSessionRecord | null;
  getAsync(tokenHash: string): Promise<SharedSessionRecord | null>;
  set(session: SharedSessionRecord): Promise<void>;
  touch(tokenHash: string, lastSeenMs: number): void;
  delete(tokenHash: string): boolean;
  deleteAsync(tokenHash: string): Promise<boolean>;
  deleteByUser(userId: string, keepTokenHash?: string): number;
  deleteByUserAsync(userId: string, keepTokenHash?: string): Promise<number>;
  listByUser(userId: string): SharedSessionRecord[];
  prune(nowMs: number, idleMs: number): void;
  pruneAsync(nowMs: number, idleMs: number): Promise<void>;
}

/** Single-process in-memory session store (default when PostgreSQL is not configured). */
export class InMemorySessionStore implements SessionStore {
  readonly mode = 'memory' as const;
  private readonly sessions = new Map<string, SharedSessionRecord>();

  async hydrate(_nowMs: number, _idleMs: number): Promise<void> {
    // Nothing to load for in-memory store.
  }

  get(tokenHash: string): SharedSessionRecord | null {
    return this.sessions.get(tokenHash) ?? null;
  }

  async getAsync(tokenHash: string): Promise<SharedSessionRecord | null> {
    return this.get(tokenHash);
  }

  async set(session: SharedSessionRecord): Promise<void> {
    this.sessions.set(session.tokenHash, { ...session });
  }

  touch(tokenHash: string, lastSeenMs: number): void {
    const existing = this.sessions.get(tokenHash);
    if (existing) existing.lastSeenMs = lastSeenMs;
  }

  delete(tokenHash: string): boolean {
    return this.sessions.delete(tokenHash);
  }

  async deleteAsync(tokenHash: string): Promise<boolean> {
    return this.delete(tokenHash);
  }

  deleteByUser(userId: string, keepTokenHash?: string): number {
    let removed = 0;
    for (const [key, sess] of this.sessions.entries()) {
      if (sess.userId === userId && key !== keepTokenHash) {
        this.sessions.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  async deleteByUserAsync(userId: string, keepTokenHash?: string): Promise<number> {
    return this.deleteByUser(userId, keepTokenHash);
  }

  listByUser(userId: string): SharedSessionRecord[] {
    const out: SharedSessionRecord[] = [];
    for (const sess of this.sessions.values()) {
      if (sess.userId === userId) out.push(sess);
    }
    return out;
  }

  prune(nowMs: number, idleMs: number): void {
    for (const [key, sess] of this.sessions.entries()) {
      if (nowMs > sess.expiresAtMs || (idleMs > 0 && nowMs - sess.lastSeenMs > idleMs)) {
        this.sessions.delete(key);
      }
    }
  }

  async pruneAsync(nowMs: number, idleMs: number): Promise<void> {
    this.prune(nowMs, idleMs);
  }
}

/** Minimum interval between PostgreSQL last_seen_at writes for the same active session. */
const TOUCH_PERSIST_INTERVAL_MS = 15_000;

/**
 * PostgreSQL-backed shared session store with a write-through local cache so synchronous callers
 * stay fast while multi-replica requests stay consistent via PostgreSQL `auth_sessions`.
 */
export class PostgresSessionStore implements SessionStore {
  readonly mode = 'postgres' as const;
  private readonly cache = new Map<string, SharedSessionRecord>();
  private readonly lastPersistedTouchMs = new Map<string, number>();
  private readonly dbStore: DatabaseStore;

  constructor(dbStore: DatabaseStore) {
    this.dbStore = dbStore;
  }

  async hydrate(nowMs: number, idleMs: number): Promise<void> {
    if (!this.dbStore.isPostgresActive()) return;
    try {
      const rows = await this.dbStore.listActiveAuthSessions(nowMs, idleMs);
      this.cache.clear();
      for (const row of rows) {
        this.cache.set(row.tokenHash, row);
        this.lastPersistedTouchMs.set(row.tokenHash, row.lastSeenMs);
      }
    } catch (err) {
      logger.warn('database', 'Unable to hydrate auth_sessions from PostgreSQL', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  get(tokenHash: string): SharedSessionRecord | null {
    return this.cache.get(tokenHash) ?? null;
  }

  async getAsync(tokenHash: string): Promise<SharedSessionRecord | null> {
    if (this.dbStore.isPostgresActive()) {
      try {
        const remote = await this.dbStore.getAuthSession(tokenHash);
        if (!remote) {
          this.cache.delete(tokenHash);
          this.lastPersistedTouchMs.delete(tokenHash);
          return null;
        }
        this.cache.set(tokenHash, remote);
        return remote;
      } catch (err) {
        logger.warn('database', 'Falling back to cached session lookup after PostgreSQL error', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return this.get(tokenHash);
  }

  async set(session: SharedSessionRecord): Promise<void> {
    this.cache.set(session.tokenHash, { ...session });
    this.lastPersistedTouchMs.set(session.tokenHash, session.lastSeenMs);
    if (this.dbStore.isPostgresActive()) {
      await this.dbStore.upsertAuthSession(session);
    }
  }

  touch(tokenHash: string, lastSeenMs: number): void {
    const existing = this.cache.get(tokenHash);
    if (existing) existing.lastSeenMs = lastSeenMs;
    const lastWrite = this.lastPersistedTouchMs.get(tokenHash) ?? 0;
    if (this.dbStore.isPostgresActive() && lastSeenMs - lastWrite >= TOUCH_PERSIST_INTERVAL_MS) {
      this.lastPersistedTouchMs.set(tokenHash, lastSeenMs);
      void this.dbStore.touchAuthSession(tokenHash, lastSeenMs).catch(() => {});
    }
  }

  delete(tokenHash: string): boolean {
    const existed = this.cache.delete(tokenHash);
    this.lastPersistedTouchMs.delete(tokenHash);
    if (this.dbStore.isPostgresActive()) {
      void this.dbStore.deleteAuthSession(tokenHash).catch(() => {});
    }
    return existed;
  }

  async deleteAsync(tokenHash: string): Promise<boolean> {
    const existedLocal = this.cache.delete(tokenHash);
    this.lastPersistedTouchMs.delete(tokenHash);
    if (this.dbStore.isPostgresActive()) {
      const existedRemote = await this.dbStore.deleteAuthSession(tokenHash);
      return existedLocal || existedRemote;
    }
    return existedLocal;
  }

  deleteByUser(userId: string, keepTokenHash?: string): number {
    let removed = 0;
    for (const [key, sess] of this.cache.entries()) {
      if (sess.userId === userId && key !== keepTokenHash) {
        this.cache.delete(key);
        this.lastPersistedTouchMs.delete(key);
        removed += 1;
      }
    }
    if (this.dbStore.isPostgresActive()) {
      void this.dbStore.deleteAuthSessionsForUser(userId, keepTokenHash).catch(() => {});
    }
    return removed;
  }

  async deleteByUserAsync(userId: string, keepTokenHash?: string): Promise<number> {
    let removedLocal = 0;
    for (const [key, sess] of this.cache.entries()) {
      if (sess.userId === userId && key !== keepTokenHash) {
        this.cache.delete(key);
        this.lastPersistedTouchMs.delete(key);
        removedLocal += 1;
      }
    }
    if (this.dbStore.isPostgresActive()) {
      const removedRemote = await this.dbStore.deleteAuthSessionsForUser(userId, keepTokenHash);
      return Math.max(removedLocal, removedRemote);
    }
    return removedLocal;
  }

  listByUser(userId: string): SharedSessionRecord[] {
    const out: SharedSessionRecord[] = [];
    for (const sess of this.cache.values()) {
      if (sess.userId === userId) out.push(sess);
    }
    return out;
  }

  prune(nowMs: number, idleMs: number): void {
    for (const [key, sess] of this.cache.entries()) {
      if (nowMs > sess.expiresAtMs || (idleMs > 0 && nowMs - sess.lastSeenMs > idleMs)) {
        this.cache.delete(key);
        this.lastPersistedTouchMs.delete(key);
      }
    }
    if (this.dbStore.isPostgresActive()) {
      void this.dbStore.pruneAuthSessions(nowMs, idleMs).catch(() => {});
    }
  }

  async pruneAsync(nowMs: number, idleMs: number): Promise<void> {
    for (const [key, sess] of this.cache.entries()) {
      if (nowMs > sess.expiresAtMs || (idleMs > 0 && nowMs - sess.lastSeenMs > idleMs)) {
        this.cache.delete(key);
        this.lastPersistedTouchMs.delete(key);
      }
    }
    if (this.dbStore.isPostgresActive()) {
      await this.dbStore.pruneAuthSessions(nowMs, idleMs);
    }
  }
}

/**
 * Storage contract for API rate-limit buckets (Issue #4).
 */
export interface RateLimitStore {
  readonly mode: 'memory' | 'postgres';
  consume(key: string, windowMs: number, nowMs: number): Promise<StoredRateLimitResult> | StoredRateLimitResult;
}

/** Single-process in-memory rate-limit store. */
export class InMemoryRateLimitStore implements RateLimitStore {
  readonly mode = 'memory' as const;
  private readonly buckets = new Map<string, StoredRateLimitResult>();

  consume(key: string, windowMs: number, nowMs: number): StoredRateLimitResult {
    let bucket = this.buckets.get(key);
    if (!bucket || nowMs >= bucket.resetAtMs) {
      bucket = { count: 0, resetAtMs: nowMs + windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (this.buckets.size > 1000) {
      for (const [k, b] of this.buckets.entries()) {
        if (nowMs >= b.resetAtMs) this.buckets.delete(k);
      }
    }
    return { count: bucket.count, resetAtMs: bucket.resetAtMs };
  }
}

const RATE_LIMIT_PRUNE_INTERVAL_MS = 60_000;

/**
 * PostgreSQL-backed rate-limit store sharing fixed-window counters across all replicas.
 * Falls back to local memory if PostgreSQL is temporarily unavailable so requests are never stuck.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  readonly mode = 'postgres' as const;
  private readonly dbStore: DatabaseStore;
  private readonly fallback = new InMemoryRateLimitStore();
  private lastPruneMs = 0;

  constructor(dbStore: DatabaseStore) {
    this.dbStore = dbStore;
  }

  async consume(key: string, windowMs: number, nowMs: number): Promise<StoredRateLimitResult> {
    if (!this.dbStore.isPostgresActive()) {
      return this.fallback.consume(key, windowMs, nowMs);
    }
    try {
      const result = await this.dbStore.consumeRateLimitBucket(key, windowMs, nowMs);
      if (nowMs - this.lastPruneMs >= RATE_LIMIT_PRUNE_INTERVAL_MS) {
        this.lastPruneMs = nowMs;
        void this.dbStore.pruneRateLimitBuckets(nowMs).catch(() => {});
      }
      return result;
    } catch (err) {
      logger.warn('database', 'Rate-limit bucket fell back to memory after PostgreSQL error', {
        error: err instanceof Error ? err.message : String(err),
      });
      return this.fallback.consume(key, windowMs, nowMs);
    }
  }
}

export function createSessionStore(dbStore?: DatabaseStore | null): SessionStore {
  return dbStore?.isPostgresActive() ? new PostgresSessionStore(dbStore) : new InMemorySessionStore();
}

export function createRateLimitStore(dbStore?: DatabaseStore | null): RateLimitStore {
  return dbStore?.isPostgresActive() ? new PostgresRateLimitStore(dbStore) : new InMemoryRateLimitStore();
}
