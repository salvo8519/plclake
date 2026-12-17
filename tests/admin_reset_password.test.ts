import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthAuditManager, UserStoreConflictError } from '../src/authAudit.ts';
import {
  CLI_RESET_ACTOR,
  EXIT_NOT_FOUND,
  EXIT_OK,
  EXIT_USAGE,
  runAdminResetPasswordCli,
} from '../src/cli/adminResetPassword.ts';

/**
 * F19: out-of-band password reset (`npm run admin:reset-password`, or
 * `node dist-server/admin-reset-password.mjs` in the production image), working on the server's
 * state store through AuthAuditManager.
 */
describe('admin password reset CLI', () => {
  let rootDir: string;
  let out: string[];
  let err: string[];
  let stdin: string;
  const savedDatabaseUrl = process.env.DATABASE_URL;

  const run = (argv: string[], serverRunning = false) =>
    runAdminResetPasswordCli(argv, {
      rootDir,
      io: { out: (l) => out.push(l), err: (l) => err.push(l), readStdin: async () => stdin },
      isServerRunning: async () => serverRunning,
    });

  /** A fresh manager reads the store as a restarted server would. */
  const reload = async () => {
    const manager = new AuthAuditManager(rootDir);
    await manager.init({ seedIfEmpty: false });
    return manager;
  };

  beforeEach(async () => {
    delete process.env.DATABASE_URL; // local .state store
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-admin-reset-'));
    out = [];
    err = [];
    stdin = '';
    const seeded = new AuthAuditManager(rootDir);
    await seeded.init(); // seeds admin@plant.local and the demo users (test env)
    await seeded.flush();
  });

  afterEach(async () => {
    if (savedDatabaseUrl !== undefined) process.env.DATABASE_URL = savedDatabaseUrl;
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  it('generates a strong password, prints it once and makes it the only valid one', async () => {
    expect(await run(['--email', 'Admin@Plant.local'])).toBe(EXIT_OK);
    const line = out.find((l) => l.startsWith('New password'));
    const password = line?.split(': ').pop() ?? '';
    expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(out.filter((l) => l.includes(password))).toHaveLength(1);

    const manager = await reload();
    expect(await manager.authenticateLogin('admin@plant.local', password)).not.toBeNull();
    expect(await manager.authenticateLogin('admin@plant.local', 'AdminPlant2026!')).toBeNull();
  });

  it('reads the password from standard input with --stdin and does not print it', async () => {
    stdin = 'Chosen-Password-2026\n';
    expect(await run(['--email=admin@plant.local', '--stdin'])).toBe(EXIT_OK);
    expect(out.join('\n')).not.toContain('Chosen-Password-2026');
    const manager = await reload();
    expect(await manager.authenticateLogin('admin@plant.local', 'Chosen-Password-2026')).not.toBeNull();
  });

  it('refuses a short password from standard input and leaves the account unchanged', async () => {
    stdin = 'short\n';
    expect(await run(['--email', 'admin@plant.local', '--stdin'])).toBe(EXIT_USAGE);
    const manager = await reload();
    expect(await manager.authenticateLogin('admin@plant.local', 'AdminPlant2026!')).not.toBeNull();
  });

  it('re-activates a disabled account', async () => {
    const manager = await reload();
    const operator = manager.listUsers().find((u) => u.email === 'operator@plant.local');
    await manager.updateUser(operator!.id, { active: false });
    await manager.flush();

    stdin = 'Operator-Reset-2026\n';
    expect(await run(['--email', 'operator@plant.local', '--stdin'])).toBe(EXIT_OK);
    expect(out.join('\n')).toMatch(/re-activated/);
    const after = await reload();
    expect(after.listUsers().find((u) => u.email === 'operator@plant.local')?.active).toBe(true);
    expect(await after.authenticateLogin('operator@plant.local', 'Operator-Reset-2026')).not.toBeNull();
  });

  it('records an audit entry with the CLI actor', async () => {
    expect(await run(['--email', 'admin@plant.local'])).toBe(EXIT_OK);
    const manager = await reload();
    const [entry] = await manager.queryAuditLogs({ actor: CLI_RESET_ACTOR });
    expect(entry).toMatchObject({
      actor: CLI_RESET_ACTOR,
      action: 'user.password_reset',
      status: 'ok',
      details: { email: 'admin@plant.local', reactivated: false },
    });
  });

  it('reports an unknown account and never seeds an empty store', async () => {
    expect(await run(['--email', 'nobody@plant.local'])).toBe(EXIT_NOT_FOUND);
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'plclake-admin-reset-empty-'));
    try {
      const code = await runAdminResetPasswordCli(['--email', 'admin@plant.local'], {
        rootDir: empty,
        io: { out: () => {}, err: () => {}, readStdin: async () => '' },
        isServerRunning: async () => false,
      });
      expect(code).toBe(EXIT_NOT_FOUND);
      await expect(fs.access(path.join(empty, '.state', 'users.json'))).rejects.toThrow();
    } finally {
      await fs.rm(empty, { recursive: true, force: true });
    }
  });

  it('rejects missing or unknown arguments', async () => {
    expect(await run([])).toBe(EXIT_USAGE);
    expect(await run(['--email', 'admin@plant.local', '--force'])).toBe(EXIT_USAGE);
  });

  it('works while the server runs: the server applies the reset without a restart', async () => {
    const server = await reload();
    // A known password and an open session of the account on the running server.
    const other = await reload();
    await other.resetPassword('admin@plant.local', 'Temporary-Admin-2026!', { actor: 't', actorRole: 'system', requestId: 'r0' });
    await other.flush();
    expect(await server.syncUsersFromStore()).toBe(true);
    const login = await server.authenticateLogin('admin@plant.local', 'Temporary-Admin-2026!');
    expect(login).not.toBeNull();

    // The reset from the command line, while the server keeps running.
    stdin = 'Recovered-Admin-2026!\n';
    expect(await run(['--email', 'admin@plant.local', '--stdin'], true)).toBe(EXIT_OK);
    expect(out.join('\n')).toMatch(/no restart is needed/);
    // The sign-in reloads the accounts first: the new password works at once, the session
    // opened with the old one is ended.
    expect(await server.authenticateLogin('admin@plant.local', 'Recovered-Admin-2026!')).not.toBeNull();
    expect(server.resolveSessionToken(login?.token ?? '')).toBeNull();
    server.stopWatchingUserStore();
  });

  it('refuses a write made on accounts changed by someone else meanwhile, instead of erasing it', async () => {
    const server = await reload();
    const other = await reload();
    const admin = other.listUsers().find((u) => u.email === 'admin@plant.local');
    // The server starts creating a user and is held while hashing its password; meanwhile the
    // other writer saves its change. The server's save is refused, not written over the other
    // change. The hash is held on purpose: left to timing, a fast machine could finish it before
    // the other write and the test would not exercise the conflict.
    let releaseHash!: () => void;
    const hashHeld = new Promise<void>((resolve) => {
      releaseHash = resolve;
    });
    const realScrypt = crypto.scrypt.bind(crypto);
    const scrypt = vi.spyOn(crypto, 'scrypt').mockImplementationOnce(((
      password: string,
      salt: string,
      keylen: number,
      callback: (err: Error | null, derived: Buffer) => void
    ) => {
      realScrypt(password, salt, keylen, (err, derived) => {
        void hashHeld.then(() => callback(err, derived));
      });
    }) as unknown as typeof crypto.scrypt);
    const pending = server.createUser({
      email: 'late@plant.local',
      fullName: 'Late',
      role: 'viewer',
      password: 'Late-Viewer-2026!',
    });
    await vi.waitFor(() => expect(scrypt).toHaveBeenCalled());
    await other.updateUser(admin!.id, { fullName: 'Renamed Admin' });
    releaseHash();
    await expect(pending).rejects.toBeInstanceOf(UserStoreConflictError);
    scrypt.mockRestore();
    // Retried, on the reloaded accounts: both changes are kept.
    await server.createUser({ email: 'late@plant.local', fullName: 'Late', role: 'viewer', password: 'Late-Viewer-2026!' });
    const stored = await reload();
    expect(stored.listUsers().find((u) => u.email === 'admin@plant.local')?.fullName).toBe('Renamed Admin');
    expect(stored.listUsers().some((u) => u.email === 'late@plant.local')).toBe(true);
  });
});
