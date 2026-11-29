import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';
import { sanitizeCsvCell } from '../src/utils/persistence.ts';

describe('Request hygiene', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-hygiene-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
  });

  afterAll(async () => {
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('ignores a malformed language cookie instead of failing with 500', async () => {
    const res = await request(app).get('/api/v1/openapi.json').set('Cookie', 'telemetry_erp_lang=%E0%A4%A');
    expect(res.status).toBe(200);
  });

  it('replaces oversized or unusual client request ids', async () => {
    const long = await request(app).get('/api/v1/version').set('X-Request-Id', 'a'.repeat(5000));
    expect(long.headers['x-request-id']).not.toBe('a'.repeat(5000));
    expect(long.headers['x-request-id'].length).toBeLessThanOrEqual(128);
    const plain = await request(app).get('/api/v1/version').set('X-Request-Id', 'corr-123');
    expect(plain.headers['x-request-id']).toBe('corr-123');
  });

  it('keeps negative numbers numeric in CSV exports while neutralising formulas', () => {
    expect(sanitizeCsvCell(-12.5)).toBe('"-12.5"');
    expect(sanitizeCsvCell('-12.5')).toBe('"-12.5"');
    expect(sanitizeCsvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(sanitizeCsvCell('-1+cmd')).toBe('"\'-1+cmd"');
  });
});
