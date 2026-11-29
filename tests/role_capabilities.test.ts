import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';

/**
 * The role/permission matrix must be enforced by the server, not only by the console:
 * an Operator session (default policy: no config writes, no user management) must not
 * reach admin routes outside its capabilities, even though it holds the `admin` API scope.
 */
describe('Server-side enforcement of role capabilities', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;
  let operatorToken: string;
  let viewerToken: string;
  let adminToken: string;

  const login = async (email: string, password: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return res.body.token as string;
  };

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-capabilities-'));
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

  it('denies an Operator the routes that need canManageUsers or canWriteConfig', async () => {
    const auth = { Authorization: `Bearer ${operatorToken}` };
    const denied: Array<[string, Promise<request.Response>]> = [
      ['rotate admin key', request(app).post('/api/v1/connections/api-keys/rotate').set(auth).send({ scope: 'admin' })],
      ['issue token', request(app).post('/api/v1/tokens').set(auth).send({ name: 'x', scopes: ['admin'] })],
      ['create user', request(app).post('/api/v1/users').set(auth).send({ email: 'evil@plant.local', role: 'admin' })],
      ['edit role matrix', request(app).put('/api/v1/roles/permissions').set(auth).send({})],
      ['edit job config', request(app).put('/api/v1/job/config').set(auth).send({})],
      ['edit connection settings', request(app).put('/api/v1/connections/settings').set(auth).send({})],
      ['download deploy bundle', request(app).get('/api/v1/connections/deploy-bundle').set(auth)],
    ];
    for (const [label, pending] of denied) {
      const res = await pending;
      expect(res.status, label).toBe(403);
      expect(res.body.error, label).toMatch(/permission/i);
    }
  });

  it('keeps the Operator capabilities granted by the default policy', async () => {
    const auth = { Authorization: `Bearer ${operatorToken}` };
    // canManageAlerts: creating an alert rule is allowed (validation may still reject the body)
    const rule = await request(app).post('/api/v1/alerts/rules').set(auth).send({});
    expect(rule.status).not.toBe(403);
    // read scope is unaffected
    const health = await request(app).get('/api/v1/connections').set(auth);
    expect(health.status).toBe(200);
  });

  it('denies a Viewer every admin route, as before', async () => {
    const res = await request(app)
      .post('/api/v1/alerts/rules')
      .set({ Authorization: `Bearer ${viewerToken}` })
      .send({});
    expect(res.status).toBe(403);
  });

  it('lets an Admin through', async () => {
    const res = await request(app)
      .put('/api/v1/connections/settings')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({});
    expect(res.status).not.toBe(403);
  });

  it('applies a policy change made by the Admin immediately', async () => {
    const grant = await request(app)
      .put('/api/v1/roles/permissions')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ operator: { canWriteConfig: true } });
    expect(grant.status).toBe(200);
    const res = await request(app)
      .put('/api/v1/connections/settings')
      .set({ Authorization: `Bearer ${operatorToken}` })
      .send({});
    expect(res.status).not.toBe(403);
  });
});
