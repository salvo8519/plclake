import type { Router } from 'express';
import { BaKpiQuerySchema, formatZodIssues, projectRowFields } from '../../apiSchemas.ts';
import { BA_KPI_DEFAULT_LIMIT } from '../../db.ts';
import { sanitizeCsvCell } from '../../utils/persistence.ts';
import { getRequestContext, logInternalError } from '../requestInput.ts';
import type { HttpContext } from '../context.ts';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Business analytics: controllo di gestione KPIs (JSON and formula-safe CSV) for Power BI and Grafana. */
export function registerAnalyticsRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { dbStore, runManager, jobConfig, requireScope } = ctx;

  apiRouter.get('/ba/kpi', requireScope('read'), async (req, res) => {
    const { requestId } = getRequestContext(req, res);
    const parsed = BaKpiQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid query parameters', requestId, issues: formatZodIssues(parsed.error) });
      return;
    }
    const q = parsed.data;
    const text = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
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
      const all = runManager.getBusinessAnalyticsKpis({ machineType, domain, lineId, machineId, includeSimulated }).filter(
        (r) => (!fromDate || r.dt >= fromDate) && (!toDate || r.dt <= toDate)
      );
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
      res.setHeader('X-Has-More', String(hasMore));
      res.send(lines.join('\n'));
      return;
    }

    res.json({
      generatedAt: new Date().toISOString(),
      dataSource,
      datasetVersion: jobConfig.current.datasetVersion,
      filters: {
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
}
