import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ColdDatasetDescriptor, ColdDatasetsResponse, MachineDomain } from '../types/pipeline';
import {
  ERP_INPUT_COMPACT_CLASS,
  ERP_SEGMENTED_GROUP_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../theme/tokens';
import { formatPlantTimestamp } from '../utils/formatters';
import { downloadApiFile, fetchApiJson } from '../utils/apiJson';
import {
  Button,
  DataTable,
  DEFAULT_TABLE_PAGE_SIZE,
  paginateItems,
  SectionCard,
  SectionHeader,
  StatusBanner,
} from './ui';

interface FleetExportBiPanelProps {
  availableLines: string[];
  canWriteConfig: boolean;
}

type HotExportFormat = 'csv' | 'ndjson' | 'json';
type SnapshotFormat = 'ndjson' | 'csv';
type BiToolTab = 'powerbi' | 'grafana';
type BiEndpointTarget = 'ba_kpi' | 'features';

interface FeaturesPreviewResponse {
  dataSource: 'postgres' | 'live-snapshot';
  rowCount: number;
  pagination: { limit: number; offset: number; hasMore: boolean };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FleetExportBiPanel({ availableLines, canWriteConfig }: FleetExportBiPanelProps) {
  const { t } = useTranslation('operations');

  // Hot-tier export filters
  const [siteId, setSiteId] = useState('');
  const [domain, setDomain] = useState<'ALL' | MachineDomain>('ALL');
  const [lineId, setLineId] = useState('ALL');
  const [machineId, setMachineId] = useState('');
  const [windowMinutes, setWindowMinutes] = useState<'ALL' | '1' | '5' | '15'>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [anomalousOnly, setAnomalousOnly] = useState(false);
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [hotFormat, setHotFormat] = useState<HotExportFormat>('csv');
  const [isDownloadingHot, setIsDownloadingHot] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<FeaturesPreviewResponse | null>(null);
  const [isCheckingPreview, setIsCheckingPreview] = useState(false);

  // Cold-tier catalog & snapshot state
  const [catalog, setCatalog] = useState<ColdDatasetsResponse | null>(null);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [datasetsPage, setDatasetsPage] = useState(1);
  const [downloadingDatasetId, setDownloadingDatasetId] = useState<string | null>(null);

  const [snapshotFormat, setSnapshotFormat] = useState<SnapshotFormat>('ndjson');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [isCreatingSnapshot, setIsCreatingSnapshot] = useState(false);

  // Feedback banner
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // BI snippets state
  const [biTool, setBiTool] = useState<BiToolTab>('powerbi');
  const [biTarget, setBiTarget] = useState<BiEndpointTarget>('ba_kpi');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const buildHotQueryParams = useCallback(
    (overrides?: { format?: HotExportFormat; limit?: number }) => {
      const params = new URLSearchParams();
      if (siteId.trim()) params.set('siteId', siteId.trim());
      if (domain !== 'ALL') params.set('domain', domain);
      if (lineId !== 'ALL') params.set('lineId', lineId);
      if (machineId.trim()) params.set('machineId', machineId.trim());
      if (windowMinutes !== 'ALL') params.set('windowMinutes', windowMinutes);
      if (fromDate) params.set('fromDate', fromDate);
      if (toDate) params.set('toDate', toDate);
      if (anomalousOnly) params.set('anomalousOnly', 'true');
      if (includeSimulated) params.set('includeSimulated', 'true');
      if (overrides?.format) params.set('format', overrides.format);
      if (overrides?.limit !== undefined) params.set('limit', String(overrides.limit));
      return params;
    },
    [anomalousOnly, domain, fromDate, includeSimulated, lineId, machineId, siteId, toDate, windowMinutes]
  );

  const loadCatalog = useCallback(async () => {
    setIsLoadingCatalog(true);
    setCatalogError(null);
    const result = await fetchApiJson<ColdDatasetsResponse>('/api/v1/datasets');
    if (result.ok) {
      setCatalog(result.data);
    } else {
      setCatalogError(result.error);
    }
    setIsLoadingCatalog(false);
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleCheckHotPreview = async () => {
    setIsCheckingPreview(true);
    setBanner(null);
    const params = buildHotQueryParams({ format: 'json', limit: 250 });
    const result = await fetchApiJson<FeaturesPreviewResponse>(`/api/v1/features?${params.toString()}`);
    if (result.ok) {
      setPreviewInfo(result.data);
    } else {
      setBanner({ kind: 'err', text: result.error });
    }
    setIsCheckingPreview(false);
  };

  const handleDownloadHotFeatures = async () => {
    setIsDownloadingHot(true);
    setBanner(null);
    try {
      const params = buildHotQueryParams({ format: hotFormat, limit: 5000 });
      const ext = hotFormat === 'ndjson' ? 'ndjson' : hotFormat;
      await downloadApiFile(`/api/v1/features?${params.toString()}`, `plclake_features.${ext}`);
      setBanner({
        kind: 'ok',
        text: t('fleet.exportBi.hotDownloadOk', { format: hotFormat.toUpperCase() }),
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('fleet.exportBi.downloadFailed'),
      });
    } finally {
      setIsDownloadingHot(false);
    }
  };

  const handleCreateSnapshot = async () => {
    if (!canWriteConfig) return;
    setIsCreatingSnapshot(true);
    setBanner(null);
    const body: Record<string, unknown> = {
      format: snapshotFormat,
      includeSimulated,
    };
    if (siteId.trim()) body.siteId = siteId.trim();
    if (domain !== 'ALL') body.domain = domain;
    if (lineId !== 'ALL') body.lineId = lineId;
    if (machineId.trim()) body.machineId = machineId.trim();
    if (fromDate) body.fromDate = fromDate;
    if (toDate) body.toDate = toDate;
    if (snapshotLabel.trim()) body.label = snapshotLabel.trim();

    const result = await fetchApiJson<{ dataset: ColdDatasetDescriptor }>('/api/v1/datasets/snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (result.ok) {
      setSnapshotLabel('');
      setBanner({
        kind: 'ok',
        text: t('fleet.exportBi.snapshotCreated', {
          name: result.data.dataset.name,
          rows: result.data.dataset.rowCount ?? 0,
        }),
      });
      await loadCatalog();
    } else {
      setBanner({ kind: 'err', text: result.error });
    }
    setIsCreatingSnapshot(false);
  };

  const handleDownloadDataset = async (dataset: ColdDatasetDescriptor) => {
    setDownloadingDatasetId(dataset.id);
    setBanner(null);
    try {
      await downloadApiFile(dataset.downloadPath, dataset.name);
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('fleet.exportBi.downloadFailed'),
      });
    } finally {
      setDownloadingDatasetId(null);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const biEndpointUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (siteId.trim()) params.set('siteId', siteId.trim());
    if (domain !== 'ALL') params.set('domain', domain);
    if (lineId !== 'ALL') params.set('lineId', lineId);
    if (machineId.trim()) params.set('machineId', machineId.trim());
    if (fromDate) params.set('fromDate', fromDate);
    if (toDate) params.set('toDate', toDate);
    if (biTarget === 'features' && windowMinutes !== 'ALL') params.set('windowMinutes', windowMinutes);
    if (biTarget === 'features' && anomalousOnly) params.set('anomalousOnly', 'true');
    if (includeSimulated) params.set('includeSimulated', 'true');
    params.set('format', 'csv');
    const path = biTarget === 'ba_kpi' ? '/api/v1/ba/kpi' : '/api/v1/features';
    return `${origin}${path}?${params.toString()}`;
  }, [
    anomalousOnly,
    biTarget,
    domain,
    fromDate,
    includeSimulated,
    lineId,
    machineId,
    origin,
    siteId,
    toDate,
    windowMinutes,
  ]);

  const powerBiSnippet = useMemo(
    () =>
      [
        'let',
        `  ApiUrl = "${biEndpointUrl}",`,
        '  ApiKey = "<YOUR_BI_READ_API_KEY>",',
        '  RawResponse = Web.Contents(',
        '    ApiUrl,',
        '    [Headers = [#"X-API-Key" = ApiKey]]',
        '  ),',
        '  ParsedCsv = Csv.Document(RawResponse, [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),',
        '  PromotedHeaders = Table.PromoteHeaders(ParsedCsv, [PromoteAllScalars = true])',
        'in',
        '  PromotedHeaders',
      ].join('\n'),
    [biEndpointUrl]
  );

  const grafanaSqlSnippet = useMemo(() => {
    const whereClauses: string[] = ['1 = 1'];
    if (siteId.trim()) {
      whereClauses.push(`site_id = '${siteId.trim().replace(/'/g, "''")}'`);
    }
    if (domain !== 'ALL') {
      whereClauses.push(`domain = '${domain}'`);
    }
    if (lineId !== 'ALL') {
      whereClauses.push(`line_id = '${lineId.replace(/'/g, "''")}'`);
    }
    if (machineId.trim()) {
      whereClauses.push(`machine_id = '${machineId.trim().replace(/'/g, "''")}'`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      whereClauses.push(`dt >= '${fromDate}'::date`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      whereClauses.push(`dt <= '${toDate}'::date`);
    }
    if (biTarget === 'ba_kpi') {
      return [
        '-- Grafana PostgreSQL datasource (vw_ba_controllo_gestione_daily)',
        'SELECT',
        '  dt AS "time",',
        '  site_id,',
        '  line_id,',
        '  machine_id,',
        '  availability_oee_pct,',
        '  estimated_energy_kwh,',
        '  estimated_gas_volume_nm3,',
        '  anomalous_windows',
        'FROM vw_ba_controllo_gestione_daily',
        `WHERE ${whereClauses.join('\n  AND ')}`,
        'ORDER BY dt DESC, machine_id ASC',
        'LIMIT 1000;',
      ].join('\n');
    }
    const featureClauses = [...whereClauses];
    if (windowMinutes !== 'ALL') {
      featureClauses.push(`window_minutes = ${Number(windowMinutes)}`);
    }
    if (anomalousOnly) {
      featureClauses.push('is_anomalous_window = 1');
    }
    if (!includeSimulated) {
      featureClauses.push('is_simulated = FALSE');
    }
    return [
      '-- Grafana PostgreSQL datasource (ml_machine_features)',
      'SELECT',
      '  window_start AS "time",',
      '  site_id,',
      '  line_id,',
      '  machine_id,',
      '  primary_metric_mean,',
      '  temp_mean,',
      '  availability_pct,',
      '  is_anomalous_window',
      'FROM ml_machine_features',
      `WHERE ${featureClauses.join('\n  AND ')}`,
      'ORDER BY window_start DESC',
      'LIMIT 1000;',
    ].join('\n');
  }, [
    anomalousOnly,
    biTarget,
    domain,
    fromDate,
    includeSimulated,
    lineId,
    machineId,
    siteId,
    toDate,
    windowMinutes,
  ]);

  const activeSnippet = biTool === 'powerbi' ? powerBiSnippet : grafanaSqlSnippet;

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setBanner({ kind: 'err', text: t('fleet.exportBi.copyFailed') });
    }
  };

  const datasets = catalog?.datasets ?? [];
  const { pageItems: pagedDatasets, safePage: safeDatasetsPage } = paginateItems(
    datasets,
    datasetsPage,
    DEFAULT_TABLE_PAGE_SIZE
  );

  const s3StatusLabel = useMemo(() => {
    const status = catalog?.storage.s3Status;
    if (status === 'connected') {
      return t('fleet.exportBi.storageS3Connected', { bucket: catalog?.storage.s3Bucket ?? '' });
    }
    if (status === 'unreachable') {
      return t('fleet.exportBi.storageS3Unreachable');
    }
    return t('fleet.exportBi.storageS3NotConfigured');
  }, [catalog, t]);

  return (
    <div className="space-y-4">
      {banner && (
        <StatusBanner
          kind={banner.kind === 'ok' ? 'ok' : 'err'}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Block 1: Hot-tier granular feature window export */}
      <SectionCard>
        <SectionHeader
          title={t('fleet.exportBi.hotTitle')}
          subtitle={t('fleet.exportBi.hotSubtitle')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCheckHotPreview()}
                disabled={isCheckingPreview}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingPreview ? 'animate-spin' : ''}`} />
                {t('fleet.exportBi.previewCount')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleDownloadHotFeatures()}
                disabled={isDownloadingHot}
              >
                <Download className="w-3.5 h-3.5" />
                {isDownloadingHot
                  ? t('fleet.exportBi.downloading')
                  : t('fleet.exportBi.downloadFeatures', { format: hotFormat.toUpperCase() })}
              </Button>
            </div>
          }
        />

        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="export-site-id"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldSiteId')}
              </label>
              <input
                id="export-site-id"
                type="text"
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                placeholder={t('fleet.exportBi.placeholderSiteId')}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>

            <div>
              <label
                htmlFor="export-domain"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldDomain')}
              </label>
              <select
                id="export-domain"
                value={domain}
                onChange={(e) => setDomain(e.target.value as 'ALL' | MachineDomain)}
                className={ERP_INPUT_COMPACT_CLASS}
              >
                <option value="ALL">{t('fleet.exportBi.allDomains')}</option>
                <option value="manufacturing">manufacturing</option>
                <option value="gas-metering">gas-metering</option>
                <option value="power-generation">power-generation</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="export-line-id"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldLineId')}
              </label>
              <select
                id="export-line-id"
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              >
                {availableLines.map((line) => (
                  <option key={line} value={line}>
                    {line === 'ALL' ? t('fleet.allLines') : line}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="export-machine-id"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldMachineId')}
              </label>
              <input
                id="export-machine-id"
                type="text"
                value={machineId}
                onChange={(e) => setMachineId(e.target.value)}
                placeholder={t('fleet.exportBi.placeholderMachineId')}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>

            <div>
              <label
                htmlFor="export-window-minutes"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldWindowMinutes')}
              </label>
              <select
                id="export-window-minutes"
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(e.target.value as 'ALL' | '1' | '5' | '15')}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              >
                <option value="ALL">{t('fleet.exportBi.allWindows')}</option>
                <option value="1">1 min</option>
                <option value="5">5 min</option>
                <option value="15">15 min</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="export-from-date"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldFromDate')}
              </label>
              <input
                id="export-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>

            <div>
              <label
                htmlFor="export-to-date"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                {t('fleet.exportBi.fieldToDate')}
              </label>
              <input
                id="export-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('fleet.exportBi.fieldFormat')}
              </span>
              <div className={ERP_SEGMENTED_GROUP_CLASS}>
                {(['csv', 'ndjson', 'json'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setHotFormat(fmt)}
                    className={`px-3 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      hotFormat === fmt ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-hairline">
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={anomalousOnly}
                  onChange={(e) => setAnomalousOnly(e.target.checked)}
                  className="rounded border-hairline-strong"
                />
                <span>{t('fleet.exportBi.anomalousOnly')}</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSimulated}
                  onChange={(e) => setIncludeSimulated(e.target.checked)}
                  className="rounded border-hairline-strong"
                />
                <span>{t('fleet.exportBi.includeSimulated')}</span>
              </label>
            </div>

            {previewInfo && (
              <div className="text-[11px] font-mono tabular-nums text-slate-600">
                {t('fleet.exportBi.previewSummary', {
                  count: previewInfo.rowCount,
                  more: previewInfo.pagination.hasMore ? '+' : '',
                  source: previewInfo.dataSource,
                })}
              </div>
            )}
          </div>
        </div>
      </SectionCard>

      {/* Block 2: Cold-tier Parquet & local archive dataset catalog */}
      <SectionCard>
        <SectionHeader
          title={t('fleet.exportBi.coldTitle')}
          subtitle={t('fleet.exportBi.coldSubtitle')}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadCatalog()}
              disabled={isLoadingCatalog}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCatalog ? 'animate-spin' : ''}`} />
              {t('fleet.exportBi.refreshCatalog')}
            </Button>
          }
        />

        <div className="px-4 sm:px-5 py-3 bg-surface border-b border-hairline flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="text-xs text-slate-600 font-mono">
            <span>{s3StatusLabel}</span>
            <span className="mx-2 text-slate-400">·</span>
            <span>{t('fleet.exportBi.localArchiveActive')}</span>
          </div>

          {canWriteConfig && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder={t('fleet.exportBi.snapshotLabelPlaceholder')}
                aria-label={t('fleet.exportBi.snapshotLabelAria')}
                className={`${ERP_INPUT_COMPACT_CLASS} w-44 font-mono`}
              />
              <div className={ERP_SEGMENTED_GROUP_CLASS}>
                {(['ndjson', 'csv'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setSnapshotFormat(fmt)}
                    className={`px-2.5 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      snapshotFormat === fmt
                        ? 'bg-brand text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {fmt.toUpperCase()}
                  </button>
                ))}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCreateSnapshot()}
                disabled={isCreatingSnapshot}
              >
                {isCreatingSnapshot
                  ? t('fleet.exportBi.creatingSnapshot')
                  : t('fleet.exportBi.createSnapshot')}
              </Button>
            </div>
          )}
        </div>

        {catalogError && (
          <div className="p-4">
            <StatusBanner kind="err" message={catalogError} />
          </div>
        )}

        <DataTable
          minWidthClass="min-w-[820px]"
          isLoading={isLoadingCatalog}
          isEmpty={!isLoadingCatalog && datasets.length === 0}
          emptyMessage={t('fleet.exportBi.catalogEmpty')}
          columns={[
            { key: 'name', label: t('fleet.exportBi.colName') },
            { key: 'source', label: t('fleet.exportBi.colSource') },
            { key: 'format', label: t('fleet.exportBi.colFormat') },
            { key: 'site', label: t('fleet.exportBi.colSite') },
            { key: 'rows', label: t('fleet.exportBi.colRows'), align: 'right' },
            { key: 'size', label: t('fleet.exportBi.colSize'), align: 'right' },
            { key: 'created', label: t('fleet.exportBi.colCreated') },
            { key: 'action', label: t('fleet.exportBi.colAction'), align: 'right' },
          ]}
          pagination={
            datasets.length > DEFAULT_TABLE_PAGE_SIZE
              ? {
                  totalItems: datasets.length,
                  currentPage: safeDatasetsPage,
                  pageSize: DEFAULT_TABLE_PAGE_SIZE,
                  onPageChange: setDatasetsPage,
                  itemLabel: t('fleet.exportBi.datasetsItemLabel'),
                }
              : undefined
          }
        >
          {pagedDatasets.map((ds) => (
            <tr key={ds.id} className={ERP_TABLE_ROW_TONE_CLASS.default}>
              <td className="px-4 py-2.5 font-mono font-medium text-ink">
                <div>{ds.name}</div>
                {ds.fromDate && ds.toDate && (
                  <div className="text-[11px] text-slate-500">
                    {ds.fromDate} — {ds.toDate}
                  </div>
                )}
                {ds.simulatedRowCount !== null && ds.simulatedRowCount > 0 && (
                  <div className="mt-0.5 text-[11px] font-sans font-medium text-amber-700 dark:text-amber-400">
                    {t('fleet.exportBi.simulatedRows', {
                      count: ds.simulatedRowCount,
                      total: ds.rowCount ?? ds.simulatedRowCount,
                    })}
                  </div>
                )}
              </td>
              <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                {ds.source === 'garage-s3'
                  ? t('fleet.exportBi.sourceGarageS3')
                  : t('fleet.exportBi.sourceLocalArchive')}
              </td>
              <td className="px-4 py-2.5 font-mono uppercase text-[11px] text-slate-700">
                {ds.format}
              </td>
              <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">{ds.siteId}</td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {ds.rowCount === null ? '--' : ds.rowCount.toLocaleString()}
              </td>
              <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                {formatBytes(ds.sizeBytes)}
              </td>
              <td className="px-4 py-2.5 font-mono tabular-nums text-[11px] text-slate-500">
                {formatPlantTimestamp(ds.createdAt)}
              </td>
              <td className="px-4 py-2.5 text-right">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleDownloadDataset(ds)}
                  disabled={downloadingDatasetId === ds.id}
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('fleet.exportBi.downloadBtn')}
                </Button>
              </td>
            </tr>
          ))}
        </DataTable>
      </SectionCard>

      {/* Block 3: Ready-to-copy BI snippets for Power BI & Grafana */}
      <SectionCard>
        <SectionHeader
          title={t('fleet.exportBi.biTitle')}
          subtitle={t('fleet.exportBi.biSubtitle')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className={ERP_SEGMENTED_GROUP_CLASS}>
                <button
                  type="button"
                  onClick={() => setBiTool('powerbi')}
                  className={`px-3 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    biTool === 'powerbi' ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Power BI (M)
                </button>
                <button
                  type="button"
                  onClick={() => setBiTool('grafana')}
                  className={`px-3 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    biTool === 'grafana' ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Grafana (PostgreSQL)
                </button>
              </div>
              <div className={ERP_SEGMENTED_GROUP_CLASS}>
                <button
                  type="button"
                  onClick={() => setBiTarget('ba_kpi')}
                  className={`px-3 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    biTarget === 'ba_kpi'
                      ? 'bg-brand text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  /ba/kpi
                </button>
                <button
                  type="button"
                  onClick={() => setBiTarget('features')}
                  className={`px-3 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    biTarget === 'features'
                      ? 'bg-brand text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  /features
                </button>
              </div>
            </div>
          }
        />

        <div className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-mono break-all">{biEndpointUrl}</span>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCopy('url', biEndpointUrl)}
              >
                {copiedKey === 'url' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedKey === 'url' ? t('fleet.exportBi.copied') : t('fleet.exportBi.copyUrl')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleCopy('snippet', activeSnippet)}
              >
                {copiedKey === 'snippet' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedKey === 'snippet'
                  ? t('fleet.exportBi.copied')
                  : t('fleet.exportBi.copySnippet')}
              </Button>
            </div>
          </div>

          <pre className="p-3.5 rounded-md border border-hairline bg-table-head text-[11px] leading-relaxed font-mono text-ink overflow-x-auto">
            <code>{activeSnippet}</code>
          </pre>

          <p className="text-[11px] text-slate-500">{t('fleet.exportBi.biAuthHint')}</p>
        </div>
      </SectionCard>
    </div>
  );
}
