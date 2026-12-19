import type { SimulationRunManager } from '../simulationRunner.ts';
import type { LiveRunConfig } from '../types/pipeline.ts';

export interface IngestionBatchResult {
  runId: string;
  accepted: number;
  deduplicated: number;
  quarantined: number;
  lateDropped: number;
  acceptedByMachine: Map<string, number>;
  /** Events quarantined as duplicate_gateway (part of quarantined). */
  duplicateGateway: number;
  /** Machines whose readings were refused because another gateway is delivering them. */
  duplicateGatewayMachines: Set<string>;
}

/** Who sent a batch: the id of the edge gateway, when the client sent one. */
export interface IngestionSource {
  gatewayId?: string;
  /** Id the gateway gave to the batch; the same id on a resend. */
  batchId?: string;
}

export interface IngestionBackpressureStatus {
  pendingWrites: number;
  maxPendingWrites: number;
  saturated: boolean;
}

/**
 * Thrown when the ingestion write queue is saturated, or PostgreSQL rejects writes, and the server
 * must shed load with 503 + Retry-After so edge gateways keep buffering safely in their local
 * store-and-forward spool.
 */
export class IngestionBackpressureError extends Error {
  readonly retryAfterSec: number;
  readonly pendingWrites: number;
  readonly maxPendingWrites: number;

  constructor(
    pendingWrites: number,
    maxPendingWrites: number,
    retryAfterSec = 5,
    reason: 'queue_saturated' | 'storage_unavailable' = 'queue_saturated'
  ) {
    super(
      reason === 'storage_unavailable'
        ? `PostgreSQL writes are failing: readings stay in the gateway spool. Retry after ${retryAfterSec}s.`
        : `Ingestion write queue saturated (${pendingWrites}/${maxPendingWrites} pending flushes). Retry after ${retryAfterSec}s.`
    );
    this.name = 'IngestionBackpressureError';
    this.retryAfterSec = retryAfterSec;
    this.pendingWrites = pendingWrites;
    this.maxPendingWrites = maxPendingWrites;
  }
}

/**
 * Extension seam between the HTTP Control/API layer and the Data Plane ingestion engine.
 * The default open-source plant deployment binds EmbeddedIngestionAdapter (in-process windowing
 * and PostgreSQL bulk UNNEST writes); enterprise multi-plant extensions can plug in a Kafka
 * producer + external Rust worker pipeline behind this exact contract without changing routes.
 */
export interface IngestionPort {
  readonly mode: 'embedded' | 'external-broker';
  ingestBatch(
    rawEvents: unknown[],
    runDefaults?: Partial<LiveRunConfig>,
    source?: IngestionSource
  ): Promise<IngestionBatchResult>;
  getBackpressureStatus(): IngestionBackpressureStatus;
}

const DEFAULT_MAX_PENDING_WRITES = 64;
/** Retry-After while PostgreSQL rejects writes: a restart or failover takes seconds to minutes. */
const STORAGE_RETRY_AFTER_SEC = 10;

export function resolveMaxPendingWrites(rawEnv = process.env.INGEST_MAX_PENDING_WRITES): number {
  const parsed = Number(rawEnv);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_MAX_PENDING_WRITES;
  return Math.min(10_000, Math.floor(parsed));
}

export class EmbeddedIngestionAdapter implements IngestionPort {
  readonly mode = 'embedded' as const;
  private readonly runManager: SimulationRunManager;
  private readonly maxPendingWrites: number;

  constructor(runManager: SimulationRunManager, options?: { maxPendingWrites?: number }) {
    this.runManager = runManager;
    this.maxPendingWrites = options?.maxPendingWrites ?? resolveMaxPendingWrites();
  }

  getBackpressureStatus(): IngestionBackpressureStatus {
    const pendingWrites = this.runManager.getPendingPersistCount();
    return {
      pendingWrites,
      maxPendingWrites: this.maxPendingWrites,
      saturated: pendingWrites >= this.maxPendingWrites,
    };
  }

  async ingestBatch(
    rawEvents: unknown[],
    runDefaults?: Partial<LiveRunConfig>,
    source: IngestionSource = {}
  ): Promise<IngestionBatchResult> {
    const status = this.getBackpressureStatus();
    if (status.saturated) {
      throw new IngestionBackpressureError(status.pendingWrites, status.maxPendingWrites, 5);
    }
    // An acknowledged reading must be stored: while PostgreSQL rejects writes, the gateway
    // keeps it in its spool on disk, which survives a restart of the server.
    if (this.runManager.isPersistenceFailing() && !(await this.runManager.probePersistence())) {
      throw new IngestionBackpressureError(
        status.pendingWrites,
        status.maxPendingWrites,
        STORAGE_RETRY_AFTER_SEC,
        'storage_unavailable'
      );
    }
    // The batch is already stored: the acknowledgement was lost. Answer without touching the
    // windows, or its readings would be counted twice.
    let alreadyStored = false;
    if (source.batchId) {
      try {
        alreadyStored = await this.runManager.isIngestBatchStored(source.batchId);
      } catch {
        // PostgreSQL does not answer: the gateway keeps the batch and sends it again.
        throw new IngestionBackpressureError(
          status.pendingWrites,
          status.maxPendingWrites,
          STORAGE_RETRY_AFTER_SEC,
          'storage_unavailable'
        );
      }
    }
    if (alreadyStored) {
      return {
        runId: this.runManager.getIngestSnapshot()?.runId ?? 'ingest',
        accepted: 0,
        deduplicated: rawEvents.length,
        quarantined: 0,
        lateDropped: 0,
        acceptedByMachine: new Map(),
        duplicateGateway: 0,
        duplicateGatewayMachines: new Set(),
      };
    }
    const result = this.runManager.ingestExternalBatch(rawEvents, runDefaults, source);
    // Acknowledge only what PostgreSQL has stored. If this write fails, the readings stay in
    // memory and are written when the database is back; the 503 makes the gateway resend them
    // from its spool, and the server drops the copies it already holds as duplicates. After a
    // restart of the server the resend is what stores them.
    await this.runManager.flush();
    if (this.runManager.isPersistenceFailing()) {
      throw new IngestionBackpressureError(
        status.pendingWrites,
        status.maxPendingWrites,
        STORAGE_RETRY_AFTER_SEC,
        'storage_unavailable'
      );
    }
    return result;
  }
}
