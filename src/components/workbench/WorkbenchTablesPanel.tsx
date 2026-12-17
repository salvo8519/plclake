import { useMemo, type RefObject } from 'react';
import { Download, Eye, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  ERP_INPUT_COMPACT_CLASS,
  ERP_SEGMENTED_GROUP_CLASS,
  ERP_TABLE_CUE_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../../theme/tokens';
import type {
  JobConfig,
  LiveLogFeedEntry,
  LiveRunSnapshot,
  LogSegmentInfo,
  MlFeatureRow,
  QuarantineRecord,
} from '../../types/pipeline';
import { formatBytes, formatPlantTimestamp } from '../../utils/formatters';
import { formatFeatureCell, type FeatureCellLabels } from '../featureCells';
import { Button, DataTable, type DataTableColumn, SectionCard, StatusIndicator } from '../ui';
import type { InspectedRecord } from './WorkbenchRecordInspectorDrawer';

export type WorkbenchDataTab = 'live_logs' | 'features' | 'quarantine' | 'segments';
export type LogLevelFilter = 'ALL' | 'INFO' | 'WARN' | 'ERROR' | 'QUARANTINE';

const FIELD_LABELS: Record<string, string> = {
  machine_id: 'Machine',
  line_id: 'Line',
  machine_type: 'PLC Type',
  domain: 'Domain',
  window_start: 'Window Start',
  sample_count: 'Samples',
  valid_sample_ratio: 'Valid %',
  temp_mean: 'Temp Mean',
  temp_max: 'Temp Max',
  primary_metric_mean: 'Primary Mean',
  primary_metric_p95: 'Primary p95',
  primary_metric_max: 'Primary Max',
  secondary_metric_mean: 'Secondary Mean',
  vibration_p95: 'Vib p95',
  cycle_ms_mean: 'Cycle (ms)',
  fault_count: 'Faults',
  time_in_fault_sec: 'Fault (s)',
  is_anomalous_window: 'Anomalous (t)',
  will_fail_next_window: 'Lead (t+1)',
  custom_metrics_avg: 'Extra Channels',
};

const RIGHT_ALIGN_FIELDS = new Set([
  'sample_count',
  'valid_sample_ratio',
  'temp_mean',
  'temp_max',
  'primary_metric_mean',
  'primary_metric_p95',
  'primary_metric_max',
  'secondary_metric_mean',
  'vibration_p95',
  'cycle_ms_mean',
  'fault_count',
  'time_in_fault_sec',
  'is_anomalous_window',
  'will_fail_next_window',
]);

interface WorkbenchTablesPanelProps {
  activeTab: WorkbenchDataTab;
  liveRun: LiveRunSnapshot | null;
  jobConfig: JobConfig;
  storageLabel: string;
  tableScrollRef: RefObject<HTMLDivElement | null>;
  inspectedRecord: InspectedRecord | null;
  onInspectRecord: (record: InspectedRecord) => void;
  // Logs state
  logSearchQuery: string;
  onLogSearchChange: (val: string) => void;
  logLevelFilter: LogLevelFilter;
  onLogLevelFilterChange: (lvl: LogLevelFilter) => void;
  filteredLogsCount: number;
  pagedLogs: LiveLogFeedEntry[];
  safeLogsPage: number;
  onLogsPageChange: (page: number) => void;
  // Features state
  machineQuery: string;
  onMachineQueryChange: (val: string) => void;
  anomalyFilter: 'all' | 'anomalous' | 'nominal';
  onAnomalyFilterChange: (mode: 'all' | 'anomalous' | 'nominal') => void;
  visibleColumns: string[];
  activeFeaturesCount: number;
  filteredFeaturesCount: number;
  pagedFeatures: MlFeatureRow[];
  safeFeaturesPage: number;
  onFeaturesPageChange: (page: number) => void;
  activePartitions: string[];
  onExportFeaturesCsv: () => void;
  // Quarantine state
  activeQuarantineCount: number;
  pagedQuarantine: QuarantineRecord[];
  safeQuarantinePage: number;
  onQuarantinePageChange: (page: number) => void;
  // Segments state
  activeSegmentsCount: number;
  pagedSegments: LogSegmentInfo[];
  safeSegmentsPage: number;
  onSegmentsPageChange: (page: number) => void;
  // Shared page size
  tablePageSize: number;
  onTablePageSizeChange: (nextSize: number) => void;
}

export function WorkbenchTablesPanel({
  activeTab,
  liveRun,
  jobConfig,
  storageLabel,
  tableScrollRef,
  inspectedRecord,
  onInspectRecord,
  logSearchQuery,
  onLogSearchChange,
  logLevelFilter,
  onLogLevelFilterChange,
  filteredLogsCount,
  pagedLogs,
  safeLogsPage,
  onLogsPageChange,
  machineQuery,
  onMachineQueryChange,
  anomalyFilter,
  onAnomalyFilterChange,
  visibleColumns,
  activeFeaturesCount,
  filteredFeaturesCount,
  pagedFeatures,
  safeFeaturesPage,
  onFeaturesPageChange,
  activePartitions,
  onExportFeaturesCsv,
  activeQuarantineCount,
  pagedQuarantine,
  safeQuarantinePage,
  onQuarantinePageChange,
  activeSegmentsCount,
  pagedSegments,
  safeSegmentsPage,
  onSegmentsPageChange,
  tablePageSize,
  onTablePageSizeChange,
}: WorkbenchTablesPanelProps) {
  const { t } = useTranslation(['operations', 'common']);

  const featureCellLabels: FeatureCellLabels = useMemo(
    () => ({
      anomalousYes: t('operations:workbench.featuresTable.anomalousYes'),
      anomalousNo: t('operations:workbench.featuresTable.anomalousNo'),
      leadOpen: t('operations:workbench.featuresTable.leadOpen'),
      leadFail: t('operations:workbench.featuresTable.leadFail'),
      leadNominal: t('operations:workbench.featuresTable.leadNominal'),
    }),
    [t]
  );

  const logColumns: DataTableColumn[] = useMemo(
    () => [
      { key: 'seq', label: t('operations:workbench.logsTable.colSeq'), align: 'right', className: 'w-16 px-3' },
      { key: 'timestamp', label: t('operations:workbench.logsTable.colTimestamp'), className: 'px-3' },
      { key: 'machine', label: t('operations:workbench.logsTable.colMachine'), className: 'px-3' },
      { key: 'level', label: t('operations:workbench.logsTable.colLevel'), className: 'px-3' },
      { key: 'state', label: t('operations:workbench.logsTable.colState'), className: 'px-3' },
      { key: 'temp', label: t('operations:workbench.logsTable.colTemp'), align: 'right', className: 'px-3' },
      { key: 'primary', label: t('operations:workbench.logsTable.colPrimary'), align: 'right', className: 'px-3' },
      { key: 'payload', label: t('operations:workbench.logsTable.colPayload'), className: 'px-3' },
    ],
    [t]
  );

  const featureColumns: DataTableColumn[] = useMemo(
    () =>
      visibleColumns.map((col) => ({
        key: col,
        label: t(`operations:workbench.fieldLabels.${col}`, {
          defaultValue: FIELD_LABELS[col] ?? col,
        }),
        align: RIGHT_ALIGN_FIELDS.has(col) ? 'right' : 'left',
        className: 'px-3 whitespace-nowrap',
      })),
    [t, visibleColumns]
  );

  const quarantineColumns: DataTableColumn[] = useMemo(
    () => [
      { key: 'id', label: t('operations:workbench.quarantineTable.colId'), className: 'px-3' },
      { key: 'at', label: t('operations:workbench.quarantineTable.colAt'), className: 'px-3' },
      { key: 'source', label: t('operations:workbench.quarantineTable.colSource'), className: 'px-3' },
      { key: 'reason', label: t('operations:workbench.quarantineTable.colReason'), className: 'px-3' },
      { key: 'payload', label: t('operations:workbench.quarantineTable.colPayload'), className: 'px-3' },
    ],
    [t]
  );

  const segmentColumns: DataTableColumn[] = useMemo(
    () => [
      { key: 'file', label: t('operations:workbench.segmentsTable.colFile'), className: 'px-3' },
      { key: 'rotated', label: t('operations:workbench.segmentsTable.colRotatedAt'), className: 'px-3' },
      { key: 'lines', label: t('operations:workbench.segmentsTable.colLines'), align: 'right', className: 'px-3' },
      { key: 'size', label: t('operations:workbench.segmentsTable.colSize'), align: 'right', className: 'px-3' },
      {
        key: 'objectKey',
        label: t('operations:workbench.segmentsTable.colObjectKey', { storage: storageLabel }),
        className: 'px-3',
      },
    ],
    [storageLabel, t]
  );

  return (
    <SectionCard>
      {(activeTab === 'live_logs' || activeTab === 'features' || liveRun) && (
        <div className="px-4 sm:px-5 py-3 bg-surface border-b border-hairline flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {activeTab === 'live_logs' && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={logSearchQuery}
                    onChange={(e) => onLogSearchChange(e.target.value)}
                    placeholder={t('operations:workbench.filters.logSearchPlaceholder')}
                    aria-label={t('operations:workbench.filters.logSearchAria')}
                    className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
                  />
                </div>

                <div
                  role="group"
                  aria-label={t('operations:workbench.filters.logLevelAria')}
                  className={`${ERP_SEGMENTED_GROUP_CLASS} max-w-full overflow-x-auto`}
                >
                  {(['ALL', 'INFO', 'WARN', 'ERROR', 'QUARANTINE'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onLogLevelFilterChange(lvl)}
                      className={`px-3 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        logLevelFilter === lvl
                          ? 'bg-brand text-white'
                          : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                      }`}
                    >
                      {lvl === 'ALL' ? t('operations:workbench.filters.logLevelAll') : lvl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-600 tabular-nums whitespace-nowrap">
                <span className="text-slate-500 hidden md:inline">
                  {t('operations:workbench.logsTable.clickToInspectHint')}
                </span>
                <span>
                  {t('operations:workbench.filters.showingLogs', {
                    shown: filteredLogsCount,
                    total: liveRun?.recentLogs.length ?? 0,
                  })}
                </span>
              </div>
            </>
          )}

          {activeTab === 'features' && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={machineQuery}
                    onChange={(e) => onMachineQueryChange(e.target.value)}
                    placeholder={t('operations:workbench.filters.machineSearchPlaceholder')}
                    aria-label={t('operations:workbench.filters.machineSearchAria')}
                    className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
                  />
                </div>

                <div
                  role="group"
                  aria-label={t('operations:workbench.filters.windowStatusAria')}
                  className={`${ERP_SEGMENTED_GROUP_CLASS} max-w-full overflow-x-auto`}
                >
                  {(
                    [
                      { id: 'all' as const, label: t('operations:workbench.filters.statusAll') },
                      { id: 'anomalous' as const, label: t('operations:workbench.filters.statusAnomalous') },
                      { id: 'nominal' as const, label: t('operations:workbench.filters.statusNominal') },
                    ]
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onAnomalyFilterChange(mode.id)}
                      className={`px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        anomalyFilter === mode.id
                          ? 'bg-brand text-white'
                          : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 w-full lg:w-auto shrink-0">
                <span className="text-[11px] font-mono text-slate-600 tabular-nums whitespace-nowrap">
                  {t('operations:workbench.filters.showingWindows', {
                    shown: filteredFeaturesCount,
                    total: activeFeaturesCount,
                  })}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onExportFeaturesCsv}
                  disabled={activeFeaturesCount === 0}
                  title={t('operations:workbench.filters.exportCsvCols', { count: visibleColumns.length })}
                  className="w-full sm:w-auto"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('operations:workbench.filters.exportCsv')}
                </Button>
              </div>
            </>
          )}

          {activeTab === 'quarantine' && (
            <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums">
              <span>{t('operations:workbench.filters.quarantineHint')}</span>
              <span>
                {t('operations:workbench.filters.quarantineCount', { count: activeQuarantineCount })}
              </span>
            </div>
          )}

          {activeTab === 'segments' && (
            <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums">
              <span>
                {t('operations:workbench.filters.segmentsHint', {
                  lines: jobConfig.rotateMaxLines.toLocaleString(),
                })}
              </span>
              <span>
                {t('operations:workbench.filters.segmentsCount', { count: activeSegmentsCount })}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Live Log Stream */}
      {activeTab === 'live_logs' && (
        <div ref={tableScrollRef}>
          <DataTable
            columns={logColumns}
            minWidthClass="min-w-[980px]"
            scrollClassName="max-h-[580px] overflow-y-auto"
            stickyHeader
            isEmpty={!liveRun || filteredLogsCount === 0}
            emptyMessage={
              !liveRun
                ? t('operations:workbench.logsTable.emptyNoRun')
                : t('operations:workbench.logsTable.emptyFiltered')
            }
            pagination={
              liveRun && filteredLogsCount > 0
                ? {
                    currentPage: safeLogsPage,
                    totalItems: filteredLogsCount,
                    pageSize: tablePageSize,
                    maxVisiblePages: 3,
                    onPageChange: onLogsPageChange,
                    onPageSizeChange: onTablePageSizeChange,
                    itemLabel: t('operations:workbench.pagination.lines'),
                  }
                : undefined
            }
          >
            {pagedLogs.map((entry) => {
              const isSelected =
                inspectedRecord?.kind === 'log' &&
                inspectedRecord.entry.seq === entry.seq &&
                inspectedRecord.entry.timestamp === entry.timestamp;

              const rowToneClass = isSelected
                ? ERP_TABLE_ROW_TONE_CLASS.selected
                : entry.quarantined
                  ? ERP_TABLE_ROW_TONE_CLASS.warn
                  : entry.level === 'ERROR'
                    ? ERP_TABLE_ROW_TONE_CLASS.danger
                    : ERP_TABLE_ROW_TONE_CLASS.default;

              const levelTone =
                entry.level === 'ERROR'
                  ? 'danger'
                  : entry.level === 'WARN' || entry.level === 'QUARANTINE'
                    ? 'warn'
                    : 'ok';

              return (
                <tr
                  key={`${entry.seq}-${entry.timestamp}`}
                  tabIndex={0}
                  onClick={() => onInspectRecord({ kind: 'log', entry })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectRecord({ kind: 'log', entry });
                    }
                  }}
                  className={`group font-mono cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${rowToneClass}`}
                >
                  <td className="py-1.5 px-3 text-right text-slate-500 tabular-nums">
                    #{entry.seq}
                  </td>
                  <td className="py-1.5 px-3 text-slate-700 tabular-nums whitespace-nowrap">
                    {formatPlantTimestamp(entry.timestamp)}
                  </td>
                  <td className="py-1.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                    {entry.machine_id} · {entry.machine_type}
                  </td>
                  <td className="py-1.5 px-3 whitespace-nowrap">
                    <StatusIndicator tone={levelTone} label={entry.level} />
                  </td>
                  <td className="py-1.5 px-3 text-slate-800 whitespace-nowrap">
                    {entry.quarantined
                      ? t('operations:workbench.logsTable.corruptState', { reason: entry.error_reason })
                      : entry.state}
                  </td>
                  <td className="py-1.5 px-3 text-right text-slate-800 tabular-nums">
                    {entry.temp_c !== null ? entry.temp_c.toFixed(1) : '--'}
                  </td>
                  <td className="py-1.5 px-3 text-right text-slate-800 tabular-nums whitespace-nowrap">
                    {entry.primary_metric_value !== null
                      ? `${entry.primary_metric_value} ${entry.primary_metric_unit ?? ''}`
                      : '--'}
                  </td>
                  <td className="py-1.5 px-3 text-slate-600 max-w-md">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{entry.raw}</span>
                      <span className={`inline-flex items-center gap-1 font-sans shrink-0 ${ERP_TABLE_CUE_CLASS}`}>
                        <Eye className="w-3 h-3" />
                        {t('operations:workbench.logsTable.inspectCue')}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </div>
      )}

      {/* Tab 2: Feature Windows */}
      {activeTab === 'features' && (
        <div ref={tableScrollRef}>
          <DataTable
            columns={featureColumns}
            minWidthClass="min-w-max"
            scrollClassName="max-h-[580px] overflow-y-auto"
            stickyHeader
            isEmpty={filteredFeaturesCount === 0}
            emptyMessage={t('operations:workbench.featuresTable.empty')}
            pagination={
              filteredFeaturesCount > 0
                ? {
                    currentPage: safeFeaturesPage,
                    totalItems: filteredFeaturesCount,
                    pageSize: tablePageSize,
                    maxVisiblePages: 3,
                    onPageChange: onFeaturesPageChange,
                    onPageSizeChange: onTablePageSizeChange,
                    itemLabel: t('operations:workbench.pagination.featureWindows'),
                  }
                : undefined
            }
          >
            {pagedFeatures.map((row) => {
              const rowToneClass =
                row.is_anomalous_window === 1
                  ? ERP_TABLE_ROW_TONE_CLASS.danger
                  : row.will_fail_next_window === 1
                    ? ERP_TABLE_ROW_TONE_CLASS.warn
                    : ERP_TABLE_ROW_TONE_CLASS.default;

              return (
                <tr key={`${row.machine_id}-${row.window_start}`} className={rowToneClass}>
                  {visibleColumns.map((col) => {
                    const val = formatFeatureCell(row, col, featureCellLabels);
                    const isAnom = col === 'is_anomalous_window';
                    const isLead = col === 'will_fail_next_window';

                    if (isAnom) {
                      return (
                        <td key={col} className="py-2 px-3 text-right whitespace-nowrap">
                          <StatusIndicator
                            tone={row.is_anomalous_window === 1 ? 'danger' : 'ok'}
                            label={val}
                          />
                        </td>
                      );
                    }

                    if (isLead) {
                      const leadTone =
                        row.will_fail_next_window === 1
                          ? 'warn'
                          : row.will_fail_next_window === 0
                            ? 'ok'
                            : 'neutral';
                      return (
                        <td key={col} className="py-2 px-3 text-right whitespace-nowrap">
                          <StatusIndicator tone={leadTone} label={val} />
                        </td>
                      );
                    }

                    return (
                      <td
                        key={col}
                        className={`py-2 px-3 font-mono tabular-nums whitespace-nowrap ${
                          RIGHT_ALIGN_FIELDS.has(col) ? 'text-right' : ''
                        } ${col === 'machine_id' ? 'font-semibold text-slate-900' : 'text-slate-800'}`}
                      >
                        {val}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </DataTable>

          {(activePartitions.length > 0 || liveRun?.tieringSummary) && (
            <div className="px-4 py-2.5 border-t border-hairline bg-[#f8f9fb] text-xs text-slate-600 space-y-1">
              {liveRun?.tieringSummary && (
                <div className="font-mono text-[11px] text-slate-700">
                  <span className="font-semibold text-slate-900">
                    {t('operations:workbench.featuresTable.tieringLabel')}
                  </span>{' '}
                  {t('operations:workbench.featuresTable.tieringSummary', {
                    hotLabel: liveRun.tieringSummary.hotStoreLabel,
                    hotDays: liveRun.tieringSummary.hotRetentionDays,
                    coldLabel: liveRun.tieringSummary.coldStoreLabel,
                    coldDays: liveRun.tieringSummary.coldRetentionDays,
                    format: liveRun.tieringSummary.lakehouseFormat,
                    mb: liveRun.tieringSummary.estimatedColdParquetMb,
                    schedule: liveRun.tieringSummary.compactionSchedule,
                  })}
                </div>
              )}
              {activePartitions.length > 0 && (
                <div>
                  <span className="font-medium text-slate-800">
                    {t('operations:workbench.featuresTable.partitionsLabel', { storage: storageLabel })}
                  </span>{' '}
                  <span className="font-mono">{activePartitions.join(', ')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Quarantine Sink */}
      {activeTab === 'quarantine' && (
        <div ref={tableScrollRef}>
          <DataTable
            columns={quarantineColumns}
            minWidthClass="min-w-[860px]"
            scrollClassName="max-h-[580px] overflow-y-auto"
            stickyHeader
            isEmpty={activeQuarantineCount === 0}
            emptyMessage={t('operations:workbench.quarantineTable.empty')}
            pagination={
              activeQuarantineCount > 0
                ? {
                    currentPage: safeQuarantinePage,
                    totalItems: activeQuarantineCount,
                    pageSize: tablePageSize,
                    maxVisiblePages: 3,
                    onPageChange: onQuarantinePageChange,
                    onPageSizeChange: onTablePageSizeChange,
                    itemLabel: t('operations:workbench.pagination.quarantine'),
                  }
                : undefined
            }
          >
            {pagedQuarantine.map((rec, idx) => {
              const isSelected =
                inspectedRecord?.kind === 'quarantine' &&
                inspectedRecord.record.quarantine_id === rec.quarantine_id;
              return (
                <tr
                  key={`${rec.quarantine_id}-${rec.source}-${idx}`}
                  tabIndex={0}
                  onClick={() => onInspectRecord({ kind: 'quarantine', record: rec })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectRecord({ kind: 'quarantine', record: rec });
                    }
                  }}
                  className={`group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${
                    isSelected ? ERP_TABLE_ROW_TONE_CLASS.selected : ERP_TABLE_ROW_TONE_CLASS.warn
                  }`}
                >
                  <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                    {rec.quarantine_id}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {formatPlantTimestamp(rec.quarantined_at)}
                  </td>
                  <td className="py-2 px-3 text-slate-800">{rec.source}</td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <StatusIndicator tone="warn" label={rec.error_reason} />
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-700 max-w-xl">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{rec.raw_payload}</span>
                      <span className={`inline-flex items-center gap-1 font-sans shrink-0 ${ERP_TABLE_CUE_CLASS}`}>
                        <Eye className="w-3 h-3" />
                        {t('operations:workbench.logsTable.inspectCue')}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </div>
      )}

      {/* Tab 4: Rotated Segments */}
      {activeTab === 'segments' && (
        <div ref={tableScrollRef}>
          <DataTable
            columns={segmentColumns}
            minWidthClass="min-w-[820px]"
            scrollClassName="max-h-[580px] overflow-y-auto"
            stickyHeader
            isEmpty={activeSegmentsCount === 0}
            emptyMessage={t('operations:workbench.segmentsTable.empty', {
              lines: (liveRun?.config.rotateMaxLines ?? jobConfig.rotateMaxLines).toLocaleString(),
            })}
            pagination={
              activeSegmentsCount > 0
                ? {
                    currentPage: safeSegmentsPage,
                    totalItems: activeSegmentsCount,
                    pageSize: tablePageSize,
                    maxVisiblePages: 3,
                    onPageChange: onSegmentsPageChange,
                    onPageSizeChange: onTablePageSizeChange,
                    itemLabel: t('operations:workbench.pagination.segments'),
                  }
                : undefined
            }
          >
            {pagedSegments.map((seg) => (
              <tr key={seg.name} className={ERP_TABLE_ROW_TONE_CLASS.default}>
                <td className="py-2 px-3 font-mono font-medium text-slate-900">{seg.name}</td>
                <td className="py-2 px-3 font-mono text-slate-600 tabular-nums">
                  {formatPlantTimestamp(seg.rotatedAt)}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                  {seg.lines.toLocaleString()}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                  {formatBytes(seg.sizeBytes)}
                </td>
                <td className="py-2 px-3 font-mono text-slate-600">{seg.s3Key}</td>
              </tr>
            ))}
          </DataTable>
        </div>
      )}
    </SectionCard>
  );
}
