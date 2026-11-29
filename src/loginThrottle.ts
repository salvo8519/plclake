/**
 * Per-account login throttle. The per-IP rate limit stops one client from guessing quickly, but a
 * distributed guesser rotates addresses; this throttle slows guessing against one account wherever
 * it comes from. It backs off exponentially instead of locking the account, so an attacker cannot
 * lock the real user out for long: after `freeAttempts` failures every further attempt must wait
 * 2^(n - freeAttempts) seconds (capped), and a successful login clears the record.
 */
export interface LoginThrottleOptions {
  freeAttempts?: number;
  maxDelaySec?: number;
  maxTrackedAccounts?: number;
  /** Failures older than this are forgotten. */
  windowMs?: number;
}

interface FailureRecord {
  failures: number;
  lastFailureMs: number;
}

export class LoginThrottle {
  private readonly failures = new Map<string, FailureRecord>();
  private readonly freeAttempts: number;
  private readonly maxDelaySec: number;
  private readonly maxTrackedAccounts: number;
  private readonly windowMs: number;

  constructor(options: LoginThrottleOptions = {}) {
    this.freeAttempts = options.freeAttempts ?? 5;
    this.maxDelaySec = options.maxDelaySec ?? 900;
    this.maxTrackedAccounts = options.maxTrackedAccounts ?? 10_000;
    this.windowMs = options.windowMs ?? 60 * 60 * 1000;
  }

  private key(email: string): string {
    return email.trim().toLowerCase();
  }

  /** Seconds the caller must still wait before this account may be tried again (0 = allowed). */
  retryAfterSec(email: string, nowMs = Date.now()): number {
    const record = this.failures.get(this.key(email));
    if (!record) return 0;
    if (nowMs - record.lastFailureMs > this.windowMs) {
      this.failures.delete(this.key(email));
      return 0;
    }
    if (record.failures < this.freeAttempts) return 0;
    const delaySec = Math.min(2 ** (record.failures - this.freeAttempts), this.maxDelaySec);
    const readyAtMs = record.lastFailureMs + delaySec * 1000;
    return readyAtMs > nowMs ? Math.ceil((readyAtMs - nowMs) / 1000) : 0;
  }

  recordFailure(email: string, nowMs = Date.now()): void {
    const key = this.key(email);
    const previous = this.failures.get(key);
    const fresh = !previous || nowMs - previous.lastFailureMs > this.windowMs;
    this.failures.delete(key);
    this.failures.set(key, { failures: fresh ? 1 : previous.failures + 1, lastFailureMs: nowMs });
    if (this.failures.size > this.maxTrackedAccounts) {
      const oldest = this.failures.keys().next().value;
      if (oldest !== undefined) this.failures.delete(oldest);
    }
  }

  recordSuccess(email: string): void {
    this.failures.delete(this.key(email));
  }
}
