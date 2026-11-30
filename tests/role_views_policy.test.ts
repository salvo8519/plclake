import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';
import { DEFAULT_ROLE_PERMISSIONS, findForbiddenViews, isViewGrantable } from '../src/config/rolePolicy.ts';

describe('Admin-only views and the default role matrix', () => {
  it('keeps user, role and token pages for admin only and the audit log away from viewers', () => {
    expect(isViewGrantable('operator', 'users')).toBe(false);
    expect(isViewGrantable('viewer', 'tokens')).toBe(false);
    expect(isViewGrantable('admin', 'roles')).toBe(true);
    expect(findForbiddenViews('operator', { allowedViews: ['workbench', 'users', 'roles'] })).toEqual([
      'users',
      'roles',
    ]);
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.allowedViews).not.toContain('audit');
    expect(DEFAULT_ROLE_PERMISSIONS.operator.allowedViews).toContain('audit');
  });

  it('rejects a matrix that opens admin-only views to another role', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-views-'));
    const created = await createApp({ rootDir: tmpDir, mountFrontend: false });
    try {
      const login = await request(created.app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@plant.local', password: 'AdminPlant2026!' });
      const res = await request(created.app)
        .put('/api/v1/roles/permissions')
        .set('Authorization', `Bearer ${login.body.token}`)
        .send({ operator: { allowedViews: ['workbench', 'tokens'] } });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/reserved to the admin role/i);
    } finally {
      await created.drainPendingWrites();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
