import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE_INTERVAL_MS_RANGE, TEMP_C_RANGE } from './apiSchemas.ts';
import { getAllCatalogProfiles, resolveMachineSpec } from './machineCatalog.ts';
import { plantDay, resolvePlantTimeZone } from './config/plantTimeZone.ts';
import { GatewayOwnership } from './gatewayOwnership.ts';
import { logger, resolveSiteId } from './logger.ts';
import { BoundedRecentSet } from './utils/boundedRecentSet.ts';
import { QUARANTINE_MEMORY_MAX_RECORDS, QUARANTINE_PAYLOAD_MAX_CHARS } from './config/quarantine.ts';
import { atomicWriteJson } from './utils/persistence.ts';
import type { AlertEngine } from './alertEngine.ts';
import type { DatabaseStore, IngestBatchRecord, StoredQuarantineRecord } from './db.ts';
import {
  createMachineProfiles,
  floorToWindowIso,
  generateMalformedRecord,
  generateValidEvent,
  payloadHash,
  SeededRng,
  VALID_STATES,
  type MachineProfile,
} from './pipelineSimulation.ts';
import type {
  BusinessAnalyticsKpiRow,
  LiveLogFeedEntry,
  LiveRunConfig,
  LiveRunKind,
  LiveRunSnapshot,
  LiveRunStatus,
  LogLevel,
  LogSegmentInfo,
  MachineDomain,
  MachineProfileMode,
  MachineState,
  MlFeatureRow,
  QuarantineRecord,
  RawMachineEvent,
} from './types/pipeline.ts';

/**
 * Job configuration in effect for readings from `fromMs` (event time) onwards. The ingest run
 * keeps a short list of them so that a configuration change applies from a window boundary,
 * while late readings of earlier windows keep the settings of their window.
 */
interface ConfigEpoch {
  fromMs: number;
  config: LiveRunConfig;
  ignoredErrorSet: Set<string>;
}

/** Values kept per window for the p95 of a channel: a uniform sample when there are more. */
const MAX_WINDOW_PERCENTILE_VALUES = 2500;
/**
 * State timeline points kept per window (time in fault, transitions): 5 minutes at 15 ms, or one
 * hour at 180 ms. Past it the figures are extrapolated from the points kept.
 */
const MAX_WINDOW_TIMELINE_POINTS = 20_000;

/**
 * Reservoir sampling (algorithm R): after `seen` values the array holds a uniform random sample
 * of at most MAX_WINDOW_PERCENTILE_VALUES of them, so a percentile reflects the whole window
 * and not only its first readings.
 */
function reservoirAdd(values: number[], value: number, seen: number): void {
  if (values.length < MAX_WINDOW_PERCENTILE_VALUES) {
    values.push(value);
    return;
  }
  const slot = Math.floor(Math.random() * seen);
  if (slot < MAX_WINDOW_PERCENTILE_VALUES) values[slot] = value;
}

interface WindowBucket {
  key: string;
  machineId: string;
  siteId: string;
  windowStart: string;
  windowMinutes: number;
  dt: string;
  lineId: string;
  machineType: string;
  domain: MachineDomain;
  epoch: ConfigEpoch;
  primaryMetricName: string;
  primaryMetricUnit: string;
  secondaryMetricName: string;
  secondaryMetricUnit: string;
  sampleCount: number;
  /** Readings that carried a machine state. */
  stateKnownCount: number;
  faultCount: number;
  degradedCount: number;
  errorCount: number;
  primarySum: number;
  primaryMax: number;
  primaryValues: number[];
  /** Readings that carried the secondary channel. */
  secondaryCount: number;
  secondarySum: number;
  /** Readings that carried temp_c. */
  tempCount: number;
  tempSum: number;
  tempMax: number;
  /** Readings that carried vibration_mm_s. */
  vibCount: number;
  vibSum: number;
  vibMax: number;
  vibValues: number[];
  /** Readings that carried cycle_ms. */
  cycleCount: number;
  cycleSum: number;
  cycleSqSum: number;
  customSums: Record<string, number>;
  customCounts: Record<string, number>;
  timeline: Array<{ tsMs: number; state: MachineState | null }>;
  /** Latest sampling interval declared by the sender (sample_interval_ms), if any. */
  declaredIntervalMs: number | null;
  /** Changed since it was last written to PostgreSQL. */
  dirty: boolean;
  /** will_fail_next_window value last written to PostgreSQL (undefined: never written). */
  persistedLabel: number | null | undefined;
  /**
   * Row already stored in PostgreSQL for this window when this process first wrote it (written
   * before a restart): the in-memory aggregate is merged into it. undefined: not looked up yet.
   */
  base: MlFeatureRow | null | undefined;
  /**
   * Feature row computed from the readings of the window, kept until a new reading arrives.
   * Computing a row sorts and scans every reading of the window: recomputing all the windows in
   * memory on every batch cost about 300 ms of blocked event loop with 5,000 windows of
   * 150 readings, the steady state of a 20-machine plant after one day.
   */
  materialized?: MlFeatureRow;
}

interface PersistItem {
  bucket: WindowBucket;
  row: MlFeatureRow;
  evicted: boolean;
}

interface InternalRun {
  runId: string;
  kind: LiveRunKind;
  status: LiveRunStatus;
  epochs: ConfigEpoch[];
  startedAtMs: number;
  lastTickMs: number;
  lastPersistMs: number;
  elapsedWallMs: number;
  elapsedSimSec: number;
  targetSimSec: number;
  targetTotalCalls: number;
  totalCallsEmitted: number;
  validEventsCount: number;
  quarantinedCount: number;
  outOfOrderCount: number;
  /** Simulation runs: simulated interval between two readings of one machine. 0 for ingest. */
  expectedSampleSec: number;
  highWatermarkIso: string | null;
  baseSimMs: number;
  rng: SeededRng;
  profiles: MachineProfile[];
  seenQuarantineIds: BoundedRecentSet;
  seenEventKeys: BoundedRecentSet;
  quarantineRecords: QuarantineRecord[];
  /** Ingest run: quarantine records waiting to be written to PostgreSQL. */
  pendingQuarantine: StoredQuarantineRecord[];
  /** Batches received since the last write to PostgreSQL, stored together with their rows. */
  pendingBatches: IngestBatchRecord[];
  recentLogs: LiveLogFeedEntry[];
  segments: LogSegmentInfo[];
  currentSegLines: number;
  currentSegBytes: number;
  segSeq: number;
  windowBuckets: Map<string, WindowBucket>;
  /** Evicted windows not yet written to PostgreSQL. */
  pendingEvicted: PersistItem[];
  /** Feature rows / anomalous windows already evicted from `windowBuckets`. */
  evictedFeatureRows: number;
  evictedAnomalousWindows: number;
  /**
   * Per machine, the newest window start already folded into the cumulative counters. Kept per
   * machine so that the traffic of other machines never makes a gateway's backlog look late.
   */
  evictionWatermarks: Map<string, string>;
  /** Events dropped because their window was already evicted (too late to aggregate). */
  lateEventsDropped: number;
  partitionSet: Set<string>;
  timer: ReturnType<typeof setInterval> | null;
  emitter: EventEmitter;
}

const TICK_MS = 400;
const MAX_RECENT_LOGS = 180;
/** Feature rows included in a live snapshot (UI only: every window is written to PostgreSQL). */
const MAX_FEATURE_DISPLAY = 360;
/** Batch ids kept in memory while PostgreSQL rejects writes. */
const MAX_PENDING_BATCHES = 2_000;
/** The snapshot file is written at most this often (and at flush and shutdown). */
const SNAPSHOT_FILE_MIN_INTERVAL_MS = 5_000;
const MAX_EVENTS_PER_TICK = 4000;
/**
 * Upper bound on aggregation windows kept in memory per run. Continuous edge ingestion would
 * otherwise grow memory and per-batch feature computation without limit. Older windows are
 * folded into cumulative counters before eviction; snapshots only expose the newest rows.
 */
const MAX_WINDOW_BUCKETS = 5000;
const WINDOW_BUCKET_EVICTION_TARGET = Math.floor(MAX_WINDOW_BUCKETS * 0.9);
const MAX_DEDUP_KEYS = 50_000;
/** Partition paths kept for display; older paths are forgotten (the snapshot shows the last 120). */
const MAX_TRACKED_PARTITIONS = 2000;
/** Bytes of a rejected payload kept in a quarantine record (the hash identifies the full payload). */
/** Events stamped further in the future than this are rejected: clock skew beyond it is a fault. */
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_MAX_EVENT_AGE_DAYS = 30;

/**
 * Oldest accepted event, in days (INGEST_MAX_EVENT_AGE_DAYS, default 30, 0 turns the check off).
 * A gateway without a battery-backed clock or NTP restarts at a date such as 1970-01-01 or
 * 2000-01-01 after a power cut; without a lower bound its readings would land, accepted, in
 * windows of that year. 30 days still accepts a spool delivered after a long network outage.
 */
export function resolveMaxEventAgeMs(rawEnv = process.env.INGEST_MAX_EVENT_AGE_DAYS): number | null {
  if (rawEnv === undefined || rawEnv.trim() === '') return DEFAULT_MAX_EVENT_AGE_DAYS * 86_400_000;
  const days = Number(rawEnv);
  if (!Number.isFinite(days) || days < 0) return DEFAULT_MAX_EVENT_AGE_DAYS * 86_400_000;
  if (days === 0) return null;
  return Math.min(days, 36_500) * 86_400_000;
}
/** Per-event limits applied in every validation tier. */
const MAX_ID_LENGTH = 64;
const MAX_ERROR_CODE_LENGTH = 64;
const MAX_METRIC_KEYS = 64;
const MAX_METRIC_KEY_LENGTH = 64;
/** A running simulation writes its changed windows to PostgreSQL at most this often. */
const SIMULATION_PERSIST_INTERVAL_MS = 5000;
/** Rows / quarantine records waiting for PostgreSQL; beyond this the oldest are dropped (logged). */
const MAX_PENDING_PERSIST = 20_000;
const MAX_PENDING_QUARANTINE = 5000;
/** Retention of stored quarantine records is applied at most once per hour. */
const QUARANTINE_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** Configuration epochs kept by the ingest run. */
const MAX_CONFIG_EPOCHS = 4;
/**
 * Settings that change how readings are aggregated. A change of any of them opens a new
 * configuration epoch at the next window boundary; other settings only describe storage and
 * apply at once.
 */
const AGGREGATION_KEYS = [
  'windowMinutes',
  'horizonWindows',
  'tempAnomalyThresholdC',
  'vibrationP95Threshold',
  'minValidSampleRatio',
  'datasetVersion',
  'ignoredErrorCodes',
  'dedupStrategy',
  'partitionLayout',
] as const satisfies ReadonlyArray<keyof LiveRunConfig>;

const DOMAIN_PROFILE_MODES = new Set<string>([
  'mixed',
  'manufacturing',
  'gas-metering',
  'power-generation',
]);

/** ISO 8601 time with its UTC offset: `Z`, `+01:00`, `-0500` or `+01`. */
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * True when a timestamp states its UTC offset. The envelope requires it: a time without offset
 * (often the local time of a meter or a PLC) cannot be placed on the time line without guessing.
 */
export function hasUtcOffset(timestamp: string): boolean {
  const value = timestamp.trim();
  return /\d[T ]\d/.test(value) && UTC_OFFSET_SUFFIX.test(value);
}

/**
 * Limits applied to every ingested event whatever the validation tier: oversized identifiers,
 * error codes or metric maps would grow live snapshots without bound, and timestamps far in the
 * future would move the window-eviction watermark and make later valid events look late.
 * Returns the quarantine reason, or null when the event is within limits.
 */
export function findEnvelopeLimitViolation(
  obj: Record<string, unknown>,
  metricsObj: Record<string, unknown> | null,
  tsMs: number,
  nowMs: number,
  maxAgeMs: number | null = resolveMaxEventAgeMs()
): string | null {
  if (tsMs > nowMs + MAX_FUTURE_SKEW_MS) return 'timestamp_in_future';
  if (maxAgeMs !== null && tsMs < nowMs - maxAgeMs) return 'timestamp_too_old';
  for (const key of ['machine_id', 'line_id', 'site_id', 'event_id'] as const) {
    const value = obj[key];
    if (typeof value === 'string' && value.length > (key === 'event_id' ? 128 : MAX_ID_LENGTH)) {
      return `oversized_${key}`;
    }
  }
  if (typeof obj.error_code === 'string' && obj.error_code.length > MAX_ERROR_CODE_LENGTH) {
    return 'oversized_error_code';
  }
  if (metricsObj) {
    const keys = Object.keys(metricsObj);
    if (keys.length > MAX_METRIC_KEYS) return 'too_many_metrics';
    if (keys.some((k) => k.length > MAX_METRIC_KEY_LENGTH)) return 'oversized_metric_key';
  }
  return null;
}

/**
 * Channel rules of an event, from the catalog type of its machine: the primary channel of the
 * type is required (a missing one is never replaced by temperature or any other channel), and
 * temp_c is optional but range-checked when present. `values` is the metrics object, or the
 * event itself for flat permissive events.
 */
export function validateEventChannels(
  machineType: string,
  values: Record<string, unknown>
): { ok: true; primary: number; temp: number | null } | { ok: false; reason: string; detail: string } {
  const spec = resolveMachineSpec(machineType);
  const rawTemp = values.temp_c;
  let temp: number | null = null;
  if (rawTemp !== undefined && rawTemp !== null) {
    const t = typeof rawTemp === 'number' ? rawTemp : typeof rawTemp === 'string' && rawTemp.trim() ? Number(rawTemp) : Number.NaN;
    if (!Number.isFinite(t) || t < TEMP_C_RANGE.min || t > TEMP_C_RANGE.max) {
      return { ok: false, reason: 'invalid_or_out_of_range_temp', detail: `temp_c must be a number from ${TEMP_C_RANGE.min} to ${TEMP_C_RANGE.max}` };
    }
    temp = t;
  }
  const rawPrimary = values[spec.primaryKey];
  if (rawPrimary === undefined || rawPrimary === null) {
    return {
      ok: false,
      reason: 'missing_primary_metric',
      detail: `machine type ${spec.typeId} requires its primary channel ${spec.primaryKey}`,
    };
  }
  const primary = typeof rawPrimary === 'number' ? rawPrimary : typeof rawPrimary === 'string' && rawPrimary.trim() ? Number(rawPrimary) : Number.NaN;
  // Temperature as primary channel: the temp_c range check above already applies.
  if (!Number.isFinite(primary) || (spec.primaryKey !== 'temp_c' && primary < 0)) {
    return { ok: false, reason: 'invalid_primary_metric', detail: `${spec.primaryKey} must be a finite number, not negative` };
  }
  return { ok: true, primary, temp };
}

const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/**
 * Value of an optional channel of an event (secondary channel, vibration_mm_s, cycle_ms), or null
 * when the event does not carry it or carries a value that is not valid for the channel (not a
 * finite number; negative vibration; cycle time not above zero). A missing channel is never
 * replaced by a default: the aggregates of the window are computed over the readings that carry it.
 */
export function readOptionalChannel(values: Record<string, unknown>, key: string): number | null {
  const raw = values[key];
  if (raw === undefined || raw === null) return null;
  const v = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : Number.NaN;
  if (!Number.isFinite(v)) return null;
  if (key === 'vibration_mm_s' && v < 0) return null;
  if (key === 'cycle_ms' && v <= 0) return null;
  return v;
}

/**
 * Readings of a feature row that carried an optional channel. Rows written by earlier versions
 * have no per-channel count: before this version every reading carried a value for vibration,
 * cycle time and the secondary channel (a default when the sender omitted it), and temperature
 * means were weighted by the sample count, so such rows count as sample_count when the mean is
 * set and as zero when it is null.
 */
export function channelSampleCount(row: MlFeatureRow, count: number | undefined, mean: number | null): number {
  if (mean === null) return 0;
  return count ?? row.sample_count;
}

/**
 * Merges the in-memory aggregate of a window (`inc`) into the row stored for the same window
 * before a restart (`base`). Counts and times add up, means are weighted by sample counts,
 * maxima take the larger value; p95 values take the larger of the two (an upper bound, since the
 * readings behind the stored row are no longer available).
 */
export function mergeFeatureRows(base: MlFeatureRow, inc: MlFeatureRow): MlFeatureRow {
  const n1 = base.sample_count;
  const n2 = inc.sample_count;
  const n = n1 + n2;
  const wmean = (a: number, b: number) => (n > 0 ? (a * n1 + b * n2) / n : 0);
  const nullMax = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
  /** Mean of an optional channel weighted by the readings that carry it on each side. */
  const channelMean = (a: number | null, c1: number, b: number | null, c2: number): number | null => {
    if (a === null || c1 <= 0) return b === null || c2 <= 0 ? null : b;
    if (b === null || c2 <= 0) return a;
    return (a * c1 + b * c2) / (c1 + c2);
  };

  const tempN1 = channelSampleCount(base, base.temp_sample_count, base.temp_mean);
  const tempN2 = channelSampleCount(inc, inc.temp_sample_count, inc.temp_mean);
  const secN1 = channelSampleCount(base, base.secondary_sample_count, base.secondary_metric_mean);
  const secN2 = channelSampleCount(inc, inc.secondary_sample_count, inc.secondary_metric_mean);
  const vibN1 = channelSampleCount(base, base.vibration_sample_count, base.vibration_mean);
  const vibN2 = channelSampleCount(inc, inc.vibration_sample_count, inc.vibration_mean);
  const cycN1 = channelSampleCount(base, base.cycle_sample_count, base.cycle_ms_mean);
  const cycN2 = channelSampleCount(inc, inc.cycle_sample_count, inc.cycle_ms_mean);

  const cycleMean = channelMean(base.cycle_ms_mean, cycN1, inc.cycle_ms_mean, cycN2);
  let cycleStd: number | null = null;
  if (cycleMean !== null) {
    // Pooled variance from the mean and standard deviation of each side.
    const moment = (mean: number | null, std: number | null, count: number) =>
      mean === null || count <= 0 ? 0 : count * ((std ?? 0) ** 2 + mean ** 2);
    const cycleVar = (moment(base.cycle_ms_mean, base.cycle_ms_std, cycN1) + moment(inc.cycle_ms_mean, inc.cycle_ms_std, cycN2)) /
      (cycN1 + cycN2) - cycleMean ** 2;
    cycleStd = round(Math.sqrt(Math.max(0, cycleVar)), 2);
  }

  const expected = Math.max(n1 + base.missing_heartbeat_count, n2 + inc.missing_heartbeat_count, 1);
  const known = (base.state_known_count ?? n1) + (inc.state_known_count ?? n2);
  const timeInFault = base.time_in_fault_sec + inc.time_in_fault_sec;
  const windowSec = inc.window_minutes * 60;

  const custom: Record<string, number> = {};
  const baseCustom = base.custom_metrics_avg ?? {};
  const incCustom = inc.custom_metrics_avg ?? {};
  for (const key of new Set([...Object.keys(baseCustom), ...Object.keys(incCustom)])) {
    const a = baseCustom[key];
    const b = incCustom[key];
    custom[key] = round(a === undefined ? b : b === undefined ? a : wmean(a, b), 3);
  }

  const tempMean = channelMean(base.temp_mean, tempN1, inc.temp_mean, tempN2);
  const tempMax = nullMax(base.temp_max, inc.temp_max);
  const secondaryMean = channelMean(base.secondary_metric_mean, secN1, inc.secondary_metric_mean, secN2);
  const vibMean = channelMean(base.vibration_mean, vibN1, inc.vibration_mean, vibN2);
  return {
    ...inc,
    sample_count: n,
    valid_sample_ratio: round(Math.min(1, n / expected), 4),
    missing_heartbeat_count: Math.max(0, expected - n),
    primary_metric_mean: round(wmean(base.primary_metric_mean, inc.primary_metric_mean), 3),
    primary_metric_p95: Math.max(base.primary_metric_p95, inc.primary_metric_p95),
    primary_metric_max: Math.max(base.primary_metric_max, inc.primary_metric_max),
    secondary_metric_mean: secondaryMean === null ? null : round(secondaryMean, 3),
    temp_mean: tempMean === null ? null : round(tempMean, 3),
    temp_max: tempMax,
    vibration_mean: vibMean === null ? null : round(vibMean, 3),
    vibration_p95: nullMax(base.vibration_p95, inc.vibration_p95),
    vibration_max: nullMax(base.vibration_max, inc.vibration_max),
    cycle_ms_mean: cycleMean === null ? null : round(cycleMean, 2),
    cycle_ms_std: cycleStd,
    error_count: base.error_count + inc.error_count,
    fault_count: base.fault_count + inc.fault_count,
    degraded_count: base.degraded_count + inc.degraded_count,
    state_transitions_count: base.state_transitions_count + inc.state_transitions_count,
    time_in_fault_sec: round(timeInFault, 2),
    // Same rule as materializeBucket on the merged counts: every other condition is a maximum,
    // already carried by the two parts, but two DEGRADED readings can sit one in each part.
    is_anomalous_window:
      base.is_anomalous_window === 1 || inc.is_anomalous_window === 1 || base.degraded_count + inc.degraded_count >= 2
        ? 1
        : 0,
    will_fail_next_window: inc.will_fail_next_window ?? base.will_fail_next_window,
    state_known_count: known,
    availability_pct: availabilityPct(windowSec, n, known, timeInFault),
    expected_sample_interval_sec: inc.expected_sample_interval_sec ?? base.expected_sample_interval_sec ?? null,
    temp_sample_count: tempN1 + tempN2,
    secondary_sample_count: secN1 + secN2,
    vibration_sample_count: vibN1 + vibN2,
    cycle_sample_count: cycN1 + cycN2,
    ...(Object.keys(custom).length > 0 ? { custom_metrics_avg: custom } : {}),
  };
}

/**
 * Availability of a window in percent: 100 x (1 - fault time / monitored time with a known
 * state), where the monitored time is the window length scaled by the share of readings with a
 * known state. Null when no reading had a known state.
 */
function availabilityPct(windowSec: number, samples: number, known: number, faultSec: number): number | null {
  if (known <= 0 || samples <= 0) return null;
  const monitoredSec = (windowSec * known) / samples;
  return round(Math.max(0, Math.min(100, 100 * (1 - faultSec / monitoredSec))), 2);
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * First instant after `refMs` that is a window boundary for both window lengths (minutes), so
 * neither the last old window nor the first new one is cut short.
 */
function nextCommonBoundaryMs(refMs: number, oldMinutes: number, newMinutes: number): number {
  const lcmMinutes = (oldMinutes * newMinutes) / gcd(oldMinutes, newMinutes);
  const stepMs = lcmMinutes * 60_000;
  return (Math.floor(refMs / stepMs) + 1) * stepMs;
}

/** Clamps and completes a raw run configuration (used by simulation and ingest runs). */
function normalizeRunConfig(rawConfig: Partial<LiveRunConfig>): LiveRunConfig {
  const durationMinutes = Math.min(1440, Math.max(1, Math.round(Number(rawConfig.durationMinutes ?? 15))));
  const eventsPerSec = Math.min(50, Math.max(1, Math.round(Number(rawConfig.eventsPerSec ?? 10))));
  const speedMultiplier = ([1, 10, 60, 300].includes(Number(rawConfig.speedMultiplier))
    ? Number(rawConfig.speedMultiplier)
    : 10) as 1 | 10 | 60 | 300;
  const windowMinutes = [1, 5, 15].includes(Number(rawConfig.windowMinutes))
    ? Number(rawConfig.windowMinutes)
    : 5;
  const machineCount = Math.min(32, Math.max(2, Math.round(Number(rawConfig.machineCount ?? 4))));
  const machinesPerLine = Math.min(16, Math.max(1, Math.round(Number(rawConfig.machinesPerLine ?? 2))));
  const catalogIds = new Set(getAllCatalogProfiles().map((p) => p.typeId));
  const candidateMode = typeof rawConfig.machineProfileMode === 'string' ? rawConfig.machineProfileMode.trim().toLowerCase() : 'mixed';
  const machineProfileMode: MachineProfileMode =
    DOMAIN_PROFILE_MODES.has(candidateMode) || catalogIds.has(candidateMode)
      ? candidateMode
      : 'mixed';
  const selectedPlcTypes = Array.isArray(rawConfig.selectedPlcTypes)
    ? rawConfig.selectedPlcTypes.filter((t) => typeof t === 'string' && catalogIds.has(t.trim().toLowerCase()))
    : undefined;
  const outputFields = Array.isArray(rawConfig.outputFields) && rawConfig.outputFields.length > 0
    ? rawConfig.outputFields.filter((f) => typeof f === 'string' && f.trim().length > 0)
    : undefined;
  const tempAnomalyThresholdC = Number.isFinite(Number(rawConfig.tempAnomalyThresholdC))
    ? Number(rawConfig.tempAnomalyThresholdC)
    : undefined;

  return {
    durationMinutes,
    eventsPerSec,
    speedMultiplier,
    windowMinutes,
    machineCount,
    machinesPerLine,
    machineProfileMode,
    ...(selectedPlcTypes && selectedPlcTypes.length > 0 ? { selectedPlcTypes } : {}),
    ...(outputFields && outputFields.length > 0 ? { outputFields } : {}),
    faultProbabilityPct: Math.min(30, Math.max(0, Number(rawConfig.faultProbabilityPct ?? 5))),
    malformedRatePct: Math.min(25, Math.max(0, Number(rawConfig.malformedRatePct ?? 7))),
    outOfOrderRatePct: Math.min(30, Math.max(0, Number(rawConfig.outOfOrderRatePct ?? 8))),
    rotateMaxLines: Math.max(100, Math.min(10000, Math.round(Number(rawConfig.rotateMaxLines ?? 1000)))),
    seed: Number.isFinite(Number(rawConfig.seed)) ? Math.round(Number(rawConfig.seed)) : 42,
    customMachineTopology: rawConfig.customMachineTopology,
    ignoredErrorCodes: rawConfig.ignoredErrorCodes,
    horizonWindows: Math.min(3, Math.max(1, Math.round(Number(rawConfig.horizonWindows ?? 1)))),
    tempAnomalyThresholdC,
    vibrationP95Threshold: Number.isFinite(Number(rawConfig.vibrationP95Threshold))
      ? Number(rawConfig.vibrationP95Threshold)
      : 3.5,
    minValidSampleRatio: Number.isFinite(Number(rawConfig.minValidSampleRatio))
      ? Number(rawConfig.minValidSampleRatio)
      : 0.75,
    dedupStrategy: rawConfig.dedupStrategy ?? 'event_id_strict',
    malformedPolicy: rawConfig.malformedPolicy ?? 'quarantine_sha256',
    parquetCompression: rawConfig.parquetCompression ?? 'zstd',
    datasetVersion: rawConfig.datasetVersion || 'v1.0.0',
    partitionLayout: rawConfig.partitionLayout ?? 'domain/dt',
    lakehouseFormat: rawConfig.lakehouseFormat ?? 'duckdb-parquet-compacted',
    hotRetentionDays: Number(rawConfig.hotRetentionDays ?? 90),
    coldRetentionDays: Number(rawConfig.coldRetentionDays ?? 1095),
    coldStorageEndpoint: rawConfig.coldStorageEndpoint ?? 'garage-s3-cold',
    compactionSchedule: rawConfig.compactionSchedule ?? 'daily-01utc',
    ingestTransport: rawConfig.ingestTransport ?? 'local-segments',
  };
}

function makeEpoch(fromMs: number, config: LiveRunConfig): ConfigEpoch {
  return {
    fromMs,
    config,
    ignoredErrorSet: new Set(
      (config.ignoredErrorCodes ?? '')
        .split(/[\n,]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    ),
  };
}

function sameAggregation(a: LiveRunConfig, b: LiveRunConfig): boolean {
  return AGGREGATION_KEYS.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
}

function parseRawItem(rawItem: unknown): { parsed: unknown; rawLine: string } {
  if (typeof rawItem !== 'string') return { parsed: rawItem, rawLine: JSON.stringify(rawItem) ?? String(rawItem) };
  try {
    return { parsed: JSON.parse(rawItem) as unknown, rawLine: rawItem };
  } catch {
    return { parsed: null, rawLine: rawItem };
  }
}

export interface BusinessAnalyticsKpiFilters {
  machineType?: string;
  domain?: string;
  lineId?: string;
  machineId?: string;
  siteId?: string;
  /** Add the rows of the latest simulation run (marked is_simulated). */
  includeSimulated?: boolean;
}

export interface LiveFeatureWindowFilters {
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
}

export class SimulationRunManager {
  private runs = new Map<string, InternalRun>();
  /** Latest simulation run. */
  private latestRunId: string | null = null;
  /** The long-lived run that aggregates externally ingested events (never a simulation). */
  private ingestRunId: string | null = null;
  private restoredSnapshot: LiveRunSnapshot | null = null;
  private stateFile: string | null;
  private dbStore: DatabaseStore | null;
  private readonly gatewayOwnership = new GatewayOwnership();
  private pendingSnapshotFile: LiveRunSnapshot | null = null;
  private snapshotFileTimer: NodeJS.Timeout | null = null;
  private lastSnapshotFileMs = 0;
  private snapshotFileWrite: Promise<void> = Promise.resolve();
  private alertEngine: AlertEngine | null;
  /** PostgreSQL writes, serialized so that windows are written in order and exactly once. */
  private persistChain: Promise<void> = Promise.resolve();
  private pendingPersistCount = 0;
  /** Time of the first failed PostgreSQL write since the last successful one; null when writes work. */
  private persistFailingSinceMs: number | null = null;
  private lastQuarantinePruneMs = 0;

  constructor(rootDir?: string, dbStore?: DatabaseStore, alertEngine?: AlertEngine) {
    this.stateFile = rootDir ? path.resolve(rootDir, '.state', 'latest-run.json') : null;
    this.dbStore = dbStore ?? null;
    this.alertEngine = alertEngine ?? null;
  }

  /** Pending PostgreSQL flush tasks currently queued behind persistChain (used for backpressure). */
  getPendingPersistCount(): number {
    return this.pendingPersistCount;
  }

  async init(): Promise<void> {
    if (!this.stateFile) return;
    try {
      const raw = await fs.readFile(this.stateFile, 'utf-8');
      const parsed = JSON.parse(raw) as LiveRunSnapshot;
      if (parsed && typeof parsed.runId === 'string' && Array.isArray(parsed.features)) {
        if (parsed.status === 'running') {
          parsed.status = 'paused';
        }
        this.restoredSnapshot = parsed;
      }
    } catch {
      // No persisted run snapshot yet
    }
  }

  /**
   * True while PostgreSQL writes fail (database stopped, disk full, permissions). Ingest then
   * answers 503 so the edge gateways keep the readings in their spool on disk, instead of the
   * server holding acknowledged readings only in memory, where a restart would lose them.
   */
  isPersistenceFailing(): boolean {
    return this.persistFailingSinceMs !== null;
  }

  /**
   * Checks whether PostgreSQL answers again after failed writes. When it does, ingest resumes
   * and the next write also stores the windows kept in memory since the failure.
   */
  async probePersistence(): Promise<boolean> {
    if (this.persistFailingSinceMs === null) return true;
    if (!(await this.dbStore?.ping())) return false;
    logger.info('database', 'PostgreSQL writes resumed; ingestion accepts readings again', {
      failingForSec: Math.round((Date.now() - this.persistFailingSinceMs) / 1000),
    });
    this.persistFailingSinceMs = null;
    return true;
  }

  /**
   * True when PostgreSQL already holds a batch with this id: the gateway is sending it again
   * because the acknowledgement was lost (the server stopped, or the answer timed out). The
   * duplicate check on event ids lives in memory and is empty after a restart; this one is not.
   */
  async isIngestBatchStored(batchId: string): Promise<boolean> {
    return (await this.dbStore?.hasIngestBatch(batchId)) ?? false;
  }

  /** Waits for the pending PostgreSQL writes (feature rows and quarantine records). */
  async flush(): Promise<void> {
    await this.persistChain;
  }

  /** Writes the snapshot file now, without waiting for its interval (shutdown, tests). */
  async flushSnapshotFile(): Promise<void> {
    await this.writeSnapshotFile();
  }

  private async persistSnapshot(run: InternalRun, snapshot: LiveRunSnapshot): Promise<void> {
    // Data first: alert delivery can wait on a slow SMTP relay or webhook for seconds, and the
    // database write must not sit behind it (a shutdown in that interval would lose the windows).
    this.schedulePersist(run);
    if (this.alertEngine && snapshot.features.length > 0) {
      try {
        await this.alertEngine.evaluateFeatureRows(snapshot.features.slice(0, 40));
      } catch {
        // Non-fatal alert dispatch failure
      }
    }
    this.scheduleSnapshotFile(snapshot);
  }

  /**
   * Writes the snapshot file (the last view of the console, restored after a restart) at most
   * every SNAPSHOT_FILE_MIN_INTERVAL_MS, always with the latest snapshot. It used to be
   * rewritten in full on every ingest batch: up to half a megabyte every two seconds per
   * gateway, tens of gigabytes a day of needless writes on the disk of a plant server.
   */
  private scheduleSnapshotFile(snapshot: LiveRunSnapshot): void {
    if (!this.stateFile) return;
    this.pendingSnapshotFile = snapshot;
    if (this.snapshotFileTimer) return;
    const wait = Math.max(0, SNAPSHOT_FILE_MIN_INTERVAL_MS - (Date.now() - this.lastSnapshotFileMs));
    this.snapshotFileTimer = setTimeout(() => {
      this.snapshotFileTimer = null;
      void this.writeSnapshotFile();
    }, wait);
    this.snapshotFileTimer.unref();
  }

  /** Writes the pending snapshot now. */
  private async writeSnapshotFile(): Promise<void> {
    if (this.snapshotFileTimer) {
      clearTimeout(this.snapshotFileTimer);
      this.snapshotFileTimer = null;
    }
    const snapshot = this.pendingSnapshotFile;
    if (!this.stateFile || !snapshot) return;
    this.pendingSnapshotFile = null;
    this.lastSnapshotFileMs = Date.now();
    this.snapshotFileWrite = this.snapshotFileWrite
      .then(() => atomicWriteJson(this.stateFile as string, snapshot, false))
      .catch(() => {
        // Non-fatal in ephemeral containers
      });
    await this.snapshotFileWrite;
  }

  private schedulePersist(run: InternalRun): void {
    run.lastPersistMs = Date.now();
    this.pendingPersistCount += 1;
    this.persistChain = this.persistChain
      .then(async () => {
        await this.persistRun(run);
        this.persistFailingSinceMs = null;
      })
      .catch((err: unknown) => {
        this.persistFailingSinceMs ??= Date.now();
        logger.warn('database', 'Unable to write feature windows to PostgreSQL', {
          runId: run.runId,
          error: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        this.pendingPersistCount = Math.max(0, this.pendingPersistCount - 1);
      });
  }

  /**
   * Writes every window changed since the last write (and every evicted window), not only the
   * rows shown in the snapshot. Ingest windows are merged into the row stored before a restart.
   */
  private async persistRun(run: InternalRun): Promise<void> {
    const db = this.dbStore;
    if (!db?.isPostgresActive()) {
      run.pendingEvicted = [];
      run.pendingQuarantine = [];
      run.pendingBatches = [];
      return;
    }

    const items: PersistItem[] = this.materializeWithBuckets(run)
      .filter(({ bucket, row }) => bucket.dirty || bucket.persistedLabel !== row.will_fail_next_window)
      .map(({ bucket, row }) => ({ bucket, row, evicted: false }));
    items.push(...run.pendingEvicted);
    run.pendingEvicted = [];
    for (const item of items) {
      item.bucket.dirty = false;
      item.bucket.persistedLabel = item.row.will_fail_next_window;
    }
    const quarantine = run.pendingQuarantine;
    run.pendingQuarantine = [];
    const batches = run.pendingBatches;
    run.pendingBatches = [];

    try {
      if (items.length > 0 || batches.length > 0) {
        if (run.kind === 'ingest') {
          const lookup = items.filter((i) => i.bucket.base === undefined);
          if (lookup.length > 0) {
            const stored = await db.fetchFeatureRows(lookup.map((i) => i.row));
            const byKey = new Map(stored.map((r) => [`${r.machine_id}|${r.window_start}|${r.window_minutes}`, r]));
            for (const i of lookup) {
              i.bucket.base = byKey.get(`${i.row.machine_id}|${i.row.window_start}|${i.row.window_minutes}`) ?? null;
            }
          }
        }
        const rows = items.map((i) => (i.bucket.base ? mergeFeatureRows(i.bucket.base, i.row) : i.row));
        await db.upsertFeatureRows(rows, { simulated: run.kind === 'simulation', batches });
      }
    } catch (err) {
      // Written again on the next attempt.
      for (const item of items) {
        if (item.evicted) {
          run.pendingEvicted.push(item);
        } else {
          item.bucket.dirty = true;
          item.bucket.persistedLabel = undefined;
        }
      }
      this.trimPendingEvicted(run);
      run.pendingQuarantine = [...quarantine, ...run.pendingQuarantine].slice(-MAX_PENDING_QUARANTINE);
      run.pendingBatches = [...batches, ...run.pendingBatches].slice(-MAX_PENDING_BATCHES);
      throw err;
    }

    if (quarantine.length > 0) {
      try {
        await db.insertQuarantineRecords(quarantine);
      } catch (err) {
        run.pendingQuarantine = [...quarantine, ...run.pendingQuarantine].slice(-MAX_PENDING_QUARANTINE);
        throw err;
      }
    }
    if (run.kind === 'ingest' && Date.now() - this.lastQuarantinePruneMs >= QUARANTINE_PRUNE_INTERVAL_MS) {
      this.lastQuarantinePruneMs = Date.now();
      await db.pruneQuarantine();
      await db.pruneIngestBatches();
    }
  }

  private trimPendingEvicted(run: InternalRun): void {
    const overflow = run.pendingEvicted.length - MAX_PENDING_PERSIST;
    if (overflow > 0) {
      run.pendingEvicted.splice(0, overflow);
      logger.warn('database', 'Evicted feature windows dropped before PostgreSQL could store them', {
        runId: run.runId,
        dropped: overflow,
      });
    }
  }

  private evictStaleRuns(maxRetained = 10): void {
    if (this.runs.size <= maxRetained) return;
    for (const [id, run] of this.runs.entries()) {
      if (this.runs.size <= maxRetained) break;
      if (run.kind === 'ingest') continue;
      if (id !== this.latestRunId && (run.status === 'completed' || run.status === 'stopped')) {
        if (run.timer) clearInterval(run.timer);
        run.emitter.removeAllListeners();
        this.runs.delete(id);
      }
    }
  }

  private createRun(kind: LiveRunKind, config: LiveRunConfig): InternalRun {
    const profiles =
      kind === 'simulation'
        ? createMachineProfiles(
            config.machineCount,
            config.machinesPerLine,
            config.machineProfileMode,
            config.customMachineTopology,
            config.selectedPlcTypes
          )
        : [];
    const targetSimSec = kind === 'simulation' ? config.durationMinutes * 60 : 0;
    return {
      runId: `${kind === 'simulation' ? 'sim' : 'ingest'}-${crypto.randomUUID().slice(0, 8)}`,
      kind,
      status: 'running',
      epochs: [makeEpoch(Number.NEGATIVE_INFINITY, config)],
      startedAtMs: Date.now(),
      lastTickMs: Date.now(),
      lastPersistMs: Date.now(),
      elapsedWallMs: 0,
      elapsedSimSec: 0,
      targetSimSec,
      targetTotalCalls: targetSimSec * config.eventsPerSec,
      totalCallsEmitted: 0,
      validEventsCount: 0,
      quarantinedCount: 0,
      outOfOrderCount: 0,
      expectedSampleSec: kind === 'simulation' ? Number((profiles.length / config.eventsPerSec).toFixed(3)) : 0,
      highWatermarkIso: null,
      baseSimMs: Math.floor(Date.now() / 1000) * 1000,
      rng: new SeededRng(config.seed),
      profiles,
      seenQuarantineIds: new BoundedRecentSet(MAX_DEDUP_KEYS),
      seenEventKeys: new BoundedRecentSet(MAX_DEDUP_KEYS),
      quarantineRecords: [],
      pendingQuarantine: [],
      pendingBatches: [],
      recentLogs: [],
      segments: [],
      currentSegLines: 0,
      currentSegBytes: 0,
      segSeq: 0,
      windowBuckets: new Map<string, WindowBucket>(),
      pendingEvicted: [],
      evictedFeatureRows: 0,
      evictedAnomalousWindows: 0,
      evictionWatermarks: new Map(),
      lateEventsDropped: 0,
      partitionSet: new Set<string>(),
      timer: null,
      emitter: new EventEmitter(),
    };
  }

  /** Starts a simulation run. The ingest run, and the real data it aggregates, are not affected. */
  startRun(rawConfig: Partial<LiveRunConfig>): LiveRunSnapshot {
    this.restoredSnapshot = null;
    if (this.latestRunId) {
      const prev = this.runs.get(this.latestRunId);
      if (prev && (prev.status === 'running' || prev.status === 'paused')) {
        this.stopRun(prev.runId);
      }
    }
    this.evictStaleRuns(10);

    const run = this.createRun('simulation', normalizeRunConfig(rawConfig));

    const simulationIds = [...this.runs.values()].filter((r) => r.kind === 'simulation').map((r) => r.runId);
    if (simulationIds.length >= 5) {
      const oldRun = this.runs.get(simulationIds[0]);
      if (oldRun?.timer) clearInterval(oldRun.timer);
      this.runs.delete(simulationIds[0]);
    }

    this.runs.set(run.runId, run);
    this.latestRunId = run.runId;
    run.timer = setInterval(() => this.onTick(run), TICK_MS);
    return this.buildSnapshot(run);
  }

  /**
   * The ingest run, created on first use. Later calls bring the job configuration up to date:
   * a change of an aggregation setting takes effect at the next window boundary (see
   * applyIngestDefaults), without a new run or a restart.
   */
  private ensureIngestRun(runDefaults?: Partial<LiveRunConfig>): InternalRun {
    const existing = this.ingestRunId ? this.runs.get(this.ingestRunId) : undefined;
    if (existing) {
      this.applyIngestDefaults(existing, runDefaults);
      return existing;
    }
    const run = this.createRun(
      'ingest',
      normalizeRunConfig({ durationMinutes: 60, eventsPerSec: 10, speedMultiplier: 1, ...runDefaults })
    );
    this.runs.set(run.runId, run);
    this.ingestRunId = run.runId;
    return run;
  }

  private applyIngestDefaults(run: InternalRun, runDefaults?: Partial<LiveRunConfig>): void {
    if (!runDefaults) return;
    const defined = Object.fromEntries(
      Object.entries(runDefaults).filter(([, v]) => v !== undefined)
    ) as Partial<LiveRunConfig>;
    const latest = run.epochs[run.epochs.length - 1];
    const candidate = normalizeRunConfig({ ...latest.config, ...defined });
    const refMs = Math.max(Date.now(), run.highWatermarkIso ? Date.parse(run.highWatermarkIso) : 0);

    if (sameAggregation(candidate, latest.config)) {
      // Storage-only settings: shown at once, no effect on windows.
      latest.config = candidate;
      return;
    }
    if (latest.fromMs > refMs && run.epochs.length > 1) {
      // A change not yet in effect is replaced by the newer one.
      const previous = run.epochs[run.epochs.length - 2];
      run.epochs.pop();
      if (sameAggregation(candidate, previous.config)) return;
      run.epochs.push(makeEpoch(nextCommonBoundaryMs(refMs, previous.config.windowMinutes, candidate.windowMinutes), candidate));
    } else {
      run.epochs.push(makeEpoch(nextCommonBoundaryMs(refMs, latest.config.windowMinutes, candidate.windowMinutes), candidate));
    }
    if (run.epochs.length > MAX_CONFIG_EPOCHS) run.epochs.splice(0, run.epochs.length - MAX_CONFIG_EPOCHS);
    run.epochs[0].fromMs = Number.NEGATIVE_INFINITY;
    logger.info('ingestion', 'Job configuration change scheduled for the ingest stream', {
      runId: run.runId,
      effectiveFrom: new Date(run.epochs[run.epochs.length - 1].fromMs).toISOString(),
    });
  }

  private epochFor(run: InternalRun, tsMs: number): ConfigEpoch {
    for (let i = run.epochs.length - 1; i > 0; i -= 1) {
      if (run.epochs[i].fromMs <= tsMs) return run.epochs[i];
    }
    return run.epochs[0];
  }

  /** Configuration in effect for the newest readings (and the clock). */
  private activeEpoch(run: InternalRun): ConfigEpoch {
    const refMs = Math.max(Date.now(), run.highWatermarkIso ? Date.parse(run.highWatermarkIso) : 0);
    return this.epochFor(run, refMs);
  }

  /**
   * Aggregates externally received events into the ingest run. Simulation runs never receive
   * external events, and starting one does not affect this run.
   */
  ingestExternalBatch(
    rawEvents: unknown[],
    runDefaults?: Partial<LiveRunConfig>,
    /**
     * Id of the edge gateway that sent the batch (X-PLCLake-Gateway-Id) and id it gave to the
     * batch (X-PLCLake-Batch-Id), when it sent them.
     */
    source: { gatewayId?: string; batchId?: string } = {}
  ): {
    runId: string;
    accepted: number;
    deduplicated: number;
    quarantined: number;
    lateDropped: number;
    /** Accepted events per machine (quarantined and duplicate events excluded). */
    acceptedByMachine: Map<string, number>;
    /** Events quarantined as duplicate_gateway (part of quarantined). */
    duplicateGateway: number;
    /** Machines whose readings were refused because another gateway is delivering them. */
    duplicateGatewayMachines: Set<string>;
  } {
    const run = this.ensureIngestRun(runDefaults);
    const nowMs = Date.now();
    const maxEventAgeMs = resolveMaxEventAgeMs();

    let accepted = 0;
    const acceptedByMachine = new Map<string, number>();
    const duplicateGatewayMachines = new Set<string>();
    let duplicateGateway = 0;
    let deduplicated = 0;
    let quarantined = 0;
    const lateDroppedBefore = run.lateEventsDropped;
    const quarantine = (reason: string, rawLine: string) => {
      this.recordQuarantine(run, 'http_ingest', reason, rawLine, new Date().toISOString());
      quarantined += 1;
      run.totalCallsEmitted += 1;
    };

    for (const rawItem of rawEvents) {
      const { parsed, rawLine } = parseRawItem(rawItem);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        quarantine('invalid_json_object', rawLine);
        continue;
      }

      const obj = parsed as Record<string, unknown>;
      const machineId = typeof obj.machine_id === 'string' ? obj.machine_id.trim() : '';
      const tsMs = Date.parse(typeof obj.timestamp === 'string' ? obj.timestamp : '');
      const metricsObj =
        obj.metrics && typeof obj.metrics === 'object' && !Array.isArray(obj.metrics)
          ? (obj.metrics as Record<string, unknown>)
          : null;
      // An absent (or null) state is unknown; a state that is not one of the known values is invalid.
      let state: MachineState | null = null;
      let stateValid = obj.state === undefined || obj.state === null;
      if (typeof obj.state === 'string') {
        const upper = obj.state.trim().toUpperCase() as MachineState;
        stateValid = VALID_STATES.has(upper);
        state = stateValid ? upper : null;
      }
      if (!machineId || Number.isNaN(tsMs) || !stateValid) {
        quarantine('missing_or_invalid_envelope', rawLine);
        continue;
      }

      // Without an offset Date.parse reads the time in the time zone of the server process: UTC
      // in the container, local time elsewhere. The reading would land one or two hours off with
      // no error, so it is quarantined instead of guessed.
      if (!hasUtcOffset(obj.timestamp as string)) {
        quarantine('timestamp_without_offset', rawLine);
        continue;
      }

      const limitViolation = findEnvelopeLimitViolation(obj, metricsObj, tsMs, nowMs, maxEventAgeMs);
      if (limitViolation) {
        quarantine(limitViolation, rawLine);
        continue;
      }

      let sampleIntervalMs: number | null = null;
      if (obj.sample_interval_ms !== undefined && obj.sample_interval_ms !== null) {
        const v = Number(obj.sample_interval_ms);
        if (!Number.isFinite(v) || v < SAMPLE_INTERVAL_MS_RANGE.min || v > SAMPLE_INTERVAL_MS_RANGE.max) {
          quarantine('invalid_sample_interval', rawLine);
          continue;
        }
        sampleIntervalMs = Math.round(v);
      }

      const machineType = typeof obj.machine_type === 'string' ? obj.machine_type : 'plc-controller';
      const spec = resolveMachineSpec(machineType);
      const values = metricsObj ?? obj;
      const channels = validateEventChannels(machineType, values);
      if (!channels.ok) {
        quarantine(channels.reason, rawLine);
        continue;
      }
      // A second gateway reading the same machine at the same time: its copy stays out of the
      // windows (it would double the samples) and is kept in quarantine, visible.
      if (source.gatewayId && !this.gatewayOwnership.claim(machineId, source.gatewayId, tsMs, sampleIntervalMs, nowMs)) {
        quarantine('duplicate_gateway', rawLine);
        duplicateGateway += 1;
        duplicateGatewayMachines.add(machineId);
        continue;
      }
      const primaryVal = channels.primary;
      const temp = channels.temp;
      // Optional channels stay null when the event does not carry them: no default is invented.
      const secondaryVal = readOptionalChannel(values, spec.secondaryKey);
      const vibVal = readOptionalChannel(values, 'vibration_mm_s');
      const cycleVal = readOptionalChannel(values, 'cycle_ms');

      const normalizedIso = new Date(tsMs).toISOString();
      const eventId =
        typeof obj.event_id === 'string' && obj.event_id
          ? obj.event_id
          : `evt-${payloadHash('http', rawLine).slice(0, 12)}`;
      const dedupKey =
        this.epochFor(run, tsMs).config.dedupStrategy === 'event_id_plus_timestamp'
          ? `${eventId}::${normalizedIso}`
          : eventId;

      if (run.seenEventKeys.has(dedupKey)) {
        deduplicated += 1;
        continue;
      }
      run.seenEventKeys.add(dedupKey);

      const level: LogLevel = state === 'FAULT' ? 'ERROR' : state === 'DEGRADED' ? 'WARN' : 'INFO';
      const mergedMetrics: Record<string, number> = {
        ...(temp !== null ? { temp_c: round(temp, 2) } : {}),
        [spec.primaryKey]: round(primaryVal, 3),
        ...(secondaryVal !== null ? { [spec.secondaryKey]: round(secondaryVal, 3) } : {}),
      };
      if (metricsObj) {
        for (const [k, v] of Object.entries(metricsObj)) {
          if (k === 'temp_c' || k === spec.primaryKey || k === spec.secondaryKey) continue;
          // Vibration and cycle time are kept only when valid for the channel (see readOptionalChannel).
          if ((k === 'vibration_mm_s' || k === 'cycle_ms') && readOptionalChannel(metricsObj, k) === null) continue;
          if (Number.isFinite(Number(v))) {
            mergedMetrics[k] = round(Number(v), 4);
          }
        }
      }

      const event: RawMachineEvent = {
        event_id: eventId,
        timestamp: normalizedIso,
        site_id: typeof obj.site_id === 'string' && obj.site_id.trim() ? obj.site_id.trim() : resolveSiteId(),
        machine_id: machineId,
        line_id: typeof obj.line_id === 'string' && obj.line_id ? obj.line_id : 'line-01',
        machine_type: machineType,
        domain: spec.domain,
        state,
        error_code: typeof obj.error_code === 'string' && obj.error_code ? obj.error_code : null,
        temp_c: temp !== null ? round(temp, 2) : null,
        vibration_mm_s: vibVal !== null ? round(vibVal, 3) : null,
        cycle_ms: cycleVal !== null ? Math.round(cycleVal) : null,
        primary_metric_name: spec.primaryKey,
        primary_metric_value: round(primaryVal, 3),
        primary_metric_unit: spec.primaryUnit,
        secondary_metric_name: spec.secondaryKey,
        secondary_metric_value: secondaryVal !== null ? round(secondaryVal, 3) : null,
        secondary_metric_unit: spec.secondaryUnit,
        metrics: mergedMetrics,
        payload_valid: true,
        level,
        sample_interval_ms: sampleIntervalMs,
      };

      const envelopeLine = JSON.stringify({
        event_id: event.event_id,
        timestamp: event.timestamp,
        site_id: event.site_id,
        machine_id: event.machine_id,
        line_id: event.line_id,
        machine_type: event.machine_type,
        domain: event.domain,
        state: event.state,
        level: event.level,
        error_code: event.error_code,
        metrics: event.metrics,
      });

      run.validEventsCount += 1;
      run.totalCallsEmitted += 1;
      run.currentSegLines += 1;
      run.currentSegBytes += Buffer.byteLength(envelopeLine, 'utf8') + 1;
      if (!run.highWatermarkIso || event.timestamp > run.highWatermarkIso) {
        run.highWatermarkIso = event.timestamp;
      } else if (event.timestamp < run.highWatermarkIso) {
        run.outOfOrderCount += 1;
      }
      this.accumulateIntoWindow(run, event);
      this.pushRecentLog(run, {
        seq: run.totalCallsEmitted,
        timestamp: event.timestamp,
        machine_id: event.machine_id,
        line_id: event.line_id,
        machine_type: event.machine_type,
        domain: event.domain,
        state: event.state ?? 'UNKNOWN',
        level: event.level,
        temp_c: event.temp_c,
        vibration_mm_s: event.vibration_mm_s,
        cycle_ms: event.cycle_ms,
        primary_metric_name: event.primary_metric_name,
        primary_metric_value: event.primary_metric_value,
        primary_metric_unit: event.primary_metric_unit,
        quarantined: false,
        error_reason: null,
        raw: envelopeLine,
      });
      this.maybeRotateSegment(run, event.timestamp);
      accepted += 1;
      acceptedByMachine.set(event.machine_id, (acceptedByMachine.get(event.machine_id) ?? 0) + 1);
    }

    // Stored with the rows of this batch, so that a resend after a restart is recognised.
    if (source.batchId && !run.pendingBatches.some((b) => b.batchId === source.batchId)) {
      run.pendingBatches.push({
        batchId: source.batchId,
        gatewayId: source.gatewayId ?? null,
        eventCount: rawEvents.length,
      });
    }

    const snap = this.buildSnapshot(run);
    run.emitter.emit('update', snap);
    void this.persistSnapshot(run, snap);
    return {
      runId: run.runId,
      accepted,
      deduplicated,
      quarantined,
      // Accepted events whose aggregation window had already been evicted from memory: they are
      // counted but do not reach a feature row, so the client is told instead of a silent 202.
      lateDropped: run.lateEventsDropped - lateDroppedBefore,
      acceptedByMachine,
      duplicateGateway,
      duplicateGatewayMachines,
    };
  }

  /**
   * Granular 1/5/15-minute feature windows from memory (ingest run plus optional simulation run),
   * matching the semantics of DatabaseStore.queryFeatureWindows when running without PostgreSQL.
   */
  getFeatureWindows(filters?: LiveFeatureWindowFilters): MlFeatureRow[] {
    const defaultSite = resolveSiteId();
    const features: MlFeatureRow[] = [];
    const ingestRun = this.ingestRunId ? this.runs.get(this.ingestRunId) : undefined;
    if (ingestRun) {
      features.push(...this.materializeFeatures(ingestRun));
    } else if (this.restoredSnapshot?.runKind === 'ingest') {
      features.push(...this.restoredSnapshot.features);
    }
    if (filters?.includeSimulated) {
      const simRun = this.latestRunId ? this.runs.get(this.latestRunId) : undefined;
      if (simRun) {
        features.push(...this.materializeFeatures(simRun));
      } else if (this.restoredSnapshot && this.restoredSnapshot.runKind !== 'ingest') {
        features.push(...this.restoredSnapshot.features.map((f) => ({ ...f, is_simulated: true })));
      }
    }
    return features
      .map((row) => ({ ...row, site_id: row.site_id || defaultSite }))
      .filter((row) => {
        if (filters?.siteId && row.site_id !== filters.siteId) return false;
        if (filters?.machineType && row.machine_type.toLowerCase() !== filters.machineType.trim().toLowerCase()) {
          return false;
        }
        if (filters?.domain && row.domain !== filters.domain) return false;
        if (filters?.lineId && row.line_id !== filters.lineId) return false;
        if (filters?.machineId && row.machine_id !== filters.machineId) return false;
        if (filters?.windowMinutes && row.window_minutes !== filters.windowMinutes) return false;
        if (filters?.anomalousOnly && row.is_anomalous_window !== 1) return false;
        if (filters?.fromDate && row.dt < filters.fromDate) return false;
        if (filters?.toDate && row.dt > filters.toDate) return false;
        return true;
      })
      .sort(
        (a, b) =>
          b.window_start.localeCompare(a.window_start) ||
          a.machine_id.localeCompare(b.machine_id) ||
          a.window_minutes - b.window_minutes
      );
  }

  /**
   * Daily KPIs computed in memory, with the same rules as the view vw_ba_controllo_gestione_daily:
   * the ingest run (real data), plus the latest simulation run when includeSimulated is set.
   */
  getBusinessAnalyticsKpis(filters?: BusinessAnalyticsKpiFilters): BusinessAnalyticsKpiRow[] {
    const defaultSite = resolveSiteId();
    // Days cut at plant midnight, as in the view (the dt of a window is its UTC day).
    const timeZone = resolvePlantTimeZone();
    const filteredFeatures = this.getFeatureWindows({
      siteId: filters?.siteId,
      machineType: filters?.machineType,
      domain: filters?.domain,
      lineId: filters?.lineId,
      machineId: filters?.machineId,
      includeSimulated: filters?.includeSimulated,
    });
    if (filteredFeatures.length === 0) return [];

    const grouped = new Map<
      string,
      {
        dt: string;
        site_id: string;
        domain: MachineDomain;
        line_id: string;
        machine_id: string;
        machine_type: string;
        simulated: boolean;
        windows: number;
        windowMinutesSum: number;
        samples: number;
        knownSamples: number;
        knownMonitoredSec: number;
        faultSec: number;
        anomalousWindows: number;
        primaryName: string;
        primaryUnit: string;
        primaryWeightedSum: number;
        energyKwh: number;
        gasNm3: number;
      }
    >();

    for (const row of filteredFeatures) {
      const simulated = row.is_simulated === true;
      const siteId = row.site_id || defaultSite;
      const day = plantDay(row.window_start, timeZone);
      const key = `${day}::${siteId}::${row.machine_id}::${row.line_id}::${row.domain}::${row.machine_type}::${simulated}`;
      let acc = grouped.get(key);
      if (!acc) {
        acc = {
          dt: day,
          site_id: siteId,
          domain: row.domain,
          line_id: row.line_id,
          machine_id: row.machine_id,
          machine_type: row.machine_type,
          simulated,
          windows: 0,
          windowMinutesSum: 0,
          samples: 0,
          knownSamples: 0,
          knownMonitoredSec: 0,
          faultSec: 0,
          anomalousWindows: 0,
          primaryName: row.primary_metric_name,
          primaryUnit: row.primary_metric_unit,
          primaryWeightedSum: 0,
          energyKwh: 0,
          gasNm3: 0,
        };
        grouped.set(key, acc);
      }
      const winHours = row.window_minutes / 60;
      const known = row.state_known_count ?? row.sample_count;
      const spec = resolveMachineSpec(row.machine_type);
      acc.windows += 1;
      acc.windowMinutesSum += row.window_minutes;
      acc.samples += row.sample_count;
      acc.knownSamples += known;
      acc.knownMonitoredSec += row.sample_count > 0 ? (row.window_minutes * 60 * known) / row.sample_count : 0;
      acc.faultSec += row.time_in_fault_sec;
      acc.anomalousWindows += row.is_anomalous_window;
      acc.primaryWeightedSum += row.primary_metric_mean;
      if (spec.baFormula === 'energy_kwh_integration' || row.domain === 'power-generation') {
        acc.energyKwh += row.primary_metric_mean * winHours;
      } else if (
        spec.baFormula === 'gas_nm3_integration' ||
        (row.domain === 'gas-metering' && row.primary_metric_name === 'flow_nm3_h')
      ) {
        acc.gasNm3 += row.primary_metric_mean * winHours;
      }
    }

    return Array.from(grouped.values())
      .map((item) => {
        const monitoredHours = item.windowMinutesSum / 60;
        const availability =
          item.knownSamples > 0 && item.knownMonitoredSec > 0
            ? round(Math.max(0, Math.min(100, (1 - item.faultSec / item.knownMonitoredSec) * 100)), 2)
            : null;
        return {
          dt: item.dt,
          site_id: item.site_id,
          time_zone: timeZone,
          domain: item.domain,
          line_id: item.line_id,
          machine_id: item.machine_id,
          machine_type: item.machine_type,
          observed_windows: item.windows,
          total_samples: item.samples,
          monitored_hours: round(monitoredHours, 2),
          downtime_fault_hours: round(item.faultSec / 3600, 4),
          availability_oee_pct: availability,
          state_known_samples: item.knownSamples,
          anomalous_windows: item.anomalousWindows,
          primary_metric_name: item.primaryName,
          primary_metric_unit: item.primaryUnit,
          primary_metric_avg: round(item.primaryWeightedSum / Math.max(1, item.windows), 3),
          estimated_energy_kwh: round(item.energyKwh, 2),
          estimated_gas_volume_nm3: round(item.gasNm3, 2),
          ...(item.simulated ? { is_simulated: true } : {}),
        };
      })
      .sort(
        (a, b) =>
          b.dt.localeCompare(a.dt) ||
          a.machine_id.localeCompare(b.machine_id) ||
          a.line_id.localeCompare(b.line_id) ||
          a.domain.localeCompare(b.domain) ||
          a.machine_type.localeCompare(b.machine_type) ||
          Number(a.is_simulated === true) - Number(b.is_simulated === true)
      );
  }

  private recordQuarantine(
    run: InternalRun,
    source: QuarantineRecord['source'],
    reason: string,
    payload: string,
    tsIso: string
  ): void {
    const qid = payloadHash(reason, payload);
    if (run.seenQuarantineIds.has(qid)) return;
    run.seenQuarantineIds.add(qid);
    run.quarantinedCount += 1;

    if (this.activeEpoch(run).config.malformedPolicy !== 'drop_and_count') {
      const record: QuarantineRecord = {
        quarantine_id: qid,
        quarantined_at: tsIso,
        source,
        error_reason: reason,
        raw_payload:
          payload.length > QUARANTINE_PAYLOAD_MAX_CHARS
            ? `${payload.slice(0, QUARANTINE_PAYLOAD_MAX_CHARS)}... [truncated, ${payload.length} chars]`
            : payload,
      };
      run.quarantineRecords.unshift(record);
      if (run.quarantineRecords.length > QUARANTINE_MEMORY_MAX_RECORDS) {
        run.quarantineRecords.length = QUARANTINE_MEMORY_MAX_RECORDS;
      }
      // Only events received from outside are stored; generated malformed records are not.
      if (run.kind === 'ingest' && this.dbStore?.isPostgresActive()) {
        run.pendingQuarantine.push({ ...record, run_id: run.runId });
        if (run.pendingQuarantine.length > MAX_PENDING_QUARANTINE) {
          run.pendingQuarantine.splice(0, run.pendingQuarantine.length - MAX_PENDING_QUARANTINE);
        }
      }
    }
  }

  private maybeRotateSegment(run: InternalRun, nominalIso: string): void {
    if (run.currentSegLines >= this.activeEpoch(run).config.rotateMaxLines) {
      run.segSeq += 1;
      const stamp = `${nominalIso.replace(/[-:]/g, '').slice(0, 15)  }Z`;
      const name = `telemetry.${stamp}.${String(run.segSeq).padStart(4, '0')}.jsonl`;
      run.segments.unshift({
        name,
        lines: run.currentSegLines,
        sizeBytes: run.currentSegBytes,
        rotatedAt: nominalIso,
        s3Key: `raw/dt=${nominalIso.slice(0, 10)}/segments/${name}`,
      });
      if (run.segments.length > 100) run.segments.length = 100;
      run.currentSegLines = 0;
      run.currentSegBytes = 0;
    }
  }

  private onTick(run: InternalRun): void {
    if (run.status !== 'running' || run.kind !== 'simulation') return;
    const nowMs = Date.now();
    const wallDeltaMs = Math.max(50, Math.min(1000, nowMs - run.lastTickMs));
    run.lastTickMs = nowMs;
    run.elapsedWallMs += wallDeltaMs;

    const simDeltaSec = (wallDeltaMs / 1000) * run.epochs[0].config.speedMultiplier;
    this.advanceRun(run, simDeltaSec);
    run.emitter.emit('update', this.buildSnapshot(run));
    if (run.status === 'running' && nowMs - run.lastPersistMs >= SIMULATION_PERSIST_INTERVAL_MS) {
      this.schedulePersist(run);
    }
  }

  private advanceRun(run: InternalRun, simDeltaSec: number): void {
    const config = run.epochs[0].config;
    const nextElapsedSim = Math.min(run.targetSimSec, run.elapsedSimSec + simDeltaSec);
    const targetCountNow = Math.min(
      run.targetTotalCalls,
      Math.floor(nextElapsedSim * config.eventsPerSec)
    );
    const toEmit = Math.min(MAX_EVENTS_PER_TICK, Math.max(0, targetCountNow - run.totalCallsEmitted));
    run.elapsedSimSec = nextElapsedSim;

    const malformedProb = config.malformedRatePct / 100;
    const simQuarantineCutoff = malformedProb * 0.55;

    for (let k = 0; k < toEmit; k++) {
      const idx = run.totalCallsEmitted;
      const profile = run.profiles[idx % run.profiles.length];
      const nominalMs = run.baseSimMs + Math.round((idx / config.eventsPerSec) * 1000);
      const nominalIso = new Date(nominalMs).toISOString();
      const roll = run.rng.next();

      if (roll < simQuarantineCutoff || roll < malformedProb) {
        const source = roll < simQuarantineCutoff ? 'simulator' : 'dataset_builder';
        const { reason, payload } = generateMalformedRecord(profile.machineId, run.rng, nominalIso);
        this.recordQuarantine(run, source, reason, payload, nominalIso);
        if (source === 'dataset_builder') {
          run.currentSegLines += 1;
          run.currentSegBytes += Buffer.byteLength(payload, 'utf8') + 1;
        }
        this.pushRecentLog(run, {
          seq: idx + 1,
          timestamp: nominalIso,
          machine_id: profile.machineId,
          line_id: profile.lineId,
          machine_type: profile.machineType,
          domain: profile.domain,
          state: 'CORRUPT',
          level: 'QUARANTINE',
          temp_c: null,
          vibration_mm_s: null,
          cycle_ms: null,
          primary_metric_name: profile.spec.primaryKey,
          primary_metric_value: null,
          primary_metric_unit: profile.spec.primaryUnit,
          quarantined: true,
          error_reason: reason,
          raw: payload,
        });
        if (config.malformedPolicy === 'halt_on_error') {
          run.totalCallsEmitted += 1;
          run.status = 'stopped';
          if (run.timer) {
            clearInterval(run.timer);
            run.timer = null;
          }
          break;
        }
      } else {
        const { event, isOutOfOrder } = generateValidEvent(
          profile,
          run.rng,
          nominalMs,
          idx,
          config.seed,
          {
            faultProbabilityPct: config.faultProbabilityPct,
            outOfOrderRatePct: config.outOfOrderRatePct,
            minTimestampMs: run.baseSimMs,
          }
        );
        if (isOutOfOrder) run.outOfOrderCount += 1;
        const line = JSON.stringify({
          event_id: event.event_id,
          timestamp: event.timestamp,
          machine_id: event.machine_id,
          line_id: event.line_id,
          machine_type: event.machine_type,
          domain: event.domain,
          state: event.state,
          level: event.level,
          error_code: event.error_code,
          metrics: event.metrics,
        });
        run.currentSegLines += 1;
        run.currentSegBytes += Buffer.byteLength(line, 'utf8') + 1;

        const dedupKey =
          config.dedupStrategy === 'event_id_plus_timestamp'
            ? `${event.event_id}::${event.timestamp}`
            : event.event_id;

        if (!run.seenEventKeys.has(dedupKey) && event.state !== null && VALID_STATES.has(event.state)) {
          run.seenEventKeys.add(dedupKey);
          run.validEventsCount += 1;
          if (!run.highWatermarkIso || event.timestamp > run.highWatermarkIso) {
            run.highWatermarkIso = event.timestamp;
          }
          this.accumulateIntoWindow(run, event);
        }

        this.pushRecentLog(run, {
          seq: idx + 1,
          timestamp: event.timestamp,
          machine_id: event.machine_id,
          line_id: event.line_id,
          machine_type: event.machine_type,
          domain: event.domain,
          state: event.state ?? 'UNKNOWN',
          level: event.level,
          temp_c: event.temp_c,
          vibration_mm_s: event.vibration_mm_s,
          cycle_ms: event.cycle_ms,
          primary_metric_name: event.primary_metric_name,
          primary_metric_value: event.primary_metric_value,
          primary_metric_unit: event.primary_metric_unit,
          quarantined: false,
          error_reason: null,
          raw: line,
        });
      }

      this.maybeRotateSegment(run, nominalIso);
      run.totalCallsEmitted += 1;
    }

    if (
      run.status === 'running' &&
      run.elapsedSimSec >= run.targetSimSec &&
      run.totalCallsEmitted >= run.targetTotalCalls
    ) {
      run.status = 'completed';
      if (run.timer) {
        clearInterval(run.timer);
        run.timer = null;
      }
      void this.persistSnapshot(run, this.buildSnapshot(run));
    }
  }

  private pushRecentLog(run: InternalRun, entry: LiveLogFeedEntry): void {
    run.recentLogs.unshift(entry);
    if (run.recentLogs.length > MAX_RECENT_LOGS) {
      run.recentLogs.length = MAX_RECENT_LOGS;
    }
  }

  private accumulateIntoWindow(run: InternalRun, evt: RawMachineEvent): void {
    const tsMs = Date.parse(evt.timestamp);
    const epoch = this.epochFor(run, tsMs);
    const windowMinutes = epoch.config.windowMinutes;
    const winStart = floorToWindowIso(tsMs, windowMinutes);
    const dt = winStart.slice(0, 10);
    const key = `${evt.machine_id}::${winStart}::${windowMinutes}`;
    let bucket = run.windowBuckets.get(key);
    const machineWatermark = run.evictionWatermarks.get(evt.machine_id);
    if (!bucket && machineWatermark !== undefined && winStart <= machineWatermark) {
      // The window was already folded into the cumulative counters: aggregating it again
      // would count it twice. Record the drop instead of hiding it.
      run.lateEventsDropped += 1;
      return;
    }
    if (!bucket) {
      bucket = {
        key,
        machineId: evt.machine_id,
        siteId: evt.site_id || resolveSiteId(),
        windowStart: winStart,
        windowMinutes,
        dt,
        lineId: evt.line_id,
        machineType: evt.machine_type,
        domain: evt.domain,
        epoch,
        primaryMetricName: evt.primary_metric_name,
        primaryMetricUnit: evt.primary_metric_unit,
        secondaryMetricName: evt.secondary_metric_name,
        secondaryMetricUnit: evt.secondary_metric_unit,
        sampleCount: 0,
        stateKnownCount: 0,
        faultCount: 0,
        degradedCount: 0,
        errorCount: 0,
        primarySum: 0,
        primaryMax: -Infinity,
        primaryValues: [],
        secondaryCount: 0,
        secondarySum: 0,
        tempCount: 0,
        tempSum: 0,
        tempMax: -Infinity,
        vibCount: 0,
        vibSum: 0,
        vibMax: -Infinity,
        vibValues: [],
        cycleCount: 0,
        cycleSum: 0,
        cycleSqSum: 0,
        customSums: {},
        customCounts: {},
        timeline: [],
        declaredIntervalMs: null,
        dirty: true,
        persistedLabel: undefined,
        base: run.kind === 'simulation' ? null : undefined,
      };
      run.windowBuckets.set(key, bucket);
      if (run.windowBuckets.size > MAX_WINDOW_BUCKETS) {
        this.evictOldestWindowBuckets(run);
      }
      const layout = epoch.config.partitionLayout ?? 'domain/dt';
      const hourPart = winStart.slice(11, 13);
      const partPath =
        layout === 'domain/dt'
          ? `domain=${evt.domain}/dt=${dt}/part-compacted.parquet`
          : layout === 'dt/line_id/machine_id'
          ? `dt=${dt}/line_id=${evt.line_id}/machine_id=${evt.machine_id}/part-00000.parquet`
          : layout === 'dt/hour/machine_id'
          ? `dt=${dt}/hour=${hourPart}/machine_id=${evt.machine_id}/part-00000.parquet`
          : `dt=${dt}/machine_id=${evt.machine_id}/part-00000.parquet`;
      if (!run.partitionSet.has(partPath)) {
        run.partitionSet.add(partPath);
        if (run.partitionSet.size > MAX_TRACKED_PARTITIONS) {
          // Sets iterate in insertion order: drop the oldest path.
          const oldest = run.partitionSet.values().next().value;
          if (oldest !== undefined) run.partitionSet.delete(oldest);
        }
      }
    }

    const isIgnoredError =
      evt.error_code !== null && bucket.epoch.ignoredErrorSet.has(evt.error_code.toUpperCase());

    bucket.dirty = true;
    bucket.materialized = undefined;
    bucket.sampleCount += 1;
    // Unknown state: aggregated, but never counted as running, faulted or degraded.
    if (evt.state !== null) {
      bucket.stateKnownCount += 1;
      if (evt.state === 'FAULT' && !isIgnoredError) bucket.faultCount += 1;
      if (evt.state === 'DEGRADED') bucket.degradedCount += 1;
    }
    if (evt.error_code !== null && !isIgnoredError) bucket.errorCount += 1;
    if (evt.sample_interval_ms) bucket.declaredIntervalMs = evt.sample_interval_ms;

    bucket.primarySum += evt.primary_metric_value;
    if (evt.primary_metric_value > bucket.primaryMax) bucket.primaryMax = evt.primary_metric_value;
    reservoirAdd(bucket.primaryValues, evt.primary_metric_value, bucket.sampleCount);
    if (evt.secondary_metric_value !== null) {
      bucket.secondaryCount += 1;
      bucket.secondarySum += evt.secondary_metric_value;
    }

    if (evt.temp_c !== null) {
      bucket.tempCount += 1;
      bucket.tempSum += evt.temp_c;
      if (evt.temp_c > bucket.tempMax) bucket.tempMax = evt.temp_c;
    }
    // Optional channels: aggregated only over the readings that carry them.
    if (evt.vibration_mm_s !== null) {
      bucket.vibCount += 1;
      bucket.vibSum += evt.vibration_mm_s;
      if (evt.vibration_mm_s > bucket.vibMax) bucket.vibMax = evt.vibration_mm_s;
      reservoirAdd(bucket.vibValues, evt.vibration_mm_s, bucket.vibCount);
    }
    if (evt.cycle_ms !== null) {
      bucket.cycleCount += 1;
      bucket.cycleSum += evt.cycle_ms;
      bucket.cycleSqSum += evt.cycle_ms * evt.cycle_ms;
    }
    for (const [mKey, mVal] of Object.entries(evt.metrics)) {
      if (
        mKey !== 'temp_c' &&
        mKey !== evt.primary_metric_name &&
        mKey !== evt.secondary_metric_name &&
        Number.isFinite(mVal)
      ) {
        bucket.customSums[mKey] = (bucket.customSums[mKey] ?? 0) + mVal;
        bucket.customCounts[mKey] = (bucket.customCounts[mKey] ?? 0) + 1;
      }
    }
    if (bucket.timeline.length < MAX_WINDOW_TIMELINE_POINTS) {
      bucket.timeline.push({ tsMs, state: evt.state });
    }
  }

  /**
   * Interval between two readings expected in a window, in seconds. Simulation runs know it.
   * For ingested data it is the sample_interval_ms declared by the sender (the poll interval of
   * the connection) or, without it, the median interval between the readings of the window;
   * null when it cannot be determined (fewer than two distinct reading times).
   */
  private bucketIntervalSec(run: InternalRun, bucket: WindowBucket, ordered: Array<{ tsMs: number }>): number | null {
    if (run.kind === 'simulation') return run.expectedSampleSec > 0 ? run.expectedSampleSec : null;
    if (bucket.declaredIntervalMs) return bucket.declaredIntervalMs / 1000;
    const deltas: number[] = [];
    for (let i = 1; i < ordered.length; i++) {
      const d = ordered[i].tsMs - ordered[i - 1].tsMs;
      if (d > 0) deltas.push(d);
    }
    if (deltas.length === 0) return null;
    deltas.sort((a, b) => a - b);
    const mid = Math.floor(deltas.length / 2);
    const median = deltas.length % 2 === 1 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2;
    return median / 1000;
  }

  /** Computes the feature row of a single aggregation window. */
  private materializeBucket(run: InternalRun, bucket: WindowBucket): MlFeatureRow {
    const config = bucket.epoch.config;
    const windowSec = bucket.windowMinutes * 60;
    const ordered = [...bucket.timeline].sort((a, b) => a.tsMs - b.tsMs);
    const intervalSec = this.bucketIntervalSec(run, bucket, ordered);
    const n = bucket.sampleCount;
    const expectedSamples =
      intervalSec !== null
        ? Math.max(1, Math.floor(windowSec / Math.max(run.kind === 'simulation' ? 0.25 : 0.001, intervalSec)))
        : n;
    const vibCutoff = config.vibrationP95Threshold ?? 3.5;
    const spec = resolveMachineSpec(bucket.machineType);

    const primaryMean = round(bucket.primarySum / n, 3);
    const sortedPrimary = [...bucket.primaryValues].sort((a, b) => a - b);
    const p95PIdx = Math.min(sortedPrimary.length - 1, Math.floor(0.95 * (sortedPrimary.length - 1)));
    const primaryP95 = round(sortedPrimary[p95PIdx] ?? 0, 3);
    const primaryMax = round(bucket.primaryMax, 3);
    const secondaryMean = bucket.secondaryCount > 0 ? round(bucket.secondarySum / bucket.secondaryCount, 3) : null;

    const tempMean = bucket.tempCount > 0 ? round(bucket.tempSum / bucket.tempCount, 3) : null;
    const tempMax = bucket.tempCount > 0 ? round(bucket.tempMax, 3) : null;
    const vibN = bucket.vibCount;
    const vibMean = vibN > 0 ? round(bucket.vibSum / vibN, 3) : null;
    const sortedVibs = [...bucket.vibValues].sort((a, b) => a - b);
    const p95Idx = Math.min(sortedVibs.length - 1, Math.floor(0.95 * (sortedVibs.length - 1)));
    const vibP95 = vibN > 0 ? round(sortedVibs[p95Idx] ?? 0, 3) : null;
    const vibMax = vibN > 0 ? round(bucket.vibMax, 3) : null;

    const cycleN = bucket.cycleCount;
    const cycleMeanRaw = cycleN > 0 ? bucket.cycleSum / cycleN : null;
    const cycleMean = cycleMeanRaw !== null ? round(cycleMeanRaw, 2) : null;
    const cycleStd =
      cycleMeanRaw !== null
        ? round(Math.sqrt(cycleN > 1 ? Math.max(0, bucket.cycleSqSum / cycleN - cycleMeanRaw * cycleMeanRaw) : 0), 2)
        : null;

    // Transitions between readings with a known state only.
    let transitions = 0;
    let previousKnown: MachineState | null = null;
    for (const point of ordered) {
      if (point.state === null) continue;
      if (previousKnown !== null && point.state !== previousKnown) transitions += 1;
      previousKnown = point.state;
    }

    // A FAULT reading lasts until the next reading (any state), at most three intervals.
    const capSec = intervalSec !== null ? intervalSec * 3 : 0;
    let timeInFaultSec = 0;
    for (let i = 0; i < ordered.length; i++) {
      if (ordered[i].state !== 'FAULT') continue;
      if (i + 1 < ordered.length) {
        const delta = (ordered[i + 1].tsMs - ordered[i].tsMs) / 1000;
        timeInFaultSec += Math.max(0, Math.min(delta, capSec));
      } else {
        timeInFaultSec += intervalSec ?? 0;
      }
    }
    // Beyond MAX_WINDOW_TIMELINE_POINTS readings the timeline covers only part of the window:
    // the time in fault and the transitions are extrapolated to all readings of the window.
    if (ordered.length > 0 && n > ordered.length) {
      const coverage = n / ordered.length;
      timeInFaultSec = Math.min(windowSec, timeInFaultSec * coverage);
      transitions = Math.round(transitions * coverage);
    }
    timeInFaultSec = round(timeInFaultSec, 2);

    const missingHb = Math.max(0, expectedSamples - n);
    const validRatio = round(Math.min(1.0, n / expectedSamples), 4);
    const tempLimit =
      spec.domain === 'manufacturing' && config.tempAnomalyThresholdC
        ? config.tempAnomalyThresholdC
        : spec.tempFaultThresholdC;
    const isAnomalous =
      bucket.faultCount > 0 ||
      bucket.degradedCount >= 2 ||
      (tempMax !== null && tempMax > tempLimit) ||
      primaryMax > spec.primaryFaultThreshold ||
      (spec.domain === 'manufacturing' && vibP95 !== null && vibP95 > vibCutoff)
        ? 1
        : 0;

    const customMetricsAvg: Record<string, number> = {};
    for (const [k, sumVal] of Object.entries(bucket.customSums)) {
      const cnt = bucket.customCounts[k] ?? 1;
      customMetricsAvg[k] = round(sumVal / Math.max(1, cnt), 3);
    }

    return {
      site_id: bucket.siteId || resolveSiteId(),
      machine_id: bucket.machineId,
      window_start: bucket.windowStart,
      window_minutes: bucket.windowMinutes,
      dt: bucket.dt,
      line_id: bucket.lineId,
      machine_type: bucket.machineType,
      domain: bucket.domain,
      sample_count: n,
      valid_sample_ratio: validRatio,
      primary_metric_name: bucket.primaryMetricName,
      primary_metric_unit: bucket.primaryMetricUnit,
      primary_metric_mean: primaryMean,
      primary_metric_p95: primaryP95,
      primary_metric_max: primaryMax,
      secondary_metric_name: bucket.secondaryMetricName,
      secondary_metric_unit: bucket.secondaryMetricUnit,
      secondary_metric_mean: secondaryMean,
      temp_mean: tempMean,
      temp_max: tempMax,
      vibration_mean: vibMean,
      vibration_p95: vibP95,
      vibration_max: vibMax,
      cycle_ms_mean: cycleMean,
      cycle_ms_std: cycleStd,
      error_count: bucket.errorCount,
      fault_count: bucket.faultCount,
      degraded_count: bucket.degradedCount,
      state_transitions_count: transitions,
      time_in_fault_sec: timeInFaultSec,
      missing_heartbeat_count: missingHb,
      is_anomalous_window: isAnomalous,
      will_fail_next_window: null,
      dataset_version: config.datasetVersion || 'v1.0.0',
      ...(Object.keys(customMetricsAvg).length > 0 ? { custom_metrics_avg: customMetricsAvg } : {}),
      state_known_count: bucket.stateKnownCount,
      availability_pct: availabilityPct(windowSec, n, bucket.stateKnownCount, timeInFaultSec),
      expected_sample_interval_sec: intervalSec !== null ? round(intervalSec, 3) : null,
      temp_sample_count: bucket.tempCount,
      secondary_sample_count: bucket.secondaryCount,
      vibration_sample_count: vibN,
      cycle_sample_count: cycleN,
      is_simulated: run.kind === 'simulation',
    };
  }

  /**
   * Evicts the oldest aggregation windows (by window start) down to the eviction target,
   * folding them into cumulative counters so snapshot totals stay exact. Evicted windows that
   * changed since their last write are queued for PostgreSQL first.
   */
  private evictOldestWindowBuckets(run: InternalRun): void {
    const overflow = run.windowBuckets.size - WINDOW_BUCKET_EVICTION_TARGET;
    if (overflow <= 0) return;
    const keepForStorage = this.dbStore?.isPostgresActive() === true;
    const oldestFirst = this.materializeWithBuckets(run).sort((a, b) =>
      a.bucket.windowStart.localeCompare(b.bucket.windowStart)
    );
    for (const { bucket, row } of oldestFirst.slice(0, overflow)) {
      run.evictedFeatureRows += 1;
      run.evictedAnomalousWindows += row.is_anomalous_window;
      const previous = run.evictionWatermarks.get(bucket.machineId);
      if (previous === undefined || bucket.windowStart > previous) {
        run.evictionWatermarks.set(bucket.machineId, bucket.windowStart);
      }
      run.windowBuckets.delete(bucket.key);
      if (keepForStorage && (bucket.dirty || bucket.persistedLabel !== row.will_fail_next_window)) {
        run.pendingEvicted.push({ bucket, row, evicted: true });
      }
      // The row is computed: the raw readings of the window are no longer needed.
      bucket.primaryValues = [];
      bucket.vibValues = [];
      bucket.timeline = [];
    }
    this.trimPendingEvicted(run);
  }

  /** Feature rows of the windows in memory, with their buckets and next-window labels. */
  private materializeWithBuckets(run: InternalRun): Array<{ bucket: WindowBucket; row: MlFeatureRow }> {
    // A copy of the cached row: callers set the label and merge rows, the cache stays as computed.
    const items = [...run.windowBuckets.values()].map((bucket) => {
      bucket.materialized ??= this.materializeBucket(run, bucket);
      return { bucket, row: { ...bucket.materialized } };
    });
    items.sort((a, b) =>
      a.row.machine_id !== b.row.machine_id
        ? a.row.machine_id.localeCompare(b.row.machine_id)
        : a.row.window_start.localeCompare(b.row.window_start)
    );
    const byMachine = new Map<string, Array<{ bucket: WindowBucket; row: MlFeatureRow }>>();
    for (const item of items) {
      const list = byMachine.get(item.row.machine_id) ?? [];
      list.push(item);
      byMachine.set(item.row.machine_id, list);
    }
    // The label of a window is the anomaly flag of the window `horizon` window-lengths later in
    // time, not of the next row in the list: after a gap (machine stopped, gateway offline) the
    // next row can be hours later. Without the future window in memory the row keeps the label it
    // already has (null, or the one stored in PostgreSQL before a restart).
    for (const list of byMachine.values()) {
      const byStart = new Map(list.map((item) => [Date.parse(item.row.window_start), item.row]));
      for (const { bucket, row } of list) {
        const horizon = bucket.epoch.config.horizonWindows ?? 1;
        const future = byStart.get(Date.parse(row.window_start) + horizon * row.window_minutes * 60_000);
        if (future && future.window_minutes === row.window_minutes) {
          row.will_fail_next_window = future.is_anomalous_window;
        }
      }
    }
    return items;
  }

  private materializeFeatures(run: InternalRun): MlFeatureRow[] {
    const features = this.materializeWithBuckets(run).map((i) => i.row);
    features.sort((a, b) => b.window_start.localeCompare(a.window_start) || a.machine_id.localeCompare(b.machine_id));
    return features;
  }

  buildSnapshot(run: InternalRun): LiveRunSnapshot {
    const allFeatures = this.materializeFeatures(run);
    const config = this.activeEpoch(run).config;
    const pending = run.epochs[run.epochs.length - 1];
    const refMs = Math.max(Date.now(), run.highWatermarkIso ? Date.parse(run.highWatermarkIso) : 0);
    const wallSec = round(run.elapsedWallMs / 1000, 1);
    const progressPct =
      run.targetTotalCalls > 0
        ? round(Math.min(100, (run.totalCallsEmitted / run.targetTotalCalls) * 100), 1)
        : 100;
    const effectiveRate = wallSec > 0.2 ? round(run.totalCallsEmitted / wallSec, 1) : config.eventsPerSec;

    const codecFactor =
      config.parquetCompression === 'snappy'
        ? 195
        : config.parquetCompression === 'gzip'
        ? 165
        : 135;
    const estimatedColdParquetMb = round(Math.max(0.01, (run.validEventsCount * codecFactor) / (1024 * 1024)), 2);
    const compactedFileCountEst = Math.max(1, Math.ceil(estimatedColdParquetMb / 256));

    return {
      runId: run.runId,
      runKind: run.kind,
      status: run.status,
      config,
      pendingConfigFrom: pending.fromMs > refMs ? new Date(pending.fromMs).toISOString() : null,
      startedAt: new Date(run.startedAtMs).toISOString(),
      updatedAt: new Date().toISOString(),
      elapsedWallSec: wallSec,
      elapsedSimSec: round(run.elapsedSimSec, 1),
      targetSimSec: run.targetSimSec,
      progressPct,
      totalCallsEmitted: run.totalCallsEmitted,
      targetTotalCalls: run.targetTotalCalls,
      effectiveRatePerSec: effectiveRate,
      validEventsCount: run.validEventsCount,
      quarantinedCount: run.quarantinedCount,
      outOfOrderCount: run.outOfOrderCount,
      lateEventsDropped: run.lateEventsDropped,
      rotatedSegmentsCount: run.segSeq,
      highWatermarkIso: run.highWatermarkIso,
      expectedSampleSec: run.expectedSampleSec,
      anomalousWindowsCount:
        run.evictedAnomalousWindows + allFeatures.filter((f) => f.is_anomalous_window === 1).length,
      featureRowsCount: run.evictedFeatureRows + allFeatures.length,
      tieringSummary: {
        hotStoreLabel: 'PostgreSQL 18 (Partitioned dt)',
        hotRetentionDays: config.hotRetentionDays ?? 90,
        coldStoreLabel:
          config.coldStorageEndpoint === 's3-glacier-compatible'
            ? 'S3 Cold / WORM Archive'
            : config.coldStorageEndpoint === 'nas-cold-archive'
            ? 'NAS / NFS Cold Archive'
            : 'Garage S3 Cold Archive',
        coldRetentionDays: config.coldRetentionDays ?? 1095,
        lakehouseFormat: config.lakehouseFormat ?? 'duckdb-parquet-compacted',
        compactionSchedule: config.compactionSchedule ?? 'daily-01utc',
        ingestTransport: config.ingestTransport ?? 'local-segments',
        estimatedColdParquetMb,
        compactedFileCountEst,
      },
      recentLogs: run.recentLogs,
      segments: run.segments,
      quarantineRecords: run.quarantineRecords,
      features: allFeatures.slice(0, MAX_FEATURE_DISPLAY),
      partitionPaths: Array.from(run.partitionSet).sort().slice(-120),
    };
  }

  /**
   * The run shown by the console: the latest simulation while it is running or paused,
   * otherwise the ingest run (real data), otherwise the latest simulation or the snapshot
   * restored at start-up.
   */
  getLatestSnapshot(): LiveRunSnapshot | null {
    const sim = this.latestRunId ? this.runs.get(this.latestRunId) : undefined;
    if (sim && (sim.status === 'running' || sim.status === 'paused')) return this.buildSnapshot(sim);
    const ingest = this.ingestRunId ? this.runs.get(this.ingestRunId) : undefined;
    if (ingest) return this.buildSnapshot(ingest);
    if (sim) return this.buildSnapshot(sim);
    return this.restoredSnapshot;
  }

  /** Snapshot of the ingest run (real data), or null before the first ingested batch. */
  getIngestSnapshot(): LiveRunSnapshot | null {
    const ingest = this.ingestRunId ? this.runs.get(this.ingestRunId) : undefined;
    return ingest ? this.buildSnapshot(ingest) : null;
  }

  /**
   * Quarantine records of the ingest run kept in memory (newest first, at most the latest
   * QUARANTINE_MEMORY_MAX_RECORDS), used when no database is configured.
   */
  getIngestQuarantineRecords(): QuarantineRecord[] {
    const ingest = this.ingestRunId ? this.runs.get(this.ingestRunId) : undefined;
    return ingest ? [...ingest.quarantineRecords] : [];
  }

  getRun(runId: string): InternalRun | undefined {
    return this.runs.get(runId);
  }

  /** The ingest run cannot be paused, resumed or stopped: its snapshot is returned unchanged. */
  pauseRun(runId: string): LiveRunSnapshot | null {
    const run = this.runs.get(runId);
    if (!run) return null;
    if (run.kind === 'simulation' && run.status === 'running') {
      run.status = 'paused';
      if (run.timer) {
        clearInterval(run.timer);
        run.timer = null;
      }
      const snap = this.buildSnapshot(run);
      run.emitter.emit('update', snap);
      void this.persistSnapshot(run, snap);
      return snap;
    }
    return this.buildSnapshot(run);
  }

  resumeRun(runId: string): LiveRunSnapshot | null {
    const run = this.runs.get(runId);
    if (!run) return null;
    if (run.kind === 'simulation' && run.status === 'paused') {
      run.status = 'running';
      run.lastTickMs = Date.now();
      run.timer = setInterval(() => this.onTick(run), TICK_MS);
      run.emitter.emit('update', this.buildSnapshot(run));
    }
    return this.buildSnapshot(run);
  }

  stopRun(runId: string): LiveRunSnapshot | null {
    const run = this.runs.get(runId);
    if (!run) return null;
    if (run.kind === 'simulation' && (run.status === 'running' || run.status === 'paused')) {
      run.status = 'stopped';
      if (run.timer) {
        clearInterval(run.timer);
        run.timer = null;
      }
      const snap = this.buildSnapshot(run);
      run.emitter.emit('update', snap);
      void this.persistSnapshot(run, snap);
      return snap;
    }
    return this.buildSnapshot(run);
  }

  /** Stops every run (shutdown) and queues a last write of their changed windows: await flush(). */
  stopAllRuns(): void {
    for (const run of this.runs.values()) {
      if (run.timer) {
        clearInterval(run.timer);
        run.timer = null;
      }
      if (run.status === 'running') {
        run.status = 'stopped';
      }
      if (this.dbStore?.isPostgresActive()) this.schedulePersist(run);
    }
  }

  subscribe(runId: string, listener: (snapshot: LiveRunSnapshot) => void): () => void {
    const run = this.runs.get(runId);
    if (!run) return () => {};
    run.emitter.on('update', listener);
    return () => {
      run.emitter.off('update', listener);
    };
  }
}
