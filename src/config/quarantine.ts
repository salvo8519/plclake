/**
 * Limits of the ingest quarantine, shared by the ingest run (in-memory list), the PostgreSQL
 * store (table ingest_quarantine) and the API (GET /ingest/quarantine and its OpenAPI text).
 */

/** Stored quarantine records: kept this many days, and never more than this many rows. */
export const QUARANTINE_RETENTION_DAYS = 30;
export const QUARANTINE_MAX_ROWS = 100_000;
/** Characters of a rejected payload kept with a quarantine record. */
export const QUARANTINE_PAYLOAD_MAX_CHARS = 4096;
/** Latest quarantine records the ingest run keeps in memory (the only ones without a database). */
export const QUARANTINE_MEMORY_MAX_RECORDS = 200;
/** Page size of GET /ingest/quarantine: default and maximum. */
export const QUARANTINE_DEFAULT_LIMIT = 100;
export const QUARANTINE_MAX_LIMIT = 1000;
