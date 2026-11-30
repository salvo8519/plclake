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
  /** Accounts with a password check in progress (see begin()). */
  private readonly inFlight = new Set<string>();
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

  /**
   * Starts a password check for the account: returns 0 when it may proceed (the caller must then
   * call finish()), otherwise the seconds to wait. Only one check per account runs at a time.
   * Password hashing is asynchronous, so without this a burst of parallel guesses would all pass
   * retryAfterSec() before the first failure is recorded and escape the throttle.
   */
  begin(email: string, nowMs = Date.now()): number {
    const key = this.key(email);
    if (this.inFlight.has(key)) return 1;
    const wait = this.retryAfterSec(email, nowMs);
    if (wait > 0) return wait;
    this.inFlight.add(key);
    return 0;
  }

  /** Ends the check started by begin(). */
  finish(email: string): void {
    this.inFlight.delete(this.key(email));
  }

  recordFailure(email: string, nowMs = Date.now()): void {
    const key = this.key(email);
    const previous = this.failures.get(key);
    const fresh = !previous || nowMs - previous.lastFailureMs > this.windowMs;
    this.failures.delete(key);
    this.failures.set(key, { failures: fresh ? 1 : previous.failures + 1, lastFailureMs: nowMs });
    if (this.failures.size > this.maxTrackedAccounts) {
      // Evict the oldest account that is not being slowed down; only when every tracked account
      // is, the oldest one. A flood of failures on random addresses then cannot push out the
      // record of the account under attack and reset its delay.
      let victim: string | undefined;
      for (const [candidate, record] of this.failures) {
        if (record.failures < this.freeAttempts) {
          victim = candidate;
          break;
        }
      }
      victim ??= this.failures.keys().next().value;
      if (victim !== undefined) this.failures.delete(victim);
    }
  }

  recordSuccess(email: string): void {
    this.failures.delete(this.key(email));
  }
}
