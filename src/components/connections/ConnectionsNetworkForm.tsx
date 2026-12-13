import type { FormEvent } from 'react';
import { Check, Copy, KeyRound, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ERP_INPUT_COMPACT_CLASS } from '../../theme/tokens';
import type { DeploymentTopology, NetworkDeploymentSettings } from '../../types/pipeline';
import { ActionBar, Button } from '../ui';

interface ConnectionsNetworkFormProps {
  settingsDraft: NetworkDeploymentSettings;
  authEnforcedByEnvironment: boolean;
  canWriteConfig: boolean;
  isSavingSettings: boolean;
  issuedToken: string | null;
  copiedKey: string | null;
  onChangeSettings: (next: NetworkDeploymentSettings) => void;
  onSubmit: (e: FormEvent) => void;
  onRotateScopedKey: (scope: 'edge' | 'read' | 'admin') => void;
  onCopy: (key: string, text: string) => void;
}

export function ConnectionsNetworkForm({
  settingsDraft,
  authEnforcedByEnvironment,
  canWriteConfig,
  isSavingSettings,
  issuedToken,
  copiedKey,
  onChangeSettings,
  onSubmit,
  onRotateScopedKey,
  onCopy,
}: ConnectionsNetworkFormProps) {
  const { t } = useTranslation(['operations']);

  return (
    <form
      onSubmit={onSubmit}
      className="bg-surface border border-hairline rounded-md shadow-[0_1px_2px_rgba(11,22,34,0.04)] dark:shadow-none overflow-hidden"
    >
      <fieldset disabled={!canWriteConfig} className="contents">
        <div className="px-4 sm:px-5 py-4 border-b border-hairline bg-[#f8f9fb] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">
            {t('operations:connections.networkHeading')}
          </h2>

          {canWriteConfig && (
            <ActionBar className="shrink-0">
              <Button type="submit" variant="primary" size="sm" disabled={isSavingSettings}>
                <ShieldCheck className="w-3.5 h-3.5" />
                {isSavingSettings
                  ? t('operations:connections.savingPolicy')
                  : t('operations:connections.savePolicy')}
              </Button>
            </ActionBar>
          )}
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 border-b border-hairline">
          <div>
            <label htmlFor="net-topology" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.topologyMode')}
            </label>
            <select
              id="net-topology"
              value={settingsDraft.topologyMode}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsDraft,
                  topologyMode: e.target.value as DeploymentTopology,
                })
              }
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value="on-premise-lan">{t('operations:connections.fields.topologyOnPrem')}</option>
              <option value="edge-gateway-push">{t('operations:connections.fields.topologyEdgePush')}</option>
              <option value="site-to-site-vpn">{t('operations:connections.fields.topologyVpn')}</option>
            </select>
          </div>

          <div>
            <label htmlFor="net-site" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.siteName')}
            </label>
            <input
              id="net-site"
              type="text"
              value={settingsDraft.siteName}
              onChange={(e) => onChangeSettings({ ...settingsDraft, siteName: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="net-cidr" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.vlanCidr')}
            </label>
            <input
              id="net-cidr"
              type="text"
              value={settingsDraft.plantVlanCidr}
              onChange={(e) => onChangeSettings({ ...settingsDraft, plantVlanCidr: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="net-ingest" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.ingestTarget')}
            </label>
            <input
              id="net-ingest"
              type="text"
              value={settingsDraft.ingestApiUrl}
              onChange={(e) => onChangeSettings({ ...settingsDraft, ingestApiUrl: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="net-auth-policy" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.tokenEnforcement')}
            </label>
            <select
              id="net-auth-policy"
              disabled={authEnforcedByEnvironment}
              aria-describedby={authEnforcedByEnvironment ? 'net-auth-policy-locked' : undefined}
              value={
                settingsDraft.requireGatewayToken || authEnforcedByEnvironment ? 'strict' : 'trusted-lan'
              }
              onChange={(e) =>
                onChangeSettings({
                  ...settingsDraft,
                  requireGatewayToken: e.target.value === 'strict',
                })
              }
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value="trusted-lan">{t('operations:connections.fields.authTrustedLan')}</option>
              <option value="strict">{t('operations:connections.fields.authStrict')}</option>
            </select>
            {authEnforcedByEnvironment ? (
              <p id="net-auth-policy-locked" className="mt-1.5 text-[11px] text-slate-500">
                {t('operations:connections.fields.authLockedByEnvironment')}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor="net-spool" className="block text-[11px] font-medium text-slate-600 mb-1.5">
              {t('operations:connections.fields.spoolBuffer')}
            </label>
            <select
              id="net-spool"
              value={settingsDraft.spoolMaxMb}
              onChange={(e) =>
                onChangeSettings({
                  ...settingsDraft,
                  spoolMaxMb: Number(e.target.value) as NetworkDeploymentSettings['spoolMaxMb'],
                })
              }
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value={256}>{t('operations:connections.fields.spool256')}</option>
              <option value={1024}>{t('operations:connections.fields.spool1024')}</option>
              <option value={4096}>{t('operations:connections.fields.spool4096')}</option>
            </select>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-4 bg-[#f8f9fb] flex flex-col gap-3 text-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {canWriteConfig && (
              <ActionBar align="start">
                <Button variant="secondary" size="sm" onClick={() => onRotateScopedKey('edge')}>
                  <KeyRound className="w-3.5 h-3.5" />
                  {t('operations:connections.keys.rotateEdge')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onRotateScopedKey('read')}>
                  <KeyRound className="w-3.5 h-3.5 text-brand" />
                  {t('operations:connections.keys.rotateRead')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  fullWidthMobile
                  onClick={() => onRotateScopedKey('admin')}
                >
                  <KeyRound className="w-3.5 h-3.5 text-accent" />
                  {t('operations:connections.keys.rotateAdmin')}
                </Button>
              </ActionBar>
            )}

            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-slate-600">
              <span>
                {t('operations:connections.keys.labelEdge')}{' '}
                <strong className="text-ink">
                  {settingsDraft.tokenFingerprint ?? t('operations:connections.keys.none')}
                </strong>
              </span>
              <span>
                {t('operations:connections.keys.labelRead')}{' '}
                <strong className="text-ink">
                  {settingsDraft.readTokenFingerprint ?? t('operations:connections.keys.none')}
                </strong>
              </span>
              <span>
                {t('operations:connections.keys.labelAdmin')}{' '}
                <strong className="text-ink">
                  {settingsDraft.adminTokenFingerprint ?? t('operations:connections.keys.none')}
                </strong>
              </span>
            </div>
          </div>

          {issuedToken && (
            <div className="inline-flex items-center justify-between gap-2 px-3.5 py-2 bg-amber-50 border border-amber-300 rounded-md font-mono text-[11px] text-amber-950">
              <span className="truncate">
                {t('operations:connections.keys.issuedOnce')} <strong>{issuedToken}</strong>
              </span>
              <button
                type="button"
                onClick={() => onCopy('token', issuedToken)}
                className="text-amber-900 hover:text-ink cursor-pointer shrink-0"
                aria-label={t('operations:connections.keys.copyTokenAria')}
              >
                {copiedKey === 'token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}

          <div className="font-mono text-[11px] text-slate-600">
            {t('operations:connections.keys.firewallPorts')}{' '}
            <strong className="text-ink">4840/tcp</strong> (OPC-UA) ·{' '}
            <strong className="text-ink">502/tcp</strong> (Modbus) ·{' '}
            <strong className="text-ink">8883/tcp</strong> (MQTTS) → Ingest{' '}
            <strong className="text-ink">3000/443</strong>
          </div>
        </div>
      </fieldset>
    </form>
  );
}
