import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../server.ts';
import { DatabaseStore, type QueryablePool } from '../src/db.ts';

/**
 * F4: /ba/kpi paging and filters, and no silent fall-back to in-memory or simulated data when
 * PostgreSQL is configured. Strict-tier rejection of a missing primary channel (F2).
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

function event(machineId: string, lineId: string, dayOffset: number, i: number) {
  const ts = new Date(Date.now() - dayOffset * 86_400_000 - 60_000 - i * 1000).toISOString();
  return {
    event_id: `${machineId}-${dayOffset}-${i}`,
    timestamp: ts,
    machine_id: machineId,
    line_id: lineId,
    machine_type: 'plc-controller',
    state: 'RUNNING',
    metrics: { temp_c: 40, cycle_ms: 900 },
  };
}

describe('/ba/kpi without PostgreSQL (in-memory ingest data)', () => {
  let tmpDir: string;
  let created: App;
  let auth: { admin: string; edge: string };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-kpi-'));
    created = await createApp({ rootDir: tmpDir, mountFrontend: false, dbStore: new DatabaseStore({ databaseUrl: '' }) });
    auth = await tokens(created.app);
    const events = [];
    for (const [machine, line] of [
      ['M-A', 'line-01'],
      ['M-B', 'line-01'],
      ['M-C', 'line-02'],
    ] as const) {
      for (const day of [0, 1, 2]) events.push(event(machine, line, day, 0));
    }
    const res = await request(created.app)
      .post('/api/v1/ingest/batch')
      .set('Authorization', `Bearer ${auth.edge}`)
      .send({ events });
    expect(res.status).toBe(202);
    expect(res.body.accepted).toBe(9);
  });

  afterAll(async () => {
    created.runManager.stopAllRuns();
    await created.runManager.flush();
    await created.drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('pages with limit and offset and reports whether more rows exist', async () => {
    const page1 = await request(created.app).get('/api/v1/ba/kpi?limit=4&offset=0').set('Authorization', `Bearer ${auth.admin}`);
    expect(page1.status).toBe(200);
    expect(page1.body.dataSource).toBe('live-snapshot');
    expect(page1.body.rowCount).toBe(4);
    expect(page1.body.pagination).toEqual({ limit: 4, offset: 0, hasMore: true, nextOffset: 4 });
    const page3 = await request(created.app).get('/api/v1/ba/kpi?limit=4&offset=8').set('Authorization', `Bearer ${auth.admin}`);
    expect(page3.body.rowCount).toBe(1);
    expect(page3.body.pagination.hasMore).toBe(false);
    expect(page3.body.pagination.nextOffset).toBeNull();
    const all = [...page1.body.rows];
    const page2 = await request(created.app).get('/api/v1/ba/kpi?limit=4&offset=4').set('Authorization', `Bearer ${auth.admin}`);
    all.push(...page2.body.rows, ...page3.body.rows);
    expect(new Set(all.map((r: { dt: string; machine_id: string }) => `${r.dt}|${r.machine_id}`)).size).toBe(9);
  });

  it('rejects a limit above 5000 or a negative offset', async () => {
    const big = await request(created.app).get('/api/v1/ba/kpi?limit=5001').set('Authorization', `Bearer ${auth.admin}`);
    expect(big.status).toBe(400);
    const neg = await request(created.app).get('/api/v1/ba/kpi?offset=-1').set('Authorization', `Bearer ${auth.admin}`);
    expect(neg.status).toBe(400);
  });

  it('filters by lineId and machineId', async () => {
    const byLine = await request(created.app).get('/api/v1/ba/kpi?lineId=line-02').set('Authorization', `Bearer ${auth.admin}`);
    expect(byLine.body.rows.map((r: { machine_id: string }) => r.machine_id)).toEqual(['M-C', 'M-C', 'M-C']);
    expect(byLine.body.filters.lineId).toBe('line-02');
    const byMachine = await request(created.app).get('/api/v1/ba/kpi?machineId=M-A').set('Authorization', `Bearer ${auth.admin}`);
    expect(byMachine.body.rowCount).toBe(3);
    expect(byMachine.body.filters.machineId).toBe('M-A');
  });

  it('never answers with simulated machines unless asked', async () => {
    const sim = await request(created.app)
      .post('/api/v1/pipeline/runs')
      .set('Authorization', `Bearer ${auth.admin}`)
      .send({ machineCount: 2, durationMinutes: 1, speedMultiplier: 300, windowMinutes: 1 });
    expect(sim.status).toBeLessThan(300);
    await new Promise((r) => setTimeout(r, 900));
    const real = await request(created.app).get('/api/v1/ba/kpi?limit=100').set('Authorization', `Bearer ${auth.admin}`);
    expect(real.body.rows.every((r: { machine_id: string }) => r.machine_id.startsWith('M-') && r.machine_id.length === 3)).toBe(true);
    expect(real.body.rowCount).toBe(9);
    const withSim = await request(created.app)
      .get('/api/v1/ba/kpi?limit=100&includeSimulated=true')
      .set('Authorization', `Bearer ${auth.admin}`);
    expect(withSim.body.rows.some((r: { is_simulated?: boolean }) => r.is_simulated === true)).toBe(true);
    created.runManager.stopRun(sim.body.runId ?? sim.body.run?.runId);
  });

  it('rejects in strict mode a batch with a reading that lacks the primary channel', async () => {
    const res = await request(created.app)
      .post('/api/v1/ingest/batch')
      .set('Authorization', `Bearer ${auth.edge}`)
      .set('X-Validation-Mode', 'strict')
      .send({
        events: [
          {
            timestamp: new Date().toISOString(),
            machine_id: 'PM-01',
            line_id: 'line-01',
            machine_type: 'power-meter',
            metrics: { temp_c: 30 },
          },
        ],
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.issues)).toContain('power_kw');
  });
});

describe('/ba/kpi with PostgreSQL configured', () => {
  it('returns an empty PostgreSQL answer instead of in-memory rows when the views are empty', async () => {
    const pool: QueryablePool = {
      async query<R extends QueryResultRow = QueryResultRow>(): Promise<QueryResult<R>> {
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
      async end() {},
    };
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-kpi-pg-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false, dbStore: new DatabaseStore({ pool }) });
    try {
      const auth = await tokens(created.app);
      const ingest = await request(created.app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${auth.edge}`)
        .send({ events: [event('M-A', 'line-01', 0, 0)] });
      expect(ingest.body.accepted).toBe(1);
      const res = await request(created.app).get('/api/v1/ba/kpi').set('Authorization', `Bearer ${auth.admin}`);
      expect(res.status).toBe(200);
      expect(res.body.dataSource).toBe('postgres');
      expect(res.body.rowCount).toBe(0);
    } finally {
      created.runManager.stopAllRuns();
      await created.runManager.flush();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('answers 503 instead of in-memory rows when the PostgreSQL query fails', async () => {
    let failing = false;
    const pool: QueryablePool = {
      async query<R extends QueryResultRow = QueryResultRow>(text: string): Promise<QueryResult<R>> {
        if (failing && text.includes('vw_ba_controllo_gestione_daily')) throw new Error('boom');
        return { rows: [], rowCount: 0, command: 'SELECT', oid: 0, fields: [] };
      },
      async end() {},
    };
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-kpi-pg-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false, dbStore: new DatabaseStore({ pool }) });
    try {
      const auth = await tokens(created.app);
      failing = true;
      const res = await request(created.app).get('/api/v1/ba/kpi').set('Authorization', `Bearer ${auth.admin}`);
      expect(res.status).toBe(503);
      expect(res.body.rows).toBeUndefined();
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
