import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SimulationRunManager } from '../src/simulationRunner.ts';

// The snapshot file (last view of the console, restored after a restart) was rewritten in full
// on every ingest batch: up to half a megabyte every two seconds per gateway, all day.

function reading(n: number) {
  return {
    event_id: `snap-${n}`,
    timestamp: new Date(Date.now() - 60_000 + n * 1000).toISOString(),
    machine_id: 'PRESS-01',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: 40, cycle_ms: 900 },
  };
}

describe('Snapshot file of the ingest run', () => {
  it('is written at most every few seconds while batches arrive, and at shutdown with the last state', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-snapshot-'));
    await fs.mkdir(path.join(dir, '.state'));
    const file = path.join(dir, '.state', 'latest-run.json');
    const manager = new SimulationRunManager(dir);
    const stored = async () => JSON.parse(await fs.readFile(file, 'utf-8')).totalCallsEmitted as number;
    try {
      manager.ingestExternalBatch([reading(0)]);
      await expect.poll(stored, { timeout: 2000 }).toBe(1);

      // Ten more batches within the interval: the file is not rewritten for each of them.
      for (let n = 1; n <= 10; n++) manager.ingestExternalBatch([reading(n)]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await stored()).toBe(1);

      // Shutdown (or the end of the interval) writes the latest state.
      await manager.flushSnapshotFile();
      expect(await stored()).toBe(11);
    } finally {
      manager.stopAllRuns();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
