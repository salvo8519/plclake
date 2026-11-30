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

  it('shows the full webhook URL only to roles that may change the alert channels', async () => {
    const secretUrl = 'https://hooks.example.com/services/T000/B000/secret-token?x=1';
    const saved = await request(app)
      .put('/api/v1/alerts/channels')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ webhook: { url: secretUrl } });
    expect(saved.status).toBe(200);
    expect(saved.body.webhook.url).toBe(secretUrl);

    const asAdmin = await request(app).get('/api/v1/alerts').set('Authorization', `Bearer ${adminToken}`);
    expect(asAdmin.body.webhook.url).toBe(secretUrl);

    const asViewer = await request(app).get('/api/v1/alerts').set('Authorization', `Bearer ${viewerToken}`);
    expect(asViewer.status).toBe(200);
    expect(asViewer.body.webhook.url).toBe('https://hooks.example.com/...');
    expect(JSON.stringify(asViewer.body)).not.toContain('secret-token');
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

  it('caps a personal token to the current role of its owner after a demotion', async () => {
    const admin = { Authorization: `Bearer ${adminToken}` };
    const created = await request(app)
      .post('/api/v1/users')
      .set(admin)
      .send({ email: 'bob@plant.local', fullName: 'Bob', role: 'admin', password: 'BobPlant2026!pw' });
    expect(created.status).toBe(201);
    const bobId = created.body.user?.id ?? created.body.id;
    const bobSession = await login('bob@plant.local', 'BobPlant2026!pw');
    // A password set by an administrator must be replaced before the account can do anything.
    const changed = await request(app)
      .post('/api/v1/auth/password')
      .set({ Authorization: `Bearer ${bobSession}` })
      .send({ currentPassword: 'BobPlant2026!pw', newPassword: 'BobChosen2026!pw' });
    expect(changed.status).toBe(200);
    const issued = await request(app)
      .post('/api/v1/tokens')
      .set({ Authorization: `Bearer ${bobSession}` })
      .send({ name: 'bob-admin', scopes: ['admin'], ownerUserId: bobId });
    expect(issued.status).toBe(201);
    const bobToken = issued.body.token as string;
    expect(bobToken).toMatch(/^pat_live_/);

    const demoted = await request(app).patch(`/api/v1/users/${bobId}`).set(admin).send({ role: 'viewer' });
    expect(demoted.status).toBe(200);
    const res = await request(app)
      .post('/api/v1/connections/api-keys/rotate')
      .set({ 'X-API-Key': bobToken })
      .send({ scope: 'admin' });
    expect(res.status).toBe(403);
  });

  it('requires user-management rights to rotate the admin machine key', async () => {
    // The previous test granted canWriteConfig to the Operator role.
    const auth = { Authorization: `Bearer ${operatorToken}` };
    const adminKey = await request(app).post('/api/v1/connections/api-keys/rotate').set(auth).send({ scope: 'admin' });
    expect(adminKey.status).toBe(403);
    const readKey = await request(app).post('/api/v1/connections/api-keys/rotate').set(auth).send({ scope: 'read' });
    expect(readKey.status).toBe(200);
  });

  it('hides users, API tokens and Mailpit diagnostics from read-only roles', async () => {
    const auth = { Authorization: `Bearer ${viewerToken}` };
    for (const url of ['/api/v1/users', '/api/v1/tokens', '/api/v1/alerts/mailpit/status']) {
      const res = await request(app).get(url).set(auth);
      expect(res.status, url).toBe(403);
    }
  });

  it('rejects a token for an owner that does not exist instead of assigning it to an admin', async () => {
    const res = await request(app)
      .post('/api/v1/tokens')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ name: 'typo', scopes: ['admin'], ownerEmail: 'nobody@plant.local' });
    expect(res.status).toBe(400);
  });

  it('never lets the last active administrator be demoted or disabled', async () => {
    const admin = { Authorization: `Bearer ${adminToken}` };
    const users = await request(app).get('/api/v1/users').set(admin);
    const self = users.body.users.find((u: { email: string }) => u.email === 'admin@plant.local');
    const demote = await request(app).patch(`/api/v1/users/${self.id}`).set(admin).send({ role: 'viewer' });
    expect(demote.status).toBe(400);
    const disable = await request(app).patch(`/api/v1/users/${self.id}`).set(admin).send({ active: false });
    expect(disable.status).toBe(400);
  });

  it('records who logged out and which email a login attempt used', async () => {
    const session = await login('admin@plant.local', 'AdminPlant2026!');
    await request(app).post('/api/v1/auth/logout').set({ Authorization: `Bearer ${session}` });
    await request(app).post('/api/v1/auth/login').send({ email: 'Intruder@plant.local', password: 'wrong-password' });
    await drainPendingWrites();
    const res = await request(app)
      .get('/api/v1/audit/logs?limit=50')
      .set({ Authorization: `Bearer ${adminToken}` });
    expect(res.status).toBe(200);
    const entries = (res.body.logs ?? res.body.entries ?? res.body) as Array<{
      action: string;
      actor: string;
      details?: { attemptedEmail?: string };
    }>;
    const logout = entries.find((e) => e.action === 'POST /auth/logout');
    expect(logout?.actor).toBe('admin@plant.local');
    const failed = entries.find((e) => e.details?.attemptedEmail === 'intruder@plant.local');
    expect(failed).toBeTruthy();
  });

  it('rejects network settings that could inject commands into the generated install files', async () => {
    const admin = { Authorization: `Bearer ${adminToken}` };
    const payloads = [
      { siteName: 'Plant $(touch /tmp/pwned)' },
      { siteName: 'Plant\nEXTRA=1' },
      { plantVlanCidr: '10.0.0.0/8; reboot' },
      { ingestApiUrl: 'https://plant.local/api`id`' },
    ];
    for (const body of payloads) {
      for (const mode of ['permissive', 'strict']) {
        const res = await request(app)
          .put(`/api/v1/connections/settings?mode=${mode}`)
          .set(admin)
          .send(
            mode === 'strict'
              ? {
                  topologyMode: 'edge-gateway-push',
                  siteName: 'Plant A',
                  plantVlanCidr: '10.0.0.0/8',
                  ingestApiUrl: 'https://plant.local/api',
                  requireGatewayToken: true,
                  spoolMaxMb: 1024,
                  ...body,
                }
              : body
          );
        expect(res.status, `${mode} ${JSON.stringify(body)}`).toBe(400);
      }
    }
    const ok = await request(app)
      .put('/api/v1/connections/settings')
      .set(admin)
      .send({ siteName: 'Stabilimento Nord (Linea 2)', plantVlanCidr: '192.168.10.0/24' });
    expect(ok.status).toBe(200);
    const strictOk = await request(app)
      .put('/api/v1/connections/settings?mode=strict')
      .set(admin)
      .send({
        topologyMode: 'edge-gateway-push',
        siteName: 'Plant A',
        plantVlanCidr: '10.0.0.0/8',
        ingestApiUrl: 'https://plant.local/api',
        requireGatewayToken: true,
        spoolMaxMb: 1024,
      });
    expect(strictOk.status).toBe(200);
  });

  it('does not let anonymous noise rotate real entries out of the audit trail', async () => {
    for (let i = 0; i < 30; i += 1) {
      await request(app).post('/api/v1/no-such-route').send({});
    }
    await drainPendingWrites();
    const res = await request(app)
      .get('/api/v1/audit/logs?limit=500')
      .set({ Authorization: `Bearer ${adminToken}` });
    const entries = (res.body.logs ?? res.body.entries ?? res.body) as Array<{ action: string }>;
    expect(entries.some((e) => e.action === 'POST /no-such-route')).toBe(false);
  });

  it('issues admin sandbox keys in the name of the admin, narrowed to the requested role', async () => {
    const res = await request(app)
      .post('/api/v1/tokens/sandbox')
      .set({ Authorization: `Bearer ${adminToken}` })
      .send({ role: 'operator' });
    expect(res.status).toBe(201);
    expect(res.body.record.ownerEmail).toBe('admin@plant.local');
    expect(res.body.record.scopes).not.toContain('admin');
    const denied = await request(app)
      .put('/api/v1/job/config')
      .set({ 'X-API-Key': res.body.token })
      .send({});
    expect(denied.status).toBe(403);
  });
});
