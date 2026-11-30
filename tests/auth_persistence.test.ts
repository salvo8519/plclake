import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthAuditManager } from '../src/authAudit.ts';
import type { DatabaseStore } from '../src/db.ts';
import { logger } from '../src/logger.ts';

/**
 * With PostgreSQL active, users and the role matrix are read from the database at start: a
 * failed write there loses the change at the next restart, so it must be logged, never ignored.
 */
describe('auth state persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs a failed PostgreSQL write and read of the users', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-auth-persist-'));
    const failingDb = {
      isPostgresActive: () => true,
      getState: async () => {
        throw new Error('connection reset');
      },
      saveState: async () => {
        throw new Error('connection reset');
      },
    } as unknown as DatabaseStore;
    const errorSpy = vi.spyOn(logger, 'error');

    const manager = new AuthAuditManager(rootDir, failingDb);
    await manager.init();
    const errors = errorSpy.mock.calls.map(([, msg]) => msg);

    expect(errors).toContain('Reading auth_users from PostgreSQL failed: using the local file');
    expect(errors).toContain('Saving auth_users to PostgreSQL failed: the change is not durable');
    // The local mirror is still written.
    await expect(fs.stat(path.join(rootDir, '.state', 'users.json'))).resolves.toBeTruthy();
  });
});
