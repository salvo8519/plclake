import { describe, expect, it } from 'vitest';
import { LoginThrottle } from '../src/loginThrottle.ts';

describe('Per-account login throttle', () => {
  it('allows a few failures, then backs off exponentially, and resets on success', () => {
    const throttle = new LoginThrottle({ freeAttempts: 3, maxDelaySec: 60 });
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(throttle.retryAfterSec('Ops@plant.local', t0)).toBe(0);
      throttle.recordFailure('ops@plant.local', t0);
    }
    expect(throttle.retryAfterSec('ops@plant.local', t0)).toBe(1);
    throttle.recordFailure('ops@plant.local', t0 + 1000);
    expect(throttle.retryAfterSec('ops@plant.local', t0 + 1000)).toBe(2);
    for (let i = 0; i < 20; i += 1) throttle.recordFailure('ops@plant.local', t0 + 2000);
    expect(throttle.retryAfterSec('ops@plant.local', t0 + 2000)).toBe(60);
    throttle.recordSuccess('ops@plant.local');
    expect(throttle.retryAfterSec('ops@plant.local', t0 + 2000)).toBe(0);
  });

  it('forgets failures after the window and keeps a bounded number of accounts', () => {
    const throttle = new LoginThrottle({ freeAttempts: 1, windowMs: 1000, maxTrackedAccounts: 2 });
    throttle.recordFailure('a@x', 0);
    throttle.recordFailure('a@x', 0);
    expect(throttle.retryAfterSec('a@x', 10)).toBeGreaterThan(0);
    expect(throttle.retryAfterSec('a@x', 5000)).toBe(0);
    throttle.recordFailure('b@x', 0);
    throttle.recordFailure('c@x', 0);
    throttle.recordFailure('d@x', 0);
    throttle.recordFailure('d@x', 0);
    expect(throttle.retryAfterSec('d@x', 10)).toBeGreaterThan(0);
  });

  it('keeps the account under attack when random addresses fill the table', () => {
    const throttle = new LoginThrottle({ freeAttempts: 2, maxTrackedAccounts: 3 });
    for (let i = 0; i < 4; i += 1) throttle.recordFailure('admin@plant.local', 0);
    for (let i = 0; i < 50; i += 1) throttle.recordFailure(`random-${i}@x`, 0);
    expect(throttle.retryAfterSec('admin@plant.local', 10)).toBeGreaterThan(0);
  });

  it('lets only one password check per account run at a time', () => {
    const throttle = new LoginThrottle({ freeAttempts: 3 });
    expect(throttle.begin('ops@plant.local')).toBe(0);
    expect(throttle.begin('OPS@plant.local')).toBe(1);
    expect(throttle.begin('other@plant.local')).toBe(0);
    throttle.finish('ops@plant.local');
    expect(throttle.begin('ops@plant.local')).toBe(0);
  });
});

describe('Concurrent account operations', () => {
  it('cannot run more checks than the free attempts by sending them all at once', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { AuthAuditManager } = await import('../src/authAudit.ts');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-throttle-'));
    try {
      const manager = new AuthAuditManager(dir);
      await manager.init();
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, () => manager.authenticateLoginThrottled('admin@plant.local', 'wrong-guess-123'))
      );
      const checked = outcomes.filter((o) => o.status === 'invalid').length;
      expect(checked).toBe(1);
      expect(outcomes.filter((o) => o.status === 'throttled')).toHaveLength(19);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('creates one account when two requests for the same email arrive together', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { AuthAuditManager } = await import('../src/authAudit.ts');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-dup-user-'));
    try {
      const manager = new AuthAuditManager(dir);
      await manager.init();
      const input = { email: 'twin@plant.local', fullName: 'Twin', role: 'viewer' as const, password: 'TwinPassword2026!' };
      const results = await Promise.allSettled([manager.createUser(input), manager.createUser(input)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(manager.listUsers().filter((u) => u.email === 'twin@plant.local')).toHaveLength(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
