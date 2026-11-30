/**
 * Administrator password reset, run on the server host or inside the server container:
 *
 *   npm run admin:reset-password -- --email admin@plant.local          (source checkout)
 *   node dist-server/admin-reset-password.mjs --email admin@plant.local (production image)
 *
 * It works on the same state store as the server (PostgreSQL when DATABASE_URL is set, the local
 * .state directory otherwise) through AuthAuditManager, so the persistence rules are the server's.
 * It can run while the server is up: the accounts carry a write counter, so neither side
 * overwrites the other, and a running server (1.3 or later) reloads the accounts within
 * USER_STORE_WATCH_MS, applying the new password and ending the sessions of the account.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AuthAuditManager, USER_STORE_WATCH_MS, UserStoreConflictError } from '../authAudit.ts';
import { MIN_USER_PASSWORD_LENGTH } from '../config/passwordPolicy.ts';
import { resolveSecurityPolicy } from '../config/securityPolicy.ts';
import { DatabaseStore } from '../db.ts';

/** Actor written in the audit entry of every reset made with this tool. */
export const CLI_RESET_ACTOR = 'cli:admin-reset';

export const EXIT_OK = 0;
export const EXIT_NOT_FOUND = 1;
export const EXIT_USAGE = 2;
export const EXIT_FAILURE = 3;

/** Attempts when the server saves the accounts at the same moment as this command. */
const MAX_CONFLICT_RETRIES = 3;

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  readStdin: () => Promise<string>;
}

export interface CliOptions {
  /** Directory that contains .state (default: current directory, as for the server). */
  rootDir?: string;
  io?: CliIo;
  /** True when a PLCLake server answers on this host (default: probes /healthz on PORT). */
  isServerRunning?: () => Promise<boolean>;
}

const USAGE = `Usage: admin-reset-password --email <email> [--stdin]

Sets a new password for an existing account, re-activates it if it was disabled and records an
audit entry (actor ${CLI_RESET_ACTOR}). Without --stdin a strong password is generated and printed
once; with --stdin the first line of standard input is used (at least AUTH_PASSWORD_MIN_LENGTH characters, default ${MIN_USER_PASSWORD_LENGTH}).
Uses PostgreSQL when DATABASE_URL is set, otherwise the .state directory of the current folder.`;

interface ParsedArgs {
  email: string;
  fromStdin: boolean;
}

export function parseArgs(argv: readonly string[]): ParsedArgs | { error: string } | { help: true } {
  let email = '';
  let fromStdin = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--stdin') {
      fromStdin = true;
    } else if (arg === '--email') {
      email = argv[i + 1] ?? '';
      i += 1;
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length);
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
  }
  if (!email.includes('@')) return { error: 'An account e-mail is required: --email <email>.' };
  return { email: email.trim().toLowerCase(), fromStdin };
}

/** 24 URL-safe characters from 18 random bytes (144 bits). */
/** Random password of at least 24 characters, or longer when the policy asks for it. */
export function generatePassword(minLength = 24): string {
  const length = Math.max(24, minLength);
  return crypto.randomBytes(Math.ceil((length * 3) / 4)).toString('base64url').slice(0, length);
}

const defaultIo: CliIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  readStdin: async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf-8');
  },
};

async function probeLocalServer(): Promise<boolean> {
  const port = Number(process.env.PORT) || 3000;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function runAdminResetPasswordCli(argv: readonly string[], options: CliOptions = {}): Promise<number> {
  const io = options.io ?? defaultIo;
  const parsed = parseArgs(argv);
  if ('help' in parsed) {
    io.out(USAGE);
    return EXIT_OK;
  }
  if ('error' in parsed) {
    io.err(parsed.error);
    io.err(USAGE);
    return EXIT_USAGE;
  }

  // Same password rules as the server it resets the password for.
  const { policy, errors: policyErrors } = resolveSecurityPolicy();
  if (policyErrors.length > 0) {
    io.err(policyErrors.join('\n'));
    return EXIT_USAGE;
  }
  let password: string;
  if (parsed.fromStdin) {
    // First line only, without its line ending: `echo "$PW" | ...` and here-strings both work.
    password = (await io.readStdin()).split(/\r?\n/)[0] ?? '';
    if (password.length < policy.passwordMinLength) {
      io.err(`The password read from standard input must have at least ${policy.passwordMinLength} characters.`);
      return EXIT_USAGE;
    }
  } else {
    password = generatePassword(policy.passwordMinLength);
  }

  const dbStore = new DatabaseStore();
  try {
    await dbStore.init();
    const rootDir = path.resolve(options.rootDir ?? process.cwd());
    const manager = new AuthAuditManager(rootDir, dbStore, policy);
    await manager.init({ seedIfEmpty: false });
    const context = { actor: CLI_RESET_ACTOR, actorRole: 'system', requestId: `cli-${crypto.randomUUID()}` };
    // The server may save the accounts at the same moment (a sign-in): the write is then
    // refused instead of overwriting, and retried on the reloaded accounts.
    let result: Awaited<ReturnType<typeof manager.resetPassword>> = null;
    for (let attempt = 1; ; attempt += 1) {
      try {
        result = await manager.resetPassword(parsed.email, password, context);
        break;
      } catch (err) {
        if (!(err instanceof UserStoreConflictError) || attempt >= MAX_CONFLICT_RETRIES) throw err;
      }
    }
    await manager.flush();
    if (!result) {
      const store = dbStore.isPostgresActive() ? 'PostgreSQL store (DATABASE_URL)' : `local store ${path.join(rootDir, '.state')}`;
      io.err(`No account with e-mail ${parsed.email} in the ${store}.`);
      return EXIT_NOT_FOUND;
    }

    io.out(`Password reset for ${result.user.email} (role ${result.user.role}).`);
    if (result.reactivated) io.out('The account was disabled and has been re-activated.');
    if (!parsed.fromStdin) {
      io.out(`New password (shown only now, store it in your password manager): ${password}`);
    }
    io.out(`Audit entry recorded with actor ${CLI_RESET_ACTOR}.`);
    const serverRunning = await (options.isServerRunning ?? probeLocalServer)();
    if (serverRunning) {
      io.out(
        `The running server applies the new password within ${USER_STORE_WATCH_MS / 1000} seconds, or at the ` +
          'next sign-in, and ends the open sessions of this account: no restart is needed.'
      );
    } else {
      io.out('Start the PLCLake server to use the new password.');
    }
    return EXIT_OK;
  } catch (err) {
    io.err(`Password reset failed: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT_FAILURE;
  } finally {
    await dbStore.close();
  }
}

// Runs when executed directly (bundled dist-server/admin-reset-password.mjs or through
// scripts/admin-reset-password.ts), not when imported by tests.
const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runAdminResetPasswordCli(process.argv.slice(2));
}
