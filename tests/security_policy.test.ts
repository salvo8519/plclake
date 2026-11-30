import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import { DEFAULT_SECURITY_POLICY, resolveSecurityPolicy } from '../src/config/securityPolicy.ts';

/**
 * Sign-in, session and password rules a plant can tune (IEC 62443-4-2 CR 1.5, 1.7, 1.11, 1.12,
 * 2.5, 2.6): the values are validated at start, passwords set by someone else must be replaced
 * before anything else, and an administrator can end the sessions of a user.
 */
describe('resolveSecurityPolicy', () => {
  it('uses the defaults when nothing is set', () => {
    const { policy, errors } = resolveSecurityPolicy({});
    expect(errors).toEqual([]);
    expect(policy).toEqual(DEFAULT_SECURITY_POLICY);
    expect(policy.passwordMinLength).toBe(12);
    expect(policy.sessionIdleMinutes).toBe(30);
  });

  it('reads valid values and turns \\n into line breaks in the notice', () => {
    const { policy, errors } = resolveSecurityPolicy({
      AUTH_SESSION_TTL_HOURS: '8',
      AUTH_SESSION_IDLE_MINUTES: '0',
      AUTH_PASSWORD_MIN_LENGTH: '16',
      AUTH_LOGIN_FREE_ATTEMPTS: '3',
      AUTH_LOGIN_MAX_DELAY_SEC: '60',
      AUTH_LOGIN_NOTICE: 'Authorized personnel only.\\nActivity is recorded.',
    });
    expect(errors).toEqual([]);
    expect(policy).toMatchObject({
      sessionTtlHours: 8,
      sessionIdleMinutes: 0,
      passwordMinLength: 16,
      loginFreeAttempts: 3,
      loginMaxDelaySec: 60,
      loginNotice: 'Authorized personnel only.\nActivity is recorded.',
    });
  });

  it('rejects an unknown function name in PLCLAKE_DISABLED_FEATURES', () => {
    const ok = resolveSecurityPolicy({ PLCLAKE_DISABLED_FEATURES: ' Simulation , mail-inbox ' });
    expect(ok.errors).toEqual([]);
    expect(ok.policy.disabledFeatures).toEqual(['simulation', 'mail-inbox']);
    const typo = resolveSecurityPolicy({ PLCLAKE_DISABLED_FEATURES: 'simulaton' });
    expect(typo.errors[0]).toMatch(/unknown names: simulaton/);
  });

  it('lists every value out of range instead of using a default', () => {
    const { errors } = resolveSecurityPolicy({
      AUTH_PASSWORD_MIN_LENGTH: '8',
      AUTH_SESSION_TTL_HOURS: 'abc',
      AUTH_SESSION_IDLE_MINUTES: '-5',
      AUTH_LOGIN_NOTICE: 'x'.repeat(2001),
    });
    expect(errors).toHaveLength(4);
    expect(errors.join(' ')).toMatch(/AUTH_PASSWORD_MIN_LENGTH must be a whole number between 12 and 128/);
  });
});

describe('Sign-in and session controls', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;
  let adminToken: string;
  const saved = { notice: process.env.AUTH_LOGIN_NOTICE, minLength: process.env.AUTH_PASSWORD_MIN_LENGTH };

  const login = (email: string, password: string) =>
    request(app).post('/api/v1/auth/login').send({ email, password });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.AUTH_LOGIN_NOTICE = 'Authorized personnel only.';
    process.env.AUTH_PASSWORD_MIN_LENGTH = '14';
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-security-policy-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
    const res = await login('admin@plant.local', 'AdminPlant2026!');
    expect(res.status).toBe(200);
    adminToken = res.body.token;
  });

  afterAll(async () => {
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
    for (const [key, value] of [
      ['AUTH_LOGIN_NOTICE', saved.notice],
      ['AUTH_PASSWORD_MIN_LENGTH', saved.minLength],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('publishes the sign-in notice and the password length without authentication', async () => {
    const res = await request(app).get('/api/v1/auth/policy');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      loginNotice: 'Authorized personnel only.',
      sessionIdleMinutes: 30,
      passwordMinLength: 14,
      disabledFeatures: [],
    });
  });

  it('refuses to start with a security policy out of range', async () => {
    const previous = process.env.AUTH_SESSION_TTL_HOURS;
    process.env.AUTH_SESSION_TTL_HOURS = '0';
    try {
      await expect(createApp({ rootDir: tmpDir, mountFrontend: false })).rejects.toThrow(
        /invalid security policy[\s\S]*AUTH_SESSION_TTL_HOURS/
      );
    } finally {
      if (previous === undefined) delete process.env.AUTH_SESSION_TTL_HOURS;
      else process.env.AUTH_SESSION_TTL_HOURS = previous;
    }
  });

  it('applies the configured minimum length to new users', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(bearer(adminToken))
      .send({ email: 'short@plant.local', fullName: 'Short', role: 'viewer', password: 'thirteen-char' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least 14 characters/);
  });

  it('requires a user created by an administrator to replace the initial password', async () => {
    const created = await request(app)
      .post('/api/v1/users')
      .set(bearer(adminToken))
      .send({ email: 'newop@plant.local', fullName: 'New Operator', role: 'operator', password: 'Initial-Pass-2026' });
    expect(created.status).toBe(201);
    expect(created.body.user.mustChangePassword).toBe(true);

    const first = await login('newop@plant.local', 'Initial-Pass-2026');
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    const token = first.body.token as string;
    const second = (await login('newop@plant.local', 'Initial-Pass-2026')).body.token as string;

    // Nothing but the password change is allowed until then.
    const blocked = await request(app).get('/api/v1/catalog/machines').set(bearer(token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('password_change_required');

    const wrong = await request(app)
      .post('/api/v1/auth/password')
      .set(bearer(token))
      .send({ currentPassword: 'not-the-password', newPassword: 'Chosen-By-Me-2026' });
    expect(wrong.status).toBe(403);

    const same = await request(app)
      .post('/api/v1/auth/password')
      .set(bearer(token))
      .send({ currentPassword: 'Initial-Pass-2026', newPassword: 'Initial-Pass-2026' });
    expect(same.status).toBe(400);

    const changed = await request(app)
      .post('/api/v1/auth/password')
      .set(bearer(token))
      .send({ currentPassword: 'Initial-Pass-2026', newPassword: 'Chosen-By-Me-2026' });
    expect(changed.status).toBe(200);

    // The session that changed the password goes on; the other one is ended.
    expect((await request(app).get('/api/v1/catalog/machines').set(bearer(token))).status).toBe(200);
    expect((await request(app).get('/api/v1/catalog/machines').set(bearer(second))).status).toBe(401);
    expect((await login('newop@plant.local', 'Chosen-By-Me-2026')).body.user.mustChangePassword).toBe(false);
  });

  it('refuses sandbox keys and personal keys of an account whose password must be changed', async () => {
    const admin = bearer(adminToken);
    const created = await request(app)
      .post('/api/v1/users')
      .set(admin)
      .send({ email: 'temp-admin@plant.local', fullName: 'Temp Admin', role: 'admin', password: 'Temporary-Admin-2026' });
    expect(created.status).toBe(201);
    const userId = created.body.user.id as string;

    // (a) The temporary password cannot be exchanged for a sandbox key.
    const byPassword = await request(app)
      .post('/api/v1/tokens/sandbox')
      .send({ email: 'temp-admin@plant.local', password: 'Temporary-Admin-2026' });
    expect(byPassword.status).toBe(403);
    expect(byPassword.body.code).toBe('password_change_required');

    // (b) Nor can a session that still has to change it.
    const session = (await login('temp-admin@plant.local', 'Temporary-Admin-2026')).body.token as string;
    const bySession = await request(app).post('/api/v1/tokens/sandbox').set(bearer(session)).send({ role: 'admin' });
    expect(bySession.status).toBe(403);
    expect(bySession.body.code).toBe('password_change_required');

    // (c) After the change the account works, with a personal key too...
    await request(app)
      .post('/api/v1/auth/password')
      .set(bearer(session))
      .send({ currentPassword: 'Temporary-Admin-2026', newPassword: 'Chosen-Admin-2026!' });
    const issued = await request(app)
      .post('/api/v1/tokens')
      .set(admin)
      .send({ name: 'temp-admin-key', scopes: ['admin'], ownerUserId: userId });
    expect(issued.status).toBe(201);
    const pat = issued.body.token as string;
    expect((await request(app).get('/api/v1/users').set(bearer(pat))).status).toBe(200);

    // ...until another administrator resets the password: the key stops at once.
    await request(app).patch(`/api/v1/users/${userId}`).set(admin).send({ password: 'Reset-By-Admin-2026' });
    const afterReset = await request(app).get('/api/v1/users').set(bearer(pat));
    expect(afterReset.status).toBe(403);
    expect(afterReset.body.code).toBe('password_change_required');

    // A key an administrator issues after the reset (for an integration) works.
    const fresh = await request(app)
      .post('/api/v1/tokens')
      .set(admin)
      .send({ name: 'temp-admin-key-2', scopes: ['read'], ownerUserId: userId });
    expect(fresh.status).toBe(201);
    expect((await request(app).get('/api/v1/catalog/machines').set(bearer(fresh.body.token))).status).toBe(200);
  });

  it('lets an administrator end the sessions of a user and records it', async () => {
    const list = await request(app).get('/api/v1/users').set(bearer(adminToken));
    const target = (list.body.users as Array<{ id: string; email: string }>).find(
      (u) => u.email === 'operator@plant.local'
    );
    expect(target).toBeDefined();
    const opToken = (await login('operator@plant.local', 'OperatorPlant2026!')).body.token as string;
    expect((await request(app).get('/api/v1/catalog/machines').set(bearer(opToken))).status).toBe(200);

    const ended = await request(app)
      .post(`/api/v1/users/${target?.id}/sessions/end`)
      .set(bearer(adminToken));
    expect(ended.status).toBe(200);
    expect(ended.body.ended).toBeGreaterThanOrEqual(1);
    expect((await request(app).get('/api/v1/catalog/machines').set(bearer(opToken))).status).toBe(401);

    const audit = await request(app).get('/api/v1/audit/logs?limit=20').set(bearer(adminToken));
    const actions = (audit.body.logs ?? audit.body.entries ?? audit.body) as Array<{ action: string }>;
    expect(JSON.stringify(actions)).toContain('user.sessions_ended');

    const operatorCannot = await request(app)
      .post(`/api/v1/users/${target?.id}/sessions/end`)
      .set(bearer((await login('operator@plant.local', 'OperatorPlant2026!')).body.token));
    expect(operatorCannot.status).toBe(403);
  });
});

describe('Functions switched off by the plant (CR 7.7)', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;
  let adminToken: string;
  const saved = process.env.PLCLAKE_DISABLED_FEATURES;

  beforeAll(async () => {
    process.env.PLCLAKE_DISABLED_FEATURES = 'simulation,mail-inbox';
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-features-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
    adminToken = (
      await request(app).post('/api/v1/auth/login').send({ email: 'admin@plant.local', password: 'AdminPlant2026!' })
    ).body.token;
  });

  afterAll(async () => {
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.PLCLAKE_DISABLED_FEATURES;
    else process.env.PLCLAKE_DISABLED_FEATURES = saved;
  });

  it('refuses the simulation and the test mailbox, even to an administrator', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };
    const run = await request(app).post('/api/v1/pipeline/runs').set(auth).send({});
    expect(run.status).toBe(403);
    expect(run.body.code).toBe('feature_disabled');
    const inbox = await request(app).get('/api/v1/alerts/mailpit/status').set(auth);
    expect(inbox.status).toBe(403);
    expect(inbox.body.code).toBe('feature_disabled');
    const policy = await request(app).get('/api/v1/auth/policy');
    expect(policy.body.disabledFeatures).toEqual(['simulation', 'mail-inbox']);
  });

  it('keeps the other functions working', async () => {
    const catalog = await request(app).get('/api/v1/catalog/machines').set({ Authorization: `Bearer ${adminToken}` });
    expect(catalog.status).toBe(200);
  });
});

describe('Audit retention (CR 2.9)', () => {
  it('deletes entries older than AUDIT_RETENTION_DAYS at start, records the purge and counts the rest', async () => {
    const { AuthAuditManager } = await import('../src/authAudit.ts');
    const { metricsRegistry } = await import('../src/observability.ts');
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-audit-retention-'));
    const day = 24 * 60 * 60 * 1000;
    const entry = (id: string, ageDays: number) => ({
      id,
      timestamp: new Date(Date.now() - ageDays * day).toISOString(),
      actor: 'admin@plant.local',
      actorRole: 'admin',
      action: 'TEST',
      resource: '/test',
      status: 'ok',
      requestId: id,
      details: {},
    });
    await fs.mkdir(path.join(rootDir, '.state'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, '.state', 'audit-log.json'),
      JSON.stringify([entry('recent', 1), entry('old-1', 40), entry('old-2', 400)])
    );
    const policy = { ...resolveSecurityPolicy({ AUDIT_RETENTION_DAYS: '30' }).policy };
    const manager = new AuthAuditManager(rootDir, undefined, policy);
    await manager.init();
    await manager.flush();
    const logs = await manager.queryAuditLogs({ limit: 50 });
    const ids = logs.map((e) => e.requestId);
    expect(ids).toContain('recent');
    expect(ids).not.toContain('old-1');
    expect(ids).not.toContain('old-2');
    const purge = logs.find((e) => e.action === 'audit.retention_purge');
    expect(purge?.details).toMatchObject({ deleted: 2, retentionDays: 30 });
    const metrics = metricsRegistry.renderPrometheusText({
      dbConnected: false,
      activeConnectionsCount: 0,
      featureRowsStored: 0,
      plantFaultWindows: 0,
      plantOeeAvailabilityPct: null,
    });
    expect(metrics).toMatch(/telemetry_audit_log_entries\{[^}]*\} \d+/);
    await fs.rm(rootDir, { recursive: true, force: true });
  });
});

describe('Server-side idle expiry (CR 2.5)', () => {
  it('ends a session left unused for longer than the idle timeout', async () => {
    const { AuthAuditManager } = await import('../src/authAudit.ts');
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-idle-'));
    const policy = { ...resolveSecurityPolicy({ AUTH_SESSION_IDLE_MINUTES: '5' }).policy };
    const manager = new AuthAuditManager(rootDir, undefined, policy);
    await manager.init();
    const result = await manager.authenticateLogin('admin@plant.local', 'AdminPlant2026!');
    expect(result).not.toBeNull();
    const token = result?.token ?? '';
    const start = Date.now();
    const spy = vi.spyOn(Date, 'now');
    try {
      spy.mockReturnValue(start + 4 * 60_000);
      expect(manager.resolveSessionToken(token)).not.toBeNull(); // used: the idle clock restarts
      spy.mockReturnValue(start + 8 * 60_000);
      expect(manager.resolveSessionToken(token)).not.toBeNull();
      spy.mockReturnValue(start + 14 * 60_000);
      expect(manager.resolveSessionToken(token)).toBeNull();
    } finally {
      spy.mockRestore();
      await manager.flush();
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });
});

describe('Guessing the current password (CR 1.11)', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;
  let adminToken: string;
  const login = (email: string, password: string) =>
    request(app).post('/api/v1/auth/login').send({ email, password });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-guess-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
    adminToken = (await login('admin@plant.local', 'AdminPlant2026!')).body.token;
  });

  afterAll(async () => {
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('slows down guessing of the current password from a session', async () => {
    const created = await request(app)
      .post('/api/v1/users')
      .set(bearer(adminToken))
      .send({ email: 'guess@plant.local', fullName: 'Guess', role: 'viewer', password: 'Guess-Initial-2026' });
    expect(created.status).toBe(201);
    const session = (await login('guess@plant.local', 'Guess-Initial-2026')).body.token as string;
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const res = await request(app)
        .post('/api/v1/auth/password')
        .set(bearer(session))
        .send({ currentPassword: `wrong-${i}`, newPassword: 'Whatever-Long-2026' });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });

});
