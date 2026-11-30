import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../server.ts';
import { DatabaseStore, type QueryablePool } from '../src/db.ts';
import { emptyPgResult } from './support/fakePg.ts';

/**
 * GET /api/v1/ingest/quarantine: rejected telemetry is readable through the API, from PostgreSQL
 * when it is configured, otherwise from the in-memory list of the ingest run.
 */

type App = Awaited<ReturnType<typeof createApp>>;

async function tokens(app: App['app']) {
  const admin = (await request(app).post('/api/v1/connections/api-keys/rotate').send({ scope: 'admin' })).body
    .token as string;
  const edge = (
    await request(app).post('/api/v1/connections/api-keys/rotate').set('Authorization', `Bearer ${admin}`).send({ scope: 'edge' })
  ).body.token as string;
  return { admin, edge };
}

function goodEvent(i: number) {
  return {
    event_id: `ok-${i}`,
    timestamp: new Date(Date.now() - 60_000 - i * 1000).toISOString(),
    machine_id: 'M-Q',
    line_id: 'line-01',
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { cycle_ms: 900 },
  };
}

describe('GET /ingest/quarantine without PostgreSQL (in-memory list)', () => {
  let tmpDir: string;
  let created: App;
  let auth: { admin: string; edge: string };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-quarantine-'));
    created = await createApp({ rootDir: tmpDir, mountFrontend: false, dbStore: new DatabaseStore({ databaseUrl: '' }) });
    auth = await tokens(created.app);
    const { metrics: _omit, ...noPrimary } = goodEvent(99);
    const res = await request(created.app)
      .post('/api/v1/ingest/batch')
      .set('Authorization', `Bearer ${auth.edge}`)
      .send({
        events: [
          goodEvent(1),
          { ...goodEvent(2), state: 'BROKEN' },
          { ...goodEvent(3), state: 'NOPE' },
          { ...noPrimary, event_id: 'np-1', metrics: { temp_c: 30 } },
        ],
      });
    expect(res.status).toBe(202);
    expect(res.body.quarantined).toBe(3);
  });

  afterAll(async () => {
    created.runManager.stopAllRuns();
    await created.runManager.flush();
    await created.drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('lists the quarantined events, newest first, with paging', async () => {
    const res = await request(created.app).get('/api/v1/ingest/quarantine?limit=2').set('Authorization', `Bearer ${auth.admin}`);
    expect(res.status).toBe(200);
    expect(res.body.dataSource).toBe('memory');
    expect(res.body.rowCount).toBe(2);
    expect(res.body.pagination).toEqual({ limit: 2, offset: 0, hasMore: true, nextOffset: 2 });
    const rec = res.body.records[0];
    expect(rec.source).toBe('http_ingest');
    expect(typeof rec.raw_payload).toBe('string');
    expect(rec.quarantine_id).toMatch(/^[0-9a-f]{16}$/);
    const next = await request(created.app).get('/api/v1/ingest/quarantine?limit=2&offset=2').set('Authorization', `Bearer ${auth.admin}`);
    expect(next.body.rowCount).toBe(1);
    expect(next.body.pagination.hasMore).toBe(false);
    expect(next.body.pagination.nextOffset).toBeNull();
  });

  it('filters by reason and since', async () => {
    const byReason = await request(created.app)
      .get('/api/v1/ingest/quarantine?reason=missing_primary_metric')
      .set('Authorization', `Bearer ${auth.admin}`);
    expect(byReason.body.records.map((r: { error_reason: string }) => r.error_reason)).toEqual(['missing_primary_metric']);
    expect(byReason.body.filters).toEqual({ reason: 'missing_primary_metric', since: null });
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const bySince = await request(created.app)
      .get(`/api/v1/ingest/quarantine?since=${encodeURIComponent(future)}`)
      .set('Authorization', `Bearer ${auth.admin}`);
    expect(bySince.body.rowCount).toBe(0);
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const all = await request(created.app)
      .get(`/api/v1/ingest/quarantine?since=${encodeURIComponent(past)}`)
      .set('Authorization', `Bearer ${auth.admin}`);
    expect(all.body.rowCount).toBe(3);
  });

  it('rejects a limit outside 1..1000, a negative offset and an invalid since', async () => {
    for (const q of ['limit=0', 'limit=1001', 'offset=-1', 'since=yesterday']) {
      const res = await request(created.app).get(`/api/v1/ingest/quarantine?${q}`).set('Authorization', `Bearer ${auth.admin}`);
      expect(res.status, q).toBe(400);
    }
  });

  it('refuses a key without the read scope', async () => {
    // Anonymous calls follow the development rules of every read route; an edge key is refused.
    const edgeOnly = await request(created.app).get('/api/v1/ingest/quarantine').set('Authorization', `Bearer ${auth.edge}`);
    expect([401, 403]).toContain(edgeOnly.status);
  });
});

describe('GET /ingest/quarantine with PostgreSQL configured', () => {
  function poolWith(handler: (text: string, values?: unknown[]) => QueryResultRow[] | Error): QueryablePool {
    return {
      async query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>> {
        if (!(text.includes('FROM ingest_quarantine') && text.trim().startsWith('SELECT'))) return emptyPgResult<R>(text);
        const out = handler(text, values);
        if (out instanceof Error) throw out;
        return { rows: out as R[], rowCount: out.length, command: 'SELECT', oid: 0, fields: [] };
      },
      async end() {},
    };
  }

  async function withApp(pool: QueryablePool, fn: (app: App, auth: { admin: string }) => Promise<void>) {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-quarantine-pg-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false, dbStore: new DatabaseStore({ pool }) });
    try {
      await fn(created, await tokens(created.app));
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  it('answers from PostgreSQL with the filters passed as parameters', async () => {
    const seen: Array<{ text: string; values?: unknown[] }> = [];
    const pool = poolWith((text, values) => {
      seen.push({ text, values });
      return [
        {
          quarantine_id: 'aaaaaaaaaaaaaaaa',
          quarantined_at: new Date('2026-11-29T10:00:00Z'),
          source: 'http_ingest',
          error_reason: 'missing_primary_metric',
          raw_payload: '{"machine_id":"M-1"}',
          run_id: 'ingest-1',
        },
      ];
    });
    await withApp(pool, async (created, auth) => {
      const res = await request(created.app)
        .get('/api/v1/ingest/quarantine?reason=missing_primary_metric&since=2026-11-29T00:00:00Z&limit=10&offset=5')
        .set('Authorization', `Bearer ${auth.admin}`);
      expect(res.status).toBe(200);
      expect(res.body.dataSource).toBe('postgres');
      expect(res.body.records).toEqual([
        {
          quarantine_id: 'aaaaaaaaaaaaaaaa',
          quarantined_at: '2026-11-29T10:00:00.000Z',
          source: 'http_ingest',
          error_reason: 'missing_primary_metric',
          raw_payload: '{"machine_id":"M-1"}',
          run_id: 'ingest-1',
        },
      ]);
      const call = seen.at(-1)!;
      expect(call.text).toContain('error_reason = $1');
      expect(call.text).toContain('quarantined_at >= $2::timestamptz');
      // One extra row tells whether another page exists.
      expect(call.values).toEqual(['missing_primary_metric', '2026-11-29T00:00:00.000Z', 11, 5]);
    });
  });

  it('answers 503 when the PostgreSQL query fails', async () => {
    await withApp(poolWith(() => new Error('boom')), async (created, auth) => {
      const res = await request(created.app).get('/api/v1/ingest/quarantine').set('Authorization', `Bearer ${auth.admin}`);
      expect(res.status).toBe(503);
      expect(res.body.records).toBeUndefined();
    });
  });
});
