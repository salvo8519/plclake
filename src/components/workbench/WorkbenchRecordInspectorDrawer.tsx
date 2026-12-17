import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Code2, Copy, Database, Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LiveLogFeedEntry, QuarantineRecord } from '../../types/pipeline';
import { formatPlantTimestamp } from '../../utils/formatters';
import { Button, SlideOverDrawer, StatusIndicator } from '../ui';

export type InspectedRecord =
  | { kind: 'log'; entry: LiveLogFeedEntry }
  | { kind: 'quarantine'; record: QuarantineRecord };

interface WorkbenchRecordInspectorDrawerProps {
  record: InspectedRecord | null;
  onClose: () => void;
}

function parsePayloadForInspector(raw: string): {
  parsedObject: Record<string, unknown> | null;
  formattedText: string;
  isValidJson: boolean;
  byteLength: number;
  lineCount: number;
} {
  const byteLength = new TextEncoder().encode(raw).length;
  try {
    const parsed: unknown = JSON.parse(raw);
    const formattedText = JSON.stringify(parsed, null, 2);
    const parsedObject =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    return {
      parsedObject,
      formattedText,
      isValidJson: true,
      byteLength,
      lineCount: formattedText.split('\n').length,
    };
  } catch {
    return {
      parsedObject: null,
      formattedText: raw,
      isValidJson: false,
      byteLength,
      lineCount: raw.split('\n').length,
    };
  }
}

export function WorkbenchRecordInspectorDrawer({
  record,
  onClose,
}: WorkbenchRecordInspectorDrawerProps) {
  const { t } = useTranslation(['operations', 'common']);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const payloadInfo = useMemo(() => {
    if (!record) return null;
    const raw = record.kind === 'log' ? record.entry.raw : record.record.raw_payload;
    return parsePayloadForInspector(raw);
  }, [record]);

  const handleClose = () => {
    setCopiedPayload(false);
    onClose();
  };

  const handleCopyJson = async () => {
    if (!payloadInfo) return;
    try {
      await navigator.clipboard.writeText(payloadInfo.formattedText);
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDownloadJson = () => {
    if (!record || !payloadInfo) return;
    const filename =
      record.kind === 'log'
        ? `telemetry_seq_${record.entry.seq}_${record.entry.machine_id}.json`
        : `quarantine_${record.record.quarantine_id}.json`;
    const blob = new Blob([payloadInfo.formattedText], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <SlideOverDrawer
      open={record !== null}
      onClose={handleClose}
      title={
        record?.kind === 'log'
          ? t('operations:workbench.recordInspector.titleLog', {
              seq: record.entry.seq,
              machineId: record.entry.machine_id,
            })
          : record?.kind === 'quarantine'
            ? t('operations:workbench.recordInspector.titleQuarantine', {
                id: record.record.quarantine_id,
              })
            : ''
      }
      subtitle={
        record?.kind === 'log'
          ? t('operations:workbench.recordInspector.subtitleLog', {
              timestamp: formatPlantTimestamp(record.entry.timestamp),
              lineId: record.entry.line_id,
              machineType: record.entry.machine_type,
              domain: record.entry.domain,
            })
          : record?.kind === 'quarantine'
            ? t('operations:workbench.recordInspector.subtitleQuarantine', {
                timestamp: formatPlantTimestamp(record.record.quarantined_at),
                source: record.record.source,
              })
            : ''
      }
      size="xl"
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            className="sm:mr-auto"
            onClick={handleDownloadJson}
          >
            <Download className="w-3.5 h-3.5" />
            {t('operations:workbench.recordInspector.downloadJson')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleCopyJson()}>
            {copiedPayload ? (
              <Check className="w-3.5 h-3.5 text-status-ok" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedPayload
              ? t('operations:workbench.recordInspector.copiedJson')
              : t('operations:workbench.recordInspector.copyJson')}
          </Button>
          <Button variant="primary" size="sm" fullWidthMobile onClick={handleClose}>
            {t('common:actions.close')}
          </Button>
        </>
      }
    >
      {record && payloadInfo && (
        <div className="space-y-5">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-ink">
              {t('operations:workbench.recordInspector.metadataHeading')}
            </h3>
            {record.kind === 'log' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldSeq')} /{' '}
                    {t('operations:workbench.recordInspector.fieldEventId')}
                  </div>
                  <div className="mt-0.5 font-mono text-ink font-semibold break-all">
                    #{record.entry.seq}
                    {typeof payloadInfo.parsedObject?.event_id === 'string'
                      ? ` · ${payloadInfo.parsedObject.event_id}`
                      : ''}
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldTimestamp')}
                  </div>
                  <div className="mt-0.5 font-mono text-ink tabular-nums">
                    {record.entry.timestamp}
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldMachine')}
                  </div>
                  <div className="mt-0.5 font-mono text-ink font-medium">
                    {record.entry.machine_id} · {record.entry.line_id}
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldProfile')}
                  </div>
                  <div className="mt-0.5 font-mono text-ink">
                    {record.entry.machine_type} · {record.entry.domain}
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldState')}
                  </div>
                  <div className="mt-0.5 font-mono font-semibold text-ink flex items-center gap-2 flex-wrap">
                    <span>{record.entry.state}</span>
                    <StatusIndicator
                      tone={
                        record.entry.level === 'ERROR'
                          ? 'danger'
                          : record.entry.level === 'WARN' || record.entry.level === 'QUARANTINE'
                            ? 'warn'
                            : 'ok'
                      }
                      label={record.entry.level}
                    />
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.recordInspector.fieldValidation')}
                  </div>
                  <div className="mt-0.5">
                    <StatusIndicator
                      tone={record.entry.quarantined ? 'warn' : 'ok'}
                      label={
                        record.entry.quarantined
                          ? t('operations:workbench.recordInspector.quarantinedEnvelope', {
                              reason: record.entry.error_reason ?? 'schema_error',
                            })
                          : t('operations:workbench.recordInspector.validEnvelope')
                      }
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.quarantineTable.colId')}
                  </div>
                  <div className="mt-0.5 font-mono font-semibold text-ink break-all">
                    {record.record.quarantine_id}
                  </div>
                </div>
                <div className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md">
                  <div className="text-[11px] font-medium text-slate-500">
                    {t('operations:workbench.quarantineTable.colReason')}
                  </div>
                  <div className="mt-0.5">
                    <StatusIndicator tone="warn" label={record.record.error_reason} />
                  </div>
                </div>
              </div>
            )}
          </div>

          {record.kind === 'log' && !record.entry.quarantined && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-ink">
                {t('operations:workbench.recordInspector.metricsHeading')}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                <div className="p-2.5 bg-surface border border-hairline rounded-md">
                  <div className="text-[10px] font-sans text-slate-500">
                    {t('operations:workbench.recordInspector.metricTemp')}
                  </div>
                  <div className="mt-0.5 font-semibold text-ink tabular-nums">
                    {record.entry.temp_c !== null ? `${record.entry.temp_c.toFixed(2)} °C` : '--'}
                  </div>
                </div>
                <div className="p-2.5 bg-surface border border-hairline rounded-md">
                  <div className="text-[10px] font-sans text-slate-500">
                    {t('operations:workbench.recordInspector.metricVibration')}
                  </div>
                  <div className="mt-0.5 font-semibold text-ink tabular-nums">
                    {record.entry.vibration_mm_s !== null
                      ? `${record.entry.vibration_mm_s.toFixed(2)} mm/s`
                      : '--'}
                  </div>
                </div>
                <div className="p-2.5 bg-surface border border-hairline rounded-md">
                  <div className="text-[10px] font-sans text-slate-500">
                    {t('operations:workbench.recordInspector.metricCycle')}
                  </div>
                  <div className="mt-0.5 font-semibold text-ink tabular-nums">
                    {record.entry.cycle_ms !== null
                      ? `${record.entry.cycle_ms.toFixed(1)} ms`
                      : '--'}
                  </div>
                </div>
                <div className="p-2.5 bg-surface border border-hairline rounded-md">
                  <div className="text-[10px] font-sans text-slate-500 truncate">
                    {record.entry.primary_metric_name ??
                      t('operations:workbench.recordInspector.metricPrimary')}
                  </div>
                  <div className="mt-0.5 font-semibold text-brand tabular-nums">
                    {record.entry.primary_metric_value !== null
                      ? `${record.entry.primary_metric_value} ${record.entry.primary_metric_unit ?? ''}`
                      : '--'}
                  </div>
                </div>
                {typeof payloadInfo.parsedObject?.metrics === 'object' &&
                payloadInfo.parsedObject.metrics !== null &&
                !Array.isArray(payloadInfo.parsedObject.metrics)
                  ? Object.entries(payloadInfo.parsedObject.metrics as Record<string, unknown>).map(
                      ([metricKey, metricVal]) => (
                        <div
                          key={metricKey}
                          className="p-2.5 bg-[#f8f9fb] border border-hairline rounded-md"
                        >
                          <div className="text-[10px] text-slate-500 truncate">{metricKey}</div>
                          <div className="mt-0.5 font-semibold text-ink tabular-nums">
                            {String(metricVal)}
                          </div>
                        </div>
                      )
                    )
                  : null}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5 text-brand" />
                {payloadInfo.isValidJson
                  ? t('operations:workbench.recordInspector.payloadHeading')
                  : t('operations:workbench.recordInspector.payloadRawHeading')}
              </h3>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {t('operations:workbench.recordInspector.payloadStats', {
                  bytes: payloadInfo.byteLength,
                  lines: payloadInfo.lineCount,
                })}
              </span>
            </div>

            {!payloadInfo.isValidJson && (
              <div className="px-3 py-2 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-950 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  {t('operations:workbench.recordInspector.parseErrorNotice', {
                    reason:
                      record.kind === 'log'
                        ? record.entry.error_reason ?? 'malformed_json'
                        : record.record.error_reason,
                  })}
                </span>
              </div>
            )}

            <pre className="p-4 bg-chrome text-slate-100 font-mono text-xs leading-relaxed rounded-md overflow-x-auto whitespace-pre-wrap break-words max-h-[380px] overflow-y-auto border border-chrome-border">
              {payloadInfo.formattedText}
            </pre>
          </div>

          <div className="p-3.5 bg-[#f8f9fb] border border-hairline rounded-md space-y-1.5">
            <div className="text-[11px] font-semibold text-ink inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-brand" />
              {t('operations:workbench.recordInspector.lineageHeading')}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {t('operations:workbench.recordInspector.lineageBody')}
            </p>
          </div>
        </div>
      )}
    </SlideOverDrawer>
  );
}
