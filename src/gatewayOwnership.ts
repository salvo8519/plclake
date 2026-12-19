/**
 * One edge gateway per machine at a time.
 *
 * Two gateways started with the same token and configuration (a test gateway left running on a
 * laptop next to the production one) both read every device: each reading arrived twice, the
 * windows held double the samples and a data quality of 100%, and nothing reported it.
 *
 * Gateways that send their id (X-PLCLake-Gateway-Id) are tracked per machine. The gateway that is
 * delivering a machine owns it; readings of another gateway for the time the owner already
 * covers are refused, and the caller quarantines them as duplicate_gateway. When the owner is
 * silent for a while, the other gateway takes over, so a spare gateway replaces a failed one
 * without any action. Clients without an id (scripts, older gateways) are not checked.
 *
 * The state lives in memory: after a restart of the server the first gateway that delivers a
 * machine owns it.
 */

/** Header that carries the id of the edge gateway. */
export const GATEWAY_ID_HEADER = 'x-plclake-gateway-id';

/**
 * Header that carries the id the gateway gave to the batch. A resend carries the same id, so the
 * server recognises a batch it already stored (same format as the gateway id).
 */
export const BATCH_ID_HEADER = 'x-plclake-batch-id';

const GATEWAY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,63}$/;

/** A gateway id is 8 to 64 characters: letters, digits, `_`, `.`, `:` and `-`. */
export function isValidGatewayId(value: string): boolean {
  return GATEWAY_ID_PATTERN.test(value);
}

/**
 * The owner must be silent at least this long before another gateway takes over. Until then the
 * readings of the other gateway are quarantined, so the wait is short. An early takeover is safe:
 * if the owner was only delayed, its backlog is accepted up to the time the new owner covers.
 */
const TAKEOVER_MIN_MS = 20_000;
/** ... and at least this many sample intervals, for machines polled slowly. */
const TAKEOVER_SAMPLE_INTERVALS = 5;
/** Machine ids come from clients: the table is capped and the longest-silent entries go first. */
const MAX_TRACKED_MACHINES = 10_000;

interface Owner {
  gatewayId: string;
  /** Server time of the last reading received from the owner. */
  lastSeenMs: number;
  /** Earliest reading time delivered by the owner since it owns the machine. */
  coveredFromMs: number;
}

export class GatewayOwnership {
  private readonly owners = new Map<string, Owner>();

  /**
   * Records a reading of a machine sent by a gateway. Returns false when another gateway owns
   * the machine and already covers the time of the reading: the reading is a second copy.
   *
   * A reading older than the time covered by the owner is accepted from any gateway: it is the
   * backlog of a gateway that was replaced, for a time nobody else delivered.
   */
  claim(machineId: string, gatewayId: string, readingMs: number, sampleIntervalMs: number | null, nowMs: number): boolean {
    const owner = this.owners.get(machineId);
    if (!owner) {
      this.track(machineId, { gatewayId, lastSeenMs: nowMs, coveredFromMs: readingMs });
      return true;
    }
    if (owner.gatewayId === gatewayId) {
      owner.lastSeenMs = nowMs;
      if (readingMs < owner.coveredFromMs) owner.coveredFromMs = readingMs;
      return true;
    }
    const takeoverAfterMs = Math.max(TAKEOVER_MIN_MS, TAKEOVER_SAMPLE_INTERVALS * (sampleIntervalMs ?? 0));
    if (nowMs - owner.lastSeenMs > takeoverAfterMs) {
      this.track(machineId, { gatewayId, lastSeenMs: nowMs, coveredFromMs: readingMs });
      return true;
    }
    return readingMs < owner.coveredFromMs;
  }

  /** Id of the gateway that owns the machine, if any. */
  ownerOf(machineId: string): string | undefined {
    return this.owners.get(machineId)?.gatewayId;
  }

  private track(machineId: string, owner: Owner): void {
    this.owners.delete(machineId);
    this.owners.set(machineId, owner);
    if (this.owners.size <= MAX_TRACKED_MACHINES) return;
    let oldestId: string | null = null;
    let oldestMs = Number.POSITIVE_INFINITY;
    for (const [id, entry] of this.owners) {
      if (entry.lastSeenMs < oldestMs) {
        oldestMs = entry.lastSeenMs;
        oldestId = id;
      }
    }
    if (oldestId !== null) this.owners.delete(oldestId);
  }
}
