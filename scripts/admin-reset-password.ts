/**
 * Administrator password reset from a source checkout: `npm run admin:reset-password -- --email <email>`.
 * The production image ships the same command bundled as dist-server/admin-reset-password.mjs.
 * Options and behaviour: src/cli/adminResetPassword.ts.
 */
import { runAdminResetPasswordCli } from '../src/cli/adminResetPassword.ts';

process.exitCode = await runAdminResetPasswordCli(process.argv.slice(2));
