import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import { collectProductionConfigErrors } from '../src/config/runtimeEnv.ts';

const SECRET = 'proxy-shared-secret-0123456789abcdef';

/**
 * With TRUST_PROXY_AUTH_HEADERS=true, identity headers must only be honoured when the request
 * carries the secret injected by the authenticating proxy; a direct client cannot impersonate
 * a user by sending `X-Forwarded-Email` itself.
 */
describe('Trusted OIDC proxy identity headers', () => {
  let tmpDir: string;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let drainPendingWrites: () => Promise<void>;

  beforeAll(async () => {
    vi.stubEnv('TRUST_PROXY_AUTH_HEADERS', 'true');
    vi.stubEnv('TRUST_PROXY_AUTH_SECRET', SECRET);
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-proxy-auth-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    app = created.app;
    drainPendingWrites = created.drainPendingWrites;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await drainPendingWrites();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('ignores identity headers sent without the proxy secret', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('X-Forwarded-Email', 'admin@plant.local');
    expect(res.body?.user?.email).not.toBe('admin@plant.local');
  });

  it('ignores identity headers sent with a wrong proxy secret', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Forwarded-Email', 'admin@plant.local')
      .set('X-PLCLake-Proxy-Secret', 'not-the-secret');
    expect(res.body?.user?.email).not.toBe('admin@plant.local');
  });

  it('accepts identity headers forwarded with the proxy secret', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Forwarded-Email', 'admin@plant.local')
      .set('X-PLCLake-Proxy-Secret', SECRET);
    expect(res.status).toBe(200);
    expect(res.body?.user?.email).toBe('admin@plant.local');
  });

  it('refuses to start in production with proxy headers enabled but no strong secret', () => {
    const base = {
      NODE_ENV: 'production',
      AUTH_ADMIN_PASSWORD: 'a-strong-admin-password',
      SECRETS_ENCRYPTION_KEY: 'k'.repeat(64),
      TRUST_PROXY_AUTH_HEADERS: 'true',
    };
    expect(collectProductionConfigErrors(base).join(' ')).toMatch(/TRUST_PROXY_AUTH_SECRET/);
    expect(
      collectProductionConfigErrors({ ...base, TRUST_PROXY_AUTH_SECRET: SECRET }).join(' ')
    ).not.toMatch(/TRUST_PROXY_AUTH_SECRET/);
  });
});
