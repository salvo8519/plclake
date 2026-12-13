import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERP_INPUT_COMPACT_CLASS } from '../../theme/tokens';
import type {
  ConnectionAuthMode,
  ConnectionProtocol,
  DeploymentTopology,
  PlcCatalogListResponse,
  PlcCatalogProfile,
  PlcConnection,
  TagBinding,
} from '../../types/pipeline';
import { formatValueMap, parseValueMap, takesValueMap } from '../tagValueMap';
import { Button, SlideOverDrawer } from '../ui';

export const PROTOCOL_DEFAULTS: Record<ConnectionProtocol, { port: number; endpointExample: string }> = {
  opcua: {
    port: 4840,
    endpointExample: 'opc.tcp://192.168.10.11:4840/UA/MachineServer',
  },
  'modbus-tcp': {
    port: 502,
    endpointExample: 'unit=1;hr=40001..40006',
  },
  'mqtt-sparkplug': {
    port: 8883,
    endpointExample: 'plant01/line-01/M-01/telemetry',
  },
  'http-rest-meter': {
    port: 8080,
    endpointExample: '/api/v1/telemetry',
  },
};

const FALLBACK_MACHINE_TYPES: Array<{ id: string; label: string }> = [
  { id: 'plc-controller', label: 'plc-controller (Manufacturing)' },
  { id: 'siemens-s7-1500', label: 'siemens-s7-1500 (Manufacturing)' },
  { id: 'rockwell-controllogix', label: 'rockwell-controllogix (Manufacturing)' },
  { id: 'cnc-mill', label: 'cnc-mill (Manufacturing)' },
  { id: 'gas-flow-meter', label: 'gas-flow-meter (Gas Metering)' },
  { id: 'methane-compressor', label: 'methane-compressor (Gas Metering)' },
  { id: 'power-meter', label: 'power-meter (Power Generation)' },
  { id: 'turbine-generator', label: 'turbine-generator (Power Generation)' },
];

export function buildDefaultTags(
  machineType: string,
  protocol: ConnectionProtocol,
  profile?: PlcCatalogProfile
): TagBinding[] {
  const unitMap: Record<string, { p: string; pu: string; s: string; su: string }> = {
    'plc-controller': { p: 'cycle_ms', pu: 'ms', s: 'vibration_mm_s', su: 'mm/s' },
    'siemens-s7-1500': { p: 'cycle_ms', pu: 'ms', s: 'vibration_mm_s', su: 'mm/s' },
    'rockwell-controllogix': { p: 'cycle_ms', pu: 'ms', s: 'vibration_mm_s', su: 'mm/s' },
    'cnc-mill': { p: 'vibration_mm_s', pu: 'mm/s', s: 'cycle_ms', su: 'ms' },
    'gas-flow-meter': { p: 'flow_nm3_h', pu: 'Nm3/h', s: 'pressure_bar', su: 'bar' },
    'methane-compressor': { p: 'pressure_bar', pu: 'bar', s: 'flow_nm3_h', su: 'Nm3/h' },
    'power-meter': { p: 'power_kw', pu: 'kW', s: 'frequency_hz', su: 'Hz' },
    'turbine-generator': { p: 'power_kw', pu: 'kW', s: 'voltage_v', su: 'V' },
  };
  const spec = profile
    ? {
        p: profile.primaryKey,
        pu: profile.primaryUnit,
        s: profile.secondaryKey,
        su: profile.secondaryUnit,
      }
    : unitMap[machineType] ?? unitMap['plc-controller'];

  const extra = profile?.extraChannels?.[0];
  if (protocol === 'modbus-tcp') {
    return [
      { sourceTag: 'HR:40001', targetMetric: spec.p, scaleFactor: 0.1, unit: spec.pu },
      { sourceTag: 'HR:40003', targetMetric: spec.s, scaleFactor: 0.01, unit: spec.su },
      { sourceTag: 'HR:40005', targetMetric: 'temp_c', scaleFactor: 0.1, unit: 'C' },
      ...(extra
        ? [{ sourceTag: 'HR:40007', targetMetric: extra.key, scaleFactor: 1, unit: extra.unit }]
        : []),
    ];
  }
  if (protocol === 'opcua') {
    return [
      { sourceTag: `ns=2;s=Machine.${spec.p}`, targetMetric: spec.p, scaleFactor: 1, unit: spec.pu },
      { sourceTag: `ns=2;s=Machine.${spec.s}`, targetMetric: spec.s, scaleFactor: 1, unit: spec.su },
      { sourceTag: 'ns=2;s=Machine.temp_c', targetMetric: 'temp_c', scaleFactor: 1, unit: 'C' },
      ...(extra
        ? [{ sourceTag: `ns=2;s=Machine.${extra.key}`, targetMetric: extra.key, scaleFactor: 1, unit: extra.unit }]
        : []),
    ];
  }
  return [
    { sourceTag: `metrics.${spec.p}`, targetMetric: spec.p, scaleFactor: 1, unit: spec.pu },
    { sourceTag: `metrics.${spec.s}`, targetMetric: spec.s, scaleFactor: 1, unit: spec.su },
    { sourceTag: 'metrics.temp_c', targetMetric: 'temp_c', scaleFactor: 1, unit: 'C' },
    ...(extra
      ? [{ sourceTag: `metrics.${extra.key}`, targetMetric: extra.key, scaleFactor: 1, unit: extra.unit }]
      : []),
  ];
}

function TagBindingEditor({
  binding,
  onChange,
}: {
  binding: TagBinding;
  onChange: (patch: Partial<TagBinding>) => void;
}) {
  const { t } = useTranslation(['operations']);
  const [valueMapText, setValueMapText] = useState(() => formatValueMap(binding.valueMap));
  const isField = takesValueMap(binding.targetMetric);
  const labelClass = 'block text-[10px] text-slate-500 mb-0.5';
  const inputClass = `${ERP_INPUT_COMPACT_CLASS} font-mono text-[11px]`;

  return (
    <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md text-xs font-mono space-y-1.5">
      <div className="text-[10px] text-slate-500">
        {isField
          ? t('operations:connections.drawer.tagEnvelopeField', { field: binding.targetMetric.trim() })
          : t('operations:connections.drawer.tagEnvelope', {
              metric: binding.targetMetric,
              unit: binding.unit,
              scale: binding.scaleFactor,
            })}
      </div>
      <label className="block">
        <span className={labelClass}>{t('operations:connections.drawer.tagSource')}</span>
        <input
          type="text"
          value={binding.sourceTag}
          onChange={(e) => onChange({ sourceTag: e.target.value })}
          className={inputClass}
        />
      </label>
      <div className="grid grid-cols-3 gap-2">
        <label className="block">
          <span className={labelClass}>{t('operations:connections.drawer.tagTarget')}</span>
          <input
            type="text"
            value={binding.targetMetric}
            maxLength={48}
            onChange={(e) =>
              onChange({
                targetMetric: e.target.value,
                valueMap: takesValueMap(e.target.value) ? parseValueMap(valueMapText) : undefined,
              })
            }
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className={labelClass}>{t('operations:connections.drawer.tagScale')}</span>
          <input
            type="number"
            step="any"
            min={0}
            value={binding.scaleFactor}
            disabled={isField}
            onChange={(e) => onChange({ scaleFactor: Number(e.target.value) })}
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className={labelClass}>{t('operations:connections.drawer.tagUnit')}</span>
          <input
            type="text"
            value={binding.unit}
            maxLength={16}
            disabled={isField}
            onChange={(e) => onChange({ unit: e.target.value })}
            className={inputClass}
          />
        </label>
      </div>
      {isField ? (
        <label className="block">
          <span className={labelClass}>{t('operations:connections.drawer.tagValueMap')}</span>
          <input
            type="text"
            value={valueMapText}
            placeholder="0=IDLE, 1=RUNNING, 2=FAULT"
            onChange={(e) => {
              setValueMapText(e.target.value);
              onChange({ valueMap: parseValueMap(e.target.value) });
            }}
            className={inputClass}
          />
          <span className="block mt-0.5 text-[10px] text-slate-500 font-sans">
            {t('operations:connections.drawer.tagValueMapHint')}
          </span>
        </label>
      ) : null}
    </div>
  );
}

export interface ConnectionDraft {
  editingId: string | null;
  connName: string;
  machineId: string;
  lineId: string;
  machineType: string;
  protocol: ConnectionProtocol;
  deploymentTopology: DeploymentTopology;
  host: string;
  port: number;
  endpointOrTopic: string;
  useTls: boolean;
  pollIntervalSec: PlcConnection['pollIntervalSec'];
  authMode: ConnectionAuthMode;
  tagBindings: TagBinding[];
  tagSession: number;
}

interface ConnectionEditorDrawerProps {
  open: boolean;
  draft: ConnectionDraft;
  plcCatalog: PlcCatalogListResponse | null;
  onClose: () => void;
  onChangeDraft: (patch: Partial<ConnectionDraft>) => void;
  onMachineTypeChange: (nextType: string) => void;
  onProtocolChange: (nextProto: ConnectionProtocol) => void;
  onUpdateTagBinding: (idx: number, patch: Partial<TagBinding>) => void;
  onSubmit: (e: FormEvent) => void;
}

export function ConnectionEditorDrawer({
  open,
  draft,
  plcCatalog,
  onClose,
  onChangeDraft,
  onMachineTypeChange,
  onProtocolChange,
  onUpdateTagBinding,
  onSubmit,
}: ConnectionEditorDrawerProps) {
  const { t } = useTranslation(['operations', 'common']);

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title={
        draft.editingId
          ? t('operations:connections.drawer.titleEdit', { machineId: draft.machineId })
          : t('operations:connections.drawer.titleNew')
      }
      subtitle={t('operations:connections.drawer.subtitle')}
      size="xl"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" form="erp-connection-drawer-form" variant="primary" size="sm">
            {draft.editingId
              ? t('operations:connections.drawer.updateBtn')
              : t('operations:connections.drawer.saveBtn')}
          </Button>
        </>
      }
    >
      <form id="erp-connection-drawer-form" onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.displayName')}
            </label>
            <input
              type="text"
              value={draft.connName}
              onChange={(e) => onChangeDraft({ connName: e.target.value })}
              placeholder={t('operations:connections.drawer.displayNamePlaceholder')}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.catalogProfile')}
            </label>
            <select
              value={draft.machineType}
              onChange={(e) => onMachineTypeChange(e.target.value)}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              {(
                plcCatalog?.profiles.map((p) => ({
                  id: p.typeId,
                  label: `${p.typeId} — ${p.label} (${p.domain})`,
                })) ?? FALLBACK_MACHINE_TYPES
              ).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.machineId')}
            </label>
            <input
              type="text"
              required
              value={draft.machineId}
              onChange={(e) => onChangeDraft({ machineId: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.lineId')}
            </label>
            <input
              type="text"
              required
              value={draft.lineId}
              onChange={(e) => onChangeDraft({ lineId: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.protocol')}
            </label>
            <select
              value={draft.protocol}
              onChange={(e) => onProtocolChange(e.target.value as ConnectionProtocol)}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              {(Object.keys(PROTOCOL_DEFAULTS) as ConnectionProtocol[]).map((p) => (
                <option key={p} value={p}>
                  {t(`operations:connections.protocols.${p}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.pollInterval')}
            </label>
            <select
              value={draft.pollIntervalSec}
              onChange={(e) =>
                onChangeDraft({
                  pollIntervalSec: Number(e.target.value) as PlcConnection['pollIntervalSec'],
                })
              }
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value={1}>{t('operations:connections.drawer.pollSec', { sec: 1 })}</option>
              <option value={2}>{t('operations:connections.drawer.pollSec', { sec: 2 })}</option>
              <option value={5}>{t('operations:connections.drawer.pollSec', { sec: 5 })}</option>
              <option value={10}>{t('operations:connections.drawer.pollSec', { sec: 10 })}</option>
              <option value={30}>{t('operations:connections.drawer.pollSec', { sec: 30 })}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.host')}
            </label>
            <input
              type="text"
              required
              value={draft.host}
              onChange={(e) => onChangeDraft({ host: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.port')}
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              required
              value={draft.port}
              onChange={(e) => onChangeDraft({ port: Number(e.target.value) })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.endpointOrTopic')}
            </label>
            <input
              type="text"
              required
              value={draft.endpointOrTopic}
              onChange={(e) => onChangeDraft({ endpointOrTopic: e.target.value })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
          {draft.protocol === 'http-rest-meter' ? (
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-[11px] font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={draft.useTls}
                  onChange={(e) => onChangeDraft({ useTls: e.target.checked })}
                  aria-describedby="conn-use-tls-hint"
                />
                {t('operations:connections.drawer.useTls')}
              </label>
              <p id="conn-use-tls-hint" className="mt-1 text-[11px] text-slate-500">
                {t('operations:connections.drawer.useTlsHint')}
              </p>
            </div>
          ) : null}
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.transportPath')}
            </label>
            <select
              value={draft.deploymentTopology}
              onChange={(e) =>
                onChangeDraft({ deploymentTopology: e.target.value as DeploymentTopology })
              }
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value="on-premise-lan">{t('operations:connections.drawer.transportOnPrem')}</option>
              <option value="edge-gateway-push">{t('operations:connections.drawer.transportEdge')}</option>
              <option value="site-to-site-vpn">{t('operations:connections.drawer.transportVpn')}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('operations:connections.drawer.authMode')}
            </label>
            <select
              value={draft.authMode}
              onChange={(e) => onChangeDraft({ authMode: e.target.value as ConnectionAuthMode })}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              <option value="anonymous">{t('operations:connections.drawer.authAnonymous')}</option>
              <option value="x509-cert">{t('operations:connections.drawer.authX509')}</option>
              <option value="username-password">{t('operations:connections.drawer.authUserPass')}</option>
              <option value="bearer-token">{t('operations:connections.drawer.authBearer')}</option>
            </select>
          </div>
        </div>

        <div className="pt-3 border-t border-hairline space-y-2">
          <div className="text-[11px] font-semibold text-slate-700">
            {t('operations:connections.drawer.tagMappingTitle')}
          </div>
          <div className="grid grid-cols-1 gap-2">
            {draft.tagBindings.map((binding, idx) => (
              <TagBindingEditor
                key={`${draft.tagSession}-${idx}`}
                binding={binding}
                onChange={(patch) => onUpdateTagBinding(idx, patch)}
              />
            ))}
          </div>
        </div>
      </form>
    </SlideOverDrawer>
  );
}
