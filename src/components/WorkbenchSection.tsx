import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Columns3,
  Pause,
  Play,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ERP_INPUT_COMPACT_CLASS } from '../theme/tokens';
import type {
  JobConfig,
  LiveRunConfig,
  LiveRunSnapshot,
  PlcCatalogListResponse,
} from '../types/pipeline';
import { formatClock, formatPlantTime } from '../utils/formatters';
import { LogStreamViewer } from './LogStreamViewer';
import { ActionBar, Button, HIGH_VOLUME_PAGE_SIZE, paginateItems, SectionCard, SectionTabs } from './ui';
import {
  type InspectedRecord,
  WorkbenchRecordInspectorDrawer,
} from './workbench/WorkbenchRecordInspectorDrawer';
import { WorkbenchSchemaDrawer } from './workbench/WorkbenchSchemaDrawer';
import { type LogLevelFilter, WorkbenchTablesPanel } from './workbench/WorkbenchTablesPanel';

interface WorkbenchSectionProps {
  liveRun: LiveRunSnapshot | null;
  jobConfig: JobConfig;
  plcCatalog: PlcCatalogListResponse | null;
  isSimulating: boolean;
  canControlSimulation: boolean;
  initialSelectedPlcType?: string | null;
  onStartLiveRun: (config: LiveRunConfig) => void;
  onControlLiveRun: (action: 'pause' | 'resume' | 'stop') => void;
  onOpenJobConfig: () => void;
  onOpenPlcCatalog: () => void;
}

type WorkbenchTab = 'control' | 'live_logs' | 'features' | 'quarantine' | 'segments';
type StressScenario = 'nominal' | 'degraded' | 'stress';

const SCENARIO_PRESETS: Record<
  StressScenario,
  { faultProbabilityPct: number; malformedRatePct: number; outOfOrderRatePct: number }
> = {
  nominal: { faultProbabilityPct: 5, malformedRatePct: 7, outOfOrderRatePct: 8 },
  degraded: { faultProbabilityPct: 12, malformedRatePct: 10, outOfOrderRatePct: 12 },
  stress: { faultProbabilityPct: 20, malformedRatePct: 15, outOfOrderRatePct: 18 },
};

const CORE_FEATURE_FIELDS = [
  'machine_id',
  'line_id',
  'machine_type',
  'domain',
  'window_start',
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
  'custom_metrics_avg',
];

const DEFAULT_OUTPUT_FIELDS = [
  'machine_id',
  'line_id',
  'machine_type',
  'window_start',
  'sample_count',
  'valid_sample_ratio',
  'temp_mean',
  'temp_max',
  'primary_metric_mean',
  'primary_metric_p95',
  'time_in_fault_sec',
  'is_anomalous_window',
  'will_fail_next_window',
  'custom_metrics_avg',
];

const RESET_OUTPUT_FIELDS = [
  'machine_id',
  'line_id',
  'machine_type',
  'window_start',
  'sample_count',
  'temp_mean',
  'primary_metric_mean',
  'time_in_fault_sec',
  'is_anomalous_window',
  'custom_metrics_avg',
];

export function WorkbenchSection({
  liveRun,
  jobConfig,
  plcCatalog,
  isSimulating,
  canControlSimulation,
  initialSelectedPlcType,
  onStartLiveRun,
  onControlLiveRun,
  onOpenJobConfig,
  onOpenPlcCatalog,
}: WorkbenchSectionProps) {
  const { t } = useTranslation(['operations', 'common']);
  const [durationMinutes, setDurationMinutes] = useState<number>(15);
  const [eventsPerSec, setEventsPerSec] = useState<number>(10);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 10 | 60 | 300>(10);
  const [machineCount, setMachineCount] = useState<number>(4);
  const [scenario, setScenario] = useState<StressScenario>('nominal');
  const [profileMode, setProfileMode] = useState<string>(
    initialSelectedPlcType || jobConfig.machineProfileMode
  );
  const [selectedPlcTypes, setSelectedPlcTypes] = useState<string[]>(
    initialSelectedPlcType ? [initialSelectedPlcType] : []
  );
  const [outputFields, setOutputFields] = useState<string[]>(DEFAULT_OUTPUT_FIELDS);
  const [showSchemaDrawer, setShowSchemaDrawer] = useState(false);
  const [inspectedRecord, setInspectedRecord] = useState<InspectedRecord | null>(null);

  const [activeTab, setActiveTab] = useState<WorkbenchTab>('control');
  const [logLevelFilter, setLogLevelFilter] = useState<LogLevelFilter>('ALL');
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [machineQuery, setMachineQuery] = useState('');
  const [anomalyFilter, setAnomalyFilter] = useState<'all' | 'anomalous' | 'nominal'>('all');
  const [logsPage, setLogsPage] = useState(1);
  const [featuresPage, setFeaturesPage] = useState(1);
  const [quarantinePage, setQuarantinePage] = useState(1);
  const [segmentsPage, setSegmentsPage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState<number>(HIGH_VOLUME_PAGE_SIZE);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const lastRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    const nextId = liveRun?.runId ?? null;
    if (nextId !== lastRunIdRef.current) {
      lastRunIdRef.current = nextId;
      setLogLevelFilter('ALL');
      setLogSearchQuery('');
      setMachineQuery('');
      setAnomalyFilter('all');
      setLogsPage(1);
      setFeaturesPage(1);
      setQuarantinePage(1);
      setSegmentsPage(1);
      setInspectedRecord(null);
      if (tableScrollRef.current) {
        tableScrollRef.current.scrollTop = 0;
        tableScrollRef.current.scrollLeft = 0;
      }
    }
  }, [liveRun?.runId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the filters are the trigger; pagination resets whenever they change.
  useEffect(() => {
    setLogsPage(1);
  }, [logLevelFilter, logSearchQuery]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the filters are the trigger; pagination resets whenever they change.
  useEffect(() => {
    setFeaturesPage(1);
  }, [machineQuery, anomalyFilter]);

  useEffect(() => {
    if (initialSelectedPlcType) {
      setProfileMode(initialSelectedPlcType);
      setSelectedPlcTypes([initialSelectedPlcType]);
    }
  }, [initialSelectedPlcType]);

  useEffect(() => {
    if (!initialSelectedPlcType) {
      setProfileMode(jobConfig.machineProfileMode);
    }
  }, [jobConfig.machineProfileMode, initialSelectedPlcType]);

  const availableFields = useMemo(
    () => plcCatalog?.availableOutputFields ?? CORE_FEATURE_FIELDS,
    [plcCatalog]
  );

  const catalogProfiles = useMemo(() => plcCatalog?.profiles ?? [], [plcCatalog]);
  const activeFeatures = useMemo(() => liveRun?.features ?? [], [liveRun]);
  const activeQuarantine = useMemo(() => liveRun?.quarantineRecords ?? [], [liveRun]);
  const activeSegments = useMemo(() => liveRun?.segments ?? [], [liveRun]);
  const activePartitions = useMemo(() => liveRun?.partitionPaths ?? [], [liveRun]);

  const filteredLogs = useMemo(() => {
    const entries = liveRun?.recentLogs ?? [];
    return entries.filter((entry) => {
      if (logLevelFilter !== 'ALL' && entry.level !== logLevelFilter) return false;
      if (logSearchQuery.trim()) {
        const q = logSearchQuery.trim().toLowerCase();
        return (
          entry.machine_id.toLowerCase().includes(q) ||
          entry.line_id.toLowerCase().includes(q) ||
          entry.state.toLowerCase().includes(q) ||
          entry.raw.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [liveRun, logLevelFilter, logSearchQuery]);

  const filteredFeatures = useMemo(
    () =>
      activeFeatures.filter((row) => {
        if (anomalyFilter === 'anomalous' && row.is_anomalous_window !== 1) return false;
        if (anomalyFilter === 'nominal' && row.is_anomalous_window !== 0) return false;
        if (machineQuery.trim()) {
          const q = machineQuery.trim().toLowerCase();
          return (
            row.machine_id.toLowerCase().includes(q) ||
            row.line_id.toLowerCase().includes(q) ||
            row.machine_type.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [activeFeatures, anomalyFilter, machineQuery]
  );

  const { pageItems: pagedLogs, safePage: safeLogsPage } = paginateItems(
    filteredLogs,
    logsPage,
    tablePageSize
  );
  const { pageItems: pagedFeatures, safePage: safeFeaturesPage } = paginateItems(
    filteredFeatures,
    featuresPage,
    tablePageSize
  );
  const { pageItems: pagedQuarantine, safePage: safeQuarantinePage } = paginateItems(
    activeQuarantine,
    quarantinePage,
    tablePageSize
  );
  const { pageItems: pagedSegments, safePage: safeSegmentsPage } = paginateItems(
    activeSegments,
    segmentsPage,
    tablePageSize
  );

  const handleTablePageSizeChange = (nextSize: number) => {
    setTablePageSize(nextSize);
    setLogsPage(1);
    setFeaturesPage(1);
    setQuarantinePage(1);
    setSegmentsPage(1);
  };

  const visibleColumns = useMemo(() => {
    const chosen = outputFields.filter((f) => availableFields.includes(f));
    return chosen.length > 0
      ? chosen
      : ['machine_id', 'machine_type', 'window_start', 'temp_mean', 'primary_metric_mean'];
  }, [outputFields, availableFields]);

  const exportFeaturesCsv = () => {
    if (activeFeatures.length === 0) return;
    const headers = visibleColumns;
    const esc = (v: unknown) => {
      let text = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csvRows = [
      headers.map(esc).join(','),
      ...activeFeatures.map((row) =>
        headers.map((h) => esc((row as unknown as Record<string, unknown>)[h])).join(',')
      ),
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ml_machine_features_mart.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const toggleOutputField = (field: string) => {
    setOutputFields((prev) => {
      if (prev.includes(field)) {
        return prev.length > 1 ? prev.filter((f) => f !== field) : prev;
      }
      return [...prev, field];
    });
  };

  const togglePlcInMix = (typeId: string) => {
    setSelectedPlcTypes((prev) =>
      prev.includes(typeId) ? prev.filter((id) => id !== typeId) : [...prev, typeId]
    );
  };

  const plannedCalls = durationMinutes * 60 * eventsPerSec;
  const runStatus = liveRun?.status ?? 'stopped';
  const isRunning = runStatus === 'running';
  const isPaused = runStatus === 'paused';

  const preset = SCENARIO_PRESETS[scenario];
  const currentRunConfig: LiveRunConfig = {
    durationMinutes,
    eventsPerSec,
    speedMultiplier,
    windowMinutes: jobConfig.windowMinutes,
    machineCount,
    machinesPerLine: jobConfig.machinesPerLine,
    machineProfileMode: profileMode,
    selectedPlcTypes: selectedPlcTypes.length > 0 ? selectedPlcTypes : undefined,
    outputFields: visibleColumns,
    faultProbabilityPct: preset.faultProbabilityPct,
    malformedRatePct: preset.malformedRatePct,
    outOfOrderRatePct: preset.outOfOrderRatePct,
    rotateMaxLines: jobConfig.rotateMaxLines,
    seed: 42,
    customMachineTopology: jobConfig.customMachineTopology,
    ignoredErrorCodes: jobConfig.ignoredErrorCodes,
    horizonWindows: jobConfig.horizonWindows,
    tempAnomalyThresholdC: jobConfig.tempAnomalyThresholdC,
    vibrationP95Threshold: jobConfig.vibrationP95Threshold,
    minValidSampleRatio: jobConfig.minValidSampleRatio,
    dedupStrategy: jobConfig.dedupStrategy,
    malformedPolicy: jobConfig.malformedPolicy,
    parquetCompression: jobConfig.parquetCompression,
    datasetVersion: jobConfig.datasetVersion,
    partitionLayout: jobConfig.partitionLayout,
    lakehouseFormat: jobConfig.lakehouseFormat,
    hotRetentionDays: jobConfig.hotRetentionDays,
    coldRetentionDays: jobConfig.coldRetentionDays,
    coldStorageEndpoint: jobConfig.coldStorageEndpoint,
    compactionSchedule: jobConfig.compactionSchedule,
    ingestTransport: jobConfig.ingestTransport,
  };

  const hasPendingParams = useMemo(() => {
    if (!liveRun) return false;
    const active = liveRun.config;
    const activeMix = (active.selectedPlcTypes ?? []).slice().sort().join(',');
    const nextMix = selectedPlcTypes.slice().sort().join(',');
    return (
      active.machineProfileMode !== profileMode ||
      activeMix !== nextMix ||
      active.durationMinutes !== durationMinutes ||
      active.eventsPerSec !== eventsPerSec ||
      active.speedMultiplier !== speedMultiplier ||
      active.machineCount !== machineCount ||
      active.faultProbabilityPct !== preset.faultProbabilityPct
    );
  }, [
    liveRun,
    profileMode,
    selectedPlcTypes,
    durationMinutes,
    eventsPerSec,
    speedMultiplier,
    machineCount,
    preset.faultProbabilityPct,
  ]);

  const storageLabel =
    jobConfig.storageTarget === 'garage-s3'
      ? 'Garage S3'
      : jobConfig.storageTarget === 'rustfs-s3'
        ? 'RustFS S3'
        : t('operations:workbench.featuresTable.storageLocal');

  const prevHealthRef = useRef<{ runId: string | null; level: 'idle' | 'stable' | 'degraded' | 'critical' }>({
    runId: null,
    level: 'idle',
  });

  const pipelineHealth = useMemo(() => {
    if (!liveRun || liveRun.totalCallsEmitted === 0) {
      prevHealthRef.current = { runId: liveRun?.runId ?? null, level: 'idle' };
      return {
        level: 'idle' as const,
        label: t('operations:workbench.health.idle'),
        summary: t('operations:workbench.health.idleSummary'),
        labelClass: 'text-slate-600',
      };
    }

    const prevLevel =
      prevHealthRef.current.runId === liveRun.runId ? prevHealthRef.current.level : 'stable';

    const total = Math.max(1, liveRun.totalCallsEmitted);
    const validPct = ((liveRun.validEventsCount / total) * 100).toFixed(1);
    const quarantineRatePct = (liveRun.quarantinedCount / total) * 100;
    const quarantinePct = quarantineRatePct.toFixed(1);
    const totalWindows = liveRun.featureRowsCount;
    const anomalousWindows = liveRun.anomalousWindowsCount;
    const anomalyRatePct = totalWindows > 0 ? (anomalousWindows / totalWindows) * 100 : 0;

    const recentSlice = liveRun.recentLogs;
    const recentFaultCount = recentSlice.filter((e) => e.level === 'ERROR').length;
    const recentFaultRatePct =
      recentSlice.length > 0 ? (recentFaultCount / recentSlice.length) * 100 : 0;

    const metricsSummary = t('operations:workbench.health.metricsSummary', {
      validPct,
      quarantinePct,
      anomalous: anomalousWindows,
      totalWin: totalWindows,
    });

    const hasWarmSample = total >= 40 && recentSlice.length >= 40;
    const criticalQuarantineThreshold = prevLevel === 'critical' ? 12.5 : 14;
    const criticalFaultThreshold = prevLevel === 'critical' ? 14 : 16;
    const isCritical =
      hasWarmSample &&
      (quarantineRatePct >= criticalQuarantineThreshold ||
        recentFaultRatePct >= criticalFaultThreshold ||
        (totalWindows >= 4 && anomalyRatePct >= 80 && recentFaultRatePct >= 11));

    if (isCritical) {
      prevHealthRef.current = { runId: liveRun.runId, level: 'critical' };
      return {
        level: 'critical' as const,
        label: t('operations:workbench.health.critical'),
        summary: metricsSummary,
        labelClass: 'text-status-danger',
      };
    }

    const degradedQuarantineThreshold = prevLevel === 'degraded' || prevLevel === 'critical' ? 8.5 : 9.5;
    const degradedFaultThreshold = prevLevel === 'degraded' || prevLevel === 'critical' ? 8 : 10;
    const isDegraded =
      liveRun.status === 'paused' ||
      (hasWarmSample &&
        (quarantineRatePct >= degradedQuarantineThreshold ||
          recentFaultRatePct >= degradedFaultThreshold ||
          (totalWindows >= 4 && anomalyRatePct >= 65 && recentFaultRatePct >= 8.5)));

    if (isDegraded) {
      prevHealthRef.current = { runId: liveRun.runId, level: 'degraded' };
      return {
        level: 'degraded' as const,
        label: t('operations:workbench.health.degraded'),
        summary:
          liveRun.status === 'paused'
            ? t('operations:workbench.health.pausedSummary', { validPct })
            : metricsSummary,
        labelClass: 'text-status-warn',
      };
    }

    prevHealthRef.current = { runId: liveRun.runId, level: 'stable' };
    return {
      level: 'stable' as const,
      label: t('operations:workbench.health.stable'),
      summary: metricsSummary,
      labelClass: 'text-status-ok',
    };
  }, [liveRun, t]);

  return (
    <div className="space-y-4">
      <SectionCard>
        <div className="border-b border-hairline">
          <div className="px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <h1 className="text-[16px] font-semibold tracking-tight text-ink leading-snug">
                {t('operations:workbench.title')}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <button
                  type="button"
                  onClick={onOpenPlcCatalog}
                  className="font-medium erp-table-cue hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t('operations:workbench.subtitlePlcCatalog', { count: catalogProfiles.length })}
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <button
                  type="button"
                  onClick={onOpenJobConfig}
                  className="font-medium erp-table-cue hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t('operations:workbench.subtitleJobConfig')}
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                  {t('operations:workbench.subtitlePolicySummary', {
                    windowMinutes: jobConfig.windowMinutes,
                    rotateLines: jobConfig.rotateMaxLines.toLocaleString(),
                    mix:
                      selectedPlcTypes.length > 0
                        ? t('operations:workbench.customMixCount', { count: selectedPlcTypes.length })
                        : profileMode,
                  })}
                </span>
              </div>
            </div>

            <ActionBar className="shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowSchemaDrawer(true)}
                title={t('operations:workbench.mixAndColumns', {
                  mix: selectedPlcTypes.length || t('operations:workbench.mixAuto'),
                  cols: visibleColumns.length,
                })}
              >
                <Columns3 className="w-3.5 h-3.5 text-brand" />
                <span>{t('operations:workbench.mixAndColumnsShort')}</span>
              </Button>

              <Button
                variant="primary"
                size="sm"
                onClick={() => onStartLiveRun(currentRunConfig)}
                disabled={isSimulating || !canControlSimulation}
                title={!canControlSimulation ? t('operations:workbench.noSimPermission') : undefined}
              >
                {isRunning ? <RotateCw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isRunning ? t('operations:workbench.restartStream') : t('operations:workbench.startStream')}
              </Button>

              {isRunning && canControlSimulation && (
                <Button variant="secondary" size="sm" onClick={() => onControlLiveRun('pause')}>
                  <Pause className="w-3.5 h-3.5" />
                  {t('operations:workbench.pause')}
                </Button>
              )}

              {isPaused && canControlSimulation && (
                <Button
                  variant="subtle"
                  size="sm"
                  onClick={() => onControlLiveRun('resume')}
                  className="text-emerald-800 bg-emerald-50 border-emerald-300 hover:bg-emerald-100"
                >
                  <Play className="w-3.5 h-3.5" />
                  {t('operations:workbench.resume')}
                </Button>
              )}

              {(isRunning || isPaused) && canControlSimulation && (
                <Button variant="danger" size="sm" onClick={() => onControlLiveRun('stop')}>
                  <Square className="w-3.5 h-3.5" />
                  {t('operations:workbench.stop')}
                </Button>
              )}
            </ActionBar>
          </div>

          <div
            role="status"
            aria-live="polite"
            data-testid="pipeline-health-badge"
            data-health-level={pipelineHealth.level}
            title={`${t('operations:workbench.health.label')}: ${pipelineHealth.label} — ${pipelineHealth.summary}`}
            className="px-5 py-2.5 border-t border-hairline bg-[#f8f9fb] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs"
          >
            <div className="inline-flex items-center gap-2">
              {pipelineHealth.level === 'critical' ? (
                <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${pipelineHealth.labelClass}`} />
              ) : pipelineHealth.level === 'degraded' ? (
                <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${pipelineHealth.labelClass}`} />
              ) : pipelineHealth.level === 'stable' ? (
                <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${pipelineHealth.labelClass}`} />
              ) : (
                <Activity className={`w-3.5 h-3.5 shrink-0 ${pipelineHealth.labelClass}`} />
              )}
              <span className="text-[11px] font-medium text-slate-500">
                {t('operations:workbench.health.label')}:
              </span>
              <span className={`font-semibold tracking-tight ${pipelineHealth.labelClass}`}>
                {pipelineHealth.label}
              </span>
            </div>

            <span className="font-mono text-[11px] text-slate-600 tabular-nums">
              {pipelineHealth.summary}
            </span>
          </div>
        </div>

        <div className="px-5 py-3.5 border-b border-hairline space-y-2.5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs">
              <span
                className={`font-mono font-semibold ${
                  isRunning
                    ? 'text-status-ok'
                    : isPaused
                      ? 'text-status-warn'
                      : runStatus === 'completed'
                        ? 'text-ink'
                        : 'text-slate-600'
                }`}
              >
                {isRunning
                  ? t('operations:workbench.status.running')
                  : isPaused
                    ? t('operations:workbench.status.paused')
                    : runStatus === 'completed'
                      ? t('operations:workbench.status.completed')
                      : t('operations:workbench.status.idle')}
              </span>
              {liveRun && (
                <span className="text-slate-500 font-mono">
                  ·{' '}
                  {t('operations:workbench.status.runMeta', {
                    runId: liveRun.runId,
                    speed: liveRun.config.speedMultiplier,
                    sampleSec: liveRun.expectedSampleSec,
                  })}
                </span>
              )}
            </div>

            {liveRun && (
              <div className="text-xs font-mono tabular-nums text-slate-700">
                {t('operations:workbench.status.clockMeta', {
                  elapsed: formatClock(liveRun.elapsedSimSec),
                  target: formatClock(liveRun.targetSimSec),
                  wall: liveRun.elapsedWallSec.toFixed(1),
                  pct: liveRun.progressPct.toFixed(1),
                })}
              </div>
            )}
          </div>

          <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                isRunning ? 'bg-brand' : isPaused ? 'bg-amber-600' : 'bg-emerald-700'
              }`}
              style={{ width: `${liveRun ? liveRun.progressPct : 0}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-hairline">
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.callsProduced')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-ink font-mono tabular-nums">
              {(liveRun?.totalCallsEmitted ?? 0).toLocaleString()}
              {liveRun ? (
                <span className="text-[11px] font-normal text-slate-500">
                  {' '}
                  / {liveRun.targetTotalCalls.toLocaleString()}
                </span>
              ) : null}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.validEvents')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-status-ok font-mono tabular-nums">
              {(liveRun?.validEventsCount ?? 0).toLocaleString()}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.quarantined')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-status-warn font-mono tabular-nums">
              {(liveRun?.quarantinedCount ?? 0).toLocaleString()}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.outOfOrder')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-ink font-mono tabular-nums">
              {(liveRun?.outOfOrderCount ?? 0).toLocaleString()}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.logSegments')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-ink font-mono tabular-nums">
              {liveRun?.rotatedSegmentsCount ?? 0}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.mlWindows')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-ink font-mono tabular-nums">
              {liveRun?.featureRowsCount ?? 0}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.anomalousWin')}</div>
            <div className="mt-1 text-base font-semibold tracking-tight text-status-danger font-mono tabular-nums">
              {liveRun?.anomalousWindowsCount ?? 0}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-[11px] font-medium text-slate-500">{t('operations:workbench.kpi.highWatermark')}</div>
            <div className="mt-1 text-sm font-semibold text-ink font-mono tabular-nums truncate">
              {formatPlantTime(liveRun?.highWatermarkIso, '--')}
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionTabs
        ariaLabel={t('operations:workbench.tabsAriaLabel')}
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'control', label: t('operations:workbench.tabs.controlStream') },
          { id: 'live_logs', label: t('operations:workbench.tabs.liveLogs'), badge: liveRun?.recentLogs.length ?? 0 },
          { id: 'features', label: t('operations:workbench.tabs.features'), badge: activeFeatures.length },
          {
            id: 'quarantine',
            label: t('operations:workbench.tabs.quarantine'),
            badge: activeQuarantine.length,
            badgeTone: activeQuarantine.length > 0 ? 'warn' : 'neutral',
          },
          { id: 'segments', label: t('operations:workbench.tabs.segments'), badge: activeSegments.length },
        ]}
      />

      {activeTab === 'control' && (
        <div className="space-y-4">
          <SectionCard>
            <div className="px-5 py-3.5 border-b border-hairline bg-[#f8f9fb] flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">
                {t('operations:workbench.parametersHeading')}
              </h2>
              {liveRun && (
                <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {t('operations:workbench.activeRunLabel')}{' '}
                  <strong className="text-ink">{liveRun.runId}</strong> ·{' '}
                  {liveRun.config.selectedPlcTypes?.length
                    ? t('operations:workbench.activeRunMix', { count: liveRun.config.selectedPlcTypes.length })
                    : liveRun.config.machineProfileMode}
                </div>
              )}
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
              <div>
                <label htmlFor="erp-plc-profile" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.plcProfile')}
                </label>
                <select
                  id="erp-plc-profile"
                  value={profileMode}
                  onChange={(e) => {
                    const nextMode = e.target.value;
                    setProfileMode(nextMode);
                    setSelectedPlcTypes([]);
                    if (isRunning && canControlSimulation && !isSimulating) {
                      onStartLiveRun({
                        ...currentRunConfig,
                        machineProfileMode: nextMode,
                        selectedPlcTypes: undefined,
                      });
                    }
                  }}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value="mixed">{t('operations:workbench.controls.plcProfileMixed')}</option>
                  <option value="manufacturing">{t('operations:workbench.controls.plcProfileManufacturing')}</option>
                  <option value="gas-metering">{t('operations:workbench.controls.plcProfileGas')}</option>
                  <option value="power-generation">{t('operations:workbench.controls.plcProfilePower')}</option>
                  {catalogProfiles.map((p) => (
                    <option key={p.typeId} value={p.typeId}>
                      {t('operations:workbench.controls.plcProfilePrefix', { label: p.label })}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="erp-duration" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.duration')}
                </label>
                <select
                  id="erp-duration"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value={1}>{t('operations:workbench.controls.duration1')}</option>
                  <option value={5}>{t('operations:workbench.controls.duration5')}</option>
                  <option value={15}>{t('operations:workbench.controls.duration15')}</option>
                  <option value={30}>{t('operations:workbench.controls.duration30')}</option>
                  <option value={60}>{t('operations:workbench.controls.duration60')}</option>
                  <option value={120}>{t('operations:workbench.controls.duration120')}</option>
                  <option value={240}>{t('operations:workbench.controls.duration240')}</option>
                  <option value={480}>{t('operations:workbench.controls.duration480')}</option>
                  <option value={1440}>{t('operations:workbench.controls.duration1440')}</option>
                </select>
              </div>

              <div>
                <label htmlFor="erp-rate" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.callRate')}
                </label>
                <select
                  id="erp-rate"
                  value={eventsPerSec}
                  onChange={(e) => setEventsPerSec(Number(e.target.value))}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value={2}>{t('operations:workbench.controls.rateEvtSec', { rate: 2 })}</option>
                  <option value={10}>{t('operations:workbench.controls.rateEvtSec', { rate: 10 })}</option>
                  <option value={25}>{t('operations:workbench.controls.rateEvtSec', { rate: 25 })}</option>
                  <option value={50}>{t('operations:workbench.controls.rateEvtSec', { rate: 50 })}</option>
                </select>
              </div>

              <div>
                <label htmlFor="erp-speed" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.streamSpeed')}
                </label>
                <select
                  id="erp-speed"
                  value={speedMultiplier}
                  onChange={(e) => setSpeedMultiplier(Number(e.target.value) as 1 | 10 | 60 | 300)}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value={1}>{t('operations:workbench.controls.speed1')}</option>
                  <option value={10}>{t('operations:workbench.controls.speed10')}</option>
                  <option value={60}>{t('operations:workbench.controls.speed60')}</option>
                  <option value={300}>{t('operations:workbench.controls.speed300')}</option>
                </select>
              </div>

              <div>
                <label htmlFor="erp-machines" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.fleetScale')}
                </label>
                <select
                  id="erp-machines"
                  value={machineCount}
                  onChange={(e) => setMachineCount(Number(e.target.value))}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value={4}>{t('operations:workbench.controls.machinesCount', { count: 4 })}</option>
                  <option value={8}>{t('operations:workbench.controls.machinesCount', { count: 8 })}</option>
                  <option value={16}>{t('operations:workbench.controls.machinesCount', { count: 16 })}</option>
                  <option value={24}>{t('operations:workbench.controls.machinesCount', { count: 24 })}</option>
                </select>
              </div>

              <div>
                <label htmlFor="erp-scenario" className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.faultProfile')}
                </label>
                <select
                  id="erp-scenario"
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as StressScenario)}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                >
                  <option value="nominal">{t('operations:workbench.controls.scenarioNominal')}</option>
                  <option value="degraded">{t('operations:workbench.controls.scenarioDegraded')}</option>
                  <option value="stress">{t('operations:workbench.controls.scenarioStress')}</option>
                </select>
              </div>

              <div>
                <div className="block text-[11px] font-medium text-slate-600 mb-1.5">
                  {t('operations:workbench.controls.plannedVolume')}
                </div>
                <div className="h-10 sm:h-9 px-3 flex items-center text-xs font-mono bg-[#f8f9fb] border border-hairline rounded-md text-ink font-medium tabular-nums">
                  {t('operations:workbench.controls.plannedCalls', { count: plannedCalls.toLocaleString() })}
                </div>
              </div>
            </div>

            {hasPendingParams && (
              <div className="px-5 py-2.5 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                <span>
                  {t('operations:workbench.pendingBanner')}{' '}
                  <span className="font-mono font-semibold">{liveRun?.runId}</span>.
                </span>
                <Button
                  variant="primary"
                  size="xs"
                  disabled={isSimulating || !canControlSimulation}
                  onClick={() => onStartLiveRun(currentRunConfig)}
                >
                  <RotateCw className="w-3 h-3" />
                  {t('operations:workbench.applyAndRestart')}
                </Button>
              </div>
            )}
          </SectionCard>

          <LogStreamViewer
            liveRun={liveRun}
            onSelectEntry={(entry) => setInspectedRecord({ kind: 'log', entry })}
          />
        </div>
      )}

      {activeTab !== 'control' && (
        <WorkbenchTablesPanel
          activeTab={activeTab}
          liveRun={liveRun}
          jobConfig={jobConfig}
          storageLabel={storageLabel}
          tableScrollRef={tableScrollRef}
          inspectedRecord={inspectedRecord}
          onInspectRecord={setInspectedRecord}
          logSearchQuery={logSearchQuery}
          onLogSearchChange={setLogSearchQuery}
          logLevelFilter={logLevelFilter}
          onLogLevelFilterChange={setLogLevelFilter}
          filteredLogsCount={filteredLogs.length}
          pagedLogs={pagedLogs}
          safeLogsPage={safeLogsPage}
          onLogsPageChange={setLogsPage}
          machineQuery={machineQuery}
          onMachineQueryChange={setMachineQuery}
          anomalyFilter={anomalyFilter}
          onAnomalyFilterChange={setAnomalyFilter}
          visibleColumns={visibleColumns}
          activeFeaturesCount={activeFeatures.length}
          filteredFeaturesCount={filteredFeatures.length}
          pagedFeatures={pagedFeatures}
          safeFeaturesPage={safeFeaturesPage}
          onFeaturesPageChange={setFeaturesPage}
          activePartitions={activePartitions}
          onExportFeaturesCsv={exportFeaturesCsv}
          activeQuarantineCount={activeQuarantine.length}
          pagedQuarantine={pagedQuarantine}
          safeQuarantinePage={safeQuarantinePage}
          onQuarantinePageChange={setQuarantinePage}
          activeSegmentsCount={activeSegments.length}
          pagedSegments={pagedSegments}
          safeSegmentsPage={safeSegmentsPage}
          onSegmentsPageChange={setSegmentsPage}
          tablePageSize={tablePageSize}
          onTablePageSizeChange={handleTablePageSizeChange}
        />
      )}

      <WorkbenchSchemaDrawer
        open={showSchemaDrawer}
        catalogProfiles={catalogProfiles}
        selectedPlcTypes={selectedPlcTypes}
        availableFields={availableFields}
        visibleColumns={visibleColumns}
        isSimulating={isSimulating}
        canControlSimulation={canControlSimulation}
        onClose={() => setShowSchemaDrawer(false)}
        onOpenPlcCatalog={onOpenPlcCatalog}
        onApplyAndRestart={() => onStartLiveRun(currentRunConfig)}
        onClearMix={() => setSelectedPlcTypes([])}
        onTogglePlcInMix={togglePlcInMix}
        onSelectAllFields={() => setOutputFields(availableFields)}
        onResetDefaultFields={() => setOutputFields(RESET_OUTPUT_FIELDS)}
        onToggleOutputField={toggleOutputField}
      />

      <WorkbenchRecordInspectorDrawer
        record={inspectedRecord}
        onClose={() => setInspectedRecord(null)}
      />
    </div>
  );
}
