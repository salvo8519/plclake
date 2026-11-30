import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthAuditManager } from '../src/authAudit.ts';
import type { DatabaseStore } from '../src/db.ts';
import { logger } from '../src/logger.ts';
import { metricsRegistry } from '../src/observability.ts';

/**
 * With PostgreSQL active, users, the role matrix and the audit log live in the database: a
 * failed write there must be logged and counted in /metrics, never ignored.
 */
const GAUGES = {
  dbConnected: true,
  activeConnectionsCount: 0,
  featureRowsStored: 0,
  plantFaultWindows: 0,
  plantOeeAvailabilityPct: null,
};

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
    const metrics = metricsRegistry.renderPrometheusText(GAUGES);
    expect(metrics).toMatch(/telemetry_persistence_failures_total\{[^}]*store="auth_users"[^}]*\} [1-9]/);

    // An audit entry that cannot reach PostgreSQL is reported too.
    await manager.recordAudit({
      actor: 'admin@plant.local',
      actorRole: 'admin',
      action: 'TEST_ACTION',
      resource: '/test',
      status: 'ok',
      requestId: 'req-test',
      details: {},
    });
    expect(errorSpy.mock.calls.map(([, msg]) => msg)).toContain(
      'Writing an audit entry to PostgreSQL failed: kept in the local file only'
    );
    expect(metricsRegistry.renderPrometheusText(GAUGES)).toMatch(
      /telemetry_persistence_failures_total\{[^}]*store="audit_log"[^}]*\} [1-9]/
    );
    // The local mirror is still written.
    await expect(fs.stat(path.join(rootDir, '.state', 'users.json'))).resolves.toBeTruthy();
  });
});
