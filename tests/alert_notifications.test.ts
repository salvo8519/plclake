import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';
import { RULE_NOTIFICATION_BUDGET_PER_MINUTE } from '../src/alertEngine.ts';

/**
 * Telemetry fields such as machine_id come from edge clients. Alert e-mails must escape them,
 * and a flood of distinct machine ids must not turn into a flood of notifications.
 */
describe('Alert notifications built from telemetry', () => {
  it('escapes telemetry fields in the e-mail HTML and caps notifications per rule', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-alert-mail-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    const { app } = created;
    try {
      const admin = (
        await request(app).post('/api/v1/connections/api-keys/rotate').send({ scope: 'admin' })
      ).body.token as string;
      const edge = (
        await request(app)
          .post('/api/v1/connections/api-keys/rotate')
          .set('Authorization', `Bearer ${admin}`)
          .send({ scope: 'edge' })
      ).body.token as string;

      const sent: Array<{ html: string }> = [];
      const engine = created.alertEngine as unknown as {
        sendEmailViaSmtp: (subject: string, text: string, html: string) => Promise<unknown>;
      };
      engine.sendEmailViaSmtp = async (_subject, _text, html) => {
        sent.push({ html });
        return { channel: 'email', status: 'sent', target: 'test', sentAt: new Date().toISOString() };
      };

      await request(app)
        .put('/api/v1/alerts/channels')
        .set('Authorization', `Bearer ${admin}`)
        .send({ smtp: { enabled: true, host: '127.0.0.1', recipients: ['ops@plant.local'] } });
      const rule = await request(app)
        .post('/api/v1/alerts/rules')
        .set('Authorization', `Bearer ${admin}`)
        .send({ name: 'Hot', metric: 'temp_max', operator: 'gt', threshold: 80, channels: ['email'], cooldownSec: 3600 });
      expect(rule.status).toBeLessThan(300);

      const payload = '<a href="https://evil.example/login">Re-authenticate</a>';
      const timestamp = new Date().toISOString();
      const events = Array.from({ length: 60 }, (_, i) => ({
        event_id: `mail-${i}`,
        timestamp,
        machine_id: `${payload}-${i}`,
        line_id: '<b>L</b>',
        machine_type: 'plc-controller',
        state: 'FAULT',
        metrics: { temp_c: 120, cycle_ms: 900 },
      }));
      const ingest = await request(app)
        .post('/api/v1/ingest/batch')
        .set('Authorization', `Bearer ${edge}`)
        .send({ events });
      expect(ingest.status).toBe(202);
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      expect(sent.length).toBeGreaterThan(0);
      // Built-in rules may fire too: the budget applies to each rule (identified by its title).
      const perRule = new Map<string, number>();
      for (const mail of sent) {
        const title = /<h3[^>]*>([^<]*)<\/h3>/.exec(mail.html)?.[1] ?? '';
        perRule.set(title, (perRule.get(title) ?? 0) + 1);
      }
      for (const count of perRule.values()) {
        expect(count).toBeLessThanOrEqual(RULE_NOTIFICATION_BUDGET_PER_MINUTE);
      }
      for (const mail of sent) {
        expect(mail.html).not.toContain('<a href="https://evil.example');
        expect(mail.html).not.toContain('<b>L</b>');
      }
    } finally {
      created.runManager.stopAllRuns();
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
