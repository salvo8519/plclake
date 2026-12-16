import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import {
  EmbeddedIngestionAdapter,
  IngestionBackpressureError,
  type IngestionPort,
} from '../src/dataPlane/ingestionPort.ts';
import { DatabaseStore, type QueryablePool } from '../src/db.ts';
import { createRateLimiter } from '../src/security.ts';
import { ColdDatasetStore, encodeS3DatasetId, parseS3ListObjectsXml } from '../src/stores/coldDatasetStore.ts';
import { PostgresRateLimitStore, PostgresSessionStore } from '../src/stores/sharedStores.ts';

type App = Awaited<ReturnType<typeof createApp>>;

async function issueTokens(app: App['app']) {
  const admin = (
    await request(app).post('/api/v1/connections/api-keys/rotate').send({ scope: 'admin' })
  ).body.token as string;
  const edge = (
    await request(app)
      .post('/api/v1/connections/api-keys/rotate')
      .set('Authorization', `Bearer ${admin}`)
      .send({ scope: 'edge' })
  ).body.token as string;
  const read = (
    await request(app)
      .post('/api/v1/connections/api-keys/rotate')
      .set('Authorization', `Bearer ${admin}`)
      .send({ scope: 'read' })
  ).body.token as string;
  return { admin, edge, read };
}

describe('Core Advanced Hot/Cold Data API & Site Filtering', () => {
  let tmpDir: string;
  let archiveDir: string;
  let created: App;
  let auth: { admin: string; edge: string; read: string };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-core-adv-'));
    archiveDir = path.join(tmpDir, 'cold-archive');
    created = await createApp({
      rootDir: tmpDir,
      mountFrontend: false,
      dbStore: new DatabaseStore({ databaseUrl: '' }),
      coldDatasetStore: new ColdDatasetStore({
        rootDir: tmpDir,
        archiveDir,
        s3Config: null,
      }),
    });
    auth = await issueTokens(created.app);

    const now = Date.now();
    const res = await request(created.app)
      .post('/api/v1/ingest/batch')
      .set('Authorization', `Bearer ${auth.edge}`)
      .send({
        events: [
          {
            event_id: 'adv-1',
            timestamp: new Date(now - 90_000).toISOString(),
            site_id: 'plant-north',
            machine_id: 'CNC-10',
            line_id: 'line-01',
            machine_type: 'plc-controller',
            state: 'RUNNING',
            metrics: { cycle_ms: 850, temp_c: 44.5 },
          },
          {
            event_id: 'adv-2',
            timestamp: new Date(now - 80_000).toISOString(),
            site_id: 'plant-south',
            machine_id: '=CMD-02',
            line_id: 'line-02',
            machine_type: 'plc-controller',
            state: 'FAULT',
            error_code: 'E_TEMP',
            metrics: { cycle_ms: 1450, temp_c: 97.5, vibration_mm_s: 5.4 },
          },
        ],
      });
    expect(res.status).toBe(202);
    expect(res.body.accepted).toBe(2);
  });

  afterAll(async () => {
    created.runManager.stopAllRuns();
    await created.runManager.flush();
    await created.drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('filters /ba/kpi and /features by siteId, supports anomalousOnly, CSV formula sanitization, and NDJSON export', async () => {
    const kpiNorth = await request(created.app)
      .get('/api/v1/ba/kpi?siteId=plant-north')
      .set('X-API-Key', auth.read);
    expect(kpiNorth.status).toBe(200);
    expect(kpiNorth.body.rowCount).toBe(1);
    expect(kpiNorth.body.rows[0].machine_id).toBe('CNC-10');
    expect(kpiNorth.body.rows[0].site_id).toBe('plant-north');

    const kpiCsv = await request(created.app)
      .get('/api/v1/ba/kpi?format=csv&siteId=plant-north')
      .set('X-API-Key', auth.read);
    expect(kpiCsv.status).toBe(200);
    expect(kpiCsv.headers['x-content-type-options']).toBe('nosniff');

    const featuresJson = await request(created.app)
      .get('/api/v1/features?anomalousOnly=true')
      .set('X-API-Key', auth.read);
    expect(featuresJson.status).toBe(200);
    expect(featuresJson.body.rowCount).toBe(1);
    expect(featuresJson.body.rows[0].site_id).toBe('plant-south');
    expect(featuresJson.body.rows[0].is_anomalous_window).toBe(1);

    const featuresCsv = await request(created.app)
      .get('/api/v1/features?format=csv&siteId=plant-south')
      .set('X-API-Key', auth.read);
    expect(featuresCsv.status).toBe(200);
    expect(featuresCsv.headers['content-type']).toContain('text/csv');
    expect(featuresCsv.headers['x-content-type-options']).toBe('nosniff');
    // Formula-leading machine_id must be neutralized by sanitizeCsvCell
    expect(featuresCsv.text).toContain("'=CMD-02");

    const featuresNdjson = await request(created.app)
      .get('/api/v1/features?format=ndjson&siteId=plant-north')
      .set('X-API-Key', auth.read);
    expect(featuresNdjson.status).toBe(200);
    expect(featuresNdjson.headers['content-type']).toContain('application/x-ndjson');
    const lines = featuresNdjson.text.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).machine_id).toBe('CNC-10');
  });

  it('creates, lists, downloads, audits local cold snapshots, and rejects path traversal ids', async () => {
    // Read-only key cannot create snapshots
    const forbidden = await request(created.app)
      .post('/api/v1/datasets/snapshot')
      .set('X-API-Key', auth.read)
      .send({ format: 'ndjson' });
    expect(forbidden.status).toBe(403);

    const snapRes = await request(created.app)
      .post('/api/v1/datasets/snapshot')
      .set('Authorization', `Bearer ${auth.admin}`)
      .send({ format: 'ndjson', siteId: 'plant-north', label: 'shift-a' });
    expect(snapRes.status).toBe(201);
    const ds = snapRes.body.dataset;
    expect(ds.source).toBe('local-archive');
    expect(ds.format).toBe('ndjson');
    expect(ds.rowCount).toBe(1);

    const listRes = await request(created.app)
      .get('/api/v1/datasets')
      .set('X-API-Key', auth.read);
    expect(listRes.status).toBe(200);
    expect(listRes.body.storage.s3Configured).toBe(false);
    expect(listRes.body.storage.localArchiveEnabled).toBe(true);
    expect(listRes.body.datasets.some((d: { id: string }) => d.id === ds.id)).toBe(true);

    const dlRes = await request(created.app)
      .get(`/api/v1/datasets/${encodeURIComponent(ds.id)}/download`)
      .set('X-API-Key', auth.read);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-dataset-source']).toBe('local-archive');
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.text).toContain('CNC-10');

    // Path traversal id and internal catalog manifest must be rejected safely
    const traversal = await request(created.app)
      .get('/api/v1/datasets/..%2F..%2Fpackage.json/download')
      .set('X-API-Key', auth.read);
    expect(traversal.status).toBe(404);

    const internalCatalog = await request(created.app)
      .get('/api/v1/datasets/catalog.json/download')
      .set('X-API-Key', auth.read);
    expect(internalCatalog.status).toBe(404);

    // Concurrent snapshot creation must preserve both entries in catalog.json
    const [snapA, snapB] = await Promise.all([
      request(created.app)
        .post('/api/v1/datasets/snapshot')
        .set('Authorization', `Bearer ${auth.admin}`)
        .send({ format: 'csv', siteId: 'plant-north', label: 'concurrent-a' }),
      request(created.app)
        .post('/api/v1/datasets/snapshot')
        .set('Authorization', `Bearer ${auth.admin}`)
        .send({ format: 'ndjson', siteId: 'plant-south', label: 'concurrent-b' }),
    ]);
    expect(snapA.status).toBe(201);
    expect(snapB.status).toBe(201);
    const afterConcurrent = await request(created.app)
      .get('/api/v1/datasets')
      .set('X-API-Key', auth.read);
    const ids = new Set((afterConcurrent.body.datasets as Array<{ id: string }>).map((d) => d.id));
    expect(ids.has(snapA.body.dataset.id)).toBe(true);
    expect(ids.has(snapB.body.dataset.id)).toBe(true);

    // Audit log recorded snapshot creation and dataset download
    const auditRes = await request(created.app)
      .get('/api/v1/audit/logs?limit=25')
      .set('Authorization', `Bearer ${auth.admin}`);
    expect(auditRes.status).toBe(200);
    const logs = (auditRes.body.logs ?? auditRes.body.events ?? []) as Array<{ action: string }>;
    const actions = logs.map((e) => e.action);
    expect(actions).toContain('dataset.snapshot_created');
    expect(actions).toContain('dataset.download');
    expect(actions).toContain('features.export');
  });
});

describe('Garage S3 SigV4 Cold Dataset Catalog', () => {
  it('parses S3 ListObjectsV2 XML and signs List + GetObject requests with AWS SigV4', async () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Contents>
    <Key>gold/site=plant-01/dt=2026-12-01/part-000.parquet</Key>
    <LastModified>2026-12-01T12:00:00.000Z</LastModified>
    <Size>4096</Size>
  </Contents>
  <Contents>
    <Key>gold/ignore-me.txt</Key>
    <LastModified>2026-12-01T12:00:00.000Z</LastModified>
    <Size>12</Size>
  </Contents>
</ListBucketResult>`;

    const parsed = parseS3ListObjectsXml(sampleXml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].key).toBe('gold/site=plant-01/dt=2026-12-01/part-000.parquet');

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-s3-mock-'));
    const fetchCalls: Array<{ url: string; authHeader: string | null }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      fetchCalls.push({ url, authHeader: headers.get('authorization') });
      if (url.includes('list-type=2')) {
        return new Response(sampleXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
      }
      return new Response(new Uint8Array([0x50, 0x41, 0x52, 0x31]), {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.apache.parquet' },
      });
    });

    try {
      const store = new ColdDatasetStore({
        rootDir: tmpDir,
        archiveDir: path.join(tmpDir, 'cold'),
        s3Config: {
          endpoint: 'http://garage.local:3900',
          bucket: 'ml-datasets',
          region: 'garage',
          accessKeyId: 'GK_TEST_KEY',
          secretAccessKey: 'TEST_SECRET_VALUE',
          prefix: 'gold/',
        },
        fetchImpl: mockFetch,
      });

      const list = await store.listDatasets();
      expect(list.storage.s3Configured).toBe(true);
      expect(list.storage.s3Status).toBe('connected');
      expect(list.datasets).toHaveLength(1);
      expect(list.datasets[0].format).toBe('parquet');
      expect(list.datasets[0].siteId).toBe('plant-01');
      expect(list.datasets[0].fromDate).toBe('2026-12-01');

      const downloaded = await store.getDatasetForDownload(list.datasets[0].id);
      expect(downloaded).not.toBeNull();
      expect(downloaded?.data.toString('ascii')).toBe('PAR1');
      expect(fetchCalls).toHaveLength(2);
      expect(fetchCalls[0].authHeader).toMatch(/^AWS4-HMAC-SHA256 Credential=GK_TEST_KEY\//);
      expect(fetchCalls[1].authHeader).toMatch(/^AWS4-HMAC-SHA256 Credential=GK_TEST_KEY\//);

      // Forged s3_ ID outside configured S3_COLD_PREFIX must be rejected without invoking S3 fetch
      const outsidePrefixId = encodeS3DatasetId('private/secrets.parquet');
      const rejected = await store.getDatasetForDownload(outsidePrefixId);
      expect(rejected).toBeNull();
      expect(fetchCalls).toHaveLength(2);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Garage S3 listing with more than one page', () => {
  it('follows the continuation token so the newest partitions are listed', async () => {
    // Found while checking 1.3.0: only the first ListObjectsV2 page was read. Keys come in
    // ascending order, so on a bucket with more partitions than one page the newest days were
    // missing from the dataset list.
    const page = (keys: string[], next: string | null) =>
      `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${keys
        .map((k) => `<Contents><Key>${k}</Key><Size>10</Size><LastModified>2026-12-16T00:00:00.000Z</LastModified></Contents>`)
        .join('')}<IsTruncated>${next ? 'true' : 'false'}</IsTruncated>${
        next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ''
      }</ListBucketResult>`;
    const pages: Record<string, string> = {
      '': page(['gold/site=plant-01/dt=2026-01-01/part-000.parquet'], 'tok&1'),
      'tok&1': page(['gold/site=plant-01/dt=2026-06-01/part-000.parquet'], 'tok2'),
      tok2: page(['gold/site=plant-01/dt=2026-12-15/part-000.parquet'], null),
    };
    const requested: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const token = url.searchParams.get('continuation-token') ?? '';
      requested.push(token);
      return new Response(pages[token], { status: 200, headers: { 'Content-Type': 'application/xml' } });
    });
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-s3-pages-'));
    try {
      const store = new ColdDatasetStore({
        rootDir: tmpDir,
        archiveDir: path.join(tmpDir, 'cold'),
        s3Config: {
          endpoint: 'http://garage.local:3900',
          bucket: 'ml-datasets',
          region: 'garage',
          accessKeyId: 'GK_TEST_KEY',
          secretAccessKey: 'TEST_SECRET_VALUE',
          prefix: 'gold/',
        },
        fetchImpl: mockFetch,
      });
      const list = await store.listDatasets();
      expect(requested).toEqual(['', 'tok&1', 'tok2']);
      expect(list.datasets.map((d) => d.fromDate).sort()).toEqual(['2026-01-01', '2026-06-01', '2026-12-15']);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('IngestionPort Backpressure Contract', () => {
  it('returns 503 with Retry-After when pending write queue is saturated', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-bp-'));
    const saturatedPort: IngestionPort = {
      mode: 'embedded',
      async ingestBatch() {
        throw new IngestionBackpressureError(64, 64, 3);
      },
      getBackpressureStatus() {
        return { pendingWrites: 64, maxPendingWrites: 64, saturated: true };
      },
    };
    const created = await createApp({
      rootDir: tmpDir,
      mountFrontend: false,
      dbStore: new DatabaseStore({ databaseUrl: '' }),
      ingestionPort: saturatedPort,
    });

    try {
      const auth = await issueTokens(created.app);
      const res = await request(created.app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${auth.edge}`)
        .send({
          events: [
            {
              timestamp: new Date().toISOString(),
              machine_id: 'PLC-01',
              line_id: 'line-01',
              machine_type: 'plc-controller',
              metrics: { cycle_ms: 900 },
            },
          ],
        });
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('3');
      expect(res.body.code).toBe('ingestion_backpressure');
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('EmbeddedIngestionAdapter rejects when runManager pending persist count reaches limit', async () => {
    const fakeManager = {
      getPendingPersistCount: () => 5,
      ingestExternalBatch: () => {
        throw new Error('should not execute while saturated');
      },
    } as unknown as ConstructorParameters<typeof EmbeddedIngestionAdapter>[0];
    const adapter = new EmbeddedIngestionAdapter(fakeManager, { maxPendingWrites: 5 });
    expect(adapter.getBackpressureStatus().saturated).toBe(true);
    await expect(adapter.ingestBatch([], {})).rejects.toBeInstanceOf(IngestionBackpressureError);
  });
});

describe('PostgreSQL Shared SessionStore & RateLimitStore (Issue #4)', () => {
  it('shares sessions and rate limits across independent store instances backed by the same PostgreSQL table state', async () => {
    const sessionsTable = new Map<
      string,
      { token_hash: string; user_id: string; expires_at_ms: number; last_seen_ms: number }
    >();
    const bucketsTable = new Map<string, { request_count: number; reset_at_ms: number }>();

    const pool: QueryablePool = {
      async query<R extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: unknown[]
      ): Promise<QueryResult<R>> {
        const sql = text.trim();
        if (sql.startsWith('INSERT INTO auth_sessions')) {
          sessionsTable.set(String(values?.[0]), {
            token_hash: String(values?.[0]),
            user_id: String(values?.[1]),
            expires_at_ms: Number(values?.[2]),
            last_seen_ms: Number(values?.[3]),
          });
          return { rows: [], rowCount: 1, command: 'INSERT', oid: 0, fields: [] };
        }
        if (sql.includes('FROM auth_sessions') && sql.includes('WHERE token_hash = $1')) {
          const row = sessionsTable.get(String(values?.[0]));
          return {
            rows: row
              ? ([
                  {
                    token_hash: row.token_hash,
                    user_id: row.user_id,
                    expires_at_ms: String(row.expires_at_ms),
                    last_seen_ms: String(row.last_seen_ms),
                  },
                ] as unknown as R[])
              : [],
            rowCount: row ? 1 : 0,
            command: 'SELECT',
            oid: 0,
            fields: [],
          };
        }
        if (sql.includes('FROM auth_sessions') && sql.includes('WHERE expires_at >')) {
          const nowMs = Number(values?.[0]);
          const rows = Array.from(sessionsTable.values())
            .filter((r) => r.expires_at_ms > nowMs)
            .map((row) => ({
              token_hash: row.token_hash,
              user_id: row.user_id,
              expires_at_ms: String(row.expires_at_ms),
              last_seen_ms: String(row.last_seen_ms),
            }));
          return { rows: rows as unknown as R[], rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
        }
        if (sql.startsWith('DELETE FROM auth_sessions WHERE user_id = $1')) {
          const userId = String(values?.[0]);
          const keep = values?.[1] ? String(values[1]) : undefined;
          let count = 0;
          for (const [k, v] of sessionsTable.entries()) {
            if (v.user_id === userId && k !== keep) {
              sessionsTable.delete(k);
              count += 1;
            }
          }
          return { rows: [], rowCount: count, command: 'DELETE', oid: 0, fields: [] };
        }
        if (sql.startsWith('DELETE FROM auth_sessions WHERE token_hash = $1')) {
          const deleted = sessionsTable.delete(String(values?.[0])) ? 1 : 0;
          return { rows: [], rowCount: deleted, command: 'DELETE', oid: 0, fields: [] };
        }
        if (sql.startsWith('INSERT INTO rate_limit_buckets')) {
          const key = String(values?.[0]);
          const nextResetMs = Number(values?.[1]);
          const nowMs = Number(values?.[2]);
          const existing = bucketsTable.get(key);
          const next =
            !existing || existing.reset_at_ms <= nowMs
              ? { request_count: 1, reset_at_ms: nextResetMs }
              : { request_count: existing.request_count + 1, reset_at_ms: existing.reset_at_ms };
          bucketsTable.set(key, next);
          return {
            rows: [{ request_count: next.request_count, reset_at_ms: String(next.reset_at_ms) }] as unknown as R[],
            rowCount: 1,
            command: 'INSERT',
            oid: 0,
            fields: [],
          };
        }
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
      async end() {},
    };

    const dbA = new DatabaseStore({ pool });
    const dbB = new DatabaseStore({ pool });
    await dbA.init();
    await dbB.init();

    // Two replicas sharing auth_sessions
    const replicaA = new PostgresSessionStore(dbA);
    const replicaB = new PostgresSessionStore(dbB);
    const now = Date.now();
    await replicaA.set({
      tokenHash: 'hash-1',
      userId: 'usr-admin',
      expiresAtMs: now + 60_000,
      lastSeenMs: now,
    });

    // Replica B reads session created on Replica A
    const foundOnB = await replicaB.getAsync('hash-1');
    expect(foundOnB?.userId).toBe('usr-admin');

    // Replica B revokes user sessions -> Replica A sees revocation immediately via getAsync
    await replicaB.deleteByUserAsync('usr-admin');
    expect(await replicaA.getAsync('hash-1')).toBeNull();

    // Two replicas sharing rate_limit_buckets
    const rlA = new PostgresRateLimitStore(dbA);
    const rlB = new PostgresRateLimitStore(dbB);
    const mwA = createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'shared-test', store: rlA });
    const mwB = createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'shared-test', store: rlB });

    const runMw = async (mw: ReturnType<typeof createRateLimiter>) => {
      let status = 200;
      let nextCalled = false;
      const req = { ip: '10.0.0.5', socket: { remoteAddress: '10.0.0.5' } } as never;
      const res = {
        setHeader() {},
        getHeader() {
          return undefined;
        },
        status(code: number) {
          status = code;
          return this;
        },
        json() {
          return this;
        },
      } as never;
      await new Promise<void>((resolve) => {
        mw(req, res, () => {
          nextCalled = true;
          resolve();
        });
        setTimeout(resolve, 25);
      });
      return { status, nextCalled };
    };

    expect((await runMw(mwA)).nextCalled).toBe(true); // count = 1
    expect((await runMw(mwB)).nextCalled).toBe(true); // count = 2
    const third = await runMw(mwA); // count = 3 > max 2 -> 429
    expect(third.nextCalled).toBe(false);
    expect(third.status).toBe(429);
  });
});
