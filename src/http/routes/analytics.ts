import type { Router } from 'express';
import {
  BaKpiQuerySchema,
  ColdDatasetSnapshotRequestSchema,
  ColdDatasetsQuerySchema,
  FeaturesQuerySchema,
  formatZodIssues,
  projectRowFields,
} from '../../apiSchemas.ts';
import { BA_KPI_DEFAULT_LIMIT, FEATURE_QUERY_DEFAULT_LIMIT } from '../../db.ts';
import { resolveSiteId } from '../../logger.ts';
import { DatasetTooLargeError } from '../../stores/coldDatasetStore.ts';
import type { MlFeatureRow } from '../../types/pipeline.ts';
import { sanitizeCsvCell } from '../../utils/persistence.ts';
import { getRequestContext, logInternalError } from '../requestInput.ts';
import type { HttpContext } from '../context.ts';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Feature windows in one cold snapshot. A larger request is refused, never cut silently. */
export const SNAPSHOT_MAX_ROWS = 50_000;
const SNAPSHOT_PAGE_ROWS = 5000;
const featureRowKey = (r: MlFeatureRow) => `${r.site_id}|${r.machine_id}|${r.window_minutes}|${r.window_start}`;

const DEFAULT_FEATURE_CSV_COLUMNS = [
  'site_id',
  'dt',
  'window_start',
  'window_minutes',
  'domain',
  'line_id',
  'machine_id',
  'machine_type',
  'sample_count',
  'valid_sample_ratio',
  'primary_metric_name',
  'primary_metric_unit',
  'primary_metric_mean',
  'primary_metric_p95',
  'primary_metric_max',
  'temp_mean',
  'temp_max',
  'availability_pct',
  'error_count',
  'fault_count',
  'is_anomalous_window',
  'will_fail_next_window',
  'dataset_version',
];

/** Business analytics & unified hot/cold data APIs for Power BI, Grafana, and ML pipelines. */
export function registerAnalyticsRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { dbStore, runManager, coldDatasetStore, authAuditManager, jobConfig, requireScope, resolveActor } = ctx;

  apiRouter.get('/ba/kpi', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = BaKpiQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query parameters', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const q = parsed.data;
    const text = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
    const siteId = text(q.siteId);
    const machineType = text(q.machineType);
    const domain = q.domain;
    const lineId = text(q.lineId);
    const machineId = text(q.machineId);
    const fromDate = q.fromDate && DATE_REGEX.test(q.fromDate.trim()) ? q.fromDate.trim() : undefined;
    const toDate = q.toDate && DATE_REGEX.test(q.toDate.trim()) ? q.toDate.trim() : undefined;
    const sourcePref = q.source ?? 'auto';
    const includeSimulated = q.includeSimulated === 'true';
    const limit = q.limit ?? BA_KPI_DEFAULT_LIMIT;
    const offset = q.offset ?? 0;
    const requestedFields = (q.fields ?? '')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    const format = q.format ?? 'json';

    // With PostgreSQL configured, auto and postgres answer from PostgreSQL only: an empty table
    // gives an empty answer and a failed query an error, never in-memory or simulated rows.
    const usePostgres = sourcePref === 'postgres' || (sourcePref === 'auto' && dbStore.isConfigured());
    const dataSource: 'postgres' | 'live-snapshot' = usePostgres ? 'postgres' : 'live-snapshot';
    let pageRows: Array<Record<string, unknown>>;
    let hasMore: boolean;

    if (usePostgres) {
      if (!dbStore.isPostgresActive()) {
        res.status(503).json({ error: 'PostgreSQL is not available', requestId });
        return;
      }
      try {
        // One extra row tells whether another page exists.
        const rows = await dbStore.queryBaKpiDaily({
          siteId,
          domain,
          lineId,
          machineId,
          machineType,
          fromDate,
          toDate,
          includeSimulated,
          limit: limit + 1,
          offset,
        });
        hasMore = rows.length > limit;
        pageRows = rows.slice(0, limit) as unknown as Array<Record<string, unknown>>;
      } catch (err) {
        logInternalError(err, 'KPI query failed', requestId);
        res.status(503).json({ error: 'KPI query failed', requestId });
        return;
      }
    } else {
      const all = runManager
        .getBusinessAnalyticsKpis({ siteId, machineType, domain, lineId, machineId, includeSimulated })
        .filter((r) => (!fromDate || r.dt >= fromDate) && (!toDate || r.dt <= toDate));
      hasMore = all.length > offset + limit;
      pageRows = all.slice(offset, offset + limit) as unknown as Array<Record<string, unknown>>;
    }

    const projectedRows =
      requestedFields.length > 0 ? pageRows.map((r) => projectRowFields(r, requestedFields)) : pageRows;

    if (format === 'csv') {
      const cols =
        projectedRows.length > 0
          ? Object.keys(projectedRows[0])
          : requestedFields.length > 0
          ? requestedFields
          : [
              'dt',
              'site_id',
              'domain',
              'line_id',
              'machine_id',
              'machine_type',
              'availability_oee_pct',
              'primary_metric_name',
              'primary_metric_avg',
              'estimated_energy_kwh',
              'estimated_gas_volume_nm3',
            ];
      const lines = [
        cols.map((c) => sanitizeCsvCell(c)).join(','),
        ...projectedRows.map((row) =>
          cols
            .map((c) => sanitizeCsvCell((row as Record<string, unknown>)[c] ?? ''))
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="ba_kpi_export.csv"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Has-More', String(hasMore));
      res.send(lines.join('\n'));
      return;
    }

    res.json({
      generatedAt: new Date().toISOString(),
      dataSource,
      datasetVersion: jobConfig.current.datasetVersion,
      filters: {
        siteId: siteId ?? null,
        machineType: machineType ?? null,
        domain: domain ?? null,
        lineId: lineId ?? null,
        machineId: machineId ?? null,
        fromDate: fromDate ?? null,
        toDate: toDate ?? null,
        fields: requestedFields.length > 0 ? requestedFields : null,
        includeSimulated,
      },
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
      rowCount: projectedRows.length,
      rows: projectedRows,
    });
  });

  // Granular Hot-Tier feature windows (1/5/15 min) in JSON, formula-safe CSV, or NDJSON
  apiRouter.get('/features', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = FeaturesQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query parameters', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const q = parsed.data;
    const text = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
    const siteId = text(q.siteId);
    const machineType = text(q.machineType);
    const domain = q.domain;
    const lineId = text(q.lineId);
    const machineId = text(q.machineId);
    const fromDate = q.fromDate && DATE_REGEX.test(q.fromDate.trim()) ? q.fromDate.trim() : undefined;
    const toDate = q.toDate && DATE_REGEX.test(q.toDate.trim()) ? q.toDate.trim() : undefined;
    const windowMinutes = q.windowMinutes;
    const anomalousOnly = q.anomalousOnly === 'true';
    const sourcePref = q.source ?? 'auto';
    const includeSimulated = q.includeSimulated === 'true';
    const limit = q.limit ?? FEATURE_QUERY_DEFAULT_LIMIT;
    const offset = q.offset ?? 0;
    const requestedFields = (q.fields ?? '')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    const format = q.format ?? 'json';

    const usePostgres = sourcePref === 'postgres' || (sourcePref === 'auto' && dbStore.isConfigured());
    const dataSource: 'postgres' | 'live-snapshot' = usePostgres ? 'postgres' : 'live-snapshot';
    let pageRows: Array<Record<string, unknown>>;
    let hasMore: boolean;

    if (usePostgres) {
      if (!dbStore.isPostgresActive()) {
        res.status(503).json({ error: 'PostgreSQL is not available', requestId });
        return;
      }
      try {
        const rows = await dbStore.queryFeatureWindows({
          siteId,
          domain,
          lineId,
          machineId,
          machineType,
          fromDate,
          toDate,
          windowMinutes,
          anomalousOnly,
          includeSimulated,
          limit: limit + 1,
          offset,
        });
        hasMore = rows.length > limit;
        pageRows = rows.slice(0, limit) as unknown as Array<Record<string, unknown>>;
      } catch (err) {
        logInternalError(err, 'Feature window query failed', requestId);
        res.status(503).json({ error: 'Feature window query failed', requestId });
        return;
      }
    } else {
      const all = runManager.getFeatureWindows({
        siteId,
        domain,
        lineId,
        machineId,
        machineType,
        fromDate,
        toDate,
        windowMinutes,
        anomalousOnly,
        includeSimulated,
      });
      hasMore = all.length > offset + limit;
      pageRows = all.slice(offset, offset + limit) as unknown as Array<Record<string, unknown>>;
    }

    const projectedRows =
      requestedFields.length > 0 ? pageRows.map((r) => projectRowFields(r, requestedFields)) : pageRows;

    if (format === 'csv' || format === 'ndjson') {
      const { actor, actorRole } = resolveActor(req);
      await authAuditManager.recordAudit({
        actor,
        actorRole,
        action: 'features.export',
        resource: `features:${format}`,
        status: 'ok',
        requestId,
        details: { format, dataSource, rowCount: projectedRows.length, siteId: siteId ?? null },
      });
    }

    if (format === 'ndjson') {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="plclake_features.ndjson"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Has-More', String(hasMore));
      res.send(projectedRows.map((r) => JSON.stringify(r)).join('\n'));
      return;
    }

    if (format === 'csv') {
      const cols =
        projectedRows.length > 0
          ? Object.keys(projectedRows[0]).filter((k) => k !== 'custom_metrics_avg')
          : requestedFields.length > 0
          ? requestedFields
          : DEFAULT_FEATURE_CSV_COLUMNS;
      const lines = [
        cols.map((c) => sanitizeCsvCell(c)).join(','),
        ...projectedRows.map((row) =>
          cols
            .map((c) => sanitizeCsvCell((row as Record<string, unknown>)[c] ?? ''))
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="plclake_features.csv"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Has-More', String(hasMore));
      res.send(lines.join('\n'));
      return;
    }

    res.json({
      generatedAt: new Date().toISOString(),
      dataSource,
      datasetVersion: jobConfig.current.datasetVersion,
      filters: {
        siteId: siteId ?? null,
        machineType: machineType ?? null,
        domain: domain ?? null,
        lineId: lineId ?? null,
        machineId: machineId ?? null,
        fromDate: fromDate ?? null,
        toDate: toDate ?? null,
        windowMinutes: windowMinutes ?? null,
        anomalousOnly,
        fields: requestedFields.length > 0 ? requestedFields : null,
        includeSimulated,
      },
      pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null },
      rowCount: projectedRows.length,
      rows: projectedRows,
    });
  });

  // Unified Cold-Tier dataset catalog (Garage S3 Parquet + confined local cold archive)
  apiRouter.get('/datasets', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = ColdDatasetsQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query parameters', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const q = parsed.data;
    const siteId = q.siteId?.trim() || undefined;
    try {
      const catalog = await coldDatasetStore.listDatasets({
        siteId,
        source: q.source ?? 'all',
        format: q.format,
      });
      res.json(catalog);
    } catch (err) {
      logInternalError(err, 'Cold dataset catalog query failed', requestId);
      res.status(503).json({ error: 'Unable to list cold datasets.', requestId });
    }
  });

  // Create a local cold-archive snapshot from current hot/live feature windows
  apiRouter.post('/datasets/snapshot', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = ColdDatasetSnapshotRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid snapshot request', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const body = parsed.data;
    const text = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
    const siteId = text(body.siteId);
    const domain = body.domain;
    const lineId = text(body.lineId);
    const machineId = text(body.machineId);
    const fromDate = body.fromDate && DATE_REGEX.test(body.fromDate.trim()) ? body.fromDate.trim() : undefined;
    const toDate = body.toDate && DATE_REGEX.test(body.toDate.trim()) ? body.toDate.trim() : undefined;
    const includeSimulated = body.includeSimulated === true;
    const sourcePref = body.source ?? 'auto';
    const format = body.format ?? 'ndjson';

    const usePostgres = sourcePref === 'postgres' || (sourcePref === 'auto' && dbStore.isConfigured());
    let rows: MlFeatureRow[];
    if (usePostgres) {
      if (!dbStore.isPostgresActive()) {
        res.status(503).json({ error: 'PostgreSQL is not available', requestId });
        return;
      }
      try {
        // Page through the table; a window written meanwhile can shift a page, so rows are
        // de-duplicated by their key. One row past the limit is enough to refuse.
        const byKey = new Map<string, MlFeatureRow>();
        for (let offset = 0; byKey.size <= SNAPSHOT_MAX_ROWS; offset += SNAPSHOT_PAGE_ROWS) {
          const page = await dbStore.queryFeatureWindows({
            siteId,
            domain,
            lineId,
            machineId,
            fromDate,
            toDate,
            includeSimulated,
            limit: SNAPSHOT_PAGE_ROWS,
            offset,
          });
          for (const row of page) byKey.set(featureRowKey(row), row);
          if (page.length < SNAPSHOT_PAGE_ROWS) break;
        }
        rows = [...byKey.values()];
      } catch (err) {
        logInternalError(err, 'Unable to read feature windows for snapshot', requestId);
        res.status(503).json({ error: 'Unable to read feature windows for snapshot', requestId });
        return;
      }
    } else {
      rows = runManager
        .getFeatureWindows({
          siteId,
          domain,
          lineId,
          machineId,
          fromDate,
          toDate,
          includeSimulated,
        });
    }

    if (rows.length > SNAPSHOT_MAX_ROWS) {
      res.status(413).json({
        error: `More than ${SNAPSHOT_MAX_ROWS} feature windows match these filters. Narrow the date range or the machines, or create several snapshots.`,
        maxRows: SNAPSHOT_MAX_ROWS,
        requestId,
      });
      return;
    }
    if (rows.length === 0) {
      res.status(409).json({
        error: 'No feature windows match the requested filters to create a cold snapshot.',
        requestId,
      });
      return;
    }

    let descriptor: Awaited<ReturnType<typeof coldDatasetStore.createLocalSnapshot>>;
    try {
      descriptor = await coldDatasetStore.createLocalSnapshot(rows, {
        format,
        siteId: siteId ?? rows[0]?.site_id ?? resolveSiteId(),
        datasetVersion: jobConfig.current.datasetVersion,
        label: text(body.label),
      });
    } catch (err) {
      logInternalError(err, 'Cold snapshot creation failed', requestId);
      res.status(500).json({ error: 'Unable to write cold archive snapshot.', requestId });
      return;
    }

    const { actor, actorRole } = resolveActor(req);
    await authAuditManager.recordAudit({
      actor,
      actorRole,
      action: 'dataset.snapshot_created',
      resource: `dataset:${descriptor.id}`,
      status: 'ok',
      requestId,
      details: {
        format: descriptor.format,
        rowCount: descriptor.rowCount,
        sizeBytes: descriptor.sizeBytes,
        siteId: descriptor.siteId,
      },
    });

    res.status(201).json({ dataset: descriptor });
  });

  // Download a Parquet, NDJSON, or CSV dataset from Garage S3 or the confined local cold archive
  apiRouter.get('/datasets/:id/download', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const datasetId = String(req.params.id ?? '').trim();
    if (!datasetId) {
      res.status(400).json({ error: 'Dataset id is required.', requestId });
      return;
    }

    try {
      const payload = await coldDatasetStore.getDatasetForDownload(datasetId);
      if (!payload) {
        res.status(404).json({ error: 'Dataset not found.', requestId });
        return;
      }

      const { actor, actorRole } = resolveActor(req);
      await authAuditManager.recordAudit({
        actor,
        actorRole,
        action: 'dataset.download',
        resource: `dataset:${payload.descriptor.id}`,
        status: 'ok',
        requestId,
        details: {
          source: payload.descriptor.source,
          format: payload.descriptor.format,
          sizeBytes: payload.data.byteLength,
          siteId: payload.descriptor.siteId,
        },
      });

      const safeFilename = payload.filename.replace(/["\\\r\n]/g, '_');
      res.setHeader('Content-Type', payload.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Length', String(payload.data.byteLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Dataset-Source', payload.descriptor.source);
      res.send(payload.data);
    } catch (err) {
      if (err instanceof DatasetTooLargeError) {
        res.status(413).json({ error: err.message, requestId });
        return;
      }
      logInternalError(err, 'Dataset download failed', requestId);
      res.status(502).json({ error: 'Unable to download dataset from cold storage.', requestId });
    }
  });
}
