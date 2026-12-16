import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/alertEngine.ts';
import { AuthAuditManager } from '../src/authAudit.ts';

// A changed SECRETS_ENCRYPTION_KEY (for example a restore with a newly generated .env) must not
// delete what the old key encrypted. Before: API keys were dropped at load and erased at the
// next write, the SMTP password and webhook secret were blanked at the next save of the alert
// state, and nothing was logged for the API keys.

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

describe('a change of SECRETS_ENCRYPTION_KEY', () => {
  let rootDir: string;
  const original = process.env.SECRETS_ENCRYPTION_KEY;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-keychange-'));
  });

  afterEach(async () => {
    if (original === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
    else process.env.SECRETS_ENCRYPTION_KEY = original;
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  async function managerWith(key: string): Promise<AuthAuditManager> {
    process.env.SECRETS_ENCRYPTION_KEY = key;
    const manager = new AuthAuditManager(rootDir);
    await manager.init();
    return manager;
  }

  it('keeps API keys it cannot read, and they work again with the original key', async () => {
    const withA = await managerWith(KEY_A);
    const bi = await withA.issueApiToken({ name: 'Power BI', scopes: ['read'], createdBy: 'admin@plant.local' });
    expect(withA.resolveApiToken(bi.token).authorized).toBe(true);

    const withB = await managerWith(KEY_B);
    expect(withB.resolveApiToken(bi.token).authorized).toBe(false);
    // A write with the new key (a new key is issued) must not erase the unreadable one.
    await withB.issueApiToken({ name: 'Script', scopes: ['read'], createdBy: 'admin@plant.local' });

    const backToA = await managerWith(KEY_A);
    expect(backToA.resolveApiToken(bi.token).authorized).toBe(true);
  });

  it('keeps the SMTP password and webhook secret it cannot read', async () => {
    process.env.SECRETS_ENCRYPTION_KEY = KEY_A;
    const engineA = new AlertEngine(rootDir);
    await engineA.init();
    await engineA.updateChannels({
      smtp: { password: 'smtp-secret-pw' },
      webhook: { signingSecret: 'hook-signing-secret' },
    });

    process.env.SECRETS_ENCRYPTION_KEY = KEY_B;
    const engineB = new AlertEngine(rootDir);
    await engineB.init();
    // Any save of the alert state with the other key.
    await engineB.updateChannels({ smtp: { host: 'mail.plant.local' } });

    process.env.SECRETS_ENCRYPTION_KEY = KEY_A;
    const engineA2 = new AlertEngine(rootDir);
    await engineA2.init();
    const state = engineA2.getPublicState();
    expect(state.smtp.passwordSet).toBe(true);
    expect(state.webhook.signingSecretSet).toBe(true);
  });
});
