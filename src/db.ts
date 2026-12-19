import fs from 'node:fs';
import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { plantTimeZoneFunctionSql, resolvePlantTimeZone } from './config/plantTimeZone.ts';
import { logger, resolveSiteId } from './logger.ts';
import type { AuditLogEntry, MlFeatureRow, QuarantineRecord } from './types/pipeline.ts';

/** Below this size an exact COUNT(*) is cheap; above it the planner estimate is used. */
const EXACT_ROW_COUNT_THRESHOLD = 100_000;

/** Rows returned by the KPI and feature queries when no limit is given, and the largest limit accepted. */
export const BA_KPI_DEFAULT_LIMIT = 500;
export const BA_KPI_MAX_LIMIT = 5000;
export const FEATURE_QUERY_DEFAULT_LIMIT = 500;
export const FEATURE_QUERY_MAX_LIMIT = 5000;

import {
  QUARANTINE_DEFAULT_LIMIT,
  QUARANTINE_MAX_LIMIT,
  QUARANTINE_MAX_ROWS,
  QUARANTINE_PAYLOAD_MAX_CHARS,
  QUARANTINE_RETENTION_DAYS,
} from './config/quarantine.ts';

export { QUARANTINE_MAX_ROWS, QUARANTINE_PAYLOAD_MAX_CHARS, QUARANTINE_RETENTION_DAYS };

/**
 * Builds the PostgreSQL pool. A pool emits `error` when the database closes one of its idle
 * connections (PostgreSQL restart or upgrade, failover, a firewall that drops idle sessions).
 * Without a listener Node.js treats that event as an uncaught exception and the whole server
 * stops, even though the next query would simply open a new connection. The listener logs the
 * event and keeps the server running: requests fail with 503 and `/readyz` reports
 * `database_unavailable` until PostgreSQL is back, then everything resumes without a restart.
 */
export function createPgPool(
  connectionString: string,
  ssl: ReturnType<typeof resolvePgConnection>['ssl'],
  onIdleError: (err: Error) => void = () => {}
): Pool {
  const pool = new Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
    ...(ssl ? { ssl } : {}),
  });
  pool.on('error', (err) => {
    onIdleError(err);
    logger.error('system', 'PostgreSQL closed an idle connection; the next query opens a new one', {
      error: err.message,
    });
  });
  return pool;
}

export interface QueryablePool {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>>;
  end(): Promise<void>;
}

export interface BaKpiQueryFilter {
  siteId?: string;
  domain?: string;
  lineId?: string;
  machineId?: string;
  machineType?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
  /** Rows to skip, for paging (0 by default). */
  offset?: number;
  /** Include simulated rows (excluded by default, as in the views). */
  includeSimulated?: boolean;
}

export interface FeatureWindowQueryFilter {
  siteId?: string;
  domain?: string;
  lineId?: string;
  machineId?: string;
  machineType?: string;
  fromDate?: string;
  toDate?: string;
  windowMinutes?: number;
  anomalousOnly?: boolean;
  includeSimulated?: boolean;
  limit?: number;
  offset?: number;
}

export interface StoredAuthSession {
  tokenHash: string;
  userId: string;
  expiresAtMs: number;
  lastSeenMs: number;
}

export interface StoredRateLimitResult {
  count: number;
  resetAtMs: number;
}

/** Primary key of a feature row. */
export type FeatureRowKey = Pick<MlFeatureRow, 'dt' | 'machine_id' | 'window_start' | 'window_minutes'>;

export interface FeatureUpsertOptions {
  /** Rows produced by a simulation run: marked is_simulated and never written over real rows. */
  simulated?: boolean;
  /**
   * Ingest batches whose readings are in these rows. Their ids are stored by the same SQL
   * statement as the rows: either both are stored or neither.
   */
  batches?: IngestBatchRecord[];
}

/** A batch delivered by an edge gateway (X-PLCLake-Batch-Id). */
export interface IngestBatchRecord {
  batchId: string;
  gatewayId: string | null;
  eventCount: number;
}

/** Delivered batch ids are kept this long: a gateway resends a batch soon after it reconnects. */
export const INGEST_BATCH_RETENTION_DAYS = 7;

/** A quarantine record as stored in PostgreSQL. */
export interface StoredQuarantineRecord extends QuarantineRecord {
  run_id: string;
}

export interface BaKpiDailyRow {
  dt: string;
  domain: string;
  line_id: string;
  machine_id: string;
  machine_type: string;
  observed_windows: number;
  total_samples: number;
  monitored_hours: number;
  downtime_fault_hours: number;
  availability_oee_pct: number | null;
  total_errors: number;
  total_fault_events: number;
  anomalous_windows: number;
  avg_temp_c: number | null;
  peak_temp_c: number | null;
  primary_metric_name: string;
  primary_metric_unit: string;
  primary_metric_avg: number;
  primary_metric_peak: number;
  estimated_energy_kwh: number;
  estimated_gas_volume_nm3: number;
  dataset_version: string;
  state_known_samples: number;
  site_id: string;
  /** Plant time zone that cuts the days (PLANT_TIMEZONE). */
  time_zone: string;
  /** Only in answers that include simulated rows. */
  is_simulated?: boolean;
}

export interface StorageHealthStatus {
  mode: 'postgres' | 'file-fallback';
  connected: boolean;
  databaseHost: string | null;
  featureRowsStored: number | null;
  lastError: string | null;
}

/**
 * Availability over the readings with a known machine state, in percent: 100 x (1 - fault time /
 * monitored time with a known state). The monitored time of a window is scaled by the share of its
 * readings with a known state; rows written before the state became optional have no
 * state_known_count and count as fully known. NULL when no reading had a known state.
 */
const AVAILABILITY_SQL = `CASE
    WHEN SUM(COALESCE(state_known_count, sample_count)) > 0 THEN ROUND(
      GREATEST(
        0.0,
        100.0 * (1.0 - (SUM(time_in_fault_sec) / NULLIF(SUM(window_minutes * 60.0 * COALESCE(state_known_count, sample_count) / NULLIF(sample_count, 0)), 0)))
      )::NUMERIC,
      2
    )::DOUBLE PRECISION
  END`;

/**
 * Day of a window in the plant time zone (PLANT_TIMEZONE, UTC by default), as YYYY-MM-DD text.
 * The UTC day split the night shift of a plant in Italy across two days: the first hour of the
 * day (two in summer) went to the day before. plclake_plant_time_zone() is created at start.
 */
const PLANT_DAY_SQL = `to_char((window_start AT TIME ZONE plclake_plant_time_zone())::DATE, 'YYYY-MM-DD')`;

/**
 * Body of the daily KPI rollup (one row per machine and plant day). Shared by the view
 * vw_ba_controllo_gestione_daily (real data only) and by the API query that can include
 * simulated rows, so the two can never compute a KPI differently.
 */
function dailyKpiSelect(options: { where: string; withSimulatedFlag: boolean }): string {
  const flag = options.withSimulatedFlag ? ',\n  is_simulated' : '';
  return `SELECT
  ${PLANT_DAY_SQL} AS dt,
  domain,
  line_id,
  machine_id,
  machine_type,
  COUNT(*)::INTEGER AS observed_windows,
  SUM(sample_count)::INTEGER AS total_samples,
  ROUND(SUM(window_minutes)::NUMERIC / 60.0, 2)::DOUBLE PRECISION AS monitored_hours,
  ROUND(SUM(time_in_fault_sec)::NUMERIC / 3600.0, 4)::DOUBLE PRECISION AS downtime_fault_hours,
  ${AVAILABILITY_SQL} AS availability_oee_pct,
  SUM(error_count)::INTEGER AS total_errors,
  SUM(fault_count)::INTEGER AS total_fault_events,
  SUM(is_anomalous_window)::INTEGER AS anomalous_windows,
  ROUND(AVG(temp_mean)::NUMERIC, 2)::DOUBLE PRECISION AS avg_temp_c,
  ROUND(MAX(temp_max)::NUMERIC, 2)::DOUBLE PRECISION AS peak_temp_c,
  MAX(primary_metric_name) AS primary_metric_name,
  MAX(primary_metric_unit) AS primary_metric_unit,
  ROUND(AVG(primary_metric_mean)::NUMERIC, 3)::DOUBLE PRECISION AS primary_metric_avg,
  ROUND(MAX(primary_metric_max)::NUMERIC, 3)::DOUBLE PRECISION AS primary_metric_peak,
  ROUND(
    CASE
      WHEN MAX(domain) = 'power-generation'
        THEN SUM(primary_metric_mean * (window_minutes / 60.0))
      ELSE 0.0
    END::NUMERIC,
    2
  )::DOUBLE PRECISION AS estimated_energy_kwh,
  ROUND(
    CASE
      WHEN MAX(domain) = 'gas-metering' AND MAX(primary_metric_name) = 'flow_nm3_h'
        THEN SUM(primary_metric_mean * (window_minutes / 60.0))
      ELSE 0.0
    END::NUMERIC,
    2
  )::DOUBLE PRECISION AS estimated_gas_volume_nm3,
  MAX(dataset_version) AS dataset_version,
  SUM(COALESCE(state_known_count, sample_count))::INTEGER AS state_known_samples,
  site_id,
  plclake_plant_time_zone() AS time_zone${flag}
FROM ml_machine_features
${options.where}
GROUP BY ${PLANT_DAY_SQL}, domain, line_id, machine_id, machine_type, site_id${flag}`;
}

export const BOOTSTRAP_DDL = `
CREATE TABLE IF NOT EXISTS control_plane_state (
  state_key TEXT PRIMARY KEY,
  payload_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Write counter of each document: a writer that read version N saves only while it is still N,
-- so two writers (the server and admin-reset-password) cannot overwrite each other unnoticed.
ALTER TABLE control_plane_state ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  status TEXT NOT NULL,
  request_id TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_audit_log_ts ON audit_log (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log (action);

CREATE TABLE IF NOT EXISTS ml_machine_features (
  machine_id TEXT NOT NULL, -- Machine identifier, as sent in the telemetry envelope (the machine id of the connection in Plant Connections).
  window_start TIMESTAMPTZ NOT NULL, -- Start of the aggregation window, in UTC, aligned to window_minutes.
  window_minutes INTEGER NOT NULL, -- Length of the window in minutes (1, 5 or 15, from the job configuration).
  dt DATE NOT NULL, -- UTC calendar date of window_start.
  line_id TEXT NOT NULL, -- Production line of the machine (line-01 when the event has none).
  machine_type TEXT NOT NULL, -- PLC catalog type id of the machine.
  domain TEXT NOT NULL DEFAULT 'manufacturing', -- Industrial domain, taken from the catalog profile of machine_type.
  sample_count INTEGER NOT NULL, -- Readings accepted in the window, after validation and deduplication.
  valid_sample_ratio DOUBLE PRECISION NOT NULL, -- sample_count divided by the samples expected in the window, at most 1. The expected count is the window length divided by expected_sample_interval_sec.
  primary_metric_name TEXT NOT NULL DEFAULT 'cycle_ms', -- Primary channel of the catalog profile (for example cycle_ms, flow_nm3_h, power_kw). Every accepted reading carries it.
  primary_metric_unit TEXT NOT NULL DEFAULT 'ms', -- Unit of the primary channel.
  primary_metric_mean DOUBLE PRECISION NOT NULL DEFAULT 0, -- Mean of the primary channel in the window.
  primary_metric_p95 DOUBLE PRECISION NOT NULL DEFAULT 0, -- 95th percentile of the primary channel in the window.
  primary_metric_max DOUBLE PRECISION NOT NULL DEFAULT 0, -- Maximum of the primary channel in the window.
  secondary_metric_name TEXT NOT NULL DEFAULT 'vibration_mm_s', -- Secondary channel of the catalog profile.
  secondary_metric_unit TEXT NOT NULL DEFAULT 'mm/s', -- Unit of the secondary channel.
  secondary_metric_mean DOUBLE PRECISION, -- Mean of the secondary channel in the window, over the readings that carry it (secondary_sample_count); null when none does.
  temp_mean DOUBLE PRECISION, -- Mean temperature in the window, degrees Celsius (metric temp_c), over the readings that carry it; null when none does.
  temp_max DOUBLE PRECISION, -- Maximum temperature in the window, degrees Celsius; null when no reading carries temp_c.
  vibration_mean DOUBLE PRECISION, -- Mean of metric vibration_mm_s in the window, mm/s, over the readings that carry it (vibration_sample_count); null when none does.
  vibration_p95 DOUBLE PRECISION, -- 95th percentile of vibration_mm_s in the window, mm/s; null when no reading carries it.
  vibration_max DOUBLE PRECISION, -- Maximum of vibration_mm_s in the window, mm/s; null when no reading carries it.
  cycle_ms_mean DOUBLE PRECISION, -- Mean of metric cycle_ms in the window, milliseconds, over the readings that carry it (cycle_sample_count); null when none does.
  cycle_ms_std DOUBLE PRECISION, -- Standard deviation of cycle_ms in the window, milliseconds; null when no reading carries it.
  error_count INTEGER NOT NULL, -- Readings with an error code, excluding the ignored error codes of the job configuration.
  fault_count INTEGER NOT NULL, -- Readings in state FAULT, excluding those with an ignored error code.
  degraded_count INTEGER NOT NULL, -- Readings in state DEGRADED.
  state_transitions_count INTEGER NOT NULL, -- Changes of state between consecutive readings with a known state, in time order.
  time_in_fault_sec DOUBLE PRECISION NOT NULL, -- Estimated seconds in state FAULT: each FAULT reading counts until the next reading, at most three expected sample intervals.
  missing_heartbeat_count INTEGER NOT NULL, -- Expected samples minus received samples in the window, not below 0.
  is_anomalous_window INTEGER NOT NULL, -- 1 when the window has a fault, two or more degraded readings, or temperature, primary channel or (manufacturing) vibration p95 above its threshold; otherwise 0.
  will_fail_next_window INTEGER, -- Value of is_anomalous_window for the same machine a set number of windows later (horizonWindows); null while that window does not exist yet.
  custom_metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- Mean of each extra channel in the window, as a JSON object keyed by channel name.
  dataset_version TEXT NOT NULL DEFAULT 'v1.0.0', -- Dataset version label from the job configuration.
  site_id TEXT NOT NULL DEFAULT 'plant-01', -- Plant site, from PLANT_SITE_ID on the server (plant-01 by default).
  state_known_count INTEGER, -- Readings of the window with a machine state (the state is optional). Null on rows written by earlier versions, where every reading had one.
  availability_pct DOUBLE PRECISION, -- 100 x (1 - time_in_fault_sec / monitored seconds with a known state), where the monitored seconds are the window length scaled by state_known_count / sample_count; null when no reading had a state.
  expected_sample_interval_sec DOUBLE PRECISION, -- Sampling interval used for the expected samples: sample_interval_ms sent with the readings, otherwise the median interval between the readings of the window (simulation runs: the simulated interval).
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE, -- True for rows of a simulation run. The views exclude them, and they never replace a real row.
  temp_sample_count INTEGER, -- Readings of the window that carry temp_c. Null on rows written by earlier versions.
  secondary_sample_count INTEGER, -- Readings of the window that carry the secondary channel. Null on rows written by earlier versions, where every reading had a value (the catalog nominal value when not sent).
  vibration_sample_count INTEGER, -- Readings of the window that carry vibration_mm_s. Null on rows written by earlier versions, where readings without it counted as 0 mm/s.
  cycle_sample_count INTEGER, -- Readings of the window that carry cycle_ms. Null on rows written by earlier versions, where readings without it counted as 1000 ms.
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), -- Time the row was last written.
  PRIMARY KEY (dt, machine_id, window_start, window_minutes)
);

ALTER TABLE ml_machine_features
  ADD COLUMN IF NOT EXISTS custom_metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE ml_machine_features
  ADD COLUMN IF NOT EXISTS site_id TEXT NOT NULL DEFAULT 'plant-01';

ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS state_known_count INTEGER;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS availability_pct DOUBLE PRECISION;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS expected_sample_interval_sec DOUBLE PRECISION;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS is_simulated BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE ml_machine_features ALTER COLUMN temp_mean DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN temp_max DROP NOT NULL;
-- Optional channels are null when no reading of the window carries them (no invented defaults).
ALTER TABLE ml_machine_features ALTER COLUMN secondary_metric_mean DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN secondary_metric_mean DROP DEFAULT;
ALTER TABLE ml_machine_features ALTER COLUMN vibration_mean DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN vibration_p95 DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN vibration_max DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN cycle_ms_mean DROP NOT NULL;
ALTER TABLE ml_machine_features ALTER COLUMN cycle_ms_std DROP NOT NULL;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS temp_sample_count INTEGER;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS secondary_sample_count INTEGER;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS vibration_sample_count INTEGER;
ALTER TABLE ml_machine_features ADD COLUMN IF NOT EXISTS cycle_sample_count INTEGER;

CREATE INDEX IF NOT EXISTS idx_ml_machine_features_dt
  ON ml_machine_features (dt, machine_id);

CREATE INDEX IF NOT EXISTS idx_ml_machine_features_domain_dt
  ON ml_machine_features (domain, dt, line_id);

CREATE INDEX IF NOT EXISTS idx_ml_machine_features_site_dt
  ON ml_machine_features (site_id, dt, machine_id);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset_at ON rate_limit_buckets (reset_at);

CREATE TABLE IF NOT EXISTS ingest_quarantine (
  quarantine_id TEXT PRIMARY KEY, -- First 16 hex characters of the SHA-256 of reason and full payload.
  quarantined_at TIMESTAMPTZ NOT NULL, -- Time the server rejected the event.
  source TEXT NOT NULL, -- http_ingest.
  error_reason TEXT NOT NULL, -- Quarantine reason code.
  raw_payload TEXT NOT NULL, -- Rejected payload, at most ${QUARANTINE_PAYLOAD_MAX_CHARS} characters.
  run_id TEXT NOT NULL -- Ingest run that received the event.
);

CREATE INDEX IF NOT EXISTS idx_ingest_quarantine_ts ON ingest_quarantine (quarantined_at DESC);

CREATE TABLE IF NOT EXISTS ingest_batches (
  batch_id TEXT PRIMARY KEY, -- Id the edge gateway gave to the batch (X-PLCLake-Batch-Id).
  gateway_id TEXT, -- Id of the gateway that sent it, when it sent one.
  event_count INTEGER NOT NULL, -- Readings in the batch.
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW() -- Time the batch was stored with its readings.
);

CREATE INDEX IF NOT EXISTS idx_ingest_batches_received_at ON ingest_batches (received_at);

-- vw_ba_controllo_gestione_daily: one row per machine and plant day (dt), built from the real (not simulated) rows of ml_machine_features.
-- Columns: dt (day in the plant time zone PLANT_TIMEZONE, UTC by default, text; the dt of ml_machine_features stays the UTC day); domain, line_id, machine_id, machine_type (keys);
-- observed_windows (feature windows in the day); total_samples (sum of sample_count);
-- monitored_hours (sum of window_minutes / 60); downtime_fault_hours (sum of time_in_fault_sec / 3600);
-- availability_oee_pct (100 x (1 - fault time / monitored time with a known machine state), the availability factor only; null when no reading of the day had a state);
-- total_errors, total_fault_events, anomalous_windows (sums of error_count, fault_count, is_anomalous_window);
-- avg_temp_c, peak_temp_c (mean of temp_mean, max of temp_max; null without temperature readings); primary_metric_name, primary_metric_unit;
-- primary_metric_avg, primary_metric_peak (mean of primary_metric_mean, max of primary_metric_max);
-- estimated_energy_kwh (power-generation: primary mean x window hours, else 0);
-- estimated_gas_volume_nm3 (gas-metering with flow_nm3_h: primary mean x window hours, else 0);
-- dataset_version (highest label in the day); state_known_samples (readings with a known machine state);
-- site_id; time_zone (the plant time zone that cuts the days).
CREATE OR REPLACE VIEW vw_ba_controllo_gestione_daily AS
${dailyKpiSelect({ where: 'WHERE NOT is_simulated', withSimulatedFlag: false })};

-- vw_ba_plant_cost_kpi: one row per calendar month, domain and line, built from vw_ba_controllo_gestione_daily.
-- Columns: period_month (first day of the month); domain, line_id (keys); active_assets (distinct machines);
-- total_monitored_hours, total_downtime_hours (sums); avg_availability_pct (mean of the daily machine values that are not null);
-- total_energy_kwh, total_gas_nm3, total_faults (sums).
CREATE OR REPLACE VIEW vw_ba_plant_cost_kpi AS
SELECT
  date_trunc('month', dt::DATE)::DATE AS period_month,
  domain,
  line_id,
  COUNT(DISTINCT machine_id)::INTEGER AS active_assets,
  SUM(monitored_hours) AS total_monitored_hours,
  SUM(downtime_fault_hours) AS total_downtime_hours,
  ROUND(AVG(availability_oee_pct)::NUMERIC, 2)::DOUBLE PRECISION AS avg_availability_pct,
  SUM(estimated_energy_kwh) AS total_energy_kwh,
  SUM(estimated_gas_volume_nm3) AS total_gas_nm3,
  SUM(total_fault_events)::INTEGER AS total_faults
FROM vw_ba_controllo_gestione_daily
GROUP BY date_trunc('month', dt::DATE)::DATE, domain, line_id;
`;

/** Columns written by upsertFeatureRows, in order. */
const FEATURE_COLUMNS = [
  'machine_id', 'window_start', 'window_minutes', 'dt', 'line_id', 'machine_type', 'domain',
  'sample_count', 'valid_sample_ratio',
  'primary_metric_name', 'primary_metric_unit', 'primary_metric_mean', 'primary_metric_p95', 'primary_metric_max',
  'secondary_metric_name', 'secondary_metric_unit', 'secondary_metric_mean',
  'temp_mean', 'temp_max', 'vibration_mean', 'vibration_p95', 'vibration_max',
  'cycle_ms_mean', 'cycle_ms_std', 'error_count', 'fault_count', 'degraded_count',
  'state_transitions_count', 'time_in_fault_sec', 'missing_heartbeat_count',
  'is_anomalous_window', 'will_fail_next_window', 'custom_metrics_json', 'dataset_version', 'site_id',
  'state_known_count', 'availability_pct', 'expected_sample_interval_sec', 'is_simulated',
  'temp_sample_count', 'secondary_sample_count', 'vibration_sample_count', 'cycle_sample_count',
] as const;

/** PostgreSQL array casts for columnar UNNEST bulk upserts, aligned 1:1 with FEATURE_COLUMNS. */
const FEATURE_COLUMN_ARRAY_TYPES = [
  'text[]', 'timestamptz[]', 'int[]', 'date[]', 'text[]', 'text[]', 'text[]',
  'int[]', 'double precision[]',
  'text[]', 'text[]', 'double precision[]', 'double precision[]', 'double precision[]',
  'text[]', 'text[]', 'double precision[]',
  'double precision[]', 'double precision[]', 'double precision[]', 'double precision[]', 'double precision[]',
  'double precision[]', 'double precision[]', 'int[]', 'int[]', 'int[]',
  'int[]', 'double precision[]', 'int[]',
  'int[]', 'int[]', 'jsonb[]', 'text[]', 'text[]',
  'int[]', 'double precision[]', 'double precision[]', 'boolean[]',
  'int[]', 'int[]', 'int[]', 'int[]',
] as const;

const FEATURE_KEY_COLUMNS = new Set<string>(['dt', 'machine_id', 'window_start', 'window_minutes']);

function featureRowValues(row: MlFeatureRow, simulated: boolean, fallbackVersion: string): unknown[] {
  return [
    row.machine_id,
    row.window_start,
    row.window_minutes,
    row.dt || row.window_start.slice(0, 10),
    row.line_id,
    row.machine_type,
    row.domain,
    row.sample_count,
    row.valid_sample_ratio,
    row.primary_metric_name,
    row.primary_metric_unit,
    row.primary_metric_mean,
    row.primary_metric_p95,
    row.primary_metric_max,
    row.secondary_metric_name,
    row.secondary_metric_unit,
    row.secondary_metric_mean,
    row.temp_mean,
    row.temp_max,
    row.vibration_mean,
    row.vibration_p95,
    row.vibration_max,
    row.cycle_ms_mean,
    row.cycle_ms_std,
    row.error_count,
    row.fault_count,
    row.degraded_count,
    row.state_transitions_count,
    row.time_in_fault_sec,
    row.missing_heartbeat_count,
    row.is_anomalous_window,
    row.will_fail_next_window,
    JSON.stringify(row.custom_metrics_avg ?? {}),
    row.dataset_version || fallbackVersion,
    row.site_id || resolveSiteId(),
    row.state_known_count ?? null,
    row.availability_pct ?? null,
    row.expected_sample_interval_sec ?? null,
    simulated,
    row.temp_sample_count ?? null,
    row.secondary_sample_count ?? null,
    row.vibration_sample_count ?? null,
    row.cycle_sample_count ?? null,
  ];
}

type ChannelCountField = 'temp_sample_count' | 'secondary_sample_count' | 'vibration_sample_count' | 'cycle_sample_count';

function countField(field: ChannelCountField, value: unknown): Partial<Pick<MlFeatureRow, ChannelCountField>> {
  return value === null || value === undefined ? {} : { [field]: Number(value) };
}

function featureRowFromDb(r: Record<string, unknown>): MlFeatureRow {
  const num = (v: unknown): number => Number(v);
  const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  const custom = r.custom_metrics_json && typeof r.custom_metrics_json === 'object'
    ? (r.custom_metrics_json as Record<string, number>)
    : {};
  return {
    site_id: String(r.site_id ?? ''),
    machine_id: String(r.machine_id),
    window_start: String(r.window_start),
    window_minutes: num(r.window_minutes),
    dt: String(r.dt),
    line_id: String(r.line_id),
    machine_type: String(r.machine_type),
    domain: r.domain as MlFeatureRow['domain'],
    sample_count: num(r.sample_count),
    valid_sample_ratio: num(r.valid_sample_ratio),
    primary_metric_name: String(r.primary_metric_name),
    primary_metric_unit: String(r.primary_metric_unit),
    primary_metric_mean: num(r.primary_metric_mean),
    primary_metric_p95: num(r.primary_metric_p95),
    primary_metric_max: num(r.primary_metric_max),
    secondary_metric_name: String(r.secondary_metric_name),
    secondary_metric_unit: String(r.secondary_metric_unit),
    secondary_metric_mean: numOrNull(r.secondary_metric_mean),
    temp_mean: numOrNull(r.temp_mean),
    temp_max: numOrNull(r.temp_max),
    vibration_mean: numOrNull(r.vibration_mean),
    vibration_p95: numOrNull(r.vibration_p95),
    vibration_max: numOrNull(r.vibration_max),
    cycle_ms_mean: numOrNull(r.cycle_ms_mean),
    cycle_ms_std: numOrNull(r.cycle_ms_std),
    error_count: num(r.error_count),
    fault_count: num(r.fault_count),
    degraded_count: num(r.degraded_count),
    state_transitions_count: num(r.state_transitions_count),
    time_in_fault_sec: num(r.time_in_fault_sec),
    missing_heartbeat_count: num(r.missing_heartbeat_count),
    is_anomalous_window: num(r.is_anomalous_window),
    will_fail_next_window: numOrNull(r.will_fail_next_window),
    dataset_version: String(r.dataset_version),
    ...(Object.keys(custom).length > 0 ? { custom_metrics_avg: custom } : {}),
    // Rows written before the state became optional had a known state in every reading.
    state_known_count: r.state_known_count === null || r.state_known_count === undefined ? num(r.sample_count) : num(r.state_known_count),
    availability_pct: numOrNull(r.availability_pct),
    expected_sample_interval_sec: numOrNull(r.expected_sample_interval_sec),
    // Absent on rows written by earlier versions: see channelSampleCount in simulationRunner.ts.
    ...countField('temp_sample_count', r.temp_sample_count),
    ...countField('secondary_sample_count', r.secondary_sample_count),
    ...countField('vibration_sample_count', r.vibration_sample_count),
    ...countField('cycle_sample_count', r.cycle_sample_count),
    is_simulated: r.is_simulated === true,
  };
}

function truncatePayload(payload: string): string {
  return payload.length > QUARANTINE_PAYLOAD_MAX_CHARS ? payload.slice(0, QUARANTINE_PAYLOAD_MAX_CHARS) : payload;
}

function parseDatabaseHost(connectionString: string): string | null {
  try {
    const parsed = new URL(connectionString);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

/**
 * TLS options for PostgreSQL. With `sslmode` in the URL, node-postgres lets the connection string
 * override the pool's `ssl` object, so certificate settings (DATABASE_SSL_REJECT_UNAUTHORIZED,
 * DATABASE_SSL_CA_FILE) were silently ignored. When TLS is wanted, the sslmode parameter is
 * removed from the URL and an explicit `ssl` object is passed instead: verification is on by
 * default and can use a private CA (e.g. the one issued by CloudNativePG).
 */
export function resolvePgConnection(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  readFile: (file: string) => string = (file) => fs.readFileSync(file, 'utf-8')
): { connectionString: string; ssl: { rejectUnauthorized: boolean; ca?: string } | null } {
  let url: URL | null = null;
  try {
    url = new URL(databaseUrl);
  } catch {
    url = null;
  }
  const sslmode = url?.searchParams.get('sslmode') ?? null;
  const wantsSsl =
    env.DATABASE_SSL === 'true' ||
    (sslmode !== null && sslmode !== 'disable' && sslmode !== 'allow' && sslmode !== 'prefer');
  if (!wantsSsl) return { connectionString: databaseUrl, ssl: null };
  if (url) {
    for (const param of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(param);
  }
  const caFile = env.DATABASE_SSL_CA_FILE?.trim();
  return {
    connectionString: url ? url.toString() : databaseUrl,
    ssl: {
      rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
      ...(caFile ? { ca: readFile(caFile) } : {}),
    },
  };
}

export class DatabaseStore {
  private pool: QueryablePool | null = null;
  private databaseUrl: string | null;
  private databaseHost: string | null = null;
  private connected = false;
  private lastError: string | null = null;

  constructor(options?: { databaseUrl?: string; pool?: QueryablePool }) {
    this.databaseUrl = options?.databaseUrl?.trim() || process.env.DATABASE_URL?.trim() || null;
    if (this.databaseUrl) {
      this.databaseHost = parseDatabaseHost(this.databaseUrl);
    }
    if (options?.pool) {
      this.pool = options.pool;
      this.databaseHost = this.databaseHost ?? 'injected-pool';
    }
  }

  isPostgresActive(): boolean {
    return this.connected && this.pool !== null;
  }

  /** True when PostgreSQL was requested (DATABASE_URL or injected pool): file fallback is not allowed. */
  isConfigured(): boolean {
    return this.databaseUrl !== null || this.pool !== null;
  }

  async init(): Promise<boolean> {
    if (!this.pool && !this.databaseUrl) {
      this.connected = false;
      return false;
    }

    if (!this.pool && this.databaseUrl) {
      const { connectionString, ssl } = resolvePgConnection(this.databaseUrl);
      this.pool = createPgPool(connectionString, ssl, (err) => {
        this.lastError = err.message;
      });
    }

    // PostgreSQL often starts after the app (Compose, Kubernetes): retry with capped backoff.
    // If it stays unreachable, fail the boot instead of silently running on ephemeral local
    // files, which would diverge from the shared database and lose data on restart.
    const maxAttempts = Math.max(1, Number(process.env.DATABASE_CONNECT_RETRIES) || 10);
    let delayMs = 500;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.pool!.query('SELECT 1');
        // The daily views read the plant time zone from this function, so it comes first.
        await this.pool!.query(plantTimeZoneFunctionSql(resolvePlantTimeZone()));
        await this.pool!.query(BOOTSTRAP_DDL);
        this.connected = true;
        this.lastError = null;
        return true;
      } catch (err) {
        this.connected = false;
        this.lastError = err instanceof Error ? err.message : 'PostgreSQL connection failed';
        if (attempt < maxAttempts) {
          const waitMs = delayMs;
          await new Promise((resolve) => {
            setTimeout(resolve, waitMs);
          });
          delayMs = Math.min(delayMs * 2, 5_000);
        }
      }
    }
    throw new Error(
      `PostgreSQL is configured (${this.databaseHost ?? 'unknown host'}) but unreachable after ${maxAttempts} attempts: ${this.lastError}`
    );
  }

  async getState<T>(stateKey: string): Promise<T | null> {
    if (!this.isPostgresActive()) return null;
    const res = await this.pool!.query<{ payload_json: T }>(
      'SELECT payload_json FROM control_plane_state WHERE state_key = $1',
      [stateKey]
    );
    return res.rows[0]?.payload_json ?? null;
  }

  async saveState(stateKey: string, payload: unknown): Promise<boolean> {
    if (!this.isPostgresActive()) return false;
    await this.pool!.query(
      `INSERT INTO control_plane_state (state_key, payload_json, updated_at, version)
       VALUES ($1, $2::jsonb, NOW(), 1)
       ON CONFLICT (state_key)
       DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW(),
                     version = control_plane_state.version + 1`,
      [stateKey, JSON.stringify(payload)]
    );
    return true;
  }

  /** A state document with its write counter (0 = never written). */
  async getStateWithVersion<T>(stateKey: string): Promise<{ payload: T | null; version: number }> {
    if (!this.isPostgresActive()) return { payload: null, version: 0 };
    const res = await this.pool!.query<{ payload_json: T; version: string }>(
      'SELECT payload_json, version FROM control_plane_state WHERE state_key = $1',
      [stateKey]
    );
    const row = res.rows[0];
    return row ? { payload: row.payload_json, version: Number(row.version) } : { payload: null, version: 0 };
  }

  /** Write counter of a state document (0 = never written). */
  async getStateVersion(stateKey: string): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    const res = await this.pool!.query<{ version: string }>(
      'SELECT version FROM control_plane_state WHERE state_key = $1',
      [stateKey]
    );
    return res.rows[0] ? Number(res.rows[0].version) : 0;
  }

  /**
   * Saves a state document only if its write counter is still `expectedVersion` (compare and
   * set). Returns the new counter, or null when someone else wrote it in between.
   */
  async saveStateIfVersion(stateKey: string, payload: unknown, expectedVersion: number): Promise<number | null> {
    if (!this.isPostgresActive()) return null;
    const updated = await this.pool!.query<{ version: string }>(
      `UPDATE control_plane_state
          SET payload_json = $2::jsonb, updated_at = NOW(), version = version + 1
        WHERE state_key = $1 AND version = $3
        RETURNING version`,
      [stateKey, JSON.stringify(payload), expectedVersion]
    );
    // Version 0 is also a document saved before the counter existed (1.2 and earlier), hence
    // the UPDATE first; a document that does not exist yet is created.
    const res =
      updated.rows.length === 0 && expectedVersion === 0
        ? await this.pool!.query<{ version: string }>(
            `INSERT INTO control_plane_state (state_key, payload_json, updated_at, version)
             VALUES ($1, $2::jsonb, NOW(), 1)
             ON CONFLICT (state_key) DO NOTHING
             RETURNING version`,
            [stateKey, JSON.stringify(payload)]
          )
        : updated;
    return res.rows[0] ? Number(res.rows[0].version) : null;
  }

  /**
   * Writes feature rows (insert or replace by primary key). Simulated rows are marked
   * is_simulated and never replace a real row; a real row replaces a simulated one. Callers merge
   * partial windows themselves (see SimulationRunManager): this method stores what it is given.
   * The legacy string argument is a dataset version used for rows that have none.
   */
  async upsertFeatureRows(rows: MlFeatureRow[], options: FeatureUpsertOptions | string = {}): Promise<number> {
    const batches = typeof options === 'object' ? (options.batches ?? []) : [];
    if (!this.isPostgresActive() || (rows.length === 0 && batches.length === 0)) return 0;
    const simulated = typeof options === 'object' && options.simulated === true;
    const fallbackVersion = typeof options === 'string' ? options : 'v1.0.0';

    // Columnar UNNEST keeps a fixed parameter count (43 arrays) regardless of batch size so
    // PostgreSQL can reuse one plan and ingest 500-row batches in a single round-trip.
    const width = FEATURE_COLUMNS.length;
    const unnestParams = FEATURE_COLUMN_ARRAY_TYPES.map((pgType, idx) => `$${idx + 1}::${pgType}`).join(', ');
    const updates = FEATURE_COLUMNS.filter((c) => !FEATURE_KEY_COLUMNS.has(c))
      .map((c) => `${c} = EXCLUDED.${c}`)
      .join(',\n          ');
    const sql = `
      INSERT INTO ml_machine_features (${FEATURE_COLUMNS.join(', ')})
      SELECT * FROM unnest(${unnestParams})
      ON CONFLICT (dt, machine_id, window_start, window_minutes)
      DO UPDATE SET
        ${updates},
        updated_at = NOW()
      WHERE NOT (EXCLUDED.is_simulated AND NOT ml_machine_features.is_simulated)
    `;
    const toColumns = (slice: MlFeatureRow[]): { columns: unknown[][]; count: number } => {
      // Deduplicate intra-batch primary keys (last write wins) to prevent PostgreSQL 21000 errors.
      const dedupedByKey = new Map<string, MlFeatureRow>();
      for (const row of slice) {
        const dt = row.dt || row.window_start.slice(0, 10);
        dedupedByKey.set(`${dt}::${row.machine_id}::${row.window_start}::${row.window_minutes}`, row);
      }
      const columns: unknown[][] = Array.from({ length: width }, () => []);
      for (const row of dedupedByKey.values()) {
        const tuple = featureRowValues(row, simulated, fallbackVersion);
        for (let c = 0; c < width; c += 1) {
          columns[c].push(tuple[c]);
        }
      }
      return { columns, count: dedupedByKey.size };
    };

    if (batches.length > 0) {
      // One statement for the batch ids and every row: a single statement is atomic, so a stop
      // of the server cannot leave the readings stored without their batch id (the resend would
      // be counted twice) or the id without the readings (the resend would be dropped).
      const { columns, count } = toColumns(rows);
      const res = await this.pool!.query(
        `WITH recorded AS (
           INSERT INTO ingest_batches (batch_id, gateway_id, event_count)
           SELECT * FROM unnest($${width + 1}::TEXT[], $${width + 2}::TEXT[], $${width + 3}::INTEGER[])
           ON CONFLICT (batch_id) DO NOTHING
         )
         ${sql}`,
        [...columns, batches.map((b) => b.batchId), batches.map((b) => b.gatewayId), batches.map((b) => b.eventCount)]
      );
      return typeof res?.rowCount === 'number' ? res.rowCount : count;
    }

    const batchSize = 500;
    let totalWritten = 0;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const { columns, count } = toColumns(rows.slice(offset, offset + batchSize));
      const res = await this.pool!.query(sql, columns);
      totalWritten += typeof res?.rowCount === 'number' ? res.rowCount : count;
    }

    return totalWritten;
  }

  /** True when a batch with this id was already stored with its readings. */
  async hasIngestBatch(batchId: string): Promise<boolean> {
    if (!this.isPostgresActive()) return false;
    const res = await this.pool!.query('SELECT 1 FROM ingest_batches WHERE batch_id = $1', [batchId]);
    return (res?.rowCount ?? 0) > 0;
  }

  /** Removes the batch ids older than INGEST_BATCH_RETENTION_DAYS. */
  async pruneIngestBatches(): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    const res = await this.pool!.query(
      'DELETE FROM ingest_batches WHERE received_at < NOW() - make_interval(days => $1)',
      [INGEST_BATCH_RETENTION_DAYS]
    );
    return res?.rowCount ?? 0;
  }

  /**
   * Real (not simulated) feature rows stored for the given keys: the base a restarted server
   * merges a partially aggregated window into.
   */
  async fetchFeatureRows(keys: FeatureRowKey[]): Promise<MlFeatureRow[]> {
    if (!this.isPostgresActive() || keys.length === 0) return [];
    const out: MlFeatureRow[] = [];
    for (let offset = 0; offset < keys.length; offset += 500) {
      const chunk = keys.slice(offset, offset + 500);
      const res = await this.pool!.query<Record<string, unknown>>(
        `SELECT ${FEATURE_COLUMNS.filter((c) => c !== 'dt' && c !== 'window_start').join(', ')},
                dt::TEXT AS dt,
                to_char(window_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS window_start
         FROM ml_machine_features
         WHERE NOT is_simulated
           AND (dt, machine_id, window_start, window_minutes) IN (
             SELECT * FROM unnest($1::date[], $2::text[], $3::timestamptz[], $4::int[])
           )`,
        [
          chunk.map((k) => k.dt),
          chunk.map((k) => k.machine_id),
          chunk.map((k) => k.window_start),
          chunk.map((k) => k.window_minutes),
        ]
      );
      for (const r of res.rows) out.push(featureRowFromDb(r));
    }
    return out;
  }

  async queryBaKpiDaily(filter: BaKpiQueryFilter = {}): Promise<BaKpiDailyRow[]> {
    if (!this.isPostgresActive()) return [];

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter.siteId) {
      params.push(filter.siteId);
      clauses.push(`site_id = $${params.length}`);
    }
    if (filter.domain) {
      params.push(filter.domain);
      clauses.push(`domain = $${params.length}`);
    }
    if (filter.lineId) {
      params.push(filter.lineId);
      clauses.push(`line_id = $${params.length}`);
    }
    if (filter.machineId) {
      params.push(filter.machineId);
      clauses.push(`machine_id = $${params.length}`);
    }
    if (filter.machineType) {
      params.push(filter.machineType);
      clauses.push(`machine_type = $${params.length}`);
    }
    if (filter.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.fromDate)) {
      params.push(filter.fromDate);
      clauses.push(`dt::DATE >= $${params.length}::DATE`);
    }
    if (filter.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.toDate)) {
      params.push(filter.toDate);
      clauses.push(`dt::DATE <= $${params.length}::DATE`);
    }

    // One row above the API maximum, so that a caller can ask for limit + 1 to detect a next page.
    const safeLimit = Math.min(Math.max(1, Math.floor(Number(filter.limit)) || BA_KPI_DEFAULT_LIMIT), BA_KPI_MAX_LIMIT + 1);
    const safeOffset = Math.max(0, Math.floor(Number(filter.offset)) || 0);
    params.push(safeLimit, safeOffset);
    const limitParam = params.length - 1;
    const offsetParam = params.length;

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    // Simulated rows are only in the base table: the shared rollup is computed inline then.
    const source = filter.includeSimulated
      ? `(${dailyKpiSelect({ where: '', withSimulatedFlag: true })}) AS daily`
      : 'vw_ba_controllo_gestione_daily';
    const sql = `
      SELECT
        dt, domain, line_id, machine_id, machine_type,
        observed_windows, total_samples, monitored_hours, downtime_fault_hours,
        availability_oee_pct, total_errors, total_fault_events, anomalous_windows,
        avg_temp_c, peak_temp_c, primary_metric_name, primary_metric_unit,
        primary_metric_avg, primary_metric_peak,
        estimated_energy_kwh, estimated_gas_volume_nm3, dataset_version, state_known_samples,
        site_id, time_zone${filter.includeSimulated ? ', is_simulated' : ''}
      FROM ${source}
      ${whereClause}
      ORDER BY dt DESC, machine_id ASC, line_id ASC, domain ASC, machine_type ASC${filter.includeSimulated ? ', is_simulated ASC' : ''}
      LIMIT $${limitParam} OFFSET $${offsetParam}
    `;

    const res = await this.pool!.query<BaKpiDailyRow>(sql, params);
    return res.rows;
  }

  /**
   * Queries granular 1/5/15-minute feature windows from ml_machine_features with parameterized
   * filtering and pagination. Excludes simulated rows unless includeSimulated is true.
   */
  async queryFeatureWindows(filter: FeatureWindowQueryFilter = {}): Promise<MlFeatureRow[]> {
    if (!this.isPostgresActive()) return [];

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!filter.includeSimulated) {
      clauses.push('NOT is_simulated');
    }
    if (filter.siteId) {
      params.push(filter.siteId);
      clauses.push(`site_id = $${params.length}`);
    }
    if (filter.domain) {
      params.push(filter.domain);
      clauses.push(`domain = $${params.length}`);
    }
    if (filter.lineId) {
      params.push(filter.lineId);
      clauses.push(`line_id = $${params.length}`);
    }
    if (filter.machineId) {
      params.push(filter.machineId);
      clauses.push(`machine_id = $${params.length}`);
    }
    if (filter.machineType) {
      params.push(filter.machineType);
      clauses.push(`machine_type = $${params.length}`);
    }
    if (filter.windowMinutes && Number.isInteger(filter.windowMinutes)) {
      params.push(filter.windowMinutes);
      clauses.push(`window_minutes = $${params.length}`);
    }
    if (filter.anomalousOnly) {
      clauses.push('is_anomalous_window = 1');
    }
    if (filter.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.fromDate)) {
      params.push(filter.fromDate);
      clauses.push(`dt::DATE >= $${params.length}::DATE`);
    }
    if (filter.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.toDate)) {
      params.push(filter.toDate);
      clauses.push(`dt::DATE <= $${params.length}::DATE`);
    }

    const safeLimit = Math.min(
      Math.max(1, Math.floor(Number(filter.limit)) || FEATURE_QUERY_DEFAULT_LIMIT),
      FEATURE_QUERY_MAX_LIMIT + 1
    );
    const safeOffset = Math.max(0, Math.floor(Number(filter.offset)) || 0);
    params.push(safeLimit, safeOffset);
    const limitParam = params.length - 1;
    const offsetParam = params.length;

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const selectCols = FEATURE_COLUMNS.filter((c) => c !== 'dt' && c !== 'window_start').join(', ');
    const sql = `
      SELECT ${selectCols},
             dt::TEXT AS dt,
             to_char(window_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS window_start
      FROM ml_machine_features
      ${whereClause}
      ORDER BY window_start DESC, machine_id ASC, window_minutes ASC
      LIMIT $${limitParam} OFFSET $${offsetParam}
    `;

    const res = await this.pool!.query<Record<string, unknown>>(sql, params);
    return res.rows.map((r) => featureRowFromDb(r));
  }

  /** Shared multi-replica console session persistence (Issue #4). */
  async upsertAuthSession(session: StoredAuthSession): Promise<void> {
    if (!this.isPostgresActive()) return;
    await this.pool!.query(
      `INSERT INTO auth_sessions (token_hash, user_id, expires_at, last_seen_at)
       VALUES ($1, $2, to_timestamp($3::DOUBLE PRECISION / 1000.0), to_timestamp($4::DOUBLE PRECISION / 1000.0))
       ON CONFLICT (token_hash) DO UPDATE
       SET user_id = EXCLUDED.user_id,
           expires_at = EXCLUDED.expires_at,
           last_seen_at = EXCLUDED.last_seen_at`,
      [session.tokenHash, session.userId, session.expiresAtMs, session.lastSeenMs]
    );
  }

  async getAuthSession(tokenHash: string): Promise<StoredAuthSession | null> {
    if (!this.isPostgresActive()) return null;
    const res = await this.pool!.query<{
      token_hash: string;
      user_id: string;
      expires_at_ms: string;
      last_seen_ms: string;
    }>(
      `SELECT token_hash,
              user_id,
              (EXTRACT(EPOCH FROM expires_at) * 1000)::BIGINT::TEXT AS expires_at_ms,
              (EXTRACT(EPOCH FROM last_seen_at) * 1000)::BIGINT::TEXT AS last_seen_ms
       FROM auth_sessions
       WHERE token_hash = $1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      tokenHash: row.token_hash,
      userId: row.user_id,
      expiresAtMs: Number(row.expires_at_ms),
      lastSeenMs: Number(row.last_seen_ms),
    };
  }

  async listActiveAuthSessions(nowMs: number, idleMs: number): Promise<StoredAuthSession[]> {
    if (!this.isPostgresActive()) return [];
    const minLastSeenMs = idleMs > 0 ? nowMs - idleMs : 0;
    const res = await this.pool!.query<{
      token_hash: string;
      user_id: string;
      expires_at_ms: string;
      last_seen_ms: string;
    }>(
      `SELECT token_hash,
              user_id,
              (EXTRACT(EPOCH FROM expires_at) * 1000)::BIGINT::TEXT AS expires_at_ms,
              (EXTRACT(EPOCH FROM last_seen_at) * 1000)::BIGINT::TEXT AS last_seen_ms
       FROM auth_sessions
       WHERE expires_at > to_timestamp($1::DOUBLE PRECISION / 1000.0)
         AND ($2::BIGINT <= 0 OR last_seen_at >= to_timestamp($3::DOUBLE PRECISION / 1000.0))`,
      [nowMs, idleMs, minLastSeenMs]
    );
    return res.rows.map((row) => ({
      tokenHash: row.token_hash,
      userId: row.user_id,
      expiresAtMs: Number(row.expires_at_ms),
      lastSeenMs: Number(row.last_seen_ms),
    }));
  }

  async touchAuthSession(tokenHash: string, lastSeenMs: number): Promise<void> {
    if (!this.isPostgresActive()) return;
    await this.pool!.query(
      `UPDATE auth_sessions SET last_seen_at = to_timestamp($2::DOUBLE PRECISION / 1000.0) WHERE token_hash = $1`,
      [tokenHash, lastSeenMs]
    );
  }

  async deleteAuthSession(tokenHash: string): Promise<boolean> {
    if (!this.isPostgresActive()) return false;
    const res = await this.pool!.query(`DELETE FROM auth_sessions WHERE token_hash = $1`, [tokenHash]);
    return (res?.rowCount ?? 0) > 0;
  }

  async deleteAuthSessionsForUser(userId: string, keepTokenHash?: string): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    if (keepTokenHash) {
      const res = await this.pool!.query(
        `DELETE FROM auth_sessions WHERE user_id = $1 AND token_hash <> $2`,
        [userId, keepTokenHash]
      );
      return res?.rowCount ?? 0;
    }
    const res = await this.pool!.query(`DELETE FROM auth_sessions WHERE user_id = $1`, [userId]);
    return res?.rowCount ?? 0;
  }

  async pruneAuthSessions(nowMs: number, idleMs: number): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    const minLastSeenMs = idleMs > 0 ? nowMs - idleMs : 0;
    const res = await this.pool!.query(
      `DELETE FROM auth_sessions
       WHERE expires_at <= to_timestamp($1::DOUBLE PRECISION / 1000.0)
          OR ($2::BIGINT > 0 AND last_seen_at < to_timestamp($3::DOUBLE PRECISION / 1000.0))`,
      [nowMs, idleMs, minLastSeenMs]
    );
    return res?.rowCount ?? 0;
  }

  /** Atomic multi-replica fixed-window rate limiter in PostgreSQL (Issue #4). */
  async consumeRateLimitBucket(key: string, windowMs: number, nowMs: number): Promise<StoredRateLimitResult> {
    const nextResetMs = nowMs + windowMs;
    const res = await this.pool!.query<{ request_count: number; reset_at_ms: string }>(
      `INSERT INTO rate_limit_buckets (bucket_key, request_count, reset_at)
       VALUES ($1, 1, to_timestamp($2::DOUBLE PRECISION / 1000.0))
       ON CONFLICT (bucket_key) DO UPDATE
       SET request_count = CASE
             WHEN rate_limit_buckets.reset_at <= to_timestamp($3::DOUBLE PRECISION / 1000.0) THEN 1
             ELSE rate_limit_buckets.request_count + 1
           END,
           reset_at = CASE
             WHEN rate_limit_buckets.reset_at <= to_timestamp($3::DOUBLE PRECISION / 1000.0) THEN to_timestamp($2::DOUBLE PRECISION / 1000.0)
             ELSE rate_limit_buckets.reset_at
           END
       RETURNING request_count, (EXTRACT(EPOCH FROM reset_at) * 1000)::BIGINT::TEXT AS reset_at_ms`,
      [key, nextResetMs, nowMs]
    );
    const row = res.rows[0];
    return {
      count: Number(row?.request_count ?? 1),
      resetAtMs: Number(row?.reset_at_ms ?? nextResetMs),
    };
  }

  async pruneRateLimitBuckets(nowMs: number): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    const res = await this.pool!.query(
      `DELETE FROM rate_limit_buckets WHERE reset_at <= to_timestamp($1::DOUBLE PRECISION / 1000.0)`,
      [nowMs]
    );
    return res?.rowCount ?? 0;
  }

  /** Stores quarantine records (duplicates by quarantine_id are ignored). Returns rows written. */
  async insertQuarantineRecords(records: StoredQuarantineRecord[]): Promise<number> {
    if (!this.isPostgresActive() || records.length === 0) return 0;
    let written = 0;
    for (let offset = 0; offset < records.length; offset += 200) {
      const chunk = records.slice(offset, offset + 200);
      const res = await this.pool!.query(
        `INSERT INTO ingest_quarantine (quarantine_id, quarantined_at, source, error_reason, raw_payload, run_id)
         SELECT * FROM unnest($1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[], $6::text[])
         ON CONFLICT (quarantine_id) DO NOTHING`,
        [
          chunk.map((r) => r.quarantine_id),
          chunk.map((r) => r.quarantined_at),
          chunk.map((r) => r.source),
          chunk.map((r) => r.error_reason.slice(0, 128)),
          chunk.map((r) => truncatePayload(r.raw_payload)),
          chunk.map((r) => r.run_id),
        ]
      );
      written += typeof res?.rowCount === 'number' ? res.rowCount : 0;
    }
    return written;
  }

  /**
   * Applies the retention of stored quarantine records: older than QUARANTINE_RETENTION_DAYS, or
   * beyond the newest QUARANTINE_MAX_ROWS. Returns rows deleted.
   */
  async pruneQuarantine(): Promise<number> {
    if (!this.isPostgresActive()) return 0;
    const byAge = await this.pool!.query(
      `DELETE FROM ingest_quarantine WHERE quarantined_at < NOW() - make_interval(days => $1)`,
      [QUARANTINE_RETENTION_DAYS]
    );
    const byCount = await this.pool!.query(
      `DELETE FROM ingest_quarantine WHERE quarantine_id IN (
         SELECT quarantine_id FROM ingest_quarantine ORDER BY quarantined_at DESC OFFSET $1
       )`,
      [QUARANTINE_MAX_ROWS]
    );
    return (byAge?.rowCount ?? 0) + (byCount?.rowCount ?? 0);
  }

  /**
   * Stored quarantine records, newest first. `since` (ISO 8601) keeps the records quarantined at
   * or after that time; `limit` is clamped to one more than the API maximum page size (the caller
   * asks for one extra record to tell whether another page exists).
   */
  async queryQuarantine(
    filter: { limit?: number; offset?: number; reason?: string; since?: string } = {}
  ): Promise<StoredQuarantineRecord[]> {
    if (!this.isPostgresActive()) return [];
    const params: unknown[] = [];
    const where: string[] = [];
    if (filter.reason) {
      params.push(filter.reason);
      where.push(`error_reason = $${params.length}`);
    }
    if (filter.since) {
      params.push(filter.since);
      where.push(`quarantined_at >= $${params.length}::timestamptz`);
    }
    params.push(Math.min(Math.max(1, Math.floor(Number(filter.limit)) || QUARANTINE_DEFAULT_LIMIT), QUARANTINE_MAX_LIMIT + 1));
    params.push(Math.max(0, Math.floor(Number(filter.offset)) || 0));
    const res = await this.pool!.query<{
      quarantine_id: string;
      quarantined_at: string | Date;
      source: QuarantineRecord['source'];
      error_reason: string;
      raw_payload: string;
      run_id: string;
    }>(
      `SELECT quarantine_id, quarantined_at, source, error_reason, raw_payload, run_id
       FROM ingest_quarantine
       ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY quarantined_at DESC, quarantine_id ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return res.rows.map((r) => ({
      ...r,
      quarantined_at: r.quarantined_at instanceof Date ? r.quarantined_at.toISOString() : String(r.quarantined_at),
    }));
  }

  async insertAuditLog(entry: AuditLogEntry): Promise<void> {
    if (!this.isPostgresActive()) return;
    await this.pool!.query(
      `INSERT INTO audit_log (id, timestamp, actor, actor_role, action, resource, status, request_id, details_json)
       VALUES ($1, $2::timestamptz, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id,
        entry.timestamp,
        entry.actor,
        entry.actorRole,
        entry.action,
        entry.resource,
        entry.status,
        entry.requestId,
        JSON.stringify(entry.details ?? {}),
      ]
    );
  }

  /** Deletes audit entries older than `retentionDays` (0 keeps everything). Returns rows deleted. */
  async pruneAuditLog(retentionDays: number): Promise<number> {
    if (!this.isPostgresActive() || retentionDays <= 0) return 0;
    // In batches, so the first purge of a large table never holds one long transaction.
    let deleted = 0;
    for (;;) {
      const res = await this.pool!.query(
        `DELETE FROM audit_log WHERE id IN (
           SELECT id FROM audit_log WHERE timestamp < NOW() - make_interval(days => $1) LIMIT 10000
         )`,
        [retentionDays]
      );
      const count = res?.rowCount ?? 0;
      deleted += count;
      if (count < 10000) return deleted;
    }
  }

  /** Number of stored audit entries, or null without PostgreSQL. */
  async countAuditLog(): Promise<number | null> {
    if (!this.isPostgresActive()) return null;
    const res = await this.pool!.query<{ total: string }>('SELECT COUNT(*)::TEXT AS total FROM audit_log');
    return Number(res.rows[0]?.total ?? 0);
  }

  async queryAuditLogs(filter?: {
    action?: string;
    actor?: string;
    status?: string;
    limit?: number;
  }): Promise<AuditLogEntry[]> {
    if (!this.isPostgresActive()) return [];
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filter?.action) {
      params.push(`%${filter.action.trim()}%`);
      clauses.push(`action ILIKE $${params.length}`);
    }
    if (filter?.actor) {
      params.push(`%${filter.actor.trim()}%`);
      clauses.push(`actor ILIKE $${params.length}`);
    }
    if (filter?.status) {
      params.push(filter.status.trim());
      clauses.push(`status = $${params.length}`);
    }
    const safeLimit = Math.min(Math.max(1, Number(filter?.limit) || 100), 500);
    params.push(safeLimit);

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.pool!.query<{
      id: string;
      timestamp: string | Date;
      actor: string;
      actor_role: string;
      action: string;
      resource: string;
      status: 'ok' | 'denied' | 'error';
      request_id: string;
      details_json: Record<string, unknown>;
    }>(
      `SELECT id, timestamp, actor, actor_role, action, resource, status, request_id, details_json
       FROM audit_log
       ${where}
       ORDER BY timestamp DESC
       LIMIT $${params.length}`,
      params
    );
    return res.rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
      actor: r.actor,
      actorRole: r.actor_role,
      action: r.action,
      resource: r.resource,
      status: r.status,
      requestId: r.request_id,
      details: r.details_json ?? {},
    }));
  }

  /** Cheap liveness check for readiness probes: never scans application tables. */
  async ping(): Promise<boolean> {
    if (!this.isPostgresActive()) return false;
    try {
      await this.pool!.query('SELECT 1');
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'PostgreSQL ping failed';
      return false;
    }
  }

  /**
   * Row count of `ml_machine_features` for status and metrics. Uses the planner estimate
   * (`pg_class.reltuples`, O(1)) once the table is large, and an exact COUNT(*) only below
   * EXACT_ROW_COUNT_THRESHOLD, where it is cheap. A full scan on every scrape would grow with
   * the table forever.
   */
  private async countFeatureRows(): Promise<number> {
    const estimateRes = await this.pool!.query<{ estimate: string | null }>(
      "SELECT reltuples::BIGINT::TEXT AS estimate FROM pg_class WHERE oid = to_regclass('ml_machine_features')"
    );
    const estimate = Number(estimateRes.rows[0]?.estimate ?? -1);
    if (Number.isFinite(estimate) && estimate >= EXACT_ROW_COUNT_THRESHOLD) {
      return Math.round(estimate);
    }
    const countRes = await this.pool!.query<{ total: string }>(
      'SELECT COUNT(*)::TEXT AS total FROM ml_machine_features'
    );
    return Number(countRes.rows[0]?.total ?? 0);
  }

  async getHealthStatus(): Promise<StorageHealthStatus> {
    if (!this.isPostgresActive()) {
      return {
        mode: 'file-fallback',
        connected: false,
        databaseHost: this.databaseHost,
        featureRowsStored: null,
        lastError: this.lastError,
      };
    }

    try {
      const featureRowsStored = await this.countFeatureRows();
      return {
        mode: 'postgres',
        connected: true,
        databaseHost: this.databaseHost,
        featureRowsStored,
        lastError: null,
      };
    } catch (err) {
      return {
        mode: 'postgres',
        connected: false,
        databaseHost: this.databaseHost,
        featureRowsStored: null,
        lastError: err instanceof Error ? err.message : 'PostgreSQL health query failed',
      };
    }
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
      this.connected = false;
    }
  }
}
