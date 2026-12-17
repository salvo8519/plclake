import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';
import { findEnvelopeLimitViolation, hasUtcOffset, resolveMaxEventAgeMs } from '../src/simulationRunner.ts';

describe('Ingestion limits applied in every validation tier', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');

  it('flags oversized fields and future timestamps', () => {
    const ok = { machine_id: 'm-1', line_id: 'l-1', error_code: 'E42' };
    expect(findEnvelopeLimitViolation(ok, { temp_c: 20 }, now, now)).toBeNull();
    expect(findEnvelopeLimitViolation(ok, { temp_c: 20 }, now + 10 * 60_000, now)).toBe('timestamp_in_future');
    expect(findEnvelopeLimitViolation({ ...ok, error_code: 'x'.repeat(65) }, null, now, now)).toBe('oversized_error_code');
    expect(findEnvelopeLimitViolation({ ...ok, machine_id: 'm'.repeat(65) }, null, now, now)).toBe('oversized_machine_id');
    const manyMetrics = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, i]));
    expect(findEnvelopeLimitViolation(ok, manyMetrics, now, now)).toBe('too_many_metrics');
  });

  it('quarantines events older than the age limit: a gateway clock reset to 1970 or 2000', () => {
    // Found in the 1.3.1 contingency run: a gateway that restarts without a clock (no RTC
    // battery, no NTP on the plant network) stamped readings in 1970 or 2000, and they were
    // accepted into windows of that year.
    const ok = { machine_id: 'm-1', line_id: 'l-1' };
    const day = 86_400_000;
    const limit = resolveMaxEventAgeMs(undefined);
    expect(limit).toBe(30 * day);
    expect(findEnvelopeLimitViolation(ok, null, Date.parse('1970-01-02T00:00:00Z'), now, limit)).toBe(
      'timestamp_too_old'
    );
    expect(findEnvelopeLimitViolation(ok, null, Date.parse('2000-01-01T00:05:00Z'), now, limit)).toBe(
      'timestamp_too_old'
    );
    expect(findEnvelopeLimitViolation(ok, null, now - 31 * day, now, limit)).toBe('timestamp_too_old');
    // A spool delivered after a long network outage is still accepted.
    expect(findEnvelopeLimitViolation(ok, null, now - 29 * day, now, limit)).toBeNull();
    // 0 turns the check off (historical imports); other values set the days.
    expect(resolveMaxEventAgeMs('0')).toBeNull();
    expect(findEnvelopeLimitViolation(ok, null, Date.parse('2000-01-01T00:00:00Z'), now, null)).toBeNull();
    expect(resolveMaxEventAgeMs('90')).toBe(90 * day);
    expect(resolveMaxEventAgeMs('not-a-number')).toBe(30 * day);
  });

  it('recognises a timestamp that states its UTC offset', () => {
    for (const ts of ['2026-12-17T09:00:00Z', '2026-12-17T10:00:00+01:00', '2026-12-17T10:00:00.250+0100', '2026-12-17 04:00:00-05']) {
      expect(hasUtcOffset(ts), ts).toBe(true);
    }
    // A meter or a script often sends local time without offset; a date alone has no time.
    for (const ts of ['2026-12-17T10:00:00', '2026-12-17 10:00:00.123', '2026-12-17', '17/12/2026 10:00']) {
      expect(hasUtcOffset(ts), ts).toBe(false);
    }
  });

  it('quarantines a time without offset instead of reading it in the time zone of the server', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-ingest-offset-'));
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
      const now = new Date().toISOString().slice(0, 19);
      const event = (id: string, timestamp: string) => ({
        event_id: id,
        timestamp,
        machine_id: 'TZ-01',
        line_id: 'line-01',
        machine_type: 'plc-controller',
        state: 'RUNNING',
        metrics: { temp_c: 40, cycle_ms: 900 },
      });
      const res = await request(app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${edge}`)
        .send({ events: [event('naive', now), event('utc', `${now}Z`)] });
      expect(res.status).toBe(202);
      expect(res.body).toMatchObject({ accepted: 1, quarantined: 1 });
      const records = created.runManager.getIngestSnapshot()?.quarantineRecords ?? [];
      expect(records.map((r) => r.error_reason)).toContain('timestamp_without_offset');
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps accepting valid events after a batch stamped far in the future', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-ingest-limits-'));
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
      const event = (i: number, timestamp: string, prefix: string) => ({
        event_id: `${prefix}-${i}`,
        timestamp,
        machine_id: `${prefix}-m${i}`,
        line_id: 'line-01',
        machine_type: 'plc-controller',
        state: 'RUNNING',
        metrics: { temp_c: 40, cycle_ms: 900 },
      });
      const future = await request(app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${edge}`)
        .send({ events: Array.from({ length: 50 }, (_, i) => event(i, '2099-01-01T00:00:00Z', 'future')) });
      expect(future.status).toBe(202);
      expect(future.body.accepted ?? 0).toBe(0);

      const nowIso = new Date().toISOString();
      const valid = await request(app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${edge}`)
        .send({ events: Array.from({ length: 50 }, (_, i) => event(i, nowIso, 'valid')) });
      expect(valid.status).toBe(202);
      expect(valid.body.accepted).toBe(50);
      expect(valid.body.lateDropped).toBe(0);
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
