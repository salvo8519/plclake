import type { Router } from 'express';
import { BATCH_ID_HEADER, GATEWAY_ID_HEADER, isValidGatewayId } from '../../gatewayOwnership.ts';
import {
  formatZodIssues,
  IngestBatchPermissiveSchema,
  IngestBatchStrictSchema,
  IngestQuarantineQuerySchema,
  JobConfigPermissiveSchema,
  JobConfigStrictSchema,
} from '../../apiSchemas.ts';
import { QUARANTINE_DEFAULT_LIMIT } from '../../config/quarantine.ts';
import { IngestionBackpressureError } from '../../dataPlane/ingestionPort.ts';
import { logger } from '../../logger.ts';
import { metricsRegistry } from '../../observability.ts';
import { validateEventChannels } from '../../simulationRunner.ts';
import type { JobConfig } from '../../types/pipeline.ts';
import { getRequestContext, logInternalError, normalizePermissiveEvent } from '../requestInput.ts';
import type { HttpContext } from '../context.ts';

/** Edge ingestion: gateway sync configuration, job configuration and batch telemetry ingest. */
export function registerIngestionRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { runManager, ingestionPort, connectionManager, jobConfig, requireScope, ingestRateLimit, dbStore } = ctx;

  apiRouter.get('/edge/config', requireScope('edge'), (_req, res) => {
    res.json(connectionManager.getEdgeSyncConfig());
  });

  // Quarantined events: telemetry payloads (machine readings and envelope fields), readable with
  // the same scope as the feature data they would have produced.
  apiRouter.get('/ingest/quarantine', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = IngestQuarantineQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query parameters', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const limit = parsed.data.limit ?? QUARANTINE_DEFAULT_LIMIT;
    const offset = parsed.data.offset ?? 0;
    const reason = parsed.data.reason ?? null;
    const since = parsed.data.since ? new Date(parsed.data.since).toISOString() : null;

    // With PostgreSQL configured the stored records are the only source: an unavailable or
    // failing database is an error, never the partial in-memory list.
    const usePostgres = dbStore.isConfigured();
    let records: Array<Record<string, unknown>>;
    let hasMore: boolean;
    if (usePostgres) {
      if (!dbStore.isPostgresActive()) {
        res.status(503).json({ error: 'PostgreSQL is not available', requestId });
        return;
      }
      try {
        const rows = await dbStore.queryQuarantine({
          reason: reason ?? undefined,
          since: since ?? undefined,
          limit: limit + 1,
          offset,
        });
        hasMore = rows.length > limit;
        records = rows.slice(0, limit) as unknown as Array<Record<string, unknown>>;
      } catch (err) {
        logInternalError(err, 'Quarantine query failed', requestId);
        res.status(503).json({ error: 'Quarantine query failed', requestId });
        return;
      }
    } else {
      const sinceMs = since ? Date.parse(since) : null;
      const all = runManager
        .getIngestQuarantineRecords()
        .filter((r) => (!reason || r.error_reason === reason) && (sinceMs === null || Date.parse(r.quarantined_at) >= sinceMs));
      hasMore = all.length > offset + limit;
      records = all.slice(offset, offset + limit) as unknown as Array<Record<string, unknown>>;
    }

    res.json({
      dataSource: usePostgres ? 'postgres' : 'memory',
      filters: { reason, since },
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
      rowCount: records.length,
      records,
    });
  });

  apiRouter.get('/job/config', requireScope('read'), (_req, res) => {
    res.json({
      config: jobConfig.current,
      updatedAt: jobConfig.updatedAt,
    });
  });

  apiRouter.put('/job/config', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const schema = tier === 'strict' ? JobConfigStrictSchema : JobConfigPermissiveSchema;
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: `Validation failed (${tier})`,
          tier,
          requestId,
          issues: formatZodIssues(parsed.error),
        });
        return;
      }

      await jobConfig.update(parsed.data as Partial<JobConfig>);
      res.json({
        config: jobConfig.current,
        updatedAt: jobConfig.updatedAt,
      });
    } catch (err) {
      logInternalError(err, 'Unable to save job configuration', requestId);
      res.status(500).json({
        error: 'Unable to save job configuration',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/ingest/batch', ingestRateLimit, requireScope('edge'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {

      let rawEvents: unknown[];
      if (tier === 'strict') {
        const parsed = IngestBatchStrictSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            error: 'Validation failed (Tier 2 Strict)',
            tier,
            requestId,
            issues: formatZodIssues(parsed.error),
          });
          return;
        }
        // Channel rules depend on the catalog type of each event: checked here so that the strict
        // tier rejects the whole batch instead of quarantining single events.
        const channelIssues = parsed.data.events.flatMap((evt, index) => {
          const check = validateEventChannels(evt.machine_type, evt.metrics);
          return check.ok ? [] : [{ path: `events.${index}.metrics`, code: check.reason, message: check.detail }];
        });
        if (channelIssues.length > 0) {
          res.status(400).json({
            error: 'Validation failed (Tier 2 Strict)',
            tier,
            requestId,
            issues: channelIssues.slice(0, 50),
          });
          return;
        }
        rawEvents = parsed.data.events;
      } else {
        const parsed = IngestBatchPermissiveSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          res.status(400).json({
            error: 'Request body must include a non-empty events array or single event object.',
            tier,
            requestId,
            issues: formatZodIssues(parsed.error),
          });
          return;
        }
        const sourceList = parsed.data.events ?? (parsed.data.event !== undefined ? [parsed.data.event] : []);
        rawEvents = sourceList.map(normalizePermissiveEvent);
      }

      // Optional: a gateway that names itself lets the server refuse the copies of a second
      // gateway reading the same machines.
      const gatewayIdHeader = req.get(GATEWAY_ID_HEADER)?.trim();
      if (gatewayIdHeader && !isValidGatewayId(gatewayIdHeader)) {
        res.status(400).json({
          error: 'X-PLCLake-Gateway-Id must be 8 to 64 characters: letters, digits, "_", ".", ":" and "-".',
          tier,
          requestId,
        });
        return;
      }

      const batchIdHeader = req.get(BATCH_ID_HEADER)?.trim();
      if (batchIdHeader && !isValidGatewayId(batchIdHeader)) {
        res.status(400).json({
          error: 'X-PLCLake-Batch-Id must be 8 to 64 characters: letters, digits, "_", ".", ":" and "-".',
          tier,
          requestId,
        });
        return;
      }

      if (rawEvents.length > 5000) {
        res.status(413).json({
          error: 'Batch size exceeds 5,000 events per request.',
          tier,
          requestId,
        });
        return;
      }

      const result = await ingestionPort.ingestBatch(rawEvents, {
        windowMinutes: jobConfig.current.windowMinutes,
        machinesPerLine: jobConfig.current.machinesPerLine,
        machineProfileMode: jobConfig.current.machineProfileMode,
        rotateMaxLines: jobConfig.current.rotateMaxLines,
        customMachineTopology: jobConfig.current.customMachineTopology,
        ignoredErrorCodes: jobConfig.current.ignoredErrorCodes,
        horizonWindows: jobConfig.current.horizonWindows,
        tempAnomalyThresholdC: jobConfig.current.tempAnomalyThresholdC,
        vibrationP95Threshold: jobConfig.current.vibrationP95Threshold,
        minValidSampleRatio: jobConfig.current.minValidSampleRatio,
        dedupStrategy: jobConfig.current.dedupStrategy,
        malformedPolicy: jobConfig.current.malformedPolicy,
        parquetCompression: jobConfig.current.parquetCompression,
        datasetVersion: jobConfig.current.datasetVersion,
        partitionLayout: jobConfig.current.partitionLayout,
        lakehouseFormat: jobConfig.current.lakehouseFormat,
        hotRetentionDays: jobConfig.current.hotRetentionDays,
        coldRetentionDays: jobConfig.current.coldRetentionDays,
        coldStorageEndpoint: jobConfig.current.coldStorageEndpoint,
        compactionSchedule: jobConfig.current.compactionSchedule,
        ingestTransport: jobConfig.current.ingestTransport,
      }, { gatewayId: gatewayIdHeader || undefined, batchId: batchIdHeader || undefined });

      // Only accepted events count towards a connection's "last data" figures: quarantined and
      // duplicate events of the same batch are not data from the machine.
      const { acceptedByMachine, duplicateGatewayMachines, ...response } = result;
      // duplicateGateway stays in the response: it tells the second gateway why it is refused.
      if (acceptedByMachine.size > 0) {
        await connectionManager.recordIngestedMachineCounts(acceptedByMachine);
      }
      const newConflicts = connectionManager.recordGatewayConflicts(duplicateGatewayMachines);
      if (newConflicts.length > 0) {
        logger.warn('ingestion', 'Two edge gateways are sending readings of the same machines; the copies of the second one are quarantined as duplicate_gateway', {
          requestId,
          gatewayId: gatewayIdHeader,
          machines: newConflicts.slice(0, 20),
        });
      }

      metricsRegistry.recordIngestionBatch(result.accepted, result.quarantined);
      logger.info('ingestion', 'Processed external telemetry batch', {
        requestId,
        accepted: result.accepted,
        quarantined: result.quarantined,
        validationTier: tier,
        ingestionMode: ingestionPort.mode,
      });

      res.status(202).json(response);
    } catch (err) {
      if (err instanceof IngestionBackpressureError) {
        res.setHeader('Retry-After', String(err.retryAfterSec));
        res.status(503).json({
          error: err.message,
          code: 'ingestion_backpressure',
          retryAfterSec: err.retryAfterSec,
          tier,
          requestId,
        });
        return;
      }
      logInternalError(err, 'Batch ingestion failed', requestId);
      res.status(500).json({
        error: 'Batch ingestion failed',
        tier,
        requestId,
      });
    }
  });
}
