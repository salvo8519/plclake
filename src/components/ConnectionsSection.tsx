import { useEffect, useState, type FormEvent } from 'react';
import { findMachineIdOwner, nextFreeMachineId } from '../utils/machineIds.ts';
import { Filter, Pencil, Plus, Power, RefreshCw, Send, Trash2, Wifi } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { normalizeLanguage } from '../i18n/types';
import { ERP_INPUT_COMPACT_CLASS, ERP_TABLE_ROW_TONE_CLASS } from '../theme/tokens';
import type {
  ConnectionProbeResult,
  ConnectionProtocol,
  ConnectionsStateResponse,
  NetworkDeploymentSettings,
  OnPremDeployBundle,
  PlcCatalogListResponse,
  PlcConnection,
  TagBinding,
} from '../types/pipeline';
import { apiFetch, setSessionApiKey } from '../utils/apiAuth';
import { downloadApiFile } from '../utils/apiJson';
import { formatPlantTimestamp } from '../utils/formatters';
import { invalidateQueryCache, setCachedQuery, useCachedQuery } from '../utils/queryCache';
import {
  buildDefaultTags,
  type ConnectionDraft,
  ConnectionEditorDrawer,
  PROTOCOL_DEFAULTS,
} from './connections/ConnectionEditorDrawer';
import {
  ConnectionsDeployPanel,
  type DeployBundleTab,
} from './connections/ConnectionsDeployPanel';
import { ConnectionsNetworkForm } from './connections/ConnectionsNetworkForm';
import { takesValueMap } from './tagValueMap';
import {
  Button,
  buttonStyles,
  DataTable,
  DEFAULT_TABLE_PAGE_SIZE,
  paginateItems,
  RowActionMenu,
  SectionCard,
  SectionHeader,
  SectionTabs,
  StatusBanner,
  StatusIndicator,
} from './ui';

interface ConnectionsSectionProps {
  plcCatalog: PlcCatalogListResponse | null;
  onBatchDispatched?: () => void;
  canWriteConfig: boolean;
}

type ConnectionStatusFilter = 'all' | 'active' | 'idle' | 'error';

function classifyConnectionStatus(conn: PlcConnection): Exclude<ConnectionStatusFilter, 'all'> {
  if (!conn.enabled || conn.status === 'disabled') return 'idle';
  // No data for several poll intervals: needs attention like an unreachable device.
  if (conn.status === 'unreachable' || conn.status === 'stale') return 'error';
  if (conn.status === 'connected') return 'active';
  return 'idle';
}

function createInitialDraft(): ConnectionDraft {
  return {
    editingId: null,
    connName: '',
    machineId: 'M-05',
    lineId: 'line-01',
    machineType: 'plc-controller',
    protocol: 'opcua',
    deploymentTopology: 'on-premise-lan',
    host: '192.168.10.15',
    port: 4840,
    endpointOrTopic: PROTOCOL_DEFAULTS.opcua.endpointExample,
    useTls: false,
    pollIntervalSec: 2,
    authMode: 'x509-cert',
    tagBindings: buildDefaultTags('plc-controller', 'opcua'),
    tagSession: 0,
  };
}

export function ConnectionsSection({
  plcCatalog,
  onBatchDispatched,
  canWriteConfig,
}: ConnectionsSectionProps) {
  const { t, i18n } = useTranslation(['operations', 'common']);
  const activeLang = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);

  const [activeSectionTab, setActiveSectionTab] = useState<'endpoints' | 'network' | 'deploy'>('endpoints');
  const [activeBundleTab, setActiveBundleTab] = useState<DeployBundleTab>('compose');

  // Primary connections state uses SWR cache for instant revisit/prefetch rendering
  const {
    data: state,
    error: loadError,
    isInitialLoading,
    refetch: refetchConnections,
  } = useCachedQuery<ConnectionsStateResponse>('/api/v1/connections');

  // Install kit bundle is deferred until the user actually opens the Deploy tab
  const {
    data: bundle,
    isFetching: isLoadingBundle,
    refetch: refetchBundle,
  } = useCachedQuery<OnPremDeployBundle>('/api/v1/connections/deploy-bundle', {
    enabled: canWriteConfig && activeSectionTab === 'deploy',
  });

  const [settingsDraft, setSettingsDraft] = useState<NetworkDeploymentSettings | null>(
    () => state?.settings ?? null
  );

  useEffect(() => {
    if (state?.settings) {
      setSettingsDraft(state.settings);
    }
  }, [state?.settings]);

  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [testingBatchId, setTestingBatchId] = useState<string | null>(null);
  const [lastProbe, setLastProbe] = useState<ConnectionProbeResult | null>(null);
  const [actionBanner, setActionBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [connectionsPage, setConnectionsPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<ConnectionStatusFilter>('all');

  const [showEditor, setShowEditor] = useState(false);
  const [draft, setDraft] = useState<ConnectionDraft>(createInitialDraft);

  const commitConnectionsState = (next: ConnectionsStateResponse) => {
    setCachedQuery('/api/v1/connections', next);
    setSettingsDraft(next.settings);
    invalidateQueryCache('/api/v1/connections/deploy-bundle');
    if (activeSectionTab === 'deploy' && canWriteConfig) {
      void refetchBundle(true);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    setIsSavingSettings(true);
    setActionBanner(null);
    try {
      const resp = await apiFetch('/api/v1/connections/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settingsDraft),
      });
      if (!resp.ok) {
        throw new Error(t('operations:connections.policySaveStatusError', { status: resp.status }));
      }
      const updated = (await resp.json()) as ConnectionsStateResponse;
      commitConnectionsState(updated);
      setActionBanner({ kind: 'ok', text: t('operations:connections.policySaved') });
    } catch (err) {
      setActionBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('operations:connections.policySaveError'),
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleRotateScopedKey = async (scope: 'edge' | 'read' | 'admin') => {
    setActionBanner(null);
    const resp = await apiFetch('/api/v1/connections/api-keys/rotate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope }),
    });
    if (!resp.ok) {
      setActionBanner({ kind: 'err', text: t('operations:connections.keys.rotateError', { scope }) });
      return;
    }
    const payload = (await resp.json()) as {
      scope: 'edge' | 'read' | 'admin';
      token: string;
      state: ConnectionsStateResponse;
    };
    if (scope === 'admin') {
      setSessionApiKey(payload.token);
    }
    setIssuedToken(payload.token);
    commitConnectionsState(payload.state);
    invalidateQueryCache('/api/v1/api-keys');
    const hint =
      scope === 'edge'
        ? t('operations:connections.keys.hintEdge')
        : scope === 'read'
          ? t('operations:connections.keys.hintRead')
          : t('operations:connections.keys.hintAdmin');
    setActionBanner({
      kind: 'ok',
      text: t('operations:connections.keys.issuedBanner', { scope: scope.toUpperCase(), hint }),
    });
  };

  const openNewConnection = () => {
    setDraft((prev) => ({
      editingId: null,
      connName: '',
      machineId: nextFreeMachineId(state?.connections ?? []),
      lineId: 'line-01',
      machineType: 'plc-controller',
      protocol: 'opcua',
      deploymentTopology: settingsDraft?.topologyMode ?? 'on-premise-lan',
      host: '192.168.10.20',
      port: 4840,
      endpointOrTopic: PROTOCOL_DEFAULTS.opcua.endpointExample,
      useTls: false,
      pollIntervalSec: 2,
      authMode: 'x509-cert',
      tagBindings: buildDefaultTags('plc-controller', 'opcua'),
      tagSession: prev.tagSession + 1,
    }));
    setActiveSectionTab('endpoints');
    setShowEditor(true);
  };

  const openEditConnection = (conn: PlcConnection) => {
    setDraft((prev) => ({
      editingId: conn.id,
      connName: conn.name,
      machineId: conn.machineId,
      lineId: conn.lineId,
      machineType: conn.machineType,
      protocol: conn.protocol,
      deploymentTopology: conn.deploymentTopology,
      host: conn.host,
      port: conn.port,
      endpointOrTopic: conn.endpointOrTopic,
      useTls: conn.useTls,
      pollIntervalSec: conn.pollIntervalSec,
      authMode: conn.authMode,
      tagBindings: conn.tagBindings.map((b) => ({
        ...b,
        ...(b.valueMap ? { valueMap: { ...b.valueMap } } : {}),
      })),
      tagSession: prev.tagSession + 1,
    }));
    setShowEditor(true);
  };

  const handleProtocolChange = (nextProto: ConnectionProtocol) => {
    const catalogProfile = plcCatalog?.profiles.find((p) => p.typeId === draft.machineType);
    setDraft((prev) => ({
      ...prev,
      protocol: nextProto,
      port: PROTOCOL_DEFAULTS[nextProto].port,
      endpointOrTopic: PROTOCOL_DEFAULTS[nextProto].endpointExample,
      useTls: nextProto === 'http-rest-meter' && PROTOCOL_DEFAULTS[nextProto].port === 443,
      tagBindings: buildDefaultTags(prev.machineType, nextProto, catalogProfile),
      tagSession: prev.tagSession + 1,
    }));
  };

  const handleMachineTypeChange = (nextType: string) => {
    const catalogProfile = plcCatalog?.profiles.find((p) => p.typeId === nextType);
    setDraft((prev) => {
      const nextProto = catalogProfile?.defaultProtocol ?? prev.protocol;
      return {
        ...prev,
        machineType: nextType,
        protocol: nextProto,
        port: catalogProfile ? catalogProfile.defaultPort : prev.port,
        endpointOrTopic: catalogProfile
          ? PROTOCOL_DEFAULTS[nextProto].endpointExample
          : prev.endpointOrTopic,
        tagBindings: buildDefaultTags(nextType, nextProto, catalogProfile),
        tagSession: prev.tagSession + 1,
      };
    });
  };

  const handleUpdateTagBinding = (idx: number, patch: Partial<TagBinding>) => {
    setDraft((prev) => {
      const next = [...prev.tagBindings];
      const merged: TagBinding = { ...next[idx], ...patch };
      if (!takesValueMap(merged.targetMetric) || !merged.valueMap) delete merged.valueMap;
      next[idx] = merged;
      return { ...prev, tagBindings: next };
    });
  };

  const handleSaveConnection = async (e: FormEvent) => {
    e.preventDefault();
    setActionBanner(null);
    // Same rule as the server: two connections with the same machine id would merge the readings
    // of two devices into the same windows.
    const owner = findMachineIdOwner(draft.machineId, state?.connections ?? [], draft.editingId);
    if (owner) {
      setActionBanner({
        kind: 'err',
        text: t('operations:connections.registry.duplicateMachineId', {
          machineId: draft.machineId.trim(),
          connection: owner.name,
        }),
      });
      return;
    }
    // Same rule as the server: without the primary channel of its type, every reading of the
    // machine would be quarantined.
    const typeProfile = plcCatalog?.profiles.find((p) => p.typeId === draft.machineType);
    if (typeProfile && !draft.tagBindings.some((b) => b.targetMetric.trim() === typeProfile.primaryKey)) {
      setActionBanner({
        kind: 'err',
        text: t('operations:connections.registry.missingPrimaryChannel', {
          machineType: typeProfile.typeId,
          primaryKey: typeProfile.primaryKey,
        }),
      });
      return;
    }
    const resp = await apiFetch('/api/v1/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(draft.editingId ? { id: draft.editingId } : {}),
        name: draft.connName.trim() || `${draft.machineId} (${draft.protocol.toUpperCase()})`,
        machineId: draft.machineId.trim(),
        lineId: draft.lineId.trim(),
        machineType: draft.machineType,
        protocol: draft.protocol,
        deploymentTopology: draft.deploymentTopology,
        host: draft.host.trim(),
        port: draft.port,
        endpointOrTopic: draft.endpointOrTopic.trim(),
        useTls: draft.protocol === 'http-rest-meter' ? draft.useTls : false,
        pollIntervalSec: draft.pollIntervalSec,
        authMode: draft.authMode,
        enabled: true,
        tagBindings: draft.tagBindings,
      }),
    });
    if (!resp.ok) {
      const detail =
        resp.status === 422 || resp.status === 409 ? ((await resp.json().catch(() => null)) as { error?: string } | null)?.error : undefined;
      setActionBanner({
        kind: 'err',
        text: detail
          ? `${t('operations:connections.registry.saveConnectionError')} ${detail}`
          : t('operations:connections.registry.saveConnectionError'),
      });
      return;
    }
    const payload = (await resp.json()) as { state: ConnectionsStateResponse };
    commitConnectionsState(payload.state);
    setShowEditor(false);
    setActionBanner({
      kind: 'ok',
      text: t('operations:connections.registry.saveConnectionOk', {
        machineId: draft.machineId,
        host: draft.host,
        port: draft.port,
      }),
    });
  };

  const handleToggleEnabled = async (conn: PlcConnection) => {
    const resp = await apiFetch('/api/v1/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: conn.id, enabled: !conn.enabled }),
    });
    if (resp.ok) {
      const payload = (await resp.json()) as { state: ConnectionsStateResponse };
      commitConnectionsState(payload.state);
    }
  };

  const handleDeleteConnection = async (id: string) => {
    const resp = await apiFetch(`/api/v1/connections/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (resp.ok) {
      const payload = (await resp.json()) as { state: ConnectionsStateResponse };
      commitConnectionsState(payload.state);
    }
  };

  const handleProbe = async (conn: PlcConnection) => {
    setProbingId(conn.id);
    setActionBanner(null);
    try {
      const resp = await apiFetch(`/api/v1/connections/${encodeURIComponent(conn.id)}/probe`, {
        method: 'POST',
      });
      if (!resp.ok) throw new Error(t('operations:connections.registry.probeRequestFailed'));
      const data = (await resp.json()) as {
        probe: ConnectionProbeResult;
        state: ConnectionsStateResponse;
      };
      setLastProbe(data.probe);
      setCachedQuery('/api/v1/connections', data.state);
      if (data.probe.reachable) {
        setActionBanner({
          kind: 'ok',
          text: t('operations:connections.registry.probeReachableBanner', {
            host: conn.host,
            port: conn.port,
            protocol: conn.protocol.toUpperCase(),
            ms: data.probe.latencyMs,
          }),
        });
      } else {
        setActionBanner({
          kind: 'err',
          text: t('operations:connections.registry.probeUnreachableBanner', {
            host: conn.host,
            port: conn.port,
            code: data.probe.errorCode,
            message: data.probe.errorMessage,
          }),
        });
      }
    } catch (err) {
      setActionBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('operations:connections.registry.probeError'),
      });
    } finally {
      setProbingId(null);
    }
  };

  const handleSendTestBatch = async (conn: PlcConnection) => {
    setTestingBatchId(conn.id);
    setActionBanner(null);
    try {
      const resp = await apiFetch(
        `/api/v1/connections/${encodeURIComponent(conn.id)}/send-test-batch`,
        { method: 'POST' }
      );
      if (!resp.ok) {
        throw new Error(t('operations:connections.registry.batchFailedStatus', { status: resp.status }));
      }
      const data = (await resp.json()) as {
        result: { runId: string; accepted: number; deduplicated: number; quarantined: number };
        state: ConnectionsStateResponse;
      };
      setCachedQuery('/api/v1/connections', data.state);
      onBatchDispatched?.();
      setActionBanner({
        kind: 'ok',
        text: t('operations:connections.registry.batchDispatchedBanner', {
          machineId: conn.machineId,
          accepted: data.result.accepted,
          runId: data.result.runId,
        }),
      });
    } catch (err) {
      setActionBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('operations:connections.registry.batchFailedError'),
      });
    } finally {
      setTestingBatchId(null);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadKpi = async (format: 'csv' | 'json') => {
    try {
      await downloadApiFile(
        format === 'csv' ? '/api/v1/ba/kpi?format=csv' : '/api/v1/ba/kpi',
        format === 'csv' ? 'plclake-ba-kpi.csv' : 'plclake-ba-kpi.json'
      );
    } catch (err) {
      setActionBanner({
        kind: 'err',
        text: t('operations:connections.connectors.downloadFailed', {
          error: err instanceof Error ? err.message : String(err),
        }),
      });
    }
  };

  if (!isInitialLoading && loadError && !state) {
    return (
      <div className="bg-surface border border-hairline rounded-md p-6 space-y-3">
        <StatusBanner kind="err" message={t('operations:connections.loadFailed', { error: loadError })} />
        <Button variant="secondary" size="sm" onClick={() => void refetchConnections(true)}>
          <RefreshCw className="w-3.5 h-3.5" />
          {t('common:actions.retry')}
        </Button>
      </div>
    );
  }

  const connections = state?.connections ?? [];
  const statusCounts = connections.reduce(
    (acc, conn) => {
      const bucket = classifyConnectionStatus(conn);
      acc[bucket] += 1;
      return acc;
    },
    { active: 0, idle: 0, error: 0 }
  );
  const filteredConnections =
    statusFilter === 'all'
      ? connections
      : connections.filter((conn) => classifyConnectionStatus(conn) === statusFilter);
  const { pageItems: pagedConnections, safePage: safeConnectionsPage } = paginateItems(
    filteredConnections,
    connectionsPage,
    DEFAULT_TABLE_PAGE_SIZE
  );

  return (
    <div className="space-y-4">
      {actionBanner && (
        <StatusBanner
          kind={actionBanner.kind === 'ok' ? 'ok' : 'warn'}
          message={<span className="font-mono">{actionBanner.text}</span>}
          onDismiss={() => setActionBanner(null)}
        />
      )}

      <SectionCard>
        <SectionHeader
          as="h1"
          title={t('operations:connections.title')}
          subtitle={t('operations:connections.subtitle')}
          className="border-b-0"
          actions={
            <>
              <a
                href={`/api/docs?lang=${activeLang}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonStyles('secondary', 'sm')}
              >
                {t('operations:connections.apiDocsScalar')}
              </a>
              <a
                href={`/api/v1/openapi.json?lang=${activeLang}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonStyles('secondary', 'sm', 'font-mono')}
              >
                {t('operations:connections.openApiJson')}
              </a>
              {canWriteConfig && (
                <Button variant="primary" size="sm" fullWidthMobile onClick={openNewConnection}>
                  <Plus className="w-3.5 h-3.5" />
                  {t('operations:connections.registry.addEndpoint')}
                </Button>
              )}
            </>
          }
        />
      </SectionCard>

      <SectionTabs
        ariaLabel={t('operations:connections.tabsAriaLabel')}
        activeTab={activeSectionTab}
        onChange={setActiveSectionTab}
        tabs={[
          {
            id: 'endpoints',
            label: t('operations:connections.tabs.endpoints'),
            badge: connections.length,
            badgeTone: statusCounts.error > 0 ? 'danger' : 'neutral',
          },
          { id: 'network', label: t('operations:connections.tabs.network') },
          { id: 'deploy', label: t('operations:connections.tabs.deploy') },
        ]}
      />

      {activeSectionTab === 'network' && settingsDraft && (
        <ConnectionsNetworkForm
          settingsDraft={settingsDraft}
          authEnforcedByEnvironment={state?.authEnforcedByEnvironment === true}
          canWriteConfig={canWriteConfig}
          isSavingSettings={isSavingSettings}
          issuedToken={issuedToken}
          copiedKey={copiedKey}
          onChangeSettings={setSettingsDraft}
          onSubmit={(e) => void handleSaveSettings(e)}
          onRotateScopedKey={(scope) => void handleRotateScopedKey(scope)}
          onCopy={(key, text) => void handleCopy(key, text)}
        />
      )}

      {activeSectionTab === 'endpoints' && (
        <SectionCard>
          <div className="px-4 sm:px-5 py-4 border-b border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface">
            <div>
              <h2 className="text-[13.5px] font-semibold text-ink tracking-tight">
                {statusFilter === 'all'
                  ? t('operations:connections.registry.heading', { count: connections.length })
                  : t('operations:connections.registry.headingFiltered', {
                      shown: filteredConnections.length,
                      total: connections.length,
                    })}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t('operations:connections.registry.subtitle')}
              </p>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              <Filter className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <label htmlFor="connections-status-filter" className="sr-only">
                {t('operations:connections.registry.filterStatusLabel')}
              </label>
              <select
                id="connections-status-filter"
                aria-label={t('operations:connections.registry.filterStatusAria')}
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as ConnectionStatusFilter);
                  setConnectionsPage(1);
                }}
                className={`${ERP_INPUT_COMPACT_CLASS} sm:w-auto sm:min-w-[180px] font-mono text-xs`}
              >
                <option value="all">
                  {t('operations:connections.registry.filterAll', { count: connections.length })}
                </option>
                <option value="active">
                  {t('operations:connections.registry.filterActive', { count: statusCounts.active })}
                </option>
                <option value="idle">
                  {t('operations:connections.registry.filterIdle', { count: statusCounts.idle })}
                </option>
                <option value="error">
                  {t('operations:connections.registry.filterError', { count: statusCounts.error })}
                </option>
              </select>
            </div>
          </div>

          <ConnectionEditorDrawer
            open={showEditor}
            draft={draft}
            plcCatalog={plcCatalog}
            onClose={() => setShowEditor(false)}
            onChangeDraft={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            onMachineTypeChange={handleMachineTypeChange}
            onProtocolChange={handleProtocolChange}
            onUpdateTagBinding={handleUpdateTagBinding}
            onSubmit={(e) => void handleSaveConnection(e)}
          />

          <DataTable
            minWidthClass="min-w-[980px]"
            isLoading={isInitialLoading}
            isEmpty={!isInitialLoading && filteredConnections.length === 0}
            emptyMessage={
              <div className="space-y-2">
                <div>
                  {t('operations:connections.registry.emptyFiltered', {
                    status: statusFilter.toUpperCase(),
                  })}
                </div>
                {statusFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setConnectionsPage(1);
                    }}
                    className="erp-table-cue font-medium hover:underline cursor-pointer"
                  >
                    {t('operations:connections.registry.resetStatusFilter')}
                  </button>
                )}
              </div>
            }
            columns={[
              { key: 'endpoint', label: t('operations:connections.registry.colEndpoint'), className: 'px-4' },
              { key: 'protocol', label: t('operations:connections.registry.colProtocol'), className: 'px-3' },
              { key: 'host', label: t('operations:connections.registry.colHostPort'), className: 'px-3' },
              { key: 'tags', label: t('operations:connections.registry.colTags'), className: 'px-3' },
              { key: 'status', label: t('operations:connections.registry.colStatus'), className: 'px-3' },
              { key: 'ingested', label: t('operations:connections.registry.colIngested'), align: 'right', className: 'px-3' },
              { key: 'actions', label: t('operations:connections.registry.colActions'), align: 'right', className: 'px-4 w-16' },
            ]}
            pagination={{
              currentPage: safeConnectionsPage,
              totalItems: filteredConnections.length,
              pageSize: DEFAULT_TABLE_PAGE_SIZE,
              maxVisiblePages: 3,
              onPageChange: setConnectionsPage,
              itemLabel: t('operations:connections.pagination.endpoints'),
              hideWhenSinglePage: true,
            }}
          >
            {pagedConnections.map((conn) => {
              const rowToneClass =
                conn.status === 'unreachable'
                  ? ERP_TABLE_ROW_TONE_CLASS.danger
                  : !conn.enabled || conn.status === 'disabled'
                    ? ERP_TABLE_ROW_TONE_CLASS.disabled
                    : ERP_TABLE_ROW_TONE_CLASS.default;
              const statusTone =
                conn.status === 'connected'
                  ? 'ok'
                  : conn.status === 'unreachable'
                    ? 'danger'
                    : conn.status === 'stale'
                      ? 'warn'
                      : 'neutral';

              return (
                <tr key={conn.id} className={rowToneClass}>
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-slate-900">{conn.name}</div>
                    <div className="font-mono text-[11px] text-slate-600">
                      {conn.machineId} · {conn.lineId} · {conn.machineType}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <div className="font-semibold text-slate-800">{conn.protocol.toUpperCase()}</div>
                    <div className="text-[11px] text-slate-500">
                      {conn.deploymentTopology} · {conn.pollIntervalSec}s
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">
                    <div>
                      {conn.host}:{conn.port}
                    </div>
                    <div className="text-[11px] text-slate-500 max-w-xs truncate">
                      {conn.endpointOrTopic}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                    {conn.tagBindings
                      .map((b) => `${b.targetMetric}←${b.sourceTag}`)
                      .slice(0, 2)
                      .join(', ')}
                    {conn.tagBindings.length > 2 ? ` (+${conn.tagBindings.length - 2})` : ''}
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <StatusIndicator
                      tone={statusTone}
                      label={
                        conn.status === 'stale'
                          ? t('operations:connections.registry.statusStale')
                          : conn.status.toUpperCase()
                      }
                    />
                    {conn.lastDataAt && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {t('operations:connections.registry.lastData', { time: formatPlantTimestamp(conn.lastDataAt) })}
                      </div>
                    )}
                    {conn.gatewayConflict && (
                      <div
                        className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5 font-sans"
                        title={t('operations:connections.registry.gatewayConflictHint')}
                      >
                        {t('operations:connections.registry.gatewayConflict')}
                      </div>
                    )}
                    {conn.lastLatencyMs !== null && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {conn.lastLatencyMs} ms RTT
                      </div>
                    )}
                    {conn.lastError && (
                      <div
                        className="text-[10px] text-status-danger max-w-[200px] truncate mt-0.5"
                        title={conn.lastError}
                      >
                        {conn.lastError}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {conn.samplesIngested.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    {canWriteConfig && (
                      <RowActionMenu
                        ariaLabel={t('operations:connections.registry.actionsAria', { name: conn.name })}
                        items={[
                          {
                            id: 'probe',
                            label:
                              probingId === conn.id
                                ? t('operations:connections.registry.probingSocket')
                                : t('operations:connections.registry.probeSocket'),
                            icon: <Wifi className="w-3.5 h-3.5" />,
                            title: t('operations:connections.registry.probeTitle'),
                            disabled: !conn.enabled || probingId === conn.id,
                            onClick: () => void handleProbe(conn),
                          },
                          {
                            id: 'test-push',
                            label:
                              testingBatchId === conn.id
                                ? t('operations:connections.registry.sendingBatch')
                                : t('operations:connections.registry.testPush'),
                            icon: <Send className="w-3.5 h-3.5" />,
                            tone: 'primary',
                            title: t('operations:connections.registry.testPushTitle'),
                            disabled: !conn.enabled || testingBatchId === conn.id,
                            onClick: () => void handleSendTestBatch(conn),
                          },
                          {
                            id: 'edit',
                            label: t('operations:connections.registry.editConnection'),
                            icon: <Pencil className="w-3.5 h-3.5" />,
                            dividerBefore: true,
                            onClick: () => openEditConnection(conn),
                          },
                          {
                            id: 'toggle',
                            label: conn.enabled
                              ? t('operations:connections.registry.disableConnection')
                              : t('operations:connections.registry.enableConnection'),
                            icon: <Power className="w-3.5 h-3.5" />,
                            onClick: () => void handleToggleEnabled(conn),
                          },
                          {
                            id: 'delete',
                            label: t('operations:connections.registry.deleteConnection'),
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            tone: 'danger',
                            dividerBefore: true,
                            onClick: () => void handleDeleteConnection(conn.id),
                          },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </DataTable>

          {lastProbe && (
            <div className="px-5 py-2.5 border-t border-hairline bg-[#f8f9fb] font-mono text-[11px] text-slate-600">
              {t('operations:connections.registry.lastProbe', {
                time: formatPlantTimestamp(lastProbe.checkedAt),
              })}{' '}
              {lastProbe.host}:{lastProbe.port} →{' '}
              {lastProbe.reachable
                ? t('operations:connections.registry.probeConnected', { ms: lastProbe.latencyMs })
                : `${lastProbe.errorCode}: ${lastProbe.errorMessage}`}
            </div>
          )}
        </SectionCard>
      )}

      {activeSectionTab === 'deploy' && (
        <ConnectionsDeployPanel
          canWriteConfig={canWriteConfig}
          bundle={bundle ?? null}
          isLoadingBundle={isLoadingBundle}
          activeBundleTab={activeBundleTab}
          copiedKey={copiedKey}
          onSelectBundleTab={setActiveBundleTab}
          onRefreshBundle={() => void refetchBundle(true)}
          onCopy={(key, text) => void handleCopy(key, text)}
          onDownloadFile={handleDownloadFile}
          onDownloadKpi={(fmt) => void handleDownloadKpi(fmt)}
        />
      )}
    </div>
  );
}
