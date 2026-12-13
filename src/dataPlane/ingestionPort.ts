import type { SimulationRunManager } from '../simulationRunner.ts';
import type { LiveRunConfig } from '../types/pipeline.ts';

export interface IngestionBatchResult {
  runId: string;
  accepted: number;
  deduplicated: number;
  quarantined: number;
  lateDropped: number;
  acceptedByMachine: Map<string, number>;
}

export interface IngestionBackpressureStatus {
  pendingWrites: number;
  maxPendingWrites: number;
  saturated: boolean;
}

/**
 * Thrown when the ingestion write queue is saturated and the server must shed load with 503
 * + Retry-After so edge gateways keep buffering safely in their local store-and-forward spool.
 */
export class IngestionBackpressureError extends Error {
  readonly retryAfterSec: number;
  readonly pendingWrites: number;
  readonly maxPendingWrites: number;

  constructor(pendingWrites: number, maxPendingWrites: number, retryAfterSec = 5) {
    super(
      `Ingestion write queue saturated (${pendingWrites}/${maxPendingWrites} pending flushes). Retry after ${retryAfterSec}s.`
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
  ingestBatch(rawEvents: unknown[], runDefaults?: Partial<LiveRunConfig>): Promise<IngestionBatchResult>;
  getBackpressureStatus(): IngestionBackpressureStatus;
}

const DEFAULT_MAX_PENDING_WRITES = 64;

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

  async ingestBatch(rawEvents: unknown[], runDefaults?: Partial<LiveRunConfig>): Promise<IngestionBatchResult> {
    const status = this.getBackpressureStatus();
    if (status.saturated) {
      throw new IngestionBackpressureError(status.pendingWrites, status.maxPendingWrites, 5);
    }
    return this.runManager.ingestExternalBatch(rawEvents, runDefaults);
  }
}
