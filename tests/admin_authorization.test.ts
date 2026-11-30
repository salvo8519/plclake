import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';

/**
 * Administration authorization rules:
 * - F12: the audit log (user emails, client addresses) needs the 'audit' view of the role
 *   matrix for people, and is closed to the read and edge machine keys;
 * - F21: /metrics, when protected, accepts every valid read, edge or admin credential through
 *   the same guard as the API (sessions, personal tokens capped by the owner role, machine keys);
 * - F25: canManageUsers can only be held by the admin role, in the API and in stored matrices.
 */
describe('Administration authorization', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;
  let adminToken: string;
  let operatorToken: string;
  let viewerToken: string;

  const login = async (email: string, password: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return res.body.token as string;
  };
  const asAdmin = () => ({ Authorization: `Bearer ${adminToken}` });

  const rotateMachineKey = async (scope: 'read' | 'edge' | 'admin') => {
    const res = await request(app).post('/api/v1/connections/api-keys/rotate').set(asAdmin()).send({ scope });
    expect(res.status).toBe(200);
    return res.body.token as string;
  };

  const issueToken = async (body: Record<string, unknown>) => {
    const res = await request(app).post('/api/v1/tokens').set(asAdmin()).send(body);
    expect(res.status).toBe(201);
    return res.body.token as string;
  };

  const setViews = async (role: 'operator' | 'viewer', allowedViews: string[]) => {
    const res = await request(app)
      .put('/api/v1/roles/permissions')
      .set(asAdmin())
      .send({ [role]: { allowedViews } });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-admin-authz-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
    adminToken = await login('admin@plant.local', 'AdminPlant2026!');
    operatorToken = await login('operator@plant.local', 'OperatorPlant2026!');
    viewerToken = await login('controller@plant.local', 'ViewerPlant2026!');
  });

  afterAll(async () => {
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe('audit log (F12)', () => {
    const auditUrls = ['/api/v1/audit/logs?limit=5', '/api/v1/audit/logs?format=csv&limit=5'];

    afterEach(async () => {
      // Restore the default views so each test starts from the shipped matrix.
      await setViews('viewer', ['workbench', 'fleet', 'plc_catalog', 'audit']);
      await setViews('operator', ['workbench', 'fleet', 'connections', 'plc_catalog', 'notifications', 'audit']);
    });

    it('lets a role with the audit view read it, as JSON and CSV', async () => {
      // The default matrix keeps the audit log away from viewers: grant it explicitly here.
      await setViews('viewer', ['workbench', 'fleet', 'audit']);
      for (const url of auditUrls) {
        const res = await request(app).get(url).set({ Authorization: `Bearer ${viewerToken}` });
        expect(res.status, url).toBe(200);
      }
    });

    it('denies a session whose role lacks the audit view', async () => {
      await setViews('viewer', ['workbench', 'fleet']);
      for (const url of auditUrls) {
        const res = await request(app).get(url).set({ Authorization: `Bearer ${viewerToken}` });
        expect(res.status, url).toBe(403);
        expect(res.body.error, url).toMatch(/audit/);
      }
    });

    it('denies a personal token whose owner role lacks the audit view', async () => {
      const users = await request(app).get('/api/v1/users').set(asAdmin());
      const operator = users.body.users.find((u: { email: string }) => u.email === 'operator@plant.local');
      const token = await issueToken({ name: 'op-read', scopes: ['read'], ownerUserId: operator.id });
      const allowed = await request(app).get(auditUrls[0]).set({ 'X-API-Key': token });
      expect(allowed.status).toBe(200);
      await setViews('operator', ['workbench', 'fleet']);
      const denied = await request(app).get(auditUrls[0]).set({ 'X-API-Key': token });
      expect(denied.status).toBe(403);
    });

    it('denies the read (BI) and edge machine keys and keeps the admin machine key', async () => {
      const readKey = await rotateMachineKey('read');
      const edgeKey = await rotateMachineKey('edge');
      for (const url of auditUrls) {
        const bi = await request(app).get(url).set({ 'X-API-Key': readKey });
        expect(bi.status, `read key ${url}`).toBe(403);
        const gw = await request(app).get(url).set({ 'X-API-Key': edgeKey });
        expect(gw.status, `edge key ${url}`).toBe(403);
      }
      const adminKey = await rotateMachineKey('admin');
      const adm = await request(app).get(auditUrls[0]).set({ 'X-API-Key': adminKey });
      expect(adm.status).toBe(200);
    });
  });

  describe('/metrics credentials (F21)', () => {
    const previous = process.env.METRICS_AUTH_REQUIRED;
    beforeAll(() => {
      process.env.METRICS_AUTH_REQUIRED = 'true';
    });
    afterAll(() => {
      if (previous === undefined) delete process.env.METRICS_AUTH_REQUIRED;
      else process.env.METRICS_AUTH_REQUIRED = previous;
    });

    const scrape = (headers: Record<string, string>) =>
      Promise.all(['/metrics', '/api/v1/metrics'].map((url) => request(app).get(url).set(headers)));

    it('rejects a missing or invalid credential', async () => {
      for (const res of [...(await scrape({})), ...(await scrape({ Authorization: 'Bearer nope' }))]) {
        expect(res.status).toBe(401);
      }
    });

    it('accepts sessions of every role', async () => {
      for (const token of [adminToken, operatorToken, viewerToken]) {
        for (const res of await scrape({ Authorization: `Bearer ${token}` })) {
          expect(res.status).toBe(200);
          expect(res.text).toContain('telemetry_http_requests_total');
        }
      }
    });

    it('accepts personal tokens with the read or the edge scope', async () => {
      for (const scopes of [['read'], ['edge']]) {
        const token = await issueToken({ name: `metrics-${scopes[0]}`, scopes });
        for (const res of await scrape({ 'X-API-Key': token })) {
          expect(res.status, scopes[0]).toBe(200);
        }
      }
    });

    it('accepts the read, edge and admin machine keys', async () => {
      for (const scope of ['read', 'edge', 'admin'] as const) {
        const key = await rotateMachineKey(scope);
        for (const res of await scrape({ 'X-API-Key': key })) {
          expect(res.status, scope).toBe(200);
        }
      }
    });

    it('caps a personal token to the current role of its owner', async () => {
      const created = await request(app)
        .post('/api/v1/users')
        .set(asAdmin())
        .send({ email: 'carol@plant.local', fullName: 'Carol', role: 'admin', password: 'CarolPlant2026!' });
      expect(created.status).toBe(201);
      const token = await issueToken({ name: 'carol-admin', scopes: ['admin'], ownerUserId: created.body.user.id });
      for (const res of await scrape({ 'X-API-Key': token })) expect(res.status).toBe(200);
      const demoted = await request(app)
        .patch(`/api/v1/users/${created.body.user.id}`)
        .set(asAdmin())
        .send({ role: 'viewer' });
      expect(demoted.status).toBe(200);
      for (const res of await scrape({ 'X-API-Key': token })) expect(res.status).toBe(403);
    });
  });

  describe('canManageUsers is reserved to administrators (F25)', () => {
    it('rejects a matrix that grants canManageUsers to operator or viewer', async () => {
      for (const role of ['operator', 'viewer']) {
        const res = await request(app)
          .put('/api/v1/roles/permissions')
          .set(asAdmin())
          .send({ [role]: { canManageUsers: true } });
        expect(res.status, role).toBe(400);
        expect(res.body.error, role).toMatch(/canManageUsers/);
        expect(res.body.error, role).toMatch(/admin/i);
      }
      const matrix = await request(app).get('/api/v1/roles/permissions').set(asAdmin());
      expect(matrix.body.matrix.operator.canManageUsers).toBe(false);
      expect(matrix.body.matrix.viewer.canManageUsers).toBe(false);
    });

    it('still accepts an explicit false and other capability changes', async () => {
      const res = await request(app)
        .put('/api/v1/roles/permissions')
        .set(asAdmin())
        .send({ operator: { canManageUsers: false, canControlSimulation: true } });
      expect(res.status).toBe(200);
    });

    it('drops a stored canManageUsers grant of a non-admin role on load', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-admin-matrix-'));
      try {
        await fs.mkdir(path.join(dir, '.state'), { recursive: true });
        await fs.writeFile(
          path.join(dir, '.state', 'role-permissions.json'),
          JSON.stringify({
            matrix: {
              operator: {
                allowedViews: ['workbench', 'users'],
                canControlSimulation: true,
                canWriteConfig: false,
                canManageAlerts: true,
                canManageUsers: true,
              },
              viewer: {
                allowedViews: ['workbench'],
                canControlSimulation: false,
                canWriteConfig: false,
                canManageAlerts: false,
                canManageUsers: true,
              },
            },
            updatedAt: '2026-01-01T00:00:00.000Z',
          })
        );
        const { AuthAuditManager } = await import('../src/authAudit.ts');
        const manager = new AuthAuditManager(dir);
        await manager.init();
        expect(manager.getPermissionsForRole('operator').canManageUsers).toBe(false);
        expect(manager.getPermissionsForRole('viewer').canManageUsers).toBe(false);
        expect(manager.getPermissionsForRole('operator').canControlSimulation).toBe(true);
        expect(manager.getPermissionsForRole('admin').canManageUsers).toBe(true);
        await manager.flush();
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });

    it('denies an Operator the user-management routes with the capability error', async () => {
      const auth = { Authorization: `Bearer ${operatorToken}` };
      for (const [method, url] of [
        ['get', '/api/v1/users'],
        ['post', '/api/v1/users'],
        ['get', '/api/v1/tokens'],
        ['put', '/api/v1/roles/permissions'],
      ] as const) {
        const res = await request(app)[method](url).set(auth).send({});
        expect(res.status, url).toBe(403);
        expect(res.body.error, url).toMatch(/canManageUsers/);
      }
    });
  });
});
