import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulationRunManager } from '../src/simulationRunner.ts';

// Every ingest batch builds the live snapshot and writes the changed windows, and both used to
// recompute every window held in memory (up to 5,000 per run). With windows of 150 readings
// this blocked the event loop for about 300 ms per batch. Only the windows that received a
// reading are recomputed now.

const BASE_MS = Date.UTC(2026, 11, 1, 8, 0, 0);

function reading(machine: string, offsetSec: number, temp = 40) {
  return {
    event_id: `evt-${machine}-${offsetSec}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date(BASE_MS + offsetSec * 1000).toISOString(),
    machine_id: machine,
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: temp, cycle_ms: 900 },
    sample_interval_ms: 2000,
  };
}

type Internals = {
  runs: Map<string, { kind: string; windowBuckets: Map<string, { materialized?: unknown }> }>;
};

describe('Ingest recomputes only the windows that changed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('computes one window for a batch that adds one reading, with the same rows as a full recomputation', () => {
    vi.useFakeTimers({ now: BASE_MS + 120 * 60_000 });
    const manager = new SimulationRunManager();
    // 4 machines, 20 windows of one minute each, 30 readings per window.
    const history = [];
    for (let m = 1; m <= 4; m++) for (let s = 0; s < 20 * 60; s += 2) history.push(reading(`PLC-0${m}`, s, 40 + (s % 7)));
    manager.ingestExternalBatch(history, { windowMinutes: 1 });

    const compute = vi.spyOn(SimulationRunManager.prototype as never, 'materializeBucket');
    manager.ingestExternalBatch([reading('PLC-02', 5 * 60 + 1, 55)], { windowMinutes: 1 });
    expect(compute).toHaveBeenCalledTimes(1);
    const cached = manager.getIngestSnapshot()?.features ?? [];
    expect(cached).toHaveLength(80);

    // Drop every cached row: a full recomputation gives the same rows, labels included.
    for (const run of (manager as unknown as Internals).runs.values()) {
      for (const bucket of run.windowBuckets.values()) bucket.materialized = undefined;
    }
    const recomputed = manager.buildSnapshot(
      [...(manager as unknown as Internals).runs.values()].find((r) => r.kind === 'ingest') as never
    ).features;
    expect(recomputed).toEqual(cached);
    manager.stopAllRuns();
  });
});
