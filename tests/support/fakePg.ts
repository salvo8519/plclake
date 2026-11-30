import type { QueryResult, QueryResultRow } from 'pg';

/**
 * Answer of a fake PostgreSQL that stores nothing: no rows, except that a versioned state write
 * (DatabaseStore.saveStateIfVersion, `RETURNING version`) succeeds, as on an empty database.
 * Without it every user account write would look like a write conflict.
 */
export function emptyPgResult<R extends QueryResultRow = QueryResultRow>(text: string): QueryResult<R> {
  const rows = (text.includes('RETURNING version') ? [{ version: '1' }] : []) as unknown as R[];
  return { rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] };
}
