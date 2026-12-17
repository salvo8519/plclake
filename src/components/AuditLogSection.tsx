import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AuditLogEntry } from '../types/pipeline';
import {
  ERP_INPUT_COMPACT_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../theme/tokens';
import { apiFetch } from '../utils/apiAuth';
import { formatPlantTimestamp } from '../utils/formatters';
import { useCachedQuery } from '../utils/queryCache';
import {
  Button,
  DataTable,
  HIGH_VOLUME_PAGE_SIZE,
  paginateItems,
  SectionCard,
  SectionHeader,
  StatusBanner,
  StatusIndicator,
} from './ui';

interface AuditLogSectionProps {
  initialActionFilter?: string;
}

export function AuditLogSection({ initialActionFilter = '' }: AuditLogSectionProps) {
  const { t } = useTranslation(['administration', 'common']);
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState(initialActionFilter);
  const [statusFilter, setStatusFilter] = useState<'' | 'ok' | 'denied' | 'error'>('');
  const [limit, setLimit] = useState<number>(100);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(HIGH_VOLUME_PAGE_SIZE);
  // Text filters reach the server 300 ms after the last keystroke.
  const [queryFilters, setQueryFilters] = useState({ actor: '', action: initialActionFilter });

  useEffect(() => {
    const timer = setTimeout(() => setQueryFilters({ actor: actorFilter, action: actionFilter }), 300);
    return () => clearTimeout(timer);
  }, [actorFilter, actionFilter]);

  useEffect(() => {
    if (initialActionFilter) {
      setActionFilter(initialActionFilter);
    }
  }, [initialActionFilter]);

  const auditUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    if (queryFilters.actor.trim()) params.set('actor', queryFilters.actor.trim());
    if (queryFilters.action.trim()) params.set('action', queryFilters.action.trim());
    if (statusFilter) params.set('status', statusFilter);
    return `/api/v1/audit/logs?${params.toString()}`;
  }, [queryFilters, statusFilter, limit]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset pagination whenever the query URL changes.
  useEffect(() => {
    setCurrentPage(1);
  }, [auditUrl]);

  const {
    data: auditPayload,
    error: loadError,
    isLoading,
    refresh: refreshLogs,
  } = useCachedQuery<{ logs: AuditLogEntry[] }>(auditUrl);

  const logs = useMemo(() => auditPayload?.logs ?? [], [auditPayload]);
  const { pageItems: pagedLogs, safePage } = paginateItems(logs, currentPage, pageSize);

  const handleDownloadCsv = async () => {
    const params = new URLSearchParams();
    params.set('limit', '500');
    params.set('format', 'csv');
    if (actorFilter.trim()) params.set('actor', actorFilter.trim());
    if (actionFilter.trim()) params.set('action', actionFilter.trim());
    if (statusFilter) params.set('status', statusFilter);

    const resp = await apiFetch(`/api/v1/audit/logs?${params.toString()}`);
    if (!resp.ok) return;
    const csvText = await resp.text();
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit_log_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <SectionCard>
        <SectionHeader
          as="h1"
          title={t('audit.title')}
          subtitle={t('audit.subtitle')}
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={() => void refreshLogs()}>
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                {t('audit.refresh')}
              </Button>
              <Button variant="primary" size="sm" onClick={() => void handleDownloadCsv()}>
                <Download className="w-3.5 h-3.5" />
                {t('audit.exportCsv')}
              </Button>
            </>
          }
        />

        {loadError && (
          <StatusBanner
            kind="err"
            className="mx-4 sm:mx-5 mt-3"
            message={t('common:errors.loadFailed', { error: loadError })}
          />
        )}

        {/* Filter Bar */}
        <div className="px-4 sm:px-5 py-3 bg-surface border-b border-hairline grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              placeholder={t('audit.filters.actorPlaceholder')}
              aria-label={t('audit.filters.actorAria')}
              className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
            />
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder={t('audit.filters.actionPlaceholder')}
              aria-label={t('audit.filters.actionAria')}
              className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
            />
          </div>

          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as '' | 'ok' | 'denied' | 'error')}
              aria-label={t('audit.filters.outcomeAria')}
              className={ERP_INPUT_COMPACT_CLASS}
            >
              <option value="">{t('audit.filters.outcomeAll')}</option>
              <option value="ok">{t('audit.filters.outcomeOk')}</option>
              <option value="denied">{t('audit.filters.outcomeDenied')}</option>
              <option value="error">{t('audit.filters.outcomeError')}</option>
            </select>
          </div>

          <div>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              aria-label={t('audit.filters.limitAria')}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value={50}>{t('audit.filters.limitOption', { count: 50 })}</option>
              <option value={100}>{t('audit.filters.limitOption', { count: 100 })}</option>
              <option value={250}>{t('audit.filters.limitOption', { count: 250 })}</option>
              <option value={500}>{t('audit.filters.limitOption', { count: 500 })}</option>
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-1 flex items-center justify-start lg:justify-end text-xs font-mono text-slate-600 tabular-nums">
            {t('audit.filters.showingEvents', { count: logs.length })}
          </div>
        </div>

        {/* Audit Table */}
        <DataTable
          minWidthClass="min-w-[860px]"
          maxHeightClass="max-h-[600px] overflow-y-auto"
          stickyHeader
          colCount={6}
          isLoading={isLoading && !auditPayload}
          isEmpty={logs.length === 0}
          emptyMessage={t('audit.table.empty')}
          head={
            <tr>
              <th className="py-2.5 px-5">{t('audit.table.colTimestamp')}</th>
              <th className="py-2.5 px-3">{t('audit.table.colActor')}</th>
              <th className="py-2.5 px-3">{t('audit.table.colAction')}</th>
              <th className="py-2.5 px-3">{t('audit.table.colResource')}</th>
              <th className="py-2.5 px-3">{t('audit.table.colOutcome')}</th>
              <th className="py-2.5 px-5 text-right">{t('audit.table.colRequestId')}</th>
            </tr>
          }
          pagination={
            logs.length > 0
              ? {
                  currentPage: safePage,
                  totalItems: logs.length,
                  pageSize,
                  maxVisiblePages: 3,
                  onPageChange: setCurrentPage,
                  onPageSizeChange: setPageSize,
                  itemLabel: t('audit.pagination.events'),
                }
              : undefined
          }
        >
          {pagedLogs.map((entry) => {
            const rowToneClass =
              entry.status === 'error'
                ? ERP_TABLE_ROW_TONE_CLASS.danger
                : entry.status === 'denied'
                  ? ERP_TABLE_ROW_TONE_CLASS.warn
                  : ERP_TABLE_ROW_TONE_CLASS.default;
            return (
              <tr key={entry.id} className={rowToneClass}>
                <td className="py-2.5 px-5 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                  {formatPlantTimestamp(entry.timestamp)}
                </td>
                <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                  <span className="text-ink font-medium">{entry.actor}</span>
                  <span className="text-slate-500 ml-1.5">({entry.actorRole})</span>
                </td>
                <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                  {entry.action}
                </td>
                <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 max-w-xs truncate">
                  {entry.resource}
                </td>
                <td className="py-2.5 px-3 whitespace-nowrap">
                  <StatusIndicator
                    tone={
                      entry.status === 'ok'
                        ? 'ok'
                        : entry.status === 'denied'
                          ? 'warn'
                          : 'danger'
                    }
                    label={entry.status.toUpperCase()}
                    mono
                  />
                </td>
                <td className="py-2.5 px-5 text-right font-mono text-[11px] text-slate-500 whitespace-nowrap">
                  {entry.requestId.slice(0, 12)}
                </td>
              </tr>
            );
          })}
        </DataTable>
      </SectionCard>
    </div>
  );
}
