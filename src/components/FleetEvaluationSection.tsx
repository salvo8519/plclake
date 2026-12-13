import { useEffect, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LiveRunSnapshot, MachineDomain, MachineState } from '../types/pipeline';
import {
  ERP_INPUT_COMPACT_CLASS,
  ERP_SEGMENTED_GROUP_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../theme/tokens';
import {
  Button,
  DataTable,
  DEFAULT_TABLE_PAGE_SIZE,
  paginateItems,
  SectionCard,
  SectionHeader,
  SectionTabs,
  StatusIndicator,
} from './ui';
import { FleetExportBiPanel } from './FleetExportBiPanel';

interface FleetEvaluationSectionProps {
  liveRun: LiveRunSnapshot | null;
  canWriteConfig?: boolean;
}

type FleetTabId = 'overview' | 'export_bi';

interface MachineRollup {
  machineId: string;
  lineId: string;
  machineType: string;
  domain: MachineDomain;
  latestState: MachineState | 'CORRUPT' | 'UNKNOWN' | '--';
  latestLevel: string;
  windowsCount: number;
  anomalousWindows: number;
  leadFailWindows: number;
  totalSamples: number;
  primaryMetricName: string;
  primaryMetricUnit: string;
  primaryMeanAvg: number;
  primaryPeak: number;
  /** Null when no window of the machine had temperature readings. */
  tempMeanAvg: number | null;
  tempPeak: number | null;
  faultSecTotal: number;
  missingHeartbeatsTotal: number;
  /** Null when no reading of the machine had a known state. */
  availabilityPct: number | null;
  baOutputEstimate: string;
}

/** Rate units of a primary channel and the quantity their integral over time gives. */
const INTEGRATED_UNITS: Record<string, string> = {
  kW: 'kWh',
  'Nm3/h': 'Nm3',
  'm3/h': 'm3',
};

export function FleetEvaluationSection({
  liveRun,
  canWriteConfig = false,
}: FleetEvaluationSectionProps) {
  const { t } = useTranslation('operations');
  const [activeTab, setActiveTab] = useState<FleetTabId>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [lineFilter, setLineFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run id is the trigger; filters reset for each run.
  useEffect(() => {
    setSearchQuery('');
    setLineFilter('ALL');
    setCurrentPage(1);
  }, [liveRun?.runId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the filters are the trigger; pagination resets whenever they change.
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, lineFilter]);

  const activeFeatures = useMemo(() => liveRun?.features ?? [], [liveRun]);

  const latestByMachine = useMemo(() => {
    const map = new Map<string, { state: MachineState | 'CORRUPT' | 'UNKNOWN'; level: string }>();
    const logs = liveRun?.recentLogs ?? [];
    for (const entry of logs) {
      if (entry.machine_id && entry.machine_id !== '--' && !map.has(entry.machine_id)) {
        map.set(entry.machine_id, { state: entry.state, level: entry.level });
      }
    }
    return map;
  }, [liveRun]);

  const rollups = useMemo<MachineRollup[]>(() => {
    const grouped = new Map<
      string,
      {
        machineId: string;
        lineId: string;
        machineType: string;
        domain: MachineDomain;
        windowsCount: number;
        anomalousWindows: number;
        leadFailWindows: number;
        totalSamples: number;
        primaryMetricName: string;
        primaryMetricUnit: string;
        primarySum: number;
        primaryIntegral: number;
        primaryPeak: number;
        tempSum: number;
        tempWindows: number;
        tempPeak: number | null;
        knownMonitoredSec: number;
        faultSecTotal: number;
        missingHeartbeatsTotal: number;
      }
    >();

    for (const row of activeFeatures) {
      let acc = grouped.get(row.machine_id);
      if (!acc) {
        acc = {
          machineId: row.machine_id,
          lineId: row.line_id,
          machineType: row.machine_type,
          domain: row.domain,
          windowsCount: 0,
          anomalousWindows: 0,
          leadFailWindows: 0,
          totalSamples: 0,
          primaryMetricName: row.primary_metric_name,
          primaryMetricUnit: row.primary_metric_unit,
          primarySum: 0,
          primaryIntegral: 0,
          primaryPeak: row.primary_metric_max,
          tempSum: 0,
          tempWindows: 0,
          tempPeak: null,
          knownMonitoredSec: 0,
          faultSecTotal: 0,
          missingHeartbeatsTotal: 0,
        };
        grouped.set(row.machine_id, acc);
      }
      acc.windowsCount += 1;
      acc.anomalousWindows += row.is_anomalous_window === 1 ? 1 : 0;
      acc.leadFailWindows += row.will_fail_next_window === 1 ? 1 : 0;
      acc.totalSamples += row.sample_count;
      acc.primarySum += row.primary_metric_mean;
      // Rate x duration of each window (kW -> kWh, Nm3/h -> Nm3), with the window's own length.
      acc.primaryIntegral += row.primary_metric_mean * (row.window_minutes / 60);
      if (row.primary_metric_max > acc.primaryPeak) acc.primaryPeak = row.primary_metric_max;
      if (row.temp_mean !== null) {
        acc.tempSum += row.temp_mean;
        acc.tempWindows += 1;
      }
      if (row.temp_max !== null && (acc.tempPeak === null || row.temp_max > acc.tempPeak)) acc.tempPeak = row.temp_max;
      // Monitored time with a known machine state (readings without a state are not availability).
      const known = row.state_known_count ?? row.sample_count;
      acc.knownMonitoredSec += row.sample_count > 0 ? (row.window_minutes * 60 * known) / row.sample_count : 0;
      acc.faultSecTotal += row.time_in_fault_sec;
      acc.missingHeartbeatsTotal += row.missing_heartbeat_count;
    }

    return Array.from(grouped.values())
      .map((item) => {
        const latest = latestByMachine.get(item.machineId);
        const avgPrimary = item.windowsCount > 0 ? item.primarySum / item.windowsCount : 0;
        const availabilityPct =
          item.knownMonitoredSec > 0
            ? Math.max(0, Math.min(100, (1 - item.faultSecTotal / item.knownMonitoredSec) * 100))
            : null;
        // Only a flow or power channel adds up to a volume or an energy. A pressure, a cycle
        // time or a temperature does not: the column shows "--" rather than an invented figure.
        const integratedUnit = INTEGRATED_UNITS[item.primaryMetricUnit];
        const baOutputEstimate = integratedUnit
          ? `${item.primaryIntegral.toFixed(1)} ${integratedUnit}`
          : '--';
        return {
          machineId: item.machineId,
          lineId: item.lineId,
          machineType: item.machineType,
          domain: item.domain,
          latestState: latest?.state ?? ('--' as const),
          latestLevel: latest?.level ?? '--',
          windowsCount: item.windowsCount,
          anomalousWindows: item.anomalousWindows,
          leadFailWindows: item.leadFailWindows,
          totalSamples: item.totalSamples,
          primaryMetricName: item.primaryMetricName,
          primaryMetricUnit: item.primaryMetricUnit,
          primaryMeanAvg: avgPrimary,
          primaryPeak: item.primaryPeak,
          tempMeanAvg: item.tempWindows > 0 ? item.tempSum / item.tempWindows : null,
          tempPeak: item.tempPeak,
          faultSecTotal: item.faultSecTotal,
          missingHeartbeatsTotal: item.missingHeartbeatsTotal,
          availabilityPct,
          baOutputEstimate,
        };
      })
      .sort((a, b) => a.machineId.localeCompare(b.machineId));
  }, [activeFeatures, latestByMachine]);

  const availableLines = useMemo(() => {
    const lines = Array.from(new Set(rollups.map((r) => r.lineId))).sort();
    return ['ALL', ...lines];
  }, [rollups]);

  const filteredRollups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rollups.filter((row) => {
      if (lineFilter !== 'ALL' && row.lineId !== lineFilter) return false;
      if (q) {
        return (
          row.machineId.toLowerCase().includes(q) ||
          row.lineId.toLowerCase().includes(q) ||
          row.machineType.toLowerCase().includes(q) ||
          row.domain.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [rollups, lineFilter, searchQuery]);

  const { pageItems: pagedRollups, safePage } = paginateItems(
    filteredRollups,
    currentPage,
    DEFAULT_TABLE_PAGE_SIZE
  );

  const fleetSummary = useMemo(() => {
    const anomalousMachines = rollups.filter((r) => r.anomalousWindows > 0).length;
    const totalLeadAlerts = rollups.reduce((sum, r) => sum + r.leadFailWindows, 0);
    const peakTemp = rollups.reduce((max, r) => Math.max(r.tempPeak ?? 0, max), 0);
    const domainCount = new Set(rollups.map((r) => r.domain)).size;
    return {
      machinesTracked: rollups.length,
      anomalousMachines,
      totalLeadAlerts,
      peakTemp,
      domainCount,
    };
  }, [rollups]);

  const handleExportCsv = () => {
    if (filteredRollups.length === 0) return;
    const headers = Object.keys(filteredRollups[0]);
    const rows = [
      headers.join(','),
      ...filteredRollups.map((r) =>
        headers.map((h) => JSON.stringify((r as unknown as Record<string, unknown>)[h] ?? '')).join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'machine_fleet_evaluation.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <SectionCard>
        <SectionHeader
          as="h1"
          title={t('fleet.title')}
          subtitle={t('fleet.subtitle')}
          actions={
            activeTab === 'overview' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleExportCsv}
                disabled={filteredRollups.length === 0}
              >
                <Download className="w-3.5 h-3.5" />
                {t('fleet.exportCsv')}
              </Button>
            ) : undefined
          }
        />

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">{t('fleet.kpi.activeMachines')}</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-ink font-mono tabular-nums">
              {fleetSummary.machinesTracked}{' '}
              <span className="text-xs font-normal text-slate-500 font-sans">
                (
                {fleetSummary.domainCount === 1
                  ? t('fleet.kpi.domainSingular', { count: fleetSummary.domainCount })
                  : t('fleet.kpi.domainPlural', { count: fleetSummary.domainCount })}
                )
              </span>
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">{t('fleet.kpi.anomalousMachines')}</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-red-700 font-mono tabular-nums">
              {fleetSummary.anomalousMachines}
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">{t('fleet.kpi.leadFailureSignals')}</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-amber-700 font-mono tabular-nums">
              {fleetSummary.totalLeadAlerts}
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">{t('fleet.kpi.thermalPeak')}</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-ink font-mono tabular-nums">
              {fleetSummary.peakTemp.toFixed(1)} °C
            </div>
          </div>
        </div>
      </SectionCard>

      <SectionTabs
        ariaLabel={t('fleet.tabsAriaLabel')}
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'overview', label: t('fleet.tabs.overview') },
          { id: 'export_bi', label: t('fleet.tabs.exportBi') },
        ]}
      />

      {activeTab === 'export_bi' ? (
        <FleetExportBiPanel availableLines={availableLines} canWriteConfig={canWriteConfig} />
      ) : (
      <SectionCard>
        <div className="px-4 sm:px-5 py-3 bg-surface border-b border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className={`${ERP_SEGMENTED_GROUP_CLASS} max-w-full overflow-x-auto`}>
            {availableLines.map((line) => (
              <button
                key={line}
                type="button"
                onClick={() => setLineFilter(line)}
                className={`px-3 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  lineFilter === line
                    ? 'bg-brand text-white'
                    : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                }`}
              >
                {line === 'ALL' ? t('fleet.allLines') : line}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('fleet.searchPlaceholder')}
              aria-label={t('fleet.searchAria')}
              className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
            />
          </div>
        </div>

        <DataTable
          minWidthClass="min-w-[1180px]"
          isEmpty={filteredRollups.length === 0}
          emptyMessage={t('fleet.table.empty')}
          columns={[
            { key: 'machine', label: t('fleet.table.colMachine'), className: 'px-4' },
            { key: 'profile', label: t('fleet.table.colLineProfile'), className: 'px-3' },
            { key: 'state', label: t('fleet.table.colLatestState'), className: 'px-3' },
            { key: 'samples', label: t('fleet.table.colSamples'), align: 'right', className: 'px-3' },
            { key: 'windows', label: t('fleet.table.colWindows'), align: 'right', className: 'px-3' },
            { key: 'anomalous', label: t('fleet.table.colAnomalous'), align: 'right', className: 'px-3' },
            { key: 'leadFail', label: t('fleet.table.colLeadFail'), align: 'right', className: 'px-3' },
            { key: 'primary', label: t('fleet.table.colPrimary'), align: 'right', className: 'px-3' },
            { key: 'uptime', label: t('fleet.table.colUptime'), align: 'right', className: 'px-3' },
            { key: 'volume', label: t('fleet.table.colVolume'), align: 'right', className: 'px-3' },
            { key: 'temp', label: t('fleet.table.colTemp'), align: 'right', className: 'px-3' },
            { key: 'faultSec', label: t('fleet.table.colFaultSec'), align: 'right', className: 'px-3' },
            { key: 'missedBeats', label: t('fleet.table.colMissedBeats'), align: 'right', className: 'px-4' },
          ]}
          pagination={{
            currentPage: safePage,
            totalItems: filteredRollups.length,
            pageSize: DEFAULT_TABLE_PAGE_SIZE,
            maxVisiblePages: 3,
            onPageChange: setCurrentPage,
            itemLabel: t('fleet.pagination.machines'),
            hideWhenSinglePage: true,
          }}
        >
          {pagedRollups.map((row) => {
            const anomalyPct =
              row.windowsCount > 0
                ? ((row.anomalousWindows / row.windowsCount) * 100).toFixed(0)
                : '0';
            const rowToneClass =
              row.latestState === 'FAULT'
                ? ERP_TABLE_ROW_TONE_CLASS.danger
                : row.latestState === 'DEGRADED'
                  ? ERP_TABLE_ROW_TONE_CLASS.warn
                  : ERP_TABLE_ROW_TONE_CLASS.default;
            const stateTone =
              row.latestState === 'FAULT'
                ? 'danger'
                : row.latestState === 'DEGRADED'
                  ? 'warn'
                  : row.latestState === 'RUNNING'
                    ? 'ok'
                    : 'neutral';

            return (
              <tr key={row.machineId} className={rowToneClass}>
                <td className="py-2 px-4 font-mono font-semibold text-slate-900">
                  {row.machineId}
                </td>
                <td className="py-2 px-3 text-slate-600 font-mono">
                  {row.lineId} · {row.machineType}{' '}
                  <span className="text-slate-400">({row.domain})</span>
                </td>
                <td className="py-2 px-3 whitespace-nowrap">
                  <StatusIndicator tone={stateTone} label={row.latestState} />
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                  {row.totalSamples.toLocaleString()}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                  {row.windowsCount}
                </td>
                <td
                  className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                    row.anomalousWindows > 0 ? 'text-status-danger' : 'text-status-ok'
                  }`}
                >
                  {row.anomalousWindows} ({anomalyPct}%)
                </td>
                <td
                  className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                    row.leadFailWindows > 0 ? 'text-status-warn' : 'text-slate-700'
                  }`}
                >
                  {row.leadFailWindows}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                  {row.primaryMeanAvg.toFixed(1)} / {row.primaryPeak.toFixed(1)}{' '}
                  <span className="text-slate-500">{row.primaryMetricUnit}</span>
                </td>
                <td
                  className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                    row.availabilityPct === null
                      ? 'text-slate-500'
                      : row.availabilityPct < 95
                        ? 'text-status-warn'
                        : 'text-status-ok'
                  }`}
                >
                  {row.availabilityPct === null ? '--' : `${row.availabilityPct.toFixed(1)}%`}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {row.baOutputEstimate}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                  {row.tempMeanAvg === null ? '--' : row.tempMeanAvg.toFixed(1)} /{' '}
                  {row.tempPeak === null ? '--' : row.tempPeak.toFixed(1)} C
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                  {row.faultSecTotal.toFixed(1)}
                </td>
                <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-800">
                  {row.missingHeartbeatsTotal}
                </td>
              </tr>
            );
          })}
        </DataTable>
      </SectionCard>
      )}
    </div>
  );
}
