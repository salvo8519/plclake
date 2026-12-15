import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ColdDatasetStore } from '../src/stores/coldDatasetStore.ts';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

// A snapshot built with includeSimulated must say so: in the catalog entry an analyst sees before
// downloading, and in every row of the file, CSV included.

function featureRow(machineId: string, simulated: boolean): MlFeatureRow {
  return {
    site_id: 'plant-01',
    dt: '2026-12-15',
    window_start: '2026-12-15T10:00:00.000Z',
    window_minutes: 5,
    domain: 'manufacturing',
    line_id: 'line-01',
    machine_id: machineId,
    machine_type: 'plc-controller',
    sample_count: 60,
    valid_sample_ratio: 1,
    dataset_version: 'v1.0.0',
    ...(simulated ? { is_simulated: true } : {}),
  } as unknown as MlFeatureRow;
}

describe('cold snapshots built from simulation runs', () => {
  let tmpDir: string;
  let archiveDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-cold-sim-'));
    archiveDir = path.join(tmpDir, 'cold-archive');
  });

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('counts simulated rows in the catalog entry, also after a restart', async () => {
    const store = new ColdDatasetStore({ rootDir: tmpDir, archiveDir, s3Config: null });
    await store.init();
    const mixed = await store.createLocalSnapshot(
      [featureRow('M-01', true), featureRow('M-02', true), featureRow('CNC-10', false)],
      { format: 'ndjson' }
    );
    const measured = await store.createLocalSnapshot([featureRow('CNC-10', false)], { format: 'ndjson' });
    expect(mixed.simulatedRowCount).toBe(2);
    expect(measured.simulatedRowCount).toBe(0);

    const reloaded = new ColdDatasetStore({ rootDir: tmpDir, archiveDir, s3Config: null });
    await reloaded.init();
    const listed = await reloaded.listDatasets();
    const byId = new Map(listed.datasets.map((d) => [d.id, d]));
    expect(byId.get(mixed.id)?.simulatedRowCount).toBe(2);
    expect(byId.get(measured.id)?.simulatedRowCount).toBe(0);
  });

  it('writes the is_simulated column on every CSV row', async () => {
    const store = new ColdDatasetStore({ rootDir: tmpDir, archiveDir, s3Config: null });
    await store.init();
    const csv = await store.createLocalSnapshot([featureRow('M-01', true), featureRow('CNC-10', false)], {
      format: 'csv',
    });
    const payload = await store.getDatasetForDownload(csv.id);
    const [header, ...rows] = payload?.data.toString('utf8').trim().split('\n') ?? [];
    const column = header.split(',').map((c) => c.replace(/"/g, '')).indexOf('is_simulated');
    expect(column).toBeGreaterThanOrEqual(0);
    const values = rows.map((r) => r.split(',')[column].replace(/"/g, ''));
    expect(values).toEqual(['true', 'false']);
  });

  it('reports an unknown count for files placed in the archive by hand', async () => {
    const store = new ColdDatasetStore({ rootDir: tmpDir, archiveDir, s3Config: null });
    await store.init();
    await fs.writeFile(path.join(archiveDir, 'plant-01_2026-12-14_manual.ndjson'), '{}\n');
    const listed = await store.listDatasets();
    const manual = listed.datasets.find((d) => d.name === 'plant-01_2026-12-14_manual.ndjson');
    expect(manual?.simulatedRowCount).toBeNull();
  });
});
