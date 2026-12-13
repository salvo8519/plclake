import { useTranslation } from 'react-i18next';
import { CheckCircle2, Clock, RotateCcw, Save } from 'lucide-react';
import type { AlertEvent } from '../../types/pipeline';
import { formatUtcTimestamp } from '../../utils/formatters';
import { ERP_INPUT_CLASS } from '../../theme/tokens';
import { Button, SlideOverDrawer, StatusIndicator } from '../ui';

export interface NotificationEventDrawerProps {
  selectedEvent: AlertEvent | null;
  eventNoteDraft: string;
  setEventNoteDraft: (v: string) => void;
  isUpdatingEvent: boolean;
  onClose: () => void;
  onAcknowledge: (eventId: string, note?: string) => Promise<void>;
  onReopenEvent: (eventId: string, reason?: string) => Promise<void>;
  onSaveEventNote: (eventId: string, note: string) => Promise<void>;
}

export function NotificationEventDrawer({
  selectedEvent,
  eventNoteDraft,
  setEventNoteDraft,
  isUpdatingEvent,
  onClose,
  onAcknowledge,
  onReopenEvent,
  onSaveEventNote,
}: NotificationEventDrawerProps) {
  const { t } = useTranslation(['configuration', 'common']);

  const noteDirty =
    selectedEvent !== null &&
    eventNoteDraft.trim() !== (selectedEvent.acknowledgementNote ?? '').trim();

  return (
    <SlideOverDrawer
      open={Boolean(selectedEvent)}
      onClose={onClose}
      title={
        selectedEvent
          ? t('configuration:notifications.eventDrawer.title', {
              machineId: selectedEvent.machineId,
            })
          : t('configuration:notifications.eventDrawer.titleFallback')
      }
      subtitle={selectedEvent ? `${selectedEvent.ruleName} · ${selectedEvent.id}` : undefined}
      size="lg"
      footer={
        selectedEvent ? (
          <>
            {selectedEvent.acknowledgedAt ? (
              <Button
                variant="danger"
                size="sm"
                disabled={isUpdatingEvent}
                onClick={() => void onReopenEvent(selectedEvent.id, eventNoteDraft)}
                className="sm:mr-auto"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('configuration:notifications.eventDrawer.reopenBtn')}
              </Button>
            ) : null}

            <Button
              variant="secondary"
              size="sm"
              disabled={isUpdatingEvent || !noteDirty}
              onClick={() => void onSaveEventNote(selectedEvent.id, eventNoteDraft)}
            >
              <Save className="w-3.5 h-3.5" />
              {t('configuration:notifications.eventDrawer.saveNoteBtn')}
            </Button>

            {!selectedEvent.acknowledgedAt ? (
              <Button
                variant="primary"
                size="sm"
                disabled={isUpdatingEvent}
                onClick={() => void onAcknowledge(selectedEvent.id, eventNoteDraft)}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('configuration:notifications.eventDrawer.ackBtn')}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" fullWidthMobile onClick={onClose}>
                {t('common:actions.close')}
              </Button>
            )}
          </>
        ) : null
      }
    >
      {selectedEvent && (
        <div className="space-y-4 text-xs">
          {/* Status Banner */}
          <div
            className={`p-3 rounded-md border ${
              selectedEvent.acknowledgedAt
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold flex items-center gap-1.5">
                {selectedEvent.acknowledgedAt ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    {t('configuration:notifications.eventDrawer.ackBy', {
                      actor: selectedEvent.acknowledgedBy,
                    })}
                  </>
                ) : (
                  <>
                    <Clock className="w-4 h-4 text-amber-700" />
                    {t('configuration:notifications.eventDrawer.pendingAck')}
                  </>
                )}
              </div>
              <span className="font-mono text-[11px] tabular-nums">
                {selectedEvent.acknowledgedAt
                  ? `${formatUtcTimestamp(selectedEvent.acknowledgedAt)} UTC`
                  : t('configuration:notifications.eventDrawer.triggeredAtBanner', {
                      time: formatUtcTimestamp(selectedEvent.triggeredAt),
                    })}
              </span>
            </div>
            {!selectedEvent.acknowledgedAt && selectedEvent.reopenedAt && (
              <p className="mt-1 text-[11px] font-mono text-amber-900">
                {t('configuration:notifications.eventDrawer.reopenedBanner', {
                  actor: selectedEvent.reopenedBy ?? 'operator',
                  time: formatUtcTimestamp(selectedEvent.reopenedAt),
                })}
              </p>
            )}
          </div>

          {/* Telemetry & Rule Context */}
          <div className="border border-hairline rounded-md overflow-hidden">
            <div className="px-3 py-2 bg-[#f8f9fb] border-b border-hairline text-xs font-semibold text-ink">
              {t('configuration:notifications.eventDrawer.triggerSummary')}
            </div>
            <dl className="divide-y divide-hairline text-xs">
              <div className="px-3 py-2 grid grid-cols-3 gap-2">
                <dt className="text-slate-500">
                  {t('configuration:notifications.eventDrawer.severity')}
                </dt>
                <dd className="col-span-2">
                  <StatusIndicator
                    tone={
                      selectedEvent.severity === 'critical'
                        ? 'danger'
                        : selectedEvent.severity === 'warning'
                          ? 'warn'
                          : 'neutral'
                    }
                    label={selectedEvent.severity.toUpperCase()}
                    mono
                  />
                </dd>
              </div>
              <div className="px-3 py-2 grid grid-cols-3 gap-2">
                <dt className="text-slate-500">
                  {t('configuration:notifications.eventDrawer.assetLine')}
                </dt>
                <dd className="col-span-2 font-mono text-ink">
                  {selectedEvent.machineId} · {selectedEvent.lineId} ({selectedEvent.machineType} /{' '}
                  {selectedEvent.domain})
                </dd>
              </div>
              <div className="px-3 py-2 grid grid-cols-3 gap-2">
                <dt className="text-slate-500">
                  {t('configuration:notifications.eventDrawer.observedVsThreshold')}
                </dt>
                <dd className="col-span-2 font-mono tabular-nums text-ink">
                  <strong>
                    {selectedEvent.metric} = {selectedEvent.observedValue}
                  </strong>{' '}
                  <span className="text-slate-500">
                    {t('configuration:notifications.eventDrawer.thresholdLabel', {
                      threshold: selectedEvent.threshold,
                    })}
                  </span>
                </dd>
              </div>
              <div className="px-3 py-2 grid grid-cols-3 gap-2">
                <dt className="text-slate-500">
                  {t('configuration:notifications.eventDrawer.triggeredAt')}
                </dt>
                <dd className="col-span-2 font-mono tabular-nums text-slate-700">
                  {formatUtcTimestamp(selectedEvent.triggeredAt)} UTC
                </dd>
              </div>
              <div className="px-3 py-2 grid grid-cols-3 gap-2">
                <dt className="text-slate-500">
                  {t('configuration:notifications.eventDrawer.alertMessage')}
                </dt>
                <dd className="col-span-2 font-mono text-[11px] text-slate-800 break-words">
                  {selectedEvent.message}
                </dd>
              </div>
            </dl>
          </div>

          {/* Operator Notes */}
          <div className="space-y-1.5">
            <label htmlFor="alert-event-note" className="block text-xs font-semibold text-ink">
              {t('configuration:notifications.eventDrawer.operatorNotes')}
            </label>
            <textarea
              id="alert-event-note"
              rows={3}
              value={eventNoteDraft}
              onChange={(e) => setEventNoteDraft(e.target.value)}
              placeholder={t('configuration:notifications.eventDrawer.operatorNotesPlaceholder')}
              className={ERP_INPUT_CLASS}
            />
            <p className="text-[11px] text-slate-500">
              {t('configuration:notifications.eventDrawer.operatorNotesHint')}
            </p>
          </div>

          {/* Delivery Outcomes */}
          <div className="border border-hairline rounded-md overflow-hidden">
            <div className="px-3 py-2 bg-[#f8f9fb] border-b border-hairline text-xs font-semibold text-ink">
              {t('configuration:notifications.eventDrawer.deliveriesHeading', {
                count: selectedEvent.deliveries.length,
              })}
            </div>
            <div className="divide-y divide-hairline">
              {selectedEvent.deliveries.map((d, idx) => (
                <div key={`${selectedEvent.id}-del-${idx}`} className="px-3 py-2 space-y-0.5 font-mono text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold uppercase text-slate-800">
                      {d.channel} ·
                      <StatusIndicator
                        tone={d.status === 'sent' ? 'ok' : d.status === 'failed' ? 'danger' : 'neutral'}
                        label={d.status}
                        mono
                      />
                    </span>
                    <span className="text-slate-500 tabular-nums">{formatUtcTimestamp(d.sentAt)} UTC</span>
                  </div>
                  <div className="text-slate-600 break-all">
                    {t('configuration:notifications.eventDrawer.targetLabel')} {d.target}
                  </div>
                  {d.messageId && (
                    <div className="text-slate-500 break-all">
                      {t('configuration:notifications.eventDrawer.messageIdLabel')} {d.messageId}
                    </div>
                  )}
                  {d.httpStatus != null && (
                    <div className="text-slate-500">
                      {t('configuration:notifications.eventDrawer.httpStatusLabel')} {d.httpStatus}
                    </div>
                  )}
                  {d.error && (
                    <div className="text-status-danger break-words">
                      {t('configuration:notifications.eventDrawer.errorLabel')} {d.error}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Action History Timeline */}
          {selectedEvent.actionHistory && selectedEvent.actionHistory.length > 0 && (
            <div className="border border-hairline rounded-md overflow-hidden">
              <div className="px-3 py-2 bg-[#f8f9fb] border-b border-hairline text-xs font-semibold text-ink">
                {t('configuration:notifications.eventDrawer.timelineHeading', {
                  count: selectedEvent.actionHistory.length,
                })}
              </div>
              <ul className="divide-y divide-hairline">
                {[...selectedEvent.actionHistory].reverse().map((item, idx) => (
                  <li key={`${item.at}-${idx}`} className="px-3 py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono font-semibold text-slate-800">
                        {item.action === 'acknowledged'
                          ? t('configuration:notifications.eventDrawer.actionAcknowledged')
                          : item.action === 'reopened'
                            ? t('configuration:notifications.eventDrawer.actionReopened')
                            : t('configuration:notifications.eventDrawer.actionNoteUpdated')}{' '}
                        <span className="font-normal text-slate-600">
                          {t('configuration:notifications.eventDrawer.byActor', { actor: item.actor })}
                        </span>
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {formatUtcTimestamp(item.at)} UTC
                      </span>
                    </div>
                    {item.note && <p className="text-xs text-slate-700">{item.note}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </SlideOverDrawer>
  );
}
