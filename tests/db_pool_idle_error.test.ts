import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPgPool } from '../src/db.ts';

// A PostgreSQL restart closes the idle connections of the pool, which then emits `error`.
// Without a listener that event is an uncaught exception and stops the whole server.
describe('PostgreSQL pool and idle connection errors', () => {
  let pool: Pool | null = null;

  afterEach(async () => {
    await pool?.end();
    pool = null;
  });

  it('keeps the server running when PostgreSQL closes an idle connection', () => {
    const seen: string[] = [];
    pool = createPgPool('postgres://plclake@127.0.0.1:1/none', null, (err) => {
      seen.push(err.message);
    });
    const restart = new Error('terminating connection due to administrator command');
    expect(() => pool!.emit('error', restart)).not.toThrow();
    expect(seen).toEqual(['terminating connection due to administrator command']);
  });
});
