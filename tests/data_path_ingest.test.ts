import { afterEach, describe, expect, it, vi } from 'vitest';
import { IngestBatchStrictSchema } from '../src/apiSchemas.ts';
import type { DatabaseStore } from '../src/db.ts';
import { SimulationRunManager } from '../src/simulationRunner.ts';
import type { LiveRunConfig, MlFeatureRow, QuarantineRecord } from '../src/types/pipeline.ts';

/**
 * Functional behaviour of the server data path: validation of external events (F1, F2, F11),
 * data quality against the source interval (F3), separation of simulated and real data (F5),
 * job configuration changes on the ingest stream (F6), persistence of every window (F7) and of
 * quarantine records (F10). PostgreSQL is replaced by an in-memory fake with the same contract.
 */

type FeatureKey = string;
const keyOf = (r: Pick<MlFeatureRow, 'dt' | 'machine_id' | 'window_start' | 'window_minutes'>): FeatureKey =>
  `${r.dt}|${r.machine_id}|${r.window_start}|${r.window_minutes}`;

class FakeDb {
  rows = new Map<FeatureKey, MlFeatureRow & { is_simulated: boolean }>();
  quarantine: Array<QuarantineRecord & { run_id: string }> = [];
  upsertCalls = 0;
  isPostgresActive() {
    return true;
  }
  isConfigured() {
    return true;
  }
  async upsertFeatureRows(rows: MlFeatureRow[], options: { simulated?: boolean } | string = {}) {
    this.upsertCalls += 1;
    const simulated = typeof options === 'object' && options.simulated === true;
    let written = 0;
    for (const row of rows) {
      const existing = this.rows.get(keyOf(row));
      // Same guard as the SQL upsert: simulated rows never replace real rows.
      if (existing && simulated && !existing.is_simulated) continue;
      this.rows.set(keyOf(row), { ...row, is_simulated: simulated });
      written += 1;
    }
    return written;
  }
  async fetchFeatureRows(keys: Array<Pick<MlFeatureRow, 'dt' | 'machine_id' | 'window_start' | 'window_minutes'>>) {
    return keys
      .map((k) => this.rows.get(keyOf(k)))
      .filter((r): r is MlFeatureRow & { is_simulated: boolean } => r !== undefined && !r.is_simulated);
  }
  async insertQuarantineRecords(records: Array<QuarantineRecord & { run_id: string }>) {
    this.quarantine.push(...records);
    return records.length;
  }
  async pruneQuarantine() {
    return 0;
  }
}

function asDb(fake: FakeDb): DatabaseStore {
  return fake as unknown as DatabaseStore;
}

const BASE_MS = Date.UTC(2026, 10, 29, 10, 0, 0);

function iso(offsetSec: number): string {
  return new Date(BASE_MS + offsetSec * 1000).toISOString();
}

function plcEvent(i: number, overrides: Record<string, unknown> = {}) {
  return {
    event_id: `evt-${i}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: iso(i),
    machine_id: 'PLC-01',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: 40, cycle_ms: 900 },
    ...overrides,
  };
}

const ONE_MINUTE: Partial<LiveRunConfig> = { windowMinutes: 1 };

function ingestFeatures(manager: SimulationRunManager): MlFeatureRow[] {
  return manager.getIngestSnapshot()?.features ?? [];
}

afterEach(() => {
  vi.useRealTimers();
});

describe('F2: primary channel of the machine type, temp_c optional', () => {
  it('accepts a power meter reading without temp_c and keeps temperature aggregates null', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const result = manager.ingestExternalBatch(
      [
        {
          event_id: 'pm-1',
          timestamp: iso(5),
          machine_id: 'PM-01',
          line_id: 'line-01',
          machine_type: 'power-meter',
          state: 'RUNNING',
          metrics: { power_kw: 120.5, frequency_hz: 50 },
        },
      ],
      ONE_MINUTE
    );
    expect(result.accepted).toBe(1);
    expect(result.quarantined).toBe(0);
    const [row] = ingestFeatures(manager);
    expect(row.primary_metric_name).toBe('power_kw');
    expect(row.primary_metric_mean).toBe(120.5);
    expect(row.temp_mean).toBeNull();
    expect(row.temp_max).toBeNull();
    manager.stopAllRuns();
  });

  it('quarantines a reading without the primary channel instead of using temperature', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const result = manager.ingestExternalBatch(
      [
        {
          event_id: 'pm-2',
          timestamp: iso(5),
          machine_id: 'PM-01',
          line_id: 'line-01',
          machine_type: 'power-meter',
          state: 'RUNNING',
          metrics: { temp_c: 41 },
        },
        // Flat metrics (permissive tier) follow the same rule.
        { event_id: 'pm-3', timestamp: iso(6), machine_id: 'PM-01', machine_type: 'power-meter', temp_c: 41 },
      ],
      ONE_MINUTE
    );
    expect(result.accepted).toBe(0);
    expect(result.quarantined).toBe(2);
    const reasons = manager.getIngestSnapshot()?.quarantineRecords.map((q) => q.error_reason);
    expect(reasons).toEqual(['missing_primary_metric', 'missing_primary_metric']);
    expect(ingestFeatures(manager)).toHaveLength(0);
    manager.stopAllRuns();
  });

  it('still range-checks temp_c when it is present', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const result = manager.ingestExternalBatch(
      [plcEvent(1, { metrics: { temp_c: 400, cycle_ms: 900 } }), plcEvent(2, { metrics: { temp_c: 'hot', cycle_ms: 900 } })],
      ONE_MINUTE
    );
    expect(result.quarantined).toBe(2);
    const reasons = manager.getIngestSnapshot()?.quarantineRecords.map((q) => q.error_reason);
    expect(reasons).toEqual(['invalid_or_out_of_range_temp', 'invalid_or_out_of_range_temp']);
    manager.stopAllRuns();
  });

  it('averages temperature only over the readings that carry it', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    manager.ingestExternalBatch(
      [plcEvent(1, { metrics: { temp_c: 40, cycle_ms: 900 } }), plcEvent(2, { metrics: { cycle_ms: 1100 } })],
      ONE_MINUTE
    );
    const [row] = ingestFeatures(manager);
    expect(row.sample_count).toBe(2);
    expect(row.temp_mean).toBe(40);
    expect(row.temp_max).toBe(40);
    expect(row.primary_metric_mean).toBe(1000);
    manager.stopAllRuns();
  });
});

describe('F1: optional state, unknown state is not availability', () => {
  it('accepts readings without state and reports availability as null', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const events = [1, 2, 3].map((i) => {
      const { state: _omit, ...rest } = plcEvent(i);
      return rest;
    });
    const result = manager.ingestExternalBatch(events, ONE_MINUTE);
    expect(result.accepted).toBe(3);
    const [row] = ingestFeatures(manager);
    expect(row.state_known_count).toBe(0);
    expect(row.fault_count).toBe(0);
    expect(row.availability_pct).toBeNull();
    const [kpi] = manager.getBusinessAnalyticsKpis();
    expect(kpi.availability_oee_pct).toBeNull();
    expect(manager.getIngestSnapshot()?.recentLogs[0].state).toBe('UNKNOWN');
    manager.stopAllRuns();
  });

  it('computes availability only over readings with a known state', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const { state: _omit, ...unknown } = plcEvent(3);
    manager.ingestExternalBatch(
      [
        plcEvent(1, { sample_interval_ms: 1000 }),
        plcEvent(2, { state: 'FAULT', sample_interval_ms: 1000 }),
        { ...unknown, sample_interval_ms: 1000 },
      ],
      ONE_MINUTE
    );
    const [row] = ingestFeatures(manager);
    expect(row.sample_count).toBe(3);
    expect(row.state_known_count).toBe(2);
    expect(row.fault_count).toBe(1);
    // FAULT at t=2 lasts until the next reading at t=3: 1 s over 60 s x 2/3 known.
    expect(row.time_in_fault_sec).toBe(1);
    expect(row.availability_pct).toBeCloseTo(100 * (1 - 1 / 40), 2);
    manager.stopAllRuns();
  });

  it('still quarantines a state that is not one of the known values', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const result = manager.ingestExternalBatch([plcEvent(1, { state: 'BROKEN' })], ONE_MINUTE);
    expect(result.quarantined).toBe(1);
    manager.stopAllRuns();
  });
});

describe('F3: data quality against the sampling interval of the source', () => {
  it('uses the declared sample_interval_ms', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    // 30 readings every 2 s, but the connection polls every second: half the samples are missing.
    const events = Array.from({ length: 30 }, (_, i) => plcEvent(i * 2, { sample_interval_ms: 1000 }));
    manager.ingestExternalBatch(events, ONE_MINUTE);
    const [row] = ingestFeatures(manager);
    expect(row.expected_sample_interval_sec).toBe(1);
    expect(row.missing_heartbeat_count).toBe(30);
    expect(row.valid_sample_ratio).toBe(0.5);
    manager.stopAllRuns();
  });

  it('falls back to the median observed interval in the window', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const events = Array.from({ length: 30 }, (_, i) => plcEvent(i * 2));
    manager.ingestExternalBatch(events, ONE_MINUTE);
    const [row] = ingestFeatures(manager);
    expect(row.expected_sample_interval_sec).toBe(2);
    expect(row.missing_heartbeat_count).toBe(0);
    expect(row.valid_sample_ratio).toBe(1);
    manager.stopAllRuns();
  });

  it('quarantines an invalid sample_interval_ms', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const result = manager.ingestExternalBatch([plcEvent(1, { sample_interval_ms: -5 })], ONE_MINUTE);
    expect(result.quarantined).toBe(1);
    expect(manager.getIngestSnapshot()?.quarantineRecords[0].error_reason).toBe('invalid_sample_interval');
    manager.stopAllRuns();
  });
});

describe('F5: simulated and real data never mix', () => {
  it('keeps ingestion in a dedicated run that a simulation does not touch', async () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const fake = new FakeDb();
    const manager = new SimulationRunManager(undefined, asDb(fake));
    const first = manager.ingestExternalBatch([plcEvent(1)], ONE_MINUTE);
    expect(first.runId.startsWith('ingest-')).toBe(true);

    const sim = manager.startRun({ machineCount: 2, durationMinutes: 1, speedMultiplier: 300, windowMinutes: 1 });
    expect(sim.runKind).toBe('simulation');
    vi.advanceTimersByTime(2000);

    const second = manager.ingestExternalBatch([plcEvent(2)], ONE_MINUTE);
    expect(second.runId).toBe(first.runId);
    const ingestRows = ingestFeatures(manager);
    expect(new Set(ingestRows.map((r) => r.machine_id))).toEqual(new Set(['PLC-01']));
    expect(ingestRows[0].sample_count).toBe(2);

    // Real-data KPIs exclude the simulation unless asked for.
    expect(manager.getBusinessAnalyticsKpis().every((k) => k.machine_id === 'PLC-01')).toBe(true);
    expect(manager.getBusinessAnalyticsKpis({ includeSimulated: true }).some((k) => k.is_simulated)).toBe(true);

    manager.stopRun(sim.runId);
    await manager.flush();
    const stored = [...fake.rows.values()];
    expect(stored.filter((r) => r.machine_id === 'PLC-01').every((r) => !r.is_simulated)).toBe(true);
    expect(stored.filter((r) => r.machine_id !== 'PLC-01').every((r) => r.is_simulated)).toBe(true);
    manager.stopAllRuns();
  });

  it('does not let a pause, resume or stop request turn the ingest run into a simulation', () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const manager = new SimulationRunManager();
    const { runId } = manager.ingestExternalBatch([plcEvent(1)], ONE_MINUTE);
    manager.pauseRun(runId);
    manager.resumeRun(runId);
    vi.advanceTimersByTime(5000);
    manager.stopRun(runId);
    const snap = manager.getIngestSnapshot();
    expect(snap?.status).toBe('running');
    expect(snap?.validEventsCount).toBe(1);
    manager.stopAllRuns();
  });
});

describe('F6: job configuration changes reach the ingest stream at the next window boundary', () => {
  it('switches window length and dataset version at an aligned boundary, without a new run', () => {
    // 10:02 wall clock; readings at 10:01 and 10:03 use the 5-minute windows.
    vi.useFakeTimers({ now: BASE_MS + 2 * 60_000 });
    const manager = new SimulationRunManager();
    const first = manager.ingestExternalBatch([plcEvent(60)], { windowMinutes: 5, datasetVersion: 'v1.0.0' });
    const second = manager.ingestExternalBatch([plcEvent(180)], { windowMinutes: 15, datasetVersion: 'v1.1.0' });
    expect(second.runId).toBe(first.runId);
    const pending = manager.getIngestSnapshot()?.pendingConfigFrom;
    expect(pending).toBe(iso(15 * 60));

    vi.setSystemTime(BASE_MS + 16 * 60_000);
    manager.ingestExternalBatch([plcEvent(16 * 60)], { windowMinutes: 15, datasetVersion: 'v1.1.0' });
    const rows = ingestFeatures(manager);
    const before = rows.find((r) => r.window_start === iso(0));
    const after = rows.find((r) => r.window_start === iso(15 * 60));
    expect(before?.window_minutes).toBe(5);
    expect(before?.sample_count).toBe(2);
    expect(before?.dataset_version).toBe('v1.0.0');
    expect(after?.window_minutes).toBe(15);
    expect(after?.dataset_version).toBe('v1.1.0');
    expect(manager.getIngestSnapshot()?.config.windowMinutes).toBe(15);
    expect(manager.getIngestSnapshot()?.pendingConfigFrom).toBeNull();
    manager.stopAllRuns();
  });

  it('ignores a partial set of defaults that matches the current configuration', () => {
    vi.useFakeTimers({ now: BASE_MS + 2 * 60_000 });
    const manager = new SimulationRunManager();
    manager.ingestExternalBatch([plcEvent(60)], { windowMinutes: 5, horizonWindows: 2 });
    manager.ingestExternalBatch([plcEvent(61)], { windowMinutes: 5 });
    expect(manager.getIngestSnapshot()?.pendingConfigFrom).toBeNull();
    expect(manager.getIngestSnapshot()?.config.horizonWindows).toBe(2);
    manager.stopAllRuns();
  });
});

describe('F7: every window is persisted, merged across restarts', () => {
  it('writes more windows than the 360 rows shown in the snapshot', async () => {
    vi.useFakeTimers({ now: BASE_MS + 500 * 60_000 });
    const fake = new FakeDb();
    const manager = new SimulationRunManager(undefined, asDb(fake));
    const events = Array.from({ length: 400 }, (_, i) => plcEvent(i * 60 + 1));
    manager.ingestExternalBatch(events, ONE_MINUTE);
    await manager.flush();
    expect(manager.getIngestSnapshot()?.features.length).toBe(360);
    expect(fake.rows.size).toBe(400);
    manager.stopAllRuns();
  });

  it('persists late updates to an old window', async () => {
    vi.useFakeTimers({ now: BASE_MS + 500 * 60_000 });
    const fake = new FakeDb();
    const manager = new SimulationRunManager(undefined, asDb(fake));
    manager.ingestExternalBatch(
      Array.from({ length: 400 }, (_, i) => plcEvent(i * 60 + 1)),
      ONE_MINUTE
    );
    await manager.flush();
    manager.ingestExternalBatch([plcEvent(2)], ONE_MINUTE);
    await manager.flush();
    const oldest = fake.rows.get(`${iso(0).slice(0, 10)}|PLC-01|${iso(0)}|1`);
    expect(oldest?.sample_count).toBe(2);
    manager.stopAllRuns();
  });

  it('merges a window that spans a restart instead of overwriting it with a partial row', async () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const fake = new FakeDb();
    const before = new SimulationRunManager(undefined, asDb(fake));
    before.ingestExternalBatch(
      [plcEvent(1, { metrics: { temp_c: 40, cycle_ms: 800 } }), plcEvent(2, { metrics: { temp_c: 50, cycle_ms: 1000 } }), plcEvent(3, { state: 'FAULT' })],
      ONE_MINUTE
    );
    await before.flush();
    before.stopAllRuns();

    const after = new SimulationRunManager(undefined, asDb(fake));
    after.ingestExternalBatch([plcEvent(10, { metrics: { temp_c: 60, cycle_ms: 1200 } })], ONE_MINUTE);
    await after.flush();
    // A second write of the same in-memory window must not add the earlier rows again.
    after.ingestExternalBatch([plcEvent(11, { metrics: { temp_c: 60, cycle_ms: 1200 } })], ONE_MINUTE);
    await after.flush();

    const row = fake.rows.get(`${iso(0).slice(0, 10)}|PLC-01|${iso(0)}|1`);
    expect(row?.sample_count).toBe(5);
    expect(row?.fault_count).toBe(1);
    expect(row?.temp_max).toBe(60);
    expect(row?.primary_metric_max).toBe(1200);
    expect(row?.state_known_count).toBe(5);
    after.stopAllRuns();
  });
});

describe('F10: quarantine records are stored in PostgreSQL', () => {
  it('writes ingest quarantine records with reason, source, time and hash', async () => {
    vi.useFakeTimers({ now: BASE_MS + 120_000 });
    const fake = new FakeDb();
    const manager = new SimulationRunManager(undefined, asDb(fake));
    manager.ingestExternalBatch([{ machine_id: 'X' }, 'not json'], ONE_MINUTE);
    await manager.flush();
    expect(fake.quarantine).toHaveLength(2);
    expect(fake.quarantine.map((q) => q.error_reason).sort()).toEqual(['invalid_json_object', 'missing_or_invalid_envelope']);
    expect(fake.quarantine[0].source).toBe('http_ingest');
    expect(fake.quarantine[0].quarantine_id).toMatch(/^[0-9a-f]{16}$/);
    expect(manager.getIngestSnapshot()?.quarantineRecords).toHaveLength(2);
    manager.stopAllRuns();
  });
});

describe('F11: strict tier accepts the fields sent by the edge gateway', () => {
  const edgeEvent = {
    event_id: 'gw-PLC-01-abc',
    timestamp: '2026-11-29T10:00:01+00:00',
    machine_id: 'PLC-01',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    domain: 'manufacturing',
    level: 'INFO',
    error_code: null,
    metrics: { cycle_ms: 900 },
    source_protocol: 'modbus-tcp',
    source_host: '10.0.0.5:502',
    sample_interval_ms: 1000,
  };

  it('accepts provenance fields, no state and no temp_c', () => {
    expect(IngestBatchStrictSchema.safeParse({ events: [edgeEvent] }).success).toBe(true);
    expect(IngestBatchStrictSchema.safeParse({ events: [{ ...edgeEvent, state: 'RUNNING' }] }).success).toBe(true);
  });

  it('keeps limits on the new fields and on temp_c', () => {
    for (const bad of [
      { source_host: 'h'.repeat(256) },
      { source_protocol: 'p'.repeat(33) },
      { sample_interval_ms: 0 },
      { sample_interval_ms: 1.5 },
      { metrics: { cycle_ms: 900, temp_c: 300 } },
      { unknown_field: 1 },
    ]) {
      expect(IngestBatchStrictSchema.safeParse({ events: [{ ...edgeEvent, ...bad }] }).success).toBe(false);
    }
  });
});
