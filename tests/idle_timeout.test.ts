import { describe, expect, it } from 'vitest';
import { isIdleExpired } from '../src/utils/idleTimeout.ts';

describe('console idle timeout (CR 2.5)', () => {
  it('expires only after the configured minutes without input', () => {
    const start = 1_000_000;
    expect(isIdleExpired(start, start + 29 * 60_000, 30)).toBe(false);
    expect(isIdleExpired(start, start + 30 * 60_000, 30)).toBe(true);
  });

  it('never expires when the timeout is 0', () => {
    expect(isIdleExpired(0, Number.MAX_SAFE_INTEGER, 0)).toBe(false);
  });
});
