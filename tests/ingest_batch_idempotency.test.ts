import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EmbeddedIngestionAdapter } from '../src/dataPlane/ingestionPort.ts';
import { DatabaseStore, type FeatureUpsertOptions } from '../src/db.ts';
import { SimulationRunManager } from '../src/simulationRunner.ts';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

// The duplicate check on event ids lives in the memory of the server. After a hard stop it is
// empty: a batch that was stored but whose acknowledgement never reached the gateway was counted
// twice when the gateway sent it again (10 readings stored as 20 on the bench).

function batchOf(machine: string, count: number) {
  const start = Date.now() - 30_000;
  return Array.from({ length: count }, (_, i) => ({
    event_id: `${machine}-${i}`,
    timestamp: new Date(start + i * 1000).toISOString(),
    machine_id: machine,
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: 40, cycle_ms: 900 },
  }));
}

const key = (r: Pick<MlFeatureRow, 'machine_id' | 'window_start' | 'window_minutes'>) =>
  `${r.machine_id}|${r.window_start}|${r.window_minutes}`;

/** PostgreSQL replaced by a fake that stores rows and batch ids together, like the real statement. */
class FakeDb {
  rows = new Map<string, MlFeatureRow>();
  batches = new Set<string>();
  failWrites = false;
  isPostgresActive = () => true;
  ping = async () => !this.failWrites;
  async upsertFeatureRows(rows: MlFeatureRow[], options: FeatureUpsertOptions | string = {}) {
    if (this.failWrites) throw new Error('connect ECONNREFUSED');
    for (const row of rows) this.rows.set(key(row), row);
    if (typeof options === 'object') for (const b of options.batches ?? []) this.batches.add(b.batchId);
    return rows.length;
  }
  fetchFeatureRows = async (keys: MlFeatureRow[]) => keys.flatMap((k) => this.rows.get(key(k)) ?? []);
  hasIngestBatch = async (id: string) => this.batches.has(id);
  insertQuarantineRecords = async (records: unknown[]) => records.length;
  pruneQuarantine = async () => 0;
  pruneIngestBatches = async () => 0;
  samples = (machine: string) =>
    [...this.rows.values()].filter((r) => r.machine_id === machine).reduce((sum, r) => sum + r.sample_count, 0);
}

describe('A batch sent again after its acknowledgement was lost', () => {
  it('is counted once, also after a restart of the server', async () => {
    const db = new FakeDb();
    const source = { gatewayId: 'gw-production-01', batchId: 'batch-0000000001' };
    const batch = batchOf('PRESS-01', 10);

    const before = new SimulationRunManager(undefined, db as never);
    const first = await new EmbeddedIngestionAdapter(before).ingestBatch(batch, { windowMinutes: 5 }, source);
    expect(first).toMatchObject({ accepted: 10, deduplicated: 0 });
    expect(db.samples('PRESS-01')).toBe(10);
    before.stopAllRuns();

    // The server stopped before the answer reached the gateway; a new process has no memory of
    // the event ids. The gateway sends the same batch with the same id.
    const after = new SimulationRunManager(undefined, db as never);
    const resent = await new EmbeddedIngestionAdapter(after).ingestBatch(batch, { windowMinutes: 5 }, source);
    expect(resent).toMatchObject({ accepted: 0, deduplicated: 10, quarantined: 0 });
    expect(db.samples('PRESS-01')).toBe(10);

    // The next batch of the gateway has a new id and is stored.
    const next = await new EmbeddedIngestionAdapter(after).ingestBatch(
      batchOf('PRESS-01', 3).map((e, i) => ({ ...e, event_id: `next-${i}`, timestamp: new Date().toISOString() })),
      { windowMinutes: 5 },
      { ...source, batchId: 'batch-0000000002' }
    );
    expect(next.accepted).toBe(3);
    expect(db.samples('PRESS-01')).toBe(13);
    after.stopAllRuns();
  });

  it('does not record the id of a batch whose readings were not stored', async () => {
    const db = new FakeDb();
    db.failWrites = true;
    const manager = new SimulationRunManager(undefined, db as never);
    const ingest = new EmbeddedIngestionAdapter(manager);
    const source = { gatewayId: 'gw-production-01', batchId: 'batch-0000000003' };
    await expect(ingest.ingestBatch(batchOf('OVEN-01', 4), { windowMinutes: 5 }, source)).rejects.toThrow();
    expect(db.batches.size).toBe(0);

    // PostgreSQL is back: the resend stores the readings once, with the id.
    db.failWrites = false;
    await ingest.ingestBatch(batchOf('OVEN-01', 4), { windowMinutes: 5 }, source);
    expect(db.samples('OVEN-01')).toBe(4);
    expect(db.batches.has('batch-0000000003')).toBe(true);
    manager.stopAllRuns();
  });
});

const url = process.env.PLCLAKE_TEST_DATABASE_URL?.trim();

describe.skipIf(!url)('Batch ids on PostgreSQL (real database)', () => {
  let admin: Pool;
  let store: DatabaseStore;

  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`
      DROP VIEW IF EXISTS vw_ba_plant_cost_kpi;
      DROP VIEW IF EXISTS vw_ba_controllo_gestione_daily;
      DROP TABLE IF EXISTS ml_machine_features;
      DROP TABLE IF EXISTS ingest_batches;
    `);
    store = new DatabaseStore({ databaseUrl: url });
    await store.init();
  });

  afterAll(async () => {
    await store?.close();
    await admin?.end();
  });

  it('stores the id with the readings and recognises the batch after a restart', async () => {
    const source = { gatewayId: 'gw-production-01', batchId: 'pg-batch-00000001' };
    const batch = batchOf('PG-PRESS', 10);
    const before = new SimulationRunManager(undefined, store);
    await new EmbeddedIngestionAdapter(before).ingestBatch(batch, { windowMinutes: 5 }, source);
    before.stopAllRuns();
    await before.flush();

    const samples = async () =>
      Number((await admin.query(`SELECT SUM(sample_count) AS n FROM ml_machine_features WHERE machine_id = 'PG-PRESS'`)).rows[0].n);
    expect(await samples()).toBe(10);
    const recorded = await admin.query(`SELECT gateway_id, event_count FROM ingest_batches WHERE batch_id = $1`, [source.batchId]);
    expect(recorded.rows).toEqual([{ gateway_id: 'gw-production-01', event_count: 10 }]);

    const after = new SimulationRunManager(undefined, store);
    const resent = await new EmbeddedIngestionAdapter(after).ingestBatch(batch, { windowMinutes: 5 }, source);
    expect(resent).toMatchObject({ accepted: 0, deduplicated: 10 });
    after.stopAllRuns();
    await after.flush();
    expect(await samples()).toBe(10);

    // A batch that touches no window (nothing to store) still records its id.
    expect(await store.upsertFeatureRows([], { batches: [{ batchId: 'pg-batch-00000002', gatewayId: null, eventCount: 0 }] })).toBe(0);
    expect(await store.hasIngestBatch('pg-batch-00000002')).toBe(true);
    expect(await store.pruneIngestBatches()).toBe(0);
  });
});
