import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';
import { DatabaseStore } from '../src/db.ts';
import { SNAPSHOT_MAX_ROWS } from '../src/http/routes/analytics.ts';
import { ColdDatasetStore } from '../src/stores/coldDatasetStore.ts';
import type { MlFeatureRow } from '../src/types/pipeline.ts';

// A snapshot holds every feature window that matches, or the request is refused: it is never cut
// to the first page without saying so.

function rowsFor(count: number): MlFeatureRow[] {
  const start = Date.UTC(2026, 11, 15);
  return Array.from({ length: count }, (_, i) => ({
    site_id: 'plant-01',
    dt: '2026-12-15',
    window_start: new Date(start - i * 60_000).toISOString(),
    window_minutes: 1,
    domain: 'manufacturing',
    line_id: 'line-01',
    machine_id: `M-${String(i % 4).padStart(2, '0')}`,
    machine_type: 'plc-controller',
    sample_count: 60,
    valid_sample_ratio: 1,
    dataset_version: 'v1.0.0',
  })) as unknown as MlFeatureRow[];
}

/** PostgreSQL stand-in that pages through a fixed table, newest first like the real query. */
class PagedFeatureStore extends DatabaseStore {
  table: MlFeatureRow[] = [];

  constructor() {
    super({ databaseUrl: '' });
  }

  override isConfigured(): boolean {
    return true;
  }

  override isPostgresActive(): boolean {
    return true;
  }

  override async queryFeatureWindows(filter: { limit?: number; offset?: number } = {}): Promise<MlFeatureRow[]> {
    const offset = filter.offset ?? 0;
    return this.table.slice(offset, offset + (filter.limit ?? 500));
  }
}

describe('cold snapshot size', () => {
  let tmpDir: string;
  let dbStore: PagedFeatureStore;
  let created: Awaited<ReturnType<typeof createApp>>;
  let admin: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-snap-limit-'));
    dbStore = new PagedFeatureStore();
    created = await createApp({
      rootDir: tmpDir,
      mountFrontend: false,
      dbStore,
      coldDatasetStore: new ColdDatasetStore({
        rootDir: tmpDir,
        archiveDir: path.join(tmpDir, 'cold-archive'),
        s3Config: null,
      }),
    });
    admin = (await request(created.app).post('/api/v1/connections/api-keys/rotate').send({ scope: 'admin' })).body
      .token as string;
  });

  afterAll(async () => {
    created.runManager.stopAllRuns();
    await created.runManager.flush();
    await created.drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('keeps every matching window beyond the first page', async () => {
    dbStore.table = rowsFor(12_000);
    const res = await request(created.app)
      .post('/api/v1/datasets/snapshot')
      .set('Authorization', `Bearer ${admin}`)
      .send({ format: 'ndjson' });
    expect(res.status).toBe(201);
    expect(res.body.dataset.rowCount).toBe(12_000);
  });

  it('refuses a snapshot larger than the limit instead of truncating it', async () => {
    dbStore.table = rowsFor(SNAPSHOT_MAX_ROWS + 1);
    const res = await request(created.app)
      .post('/api/v1/datasets/snapshot')
      .set('Authorization', `Bearer ${admin}`)
      .send({ format: 'ndjson' });
    expect(res.status).toBe(413);
    expect(res.body.maxRows).toBe(SNAPSHOT_MAX_ROWS);
  });
});
