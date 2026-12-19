import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import { GatewayOwnership, isValidGatewayId } from '../src/gatewayOwnership.ts';

// Two edge gateways started with the same token and configuration both read every device. Each
// reading arrived twice: windows with double the samples and a data quality of 100%, and nothing
// reported it.

const T0 = Date.parse('2026-12-18T08:25:00.000Z');

describe('One edge gateway per machine at a time', () => {
  it('keeps the readings of the first gateway and refuses the copies of the second', () => {
    const owners = new GatewayOwnership();
    expect(owners.claim('PRESS-01', 'gw-aaaaaaaa', T0, 2000, T0)).toBe(true);
    expect(owners.claim('PRESS-01', 'gw-bbbbbbbb', T0 + 500, 2000, T0 + 600)).toBe(false);
    expect(owners.claim('PRESS-01', 'gw-aaaaaaaa', T0 + 2000, 2000, T0 + 2100)).toBe(true);
    // Another machine is free: two gateways for two areas of the plant are normal.
    expect(owners.claim('OVEN-01', 'gw-bbbbbbbb', T0, 2000, T0)).toBe(true);
    expect(owners.ownerOf('PRESS-01')).toBe('gw-aaaaaaaa');
  });

  it('lets a spare gateway take over 20 seconds after the first stops', () => {
    const owners = new GatewayOwnership();
    owners.claim('PRESS-01', 'gw-aaaaaaaa', T0, 2000, T0);
    expect(owners.claim('PRESS-01', 'gw-bbbbbbbb', T0 + 19_000, 2000, T0 + 19_000)).toBe(false);
    expect(owners.claim('PRESS-01', 'gw-bbbbbbbb', T0 + 21_000, 2000, T0 + 21_000)).toBe(true);
    expect(owners.ownerOf('PRESS-01')).toBe('gw-bbbbbbbb');
    // A machine polled every 30 s needs five missed samples before the takeover.
    owners.claim('METER-01', 'gw-aaaaaaaa', T0, 30_000, T0);
    expect(owners.claim('METER-01', 'gw-bbbbbbbb', T0 + 120_000, 30_000, T0 + 120_000)).toBe(false);
    expect(owners.claim('METER-01', 'gw-bbbbbbbb', T0 + 151_000, 30_000, T0 + 151_000)).toBe(true);
  });

  it('accepts the backlog of the replaced gateway for the time nobody else delivered', () => {
    const owners = new GatewayOwnership();
    // The spare gateway owns the machine and has delivered readings since T0.
    owners.claim('PRESS-01', 'gw-bbbbbbbb', T0, 2000, T0);
    // The first gateway comes back and drains its spool: readings from before T0 are new data,
    // readings from T0 on are copies of what the spare already delivered.
    expect(owners.claim('PRESS-01', 'gw-aaaaaaaa', T0 - 600_000, 2000, T0 + 5000)).toBe(true);
    expect(owners.claim('PRESS-01', 'gw-aaaaaaaa', T0 + 1000, 2000, T0 + 5000)).toBe(false);
  });

  it('accepts only well-formed gateway ids', () => {
    expect(isValidGatewayId('gw-3f6c1d0a9b2e4c7f8a1d5e6b7c8d9e0f')).toBe(true);
    expect(isValidGatewayId('line-2.gateway:01')).toBe(true);
    expect(isValidGatewayId('short')).toBe(false);
    expect(isValidGatewayId('has space in it')).toBe(false);
    expect(isValidGatewayId('x'.repeat(65))).toBe(false);
  });
});

describe('Ingest from two gateways with the same token', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores each reading once, quarantines the copies as duplicate_gateway and flags the connection', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-two-gateways-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    const { app } = created;
    try {
      const admin = (await request(app).post('/api/v1/connections/api-keys/rotate').send({ scope: 'admin' })).body
        .token as string;
      const edge = (
        await request(app)
          .post('/api/v1/connections/api-keys/rotate')
          .set('Authorization', `Bearer ${admin}`)
          .send({ scope: 'edge' })
      ).body.token as string;
      const conn = await request(app)
        .post('/api/v1/connections')
        .set('Authorization', `Bearer ${admin}`)
        .send({
          name: 'Line 9 meter',
          machineId: 'METER-09',
          lineId: 'line-9',
          machineType: 'power-meter',
          protocol: 'modbus-tcp',
          host: '10.0.0.29',
          port: 502,
          endpointOrTopic: 'unit=1',
          pollIntervalSec: 2,
          authMode: 'anonymous',
          tagBindings: [{ sourceTag: 'HR:40001:float32', targetMetric: 'power_kw', scaleFactor: 1, unit: 'kW' }],
        });
      expect(conn.status).toBe(201);

      const now = Date.now();
      const reading = (gateway: string, n: number) => ({
        event_id: `${gateway}-${n}`,
        timestamp: new Date(now - 10_000 + n * 2000).toISOString(),
        machine_id: 'METER-09',
        line_id: 'line-9',
        machine_type: 'power-meter',
        state: 'RUNNING',
        metrics: { power_kw: 40 + n },
        sample_interval_ms: 2000,
      });
      const send = (gateway: string | null, events: object[]) => {
        const req = request(app).post('/api/v1/ingest/batch').set('Authorization', `Bearer ${edge}`);
        return (gateway ? req.set('X-PLCLake-Gateway-Id', gateway) : req).send({ events });
      };

      const first = await send('gw-production-01', [reading('a', 0), reading('a', 1)]);
      expect(first.body).toMatchObject({ accepted: 2, quarantined: 0, duplicateGateway: 0 });
      const second = await send('gw-test-laptop-7', [reading('b', 0), reading('b', 1)]);
      expect(second.status).toBe(202);
      expect(second.body).toMatchObject({ accepted: 0, quarantined: 2, duplicateGateway: 2 });

      const reasons = (created.runManager.getIngestSnapshot()?.quarantineRecords ?? []).map((r) => r.error_reason);
      expect(reasons.filter((r) => r === 'duplicate_gateway')).toHaveLength(2);
      const windows = created.runManager.getIngestSnapshot()?.features ?? [];
      expect(windows.reduce((sum, w) => sum + w.sample_count, 0)).toBe(2);

      const listed = await request(app).get('/api/v1/connections').set('Authorization', `Bearer ${admin}`);
      const meter = listed.body.connections.find((c: { machineId: string }) => c.machineId === 'METER-09');
      expect(meter).toMatchObject({ gatewayConflict: true, samplesIngested: 2 });

      // A client that sends no id is not checked, and a malformed id is refused.
      expect((await send(null, [reading('c', 2)])).body).toMatchObject({ accepted: 1, quarantined: 0 });
      expect((await send('bad id', [reading('d', 3)])).status).toBe(400);
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
