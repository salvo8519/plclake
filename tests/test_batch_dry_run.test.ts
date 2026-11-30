import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';

describe('Connection test envelope', () => {
  it('is checked with the ingestion rules but never stored in the plant data', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-testbatch-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    try {
      const login = await request(created.app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@plant.local', password: 'AdminPlant2026!' });
      const admin = { Authorization: `Bearer ${login.body.token}` };
      const conn = await request(created.app).post('/api/v1/connections').set(admin).send({
        name: 'Line 1 meter',
        protocol: 'modbus-tcp',
        host: '10.0.0.10',
        port: 502,
        machineType: 'plc-controller',
        machineId: 'M-TEST-1',
        lineId: 'line-01',
      });
      expect(conn.status).toBeLessThan(300);
      const id = conn.body.connection?.id ?? conn.body.id;
      const before = created.runManager.getLatestSnapshot()?.features.length ?? 0;
      const res = await request(created.app).post(`/api/v1/connections/${id}/send-test-batch`).set(admin);
      expect(res.status).toBe(202);
      expect(res.body.result.accepted).toBe(1);
      expect(res.body.result.runId).toBe('test-not-stored');
      expect(res.body.envelope.state).toBeUndefined();
      const after = created.runManager.getLatestSnapshot()?.features.length ?? 0;
      expect(after).toBe(before);
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
