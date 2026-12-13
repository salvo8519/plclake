import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ERP_SEGMENTED_GROUP_CLASS } from '../../theme/tokens';
import type { OnPremDeployBundle } from '../../types/pipeline';
import { ActionBar, Button, SectionCard } from '../ui';

export type DeployBundleTab = 'connections' | 'compose' | 'env' | 'script';

interface ConnectionsDeployPanelProps {
  canWriteConfig: boolean;
  bundle: OnPremDeployBundle | null;
  isLoadingBundle: boolean;
  activeBundleTab: DeployBundleTab;
  copiedKey: string | null;
  onSelectBundleTab: (tab: DeployBundleTab) => void;
  onRefreshBundle: () => void;
  onCopy: (key: string, text: string) => void;
  onDownloadFile: (filename: string, content: string) => void;
  onDownloadKpi: (format: 'csv' | 'json') => void;
}

export function ConnectionsDeployPanel({
  canWriteConfig,
  bundle,
  isLoadingBundle,
  activeBundleTab,
  copiedKey,
  onSelectBundleTab,
  onRefreshBundle,
  onCopy,
  onDownloadFile,
  onDownloadKpi,
}: ConnectionsDeployPanelProps) {
  const { t } = useTranslation(['operations']);

  const activeBundleText =
    activeBundleTab === 'connections'
      ? bundle?.edgeConnectionsJson ?? ''
      : activeBundleTab === 'compose'
        ? bundle?.onPremComposeYml ?? ''
        : activeBundleTab === 'env'
          ? bundle?.edgeEnvFile ?? ''
          : bundle?.installScriptSh ?? '';

  const activeBundleFilename =
    activeBundleTab === 'connections'
      ? 'connections.json'
      : activeBundleTab === 'compose'
        ? 'docker-compose.onprem.yml'
        : activeBundleTab === 'env'
          ? 'edge-gateway.env'
          : 'install-onprem.sh';

  return (
    <div className="space-y-4">
      {canWriteConfig && (
        <SectionCard>
          <div className="px-4 sm:px-5 py-4 border-b border-hairline bg-[#f8f9fb] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div>
              <h2 className="text-[13.5px] font-semibold text-ink tracking-tight">
                {t('operations:connections.installKit.heading')}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t('operations:connections.installKit.subtitle')}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full xl:w-auto">
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className={`${ERP_SEGMENTED_GROUP_CLASS} flex-1 sm:flex-none max-w-full overflow-x-auto`}>
                  {(
                    [
                      { id: 'compose', label: 'docker-compose.onprem.yml' },
                      { id: 'connections', label: 'connections.json' },
                      { id: 'env', label: 'edge-gateway.env' },
                      { id: 'script', label: 'install-onprem.sh' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => onSelectBundleTab(tab.id)}
                      className={`px-2.5 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        activeBundleTab === tab.id
                          ? 'bg-brand text-white'
                          : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onRefreshBundle}
                  className="w-10 sm:w-9 px-0 shrink-0"
                  aria-label={t('operations:connections.installKit.refreshAria')}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBundle ? 'animate-spin' : ''}`} />
                </Button>
              </div>

              <ActionBar className="shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!activeBundleText}
                  onClick={() => onCopy('bundle', activeBundleText)}
                >
                  {copiedKey === 'bundle' ? (
                    <Check className="w-3.5 h-3.5 text-status-ok" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {t('operations:connections.installKit.copy')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!activeBundleText}
                  onClick={() => onDownloadFile(activeBundleFilename, activeBundleText)}
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('operations:connections.installKit.download')}
                </Button>
              </ActionBar>
            </div>
          </div>

          <pre className="p-4 bg-chrome text-slate-200 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-96 min-h-[120px]">
            {isLoadingBundle && !activeBundleText
              ? t('operations:connections.loading')
              : activeBundleText}
          </pre>
        </SectionCard>
      )}

      <SectionCard>
        <div className="px-4 sm:px-5 py-4 border-b border-hairline bg-[#f8f9fb] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-[13.5px] font-semibold text-ink tracking-tight">
              {t('operations:connections.connectors.heading')}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {t('operations:connections.connectors.subtitle')}
            </p>
          </div>
          <ActionBar className="shrink-0">
            <Button variant="secondary" size="sm" onClick={() => onDownloadKpi('csv')}>
              <Download className="w-3.5 h-3.5" />
              {t('operations:connections.connectors.downloadPowerBiCsv')}
            </Button>
            <Button
              variant="subtle"
              size="sm"
              className="font-mono"
              onClick={() => onDownloadKpi('json')}
            >
              {t('operations:connections.connectors.openBaJson')}
            </Button>
          </ActionBar>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-hairline text-xs">
          <div className="p-5 space-y-2.5">
            <div className="font-semibold text-ink">
              {t('operations:connections.connectors.grafanaTitle')}
            </div>
            <div className="text-slate-600 leading-relaxed">
              {t('operations:connections.connectors.grafanaDescPrefix')}{' '}
              <span className="font-mono">docker-compose.onprem.yml</span>{' '}
              {t('operations:connections.connectors.grafanaDescMiddle')}{' '}
              <span className="font-mono text-ink">PostgreSQL-ML</span>.
            </div>
            <div className="font-mono text-[11px] bg-[#f8f9fb] border border-hairline rounded-md p-3 text-slate-700 space-y-1">
              <div>
                {t('operations:connections.connectors.grafanaTablesLabel')}{' '}
                <span className="text-ink font-semibold">ml_machine_features</span> ·{' '}
                <span className="text-ink font-semibold">vw_ba_controllo_gestione_daily</span>
              </div>
              <div>
                {t('operations:connections.connectors.grafanaDashboardsLabel')}{' '}
                <span className="text-ink">ML Feature Store Overview</span> &amp;{' '}
                <span className="text-ink">BA / OEE Daily Rollup</span>
              </div>
            </div>
          </div>

          <div className="p-5 space-y-2.5">
            <div className="font-semibold text-ink">
              {t('operations:connections.connectors.powerBiTitle')}
            </div>
            <div className="text-slate-600 leading-relaxed">
              {t('operations:connections.connectors.powerBiDesc')}
            </div>
            <div className="font-mono text-[11px] bg-[#f8f9fb] border border-hairline rounded-md p-3 text-slate-700 flex items-center justify-between gap-2">
              <span className="truncate">
                /api/v1/ba/kpi?format=csv&amp;fields=dt,machine_id,machine_type,availability_oee_pct,primary_metric_avg
              </span>
              <Button
                variant="secondary"
                size="xs"
                onClick={() =>
                  onCopy('powerbi-url', `${window.location.origin}/api/v1/ba/kpi?format=csv`)
                }
              >
                {copiedKey === 'powerbi-url' ? (
                  <Check className="w-3.5 h-3.5 text-status-ok" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {t('operations:connections.connectors.copyUrl')}
              </Button>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
