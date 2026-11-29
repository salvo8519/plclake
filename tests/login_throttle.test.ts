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
});
