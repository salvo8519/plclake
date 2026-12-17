import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  formatPlantDateTime,
  plantDay,
  plantTimeZoneFunctionSql,
  resolvePlantTimeZone,
} from '../src/config/plantTimeZone.ts';
import { DatabaseStore } from '../src/db.ts';
import { SimulationRunManager } from '../src/simulationRunner.ts';

// Data are stored in UTC; PLANT_TIMEZONE decides how people see them. With UTC days the night
// shift of a plant in Italy was split across two days in the daily BI views, and the console
// showed a stop at 10:10 as 09:10.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('PLANT_TIMEZONE', () => {
  it('defaults to UTC and stops the server on an unknown or unsafe name', () => {
    expect(resolvePlantTimeZone(undefined)).toBe('UTC');
    expect(resolvePlantTimeZone('  ')).toBe('UTC');
    expect(resolvePlantTimeZone('Europe/Rome')).toBe('Europe/Rome');
    expect(() => resolvePlantTimeZone('Europe/Roma')).toThrow(/not an IANA time zone/);
    // The value is written into a SQL function: anything but the characters of IANA names is refused.
    expect(() => resolvePlantTimeZone("UTC'; DROP TABLE x; --")).toThrow(/not an IANA time zone/);
    expect(plantTimeZoneFunctionSql('Europe/Rome')).toContain("SELECT 'Europe/Rome'::TEXT");
  });

  it('cuts the day at plant midnight, also across the daylight saving change', () => {
    // 23:30 UTC is 00:30 of the next day in Italy in winter, 01:30 in summer.
    expect(plantDay('2026-12-17T23:30:00.000Z', 'Europe/Rome')).toBe('2026-12-18');
    expect(plantDay('2026-12-17T22:59:00.000Z', 'Europe/Rome')).toBe('2026-12-17');
    expect(plantDay('2026-07-01T22:30:00.000Z', 'Europe/Rome')).toBe('2026-07-02');
    expect(plantDay('2026-12-17T23:30:00.000Z', 'UTC')).toBe('2026-12-17');
  });

  it('writes alert times in plant time with the zone and the UTC time', () => {
    expect(formatPlantDateTime('2026-12-17T09:10:00.000Z', 'Europe/Rome')).toBe('2026-12-17 10:10:00 CET (09:10:00 UTC)');
    expect(formatPlantDateTime('2026-07-01T08:10:00.000Z', 'Europe/Rome')).toBe('2026-07-01 10:10:00 CEST (08:10:00 UTC)');
    expect(formatPlantDateTime('2026-12-17T09:10:00.000Z', 'UTC')).toBe('2026-12-17 09:10:00 UTC');
  });
});

/** Readings of one machine at 22:30 and 23:30 UTC: two plant days in Italy, one UTC day. */
function lateEveningReadings() {
  return ['2026-12-17T22:30:00.000Z', '2026-12-17T23:30:00.000Z'].map((timestamp, i) => ({
    event_id: `tz-${i}`,
    timestamp,
    machine_id: 'PRESS-01',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: 40, cycle_ms: 900 },
  }));
}

describe('Daily KPIs computed in memory', () => {
  it('group the windows by plant day and give the time zone', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-18T06:00:00.000Z') });
    vi.stubEnv('PLANT_TIMEZONE', 'Europe/Rome');
    const manager = new SimulationRunManager();
    manager.ingestExternalBatch(lateEveningReadings(), { windowMinutes: 5 });
    const rows = manager.getBusinessAnalyticsKpis();
    const days = rows.map((r) => [r.dt, r.observed_windows, r.time_zone]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(days).toEqual([
      ['2026-12-17', 1, 'Europe/Rome'],
      ['2026-12-18', 1, 'Europe/Rome'],
    ]);
    manager.stopAllRuns();
  });
});

const url = process.env.PLCLAKE_TEST_DATABASE_URL?.trim();

describe.skipIf(!url)('Daily BI view on PostgreSQL (real database)', () => {
  let admin: Pool;
  let store: DatabaseStore;

  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`
      DROP VIEW IF EXISTS vw_ba_plant_cost_kpi;
      DROP VIEW IF EXISTS vw_ba_controllo_gestione_daily;
      DROP TABLE IF EXISTS ml_machine_features;
    `);
  });

  afterAll(async () => {
    await store?.close();
    await admin?.end();
  });

  it('cuts the day at plant midnight and follows a change of PLANT_TIMEZONE after a restart', async () => {
    vi.stubEnv('PLANT_TIMEZONE', 'Europe/Rome');
    store = new DatabaseStore({ databaseUrl: url });
    await store.init();
    const base = {
      machine_id: 'TZ-PRESS',
      window_minutes: 60,
      dt: '2026-12-17',
      line_id: 'line-01',
      machine_type: 'plc-controller',
      domain: 'manufacturing' as const,
      sample_count: 10,
      valid_sample_ratio: 1,
      primary_metric_name: 'cycle_ms',
      primary_metric_unit: 'ms',
      primary_metric_mean: 900,
      primary_metric_p95: 950,
      primary_metric_max: 990,
      secondary_metric_name: 'vibration_mm_s',
      secondary_metric_unit: 'mm/s',
      secondary_metric_mean: 1,
      temp_mean: 40,
      temp_max: 42,
      vibration_mean: 1,
      vibration_p95: 1,
      vibration_max: 1,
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
      expected_sample_interval_sec: 360,
    };
    // Two windows of the UTC day 2026-12-17: 22:00 and 23:00 UTC (23:00 and 00:00 in Italy).
    await store.upsertFeatureRows([
      { ...base, window_start: '2026-12-17T22:00:00.000Z' },
      { ...base, window_start: '2026-12-17T23:00:00.000Z' },
    ] as never);

    const rome = await store.queryBaKpiDaily({ machineId: 'TZ-PRESS' });
    expect(rome.map((r) => [r.dt, r.observed_windows, r.time_zone])).toEqual([
      ['2026-12-18', 1, 'Europe/Rome'],
      ['2026-12-17', 1, 'Europe/Rome'],
    ]);

    // Restart with the default zone: the view follows without any migration.
    await store.close();
    vi.stubEnv('PLANT_TIMEZONE', '');
    store = new DatabaseStore({ databaseUrl: url });
    await store.init();
    const utc = await store.queryBaKpiDaily({ machineId: 'TZ-PRESS' });
    expect(utc.map((r) => [r.dt, r.observed_windows, r.time_zone])).toEqual([['2026-12-17', 2, 'UTC']]);
  });
});
