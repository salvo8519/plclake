import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseStore } from '../src/db.ts';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

/**
 * Data path against a real PostgreSQL (F1, F4, F5, F7, F10). Runs only when
 * PLCLAKE_TEST_DATABASE_URL points to a disposable database, for example:
 *   PLCLAKE_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/plclake_test npx vitest run tests/data_path_postgres.test.ts
 * The tables and views of the test database are dropped and recreated.
 */
const url = process.env.PLCLAKE_TEST_DATABASE_URL?.trim();

function row(overrides: Partial<MlFeatureRow>): MlFeatureRow {
  return {
    machine_id: 'M-1',
    window_start: '2026-11-22T06:00:00.000Z',
    window_minutes: 5,
    dt: '2026-11-22',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    domain: 'manufacturing',
    sample_count: 10,
    valid_sample_ratio: 1,
    primary_metric_name: 'cycle_ms',
    primary_metric_unit: 'ms',
    primary_metric_mean: 900,
    primary_metric_p95: 950,
    primary_metric_max: 990,
    secondary_metric_name: 'vibration_mm_s',
    secondary_metric_unit: 'mm/s',
    secondary_metric_mean: 1.1,
    temp_mean: 40,
    temp_max: 42,
    vibration_mean: 1.1,
    vibration_p95: 1.5,
    vibration_max: 1.7,
    cycle_ms_mean: 900,
    cycle_ms_std: 10,
    error_count: 0,
    fault_count: 0,
    degraded_count: 0,
    state_transitions_count: 0,
    time_in_fault_sec: 0,
    missing_heartbeat_count: 0,
    is_anomalous_window: 0,
    will_fail_next_window: null,
    dataset_version: 'v1.0.0',
    state_known_count: 10,
    availability_pct: 100,
    expected_sample_interval_sec: 30,
    ...overrides,
  };
}

describe.skipIf(!url)('PostgreSQL data path (real database)', () => {
  let admin: Pool;
  let store: DatabaseStore;

  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`
      DROP VIEW IF EXISTS vw_ba_plant_cost_kpi;
      DROP VIEW IF EXISTS vw_ba_controllo_gestione_daily;
      DROP TABLE IF EXISTS ml_machine_features;
      DROP TABLE IF EXISTS ingest_quarantine;
      DROP TABLE IF EXISTS control_plane_state;
    `);
    // State table of 1.2 and earlier: no write counter, one stored document.
    await admin.query(`
      CREATE TABLE control_plane_state (
        state_key TEXT PRIMARY KEY, payload_json JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO control_plane_state (state_key, payload_json) VALUES ('legacy_doc', '["v1.2"]');
    `);
    // A table created by an earlier version: NOT NULL temperatures, no new columns.
    await admin.query(`
      CREATE TABLE ml_machine_features (
        machine_id TEXT NOT NULL, window_start TIMESTAMPTZ NOT NULL, window_minutes INTEGER NOT NULL,
        dt DATE NOT NULL, line_id TEXT NOT NULL, machine_type TEXT NOT NULL,
        domain TEXT NOT NULL DEFAULT 'manufacturing', sample_count INTEGER NOT NULL,
        valid_sample_ratio DOUBLE PRECISION NOT NULL,
        primary_metric_name TEXT NOT NULL DEFAULT 'cycle_ms', primary_metric_unit TEXT NOT NULL DEFAULT 'ms',
        primary_metric_mean DOUBLE PRECISION NOT NULL DEFAULT 0, primary_metric_p95 DOUBLE PRECISION NOT NULL DEFAULT 0,
        primary_metric_max DOUBLE PRECISION NOT NULL DEFAULT 0,
        secondary_metric_name TEXT NOT NULL DEFAULT 'vibration_mm_s', secondary_metric_unit TEXT NOT NULL DEFAULT 'mm/s',
        secondary_metric_mean DOUBLE PRECISION NOT NULL DEFAULT 0,
        temp_mean DOUBLE PRECISION NOT NULL, temp_max DOUBLE PRECISION NOT NULL,
        vibration_mean DOUBLE PRECISION NOT NULL, vibration_p95 DOUBLE PRECISION NOT NULL, vibration_max DOUBLE PRECISION NOT NULL,
        cycle_ms_mean DOUBLE PRECISION NOT NULL, cycle_ms_std DOUBLE PRECISION NOT NULL,
        error_count INTEGER NOT NULL, fault_count INTEGER NOT NULL, degraded_count INTEGER NOT NULL,
        state_transitions_count INTEGER NOT NULL, time_in_fault_sec DOUBLE PRECISION NOT NULL,
        missing_heartbeat_count INTEGER NOT NULL, is_anomalous_window INTEGER NOT NULL, will_fail_next_window INTEGER,
        dataset_version TEXT NOT NULL DEFAULT 'v1.0.0', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (dt, machine_id, window_start, window_minutes)
      );
      INSERT INTO ml_machine_features VALUES
        ('LEGACY', '2026-11-20T06:00:00Z', 60, '2026-11-20', 'line-09', 'plc-controller', 'manufacturing', 100, 1,
         'cycle_ms', 'ms', 900, 950, 990, 'vibration_mm_s', 'mm/s', 1, 40, 42, 1, 1, 1, 900, 10,
         0, 1, 0, 0, 360, 0, 1, NULL, 'v1.0.0', NOW());
    `);
    store = new DatabaseStore({ databaseUrl: url });
    await store.init();
    // The bootstrap DDL must be idempotent on an upgraded table.
    await store.close();
    store = new DatabaseStore({ databaseUrl: url });
    await store.init();
  });

  afterAll(async () => {
    await store?.close();
    await admin?.end();
  });

  it('upgrades an existing table and keeps the availability of legacy rows', async () => {
    const rows = await store.queryBaKpiDaily({ machineId: 'LEGACY' });
    expect(rows).toHaveLength(1);
    // Legacy rows have no state_known_count: every reading had a known state.
    expect(rows[0].availability_oee_pct).toBe(90);
  });

  it('accepts null temperatures and reports null availability when no state is known', async () => {
    await store.upsertFeatureRows([
      row({ machine_id: 'NOSTATE', temp_mean: null, temp_max: null, state_known_count: 0, availability_pct: null }),
    ]);
    const [kpi] = await store.queryBaKpiDaily({ machineId: 'NOSTATE' });
    expect(kpi.availability_oee_pct).toBeNull();
    expect(kpi.avg_temp_c).toBeNull();
    const cost = await admin.query("SELECT avg_availability_pct FROM vw_ba_plant_cost_kpi WHERE line_id = 'line-01'");
    expect(cost.rows[0].avg_availability_pct).toBeNull();
  });

  it('accepts null optional channels with per-channel counts and reads them back for merging', async () => {
    await store.upsertFeatureRows([
      row({
        machine_id: 'NOCHAN',
        secondary_metric_mean: null,
        vibration_mean: null,
        vibration_p95: null,
        vibration_max: null,
        cycle_ms_mean: null,
        cycle_ms_std: null,
        temp_mean: null,
        temp_max: null,
        temp_sample_count: 0,
        secondary_sample_count: 0,
        vibration_sample_count: 0,
        cycle_sample_count: 0,
      }),
    ]);
    const [stored] = await store.fetchFeatureRows([
      { dt: '2026-11-22', machine_id: 'NOCHAN', window_start: '2026-11-22T06:00:00.000Z', window_minutes: 5 },
    ]);
    expect(stored.secondary_metric_mean).toBeNull();
    expect(stored.vibration_mean).toBeNull();
    expect(stored.vibration_p95).toBeNull();
    expect(stored.vibration_max).toBeNull();
    expect(stored.cycle_ms_mean).toBeNull();
    expect(stored.cycle_ms_std).toBeNull();
    expect(stored.vibration_sample_count).toBe(0);
    expect(stored.cycle_sample_count).toBe(0);
    expect(stored.secondary_sample_count).toBe(0);
    expect(stored.temp_sample_count).toBe(0);
    const [kpi] = await store.queryBaKpiDaily({ machineId: 'NOCHAN' });
    expect(kpi.total_samples).toBe(10);
  });

  it('reads a legacy row without per-channel counts as absent counts', async () => {
    const [legacy] = await store.fetchFeatureRows([
      { dt: '2026-11-20', machine_id: 'LEGACY', window_start: '2026-11-20T06:00:00.000Z', window_minutes: 60 },
    ]);
    expect(legacy.vibration_mean).toBe(1);
    expect(legacy.vibration_sample_count).toBeUndefined();
    expect(legacy.cycle_sample_count).toBeUndefined();
  });

  it('never lets a simulated row replace a real one, and keeps simulated rows out of the views', async () => {
    await store.upsertFeatureRows([row({ machine_id: 'SHARED', sample_count: 7 })]);
    await store.upsertFeatureRows([row({ machine_id: 'SHARED', sample_count: 99 })], { simulated: true });
    await store.upsertFeatureRows([row({ machine_id: 'SIMONLY', sample_count: 5 })], { simulated: true });
    const stored = await admin.query(
      "SELECT machine_id, sample_count, is_simulated FROM ml_machine_features WHERE machine_id IN ('SHARED', 'SIMONLY') ORDER BY machine_id"
    );
    expect(stored.rows).toEqual([
      { machine_id: 'SHARED', sample_count: 7, is_simulated: false },
      { machine_id: 'SIMONLY', sample_count: 5, is_simulated: true },
    ]);
    expect(await store.queryBaKpiDaily({ machineId: 'SIMONLY' })).toHaveLength(0);
    expect(await store.queryBaKpiDaily({ machineId: 'SIMONLY', includeSimulated: true })).toHaveLength(1);
    // A real row replaces a simulated one.
    await store.upsertFeatureRows([row({ machine_id: 'SIMONLY', sample_count: 3 })]);
    const replaced = await admin.query("SELECT sample_count, is_simulated FROM ml_machine_features WHERE machine_id = 'SIMONLY'");
    expect(replaced.rows[0]).toEqual({ sample_count: 3, is_simulated: false });
  });

  it('reads back stored rows by key for merging (real rows only)', async () => {
    const found = await store.fetchFeatureRows([
      { dt: '2026-11-22', machine_id: 'SHARED', window_start: '2026-11-22T06:00:00.000Z', window_minutes: 5 },
      { dt: '2026-11-22', machine_id: 'MISSING', window_start: '2026-11-22T06:00:00.000Z', window_minutes: 5 },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].window_start).toBe('2026-11-22T06:00:00.000Z');
    expect(found[0].dt).toBe('2026-11-22');
    expect(found[0].sample_count).toBe(7);
    expect(found[0].state_known_count).toBe(10);
  });

  it('pages KPI rows with limit and offset', async () => {
    const machines = Array.from({ length: 7 }, (_, i) => row({ machine_id: `PAGE-${i}`, line_id: 'line-page' }));
    await store.upsertFeatureRows(machines);
    const first = await store.queryBaKpiDaily({ lineId: 'line-page', limit: 3, offset: 0 });
    const last = await store.queryBaKpiDaily({ lineId: 'line-page', limit: 3, offset: 6 });
    expect(first.map((r) => r.machine_id)).toEqual(['PAGE-0', 'PAGE-1', 'PAGE-2']);
    expect(last.map((r) => r.machine_id)).toEqual(['PAGE-6']);
  });

  it('stores quarantine records with a bounded retention', async () => {
    const now = new Date().toISOString();
    const written = await store.insertQuarantineRecords([
      { quarantine_id: 'aaaaaaaaaaaaaaaa', quarantined_at: now, source: 'http_ingest', error_reason: 'missing_primary_metric', raw_payload: '{"a":1}', run_id: 'ingest-1' },
      { quarantine_id: 'aaaaaaaaaaaaaaaa', quarantined_at: now, source: 'http_ingest', error_reason: 'missing_primary_metric', raw_payload: '{"a":1}', run_id: 'ingest-1' },
      { quarantine_id: 'bbbbbbbbbbbbbbbb', quarantined_at: '2020-01-01T00:00:00Z', source: 'http_ingest', error_reason: 'old', raw_payload: 'x'.repeat(10_000), run_id: 'ingest-1' },
    ]);
    expect(written).toBe(2);
    const big = await admin.query("SELECT length(raw_payload) AS len FROM ingest_quarantine WHERE quarantine_id = 'bbbbbbbbbbbbbbbb'");
    expect(Number(big.rows[0].len)).toBeLessThanOrEqual(4096 + 64);
    const pruned = await store.pruneQuarantine();
    expect(pruned).toBe(1);
    const page = await store.queryQuarantine({ limit: 10, offset: 0 });
    expect(page.map((q) => q.quarantine_id)).toEqual(['aaaaaaaaaaaaaaaa']);
    const recent = await store.queryQuarantine({ since: new Date(Date.now() - 60_000).toISOString(), reason: 'missing_primary_metric' });
    expect(recent.map((q) => q.quarantine_id)).toEqual(['aaaaaaaaaaaaaaaa']);
    expect(await store.queryQuarantine({ since: new Date(Date.now() + 60_000).toISOString() })).toEqual([]);
  });

  it('deletes audit entries older than the retention and counts the rest', async () => {
    await admin.query('DELETE FROM audit_log');
    const entry = (id: string, timestamp: string) => ({
      id,
      timestamp,
      actor: 'admin@plant.local',
      actorRole: 'admin',
      action: 'TEST',
      resource: '/test',
      status: 'ok' as const,
      requestId: id,
      details: {},
    });
    await store.insertAuditLog(entry('aud-recent', new Date().toISOString()));
    await store.insertAuditLog(entry('aud-old', '2020-01-01T00:00:00Z'));
    expect(await store.pruneAuditLog(0)).toBe(0);
    expect(await store.countAuditLog()).toBe(2);
    expect(await store.pruneAuditLog(30)).toBe(1);
    expect(await store.countAuditLog()).toBe(1);
  });

  it('saves a state document only over the version it read (compare and set)', async () => {
    // A document written by 1.2 reads as version 0 and can be taken over from there once.
    expect(await store.getStateWithVersion('legacy_doc')).toEqual({ payload: ['v1.2'], version: 0 });
    expect(await store.saveStateIfVersion('legacy_doc', ['v1.3'], 0)).toBe(1);
    expect(await store.saveStateIfVersion('legacy_doc', ['stale'], 0)).toBeNull();
    // An unconditional write moves the counter too, so a writer that read version 1 is refused.
    await store.saveState('legacy_doc', ['other writer']);
    expect(await store.getStateVersion('legacy_doc')).toBe(2);
    expect(await store.saveStateIfVersion('legacy_doc', ['stale'], 1)).toBeNull();
    expect((await store.getStateWithVersion('legacy_doc')).payload).toEqual(['other writer']);
    // A new document is created at version 1, once.
    expect(await store.saveStateIfVersion('new_doc', ['a'], 0)).toBe(1);
    expect(await store.saveStateIfVersion('new_doc', ['b'], 0)).toBeNull();
  });

  it('keeps a password reset made while the server runs (user accounts in PostgreSQL)', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { AuthAuditManager } = await import('../src/authAudit.ts');
    await admin.query(`DELETE FROM control_plane_state WHERE state_key = 'auth_users'`);
    const serverDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-pg-users-'));
    const cliDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-pg-cli-'));
    try {
      const server = new AuthAuditManager(serverDir, store);
      await server.init(); // seeds the built-in accounts into PostgreSQL
      const cliStore = new DatabaseStore({ databaseUrl: url });
      await cliStore.init();
      const cli = new AuthAuditManager(cliDir, cliStore);
      await cli.init({ seedIfEmpty: false });
      const ctx = { actor: 'cli:admin-reset', actorRole: 'system', requestId: 'r1' };
      expect(await cli.resetPassword('admin@plant.local', 'Recovered-Admin-2026!', ctx)).not.toBeNull();
      await cli.flush();
      await cliStore.close();
      // The server's next write first reloads the accounts: the reset is kept, not overwritten.
      await server.createUser({ email: 'pg-user@plant.local', fullName: 'PG', role: 'viewer', password: 'Pg-Viewer-2026!' });
      expect(await server.authenticateLogin('admin@plant.local', 'Recovered-Admin-2026!')).not.toBeNull();
      const stored = await store.getStateWithVersion<Array<{ email: string }>>('auth_users');
      expect(stored.payload?.some((u) => u.email === 'pg-user@plant.local')).toBe(true);
      await server.flush();
    } finally {
      await fs.rm(serverDir, { recursive: true, force: true });
      await fs.rm(cliDir, { recursive: true, force: true });
    }
  });
});
