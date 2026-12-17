import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Eye,
  MessageSquare,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  AlertChannelType,
  AlertDeliveryOutcome,
  AlertEvent,
  AlertRule,
  AlertsStateResponse,
  SmtpChannelConfig,
} from '../types/pipeline';
import { apiFetch } from '../utils/apiAuth';
import { formatPlantTimestamp } from '../utils/formatters';
import { setCachedQuery, useCachedQuery } from '../utils/queryCache';
import {
  ERP_SEGMENTED_GROUP_CLASS,
  ERP_TABLE_HEAD_ROW_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../theme/tokens';
import {
  ActionBar,
  Button,
  DataTable,
  DEFAULT_TABLE_PAGE_SIZE,
  HIGH_VOLUME_PAGE_SIZE,
  paginateItems,
  RowActionMenu,
  SectionCard,
  SectionHeader,
  SectionTabs,
  StatusBanner,
  StatusIndicator,
} from './ui';
import { SmtpDiagnosticsPanel } from './SmtpDiagnosticsPanel';
import { NotificationChannelsForm } from './notifications/NotificationChannelsForm';
import {
  NotificationRuleDrawer,
  type CreateAlertRuleInput,
} from './notifications/NotificationRuleDrawer';
import { NotificationEventDrawer } from './notifications/NotificationEventDrawer';

const ALERTS_QUERY_KEY = '/api/v1/alerts';

export function NotificationsSection() {
  const { t } = useTranslation(['configuration', 'common']);
  const [activeSubSection, setActiveSubSection] = useState<
    'channels' | 'rules' | 'history' | 'smtp-diagnostics'
  >('channels');
  const [isSavingChannels, setIsSavingChannels] = useState(false);
  const [testingChannel, setTestingChannel] = useState<AlertChannelType | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // SMTP / Mailpit form state
  const [smtpEnabled, setSmtpEnabled] = useState(false);
  const [smtpHost, setSmtpHost] = useState('127.0.0.1');
  const [smtpPort, setSmtpPort] = useState(1025);
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('alerts@telemetry.plant.local');
  const [smtpRecipientsText, setSmtpRecipientsText] = useState('maintenance@plant.local');
  const [mailpitUiUrl, setMailpitUiUrl] = useState('http://localhost:8025');

  // Webhook form state
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookTimeoutMs, setWebhookTimeoutMs] = useState(4000);

  // Drawers & table pagination state
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const [rulesPage, setRulesPage] = useState(1);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'pending' | 'ack'>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(HIGH_VOLUME_PAGE_SIZE);

  // Alert Event Detail Drawer state
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventNoteDraft, setEventNoteDraft] = useState('');
  const [isUpdatingEvent, setIsUpdatingEvent] = useState(false);

  const {
    data: state,
    error: alertsError,
    isLoading,
    refresh: refreshAlerts,
  } = useCachedQuery<AlertsStateResponse>(ALERTS_QUERY_KEY);

  const hydratedTimestampRef = useRef<string | null>(null);

  const syncFormFields = useCallback((data: AlertsStateResponse) => {
    setSmtpEnabled(data.smtp.enabled);
    setSmtpHost(data.smtp.host);
    setSmtpPort(data.smtp.port);
    setSmtpSecure(data.smtp.secure);
    setSmtpUser(data.smtp.username);
    setSmtpFrom(data.smtp.fromAddress);
    setSmtpRecipientsText(data.smtp.recipients.join(', '));
    setMailpitUiUrl(data.smtp.mailpitUiUrl);

    setWebhookEnabled(data.webhook.enabled);
    setWebhookUrl(data.webhook.url);
    setWebhookTimeoutMs(data.webhook.timeoutMs);
  }, []);

  useEffect(() => {
    if (!state) return;
    if (hydratedTimestampRef.current !== state.updatedAt) {
      hydratedTimestampRef.current = state.updatedAt;
      syncFormFields(state);
    }
  }, [state, syncFormFields]);

  useEffect(() => {
    if (alertsError) {
      setBanner({ kind: 'err', text: t('common:errors.loadFailed', { error: alertsError }) });
    }
  }, [alertsError, t]);

  const commitAlertsState = useCallback(
    (updated: AlertsStateResponse) => {
      hydratedTimestampRef.current = updated.updatedAt;
      setCachedQuery(ALERTS_QUERY_KEY, updated);
      syncFormFields(updated);
    },
    [syncFormFields]
  );

  const applyMailpitPreset = (mode: 'local' | 'docker') => {
    setSmtpEnabled(true);
    setSmtpHost(mode === 'local' ? '127.0.0.1' : 'mailpit');
    setSmtpPort(1025);
    setSmtpSecure(false);
    setSmtpUser('');
    setSmtpPass('');
    setSmtpFrom('alerts@telemetry.plant.local');
    setMailpitUiUrl('http://localhost:8025');
    setBanner({
      kind: 'ok',
      text:
        mode === 'local'
          ? t('configuration:notifications.messages.presetLocalApplied')
          : t('configuration:notifications.messages.presetDockerApplied'),
    });
  };

  const buildChannelsPayload = useCallback(() => {
    const recipients = smtpRecipientsText
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
    return {
      smtp: {
        enabled: smtpEnabled,
        host: smtpHost,
        port: Number(smtpPort),
        secure: smtpSecure,
        username: smtpUser,
        ...(smtpPass ? { password: smtpPass } : {}),
        fromAddress: smtpFrom,
        recipients,
        mailpitUiUrl,
      },
      webhook: {
        enabled: webhookEnabled,
        url: webhookUrl,
        ...(webhookSecret ? { signingSecret: webhookSecret } : {}),
        timeoutMs: Number(webhookTimeoutMs),
      },
    };
  }, [
    mailpitUiUrl,
    smtpEnabled,
    smtpFrom,
    smtpHost,
    smtpPass,
    smtpPort,
    smtpRecipientsText,
    smtpSecure,
    smtpUser,
    webhookEnabled,
    webhookSecret,
    webhookTimeoutMs,
    webhookUrl,
  ]);

  const handleSaveChannels = async (e: FormEvent) => {
    e.preventDefault();
    setIsSavingChannels(true);
    setBanner(null);
    try {
      const resp = await apiFetch('/api/v1/alerts/channels', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildChannelsPayload()),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          err.error ||
            t('configuration:notifications.messages.channelsSaveStatusErr', { status: resp.status })
        );
      }
      const updated = (await resp.json()) as AlertsStateResponse;
      setSmtpPass('');
      setWebhookSecret('');
      commitAlertsState(updated);
      setBanner({ kind: 'ok', text: t('configuration:notifications.messages.channelsSaved') });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : t('configuration:notifications.messages.channelsSaveErr'),
      });
    } finally {
      setIsSavingChannels(false);
    }
  };

  const syncCurrentChannelsToServer = useCallback(async (): Promise<boolean> => {
    const resp = await apiFetch('/api/v1/alerts/channels', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildChannelsPayload()),
    });
    if (resp.ok) {
      const updated = (await resp.json()) as AlertsStateResponse;
      setSmtpPass('');
      setWebhookSecret('');
      commitAlertsState(updated);
      return true;
    }
    return false;
  }, [buildChannelsPayload, commitAlertsState]);

  const handleTestChannel = async (channel: AlertChannelType) => {
    setTestingChannel(channel);
    setBanner(null);
    try {
      await syncCurrentChannelsToServer();

      const resp = await apiFetch('/api/v1/alerts/test-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        outcome?: AlertDeliveryOutcome;
        error?: string;
      };
      const outcome = payload.outcome;
      if (resp.ok && outcome?.status === 'sent') {
        setBanner({
          kind: 'ok',
          text:
            channel === 'email'
              ? t('configuration:notifications.messages.testEmailOk', {
                  target: outcome.target,
                  messageId: outcome.messageId ?? 'ok',
                  url: mailpitUiUrl,
                })
              : t('configuration:notifications.messages.testWebhookOk', {
                  target: outcome.target,
                  status: outcome.httpStatus ?? 200,
                }),
        });
      } else {
        setBanner({
          kind: 'err',
          text: t('configuration:notifications.messages.testChannelErr', {
            channel: channel.toUpperCase(),
            error: outcome?.error || payload.error || `HTTP ${resp.status}`,
          }),
        });
      }
    } catch (err) {
      setBanner({
        kind: 'err',
        text:
          err instanceof Error ? err.message : t('configuration:notifications.messages.testDeliveryErr'),
      });
    } finally {
      setTestingChannel(null);
    }
  };

  const handleCreateRule = async (input: CreateAlertRuleInput): Promise<boolean> => {
    setBanner(null);
    if (input.channels.length === 0) {
      setBanner({ kind: 'err', text: t('configuration:notifications.messages.selectChannelErr') });
      return false;
    }

    const resp = await apiFetch('/api/v1/alerts/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, enabled: true }),
    });
    if (!resp.ok) {
      setBanner({ kind: 'err', text: t('configuration:notifications.messages.createRuleErr') });
      return false;
    }
    const payload = (await resp.json()) as { state: AlertsStateResponse };
    commitAlertsState(payload.state);
    setBanner({ kind: 'ok', text: t('configuration:notifications.messages.createRuleOk') });
    return true;
  };

  const handleToggleRule = async (rule: AlertRule) => {
    const resp = await apiFetch('/api/v1/alerts/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: rule.id, enabled: !rule.enabled }),
    });
    if (resp.ok) {
      const payload = (await resp.json()) as { state: AlertsStateResponse };
      commitAlertsState(payload.state);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    const resp = await apiFetch(`/api/v1/alerts/rules/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
    });
    if (resp.ok) {
      const payload = (await resp.json()) as { state: AlertsStateResponse };
      commitAlertsState(payload.state);
    }
  };

  const openEventDetails = (ev: AlertEvent) => {
    setSelectedEventId(ev.id);
    setEventNoteDraft(ev.acknowledgementNote ?? '');
  };

  const handleAcknowledge = async (eventId: string, note?: string) => {
    setIsUpdatingEvent(true);
    try {
      const resp = await apiFetch(`/api/v1/alerts/events/${encodeURIComponent(eventId)}/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(note !== undefined ? { note } : {}),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as { event: AlertEvent; state: AlertsStateResponse };
        commitAlertsState(payload.state);
        if (selectedEventId === eventId) {
          setEventNoteDraft(payload.event.acknowledgementNote ?? '');
        }
        setBanner({
          kind: 'ok',
          text: t('configuration:notifications.messages.ackOk', {
            machineId: payload.event.machineId,
            ruleName: payload.event.ruleName,
            actor: payload.event.acknowledgedBy ?? 'operator',
          }),
        });
      }
    } finally {
      setIsUpdatingEvent(false);
    }
  };

  const handleReopenEvent = async (eventId: string, reason?: string) => {
    setIsUpdatingEvent(true);
    try {
      const resp = await apiFetch(`/api/v1/alerts/events/${encodeURIComponent(eventId)}/unack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reason !== undefined ? { reason } : {}),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as { event: AlertEvent; state: AlertsStateResponse };
        commitAlertsState(payload.state);
        setBanner({
          kind: 'ok',
          text: t('configuration:notifications.messages.reopenOk', {
            machineId: payload.event.machineId,
            ruleName: payload.event.ruleName,
          }),
        });
      }
    } finally {
      setIsUpdatingEvent(false);
    }
  };

  const handleSaveEventNote = async (eventId: string, note: string) => {
    setIsUpdatingEvent(true);
    try {
      const resp = await apiFetch(`/api/v1/alerts/events/${encodeURIComponent(eventId)}/note`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as { event: AlertEvent; state: AlertsStateResponse };
        commitAlertsState(payload.state);
        setEventNoteDraft(payload.event.acknowledgementNote ?? '');
        setBanner({
          kind: 'ok',
          text: t('configuration:notifications.messages.noteSavedOk', { id: payload.event.id }),
        });
      }
    } finally {
      setIsUpdatingEvent(false);
    }
  };

  const liveSmtpConfig: SmtpChannelConfig = {
    enabled: smtpEnabled,
    host: smtpHost,
    port: Number(smtpPort) || 1025,
    secure: smtpSecure,
    username: smtpUser,
    passwordSet: Boolean(smtpPass || state?.smtp.passwordSet),
    fromAddress: smtpFrom,
    recipients: smtpRecipientsText
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean),
    mailpitUiUrl,
  };

  const allRules = state?.rules ?? [];
  const allEvents = state?.recentEvents ?? [];
  const pendingEventsCount = allEvents.filter((ev) => !ev.acknowledgedAt).length;
  const selectedEvent = selectedEventId
    ? allEvents.find((ev) => ev.id === selectedEventId) ?? null
    : null;

  const { pageItems: pagedRules, safePage: safeRulesPage } = paginateItems(
    allRules,
    rulesPage,
    DEFAULT_TABLE_PAGE_SIZE
  );

  const filteredEvents =
    historyFilter === 'pending'
      ? allEvents.filter((ev) => !ev.acknowledgedAt)
      : historyFilter === 'ack'
        ? allEvents.filter((ev) => Boolean(ev.acknowledgedAt))
        : allEvents;
  const { pageItems: pagedEvents, safePage: safeHistoryPage } = paginateItems(
    filteredEvents,
    historyPage,
    historyPageSize
  );

  return (
    <div className="space-y-4">
      {/* Unified Page Header */}
      <SectionCard>
        <SectionHeader
          as="h1"
          title={t('configuration:notifications.title')}
          subtitle={t('configuration:notifications.subtitle')}
          className="border-b-0"
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={() => void refreshAlerts()}>
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                {t('common:actions.refresh')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setActiveSubSection('rules');
                  setRuleDrawerOpen(true);
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                {t('configuration:notifications.rulesSection.newRule')}
              </Button>
            </>
          }
        />
      </SectionCard>

      {/* Clean 4-Tab Sub-Navigation */}
      <SectionTabs
        ariaLabel={t('configuration:notifications.subSectionsAria')}
        activeTab={activeSubSection}
        onChange={setActiveSubSection}
        tabs={[
          { id: 'channels', label: t('configuration:notifications.tabs.channels') },
          { id: 'rules', label: t('configuration:notifications.tabs.rules'), badge: allRules.length },
          {
            id: 'history',
            label: t('configuration:notifications.tabs.history'),
            badge: allEvents.length,
            badgeTone: pendingEventsCount > 0 ? 'warn' : 'neutral',
          },
          { id: 'smtp-diagnostics', label: t('configuration:notifications.tabs.smtpDiagnostics') },
        ]}
      />

      {banner && (
        <StatusBanner
          kind={banner.kind}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {activeSubSection === 'smtp-diagnostics' && (
        <SmtpDiagnosticsPanel
          smtpConfig={liveSmtpConfig}
          onSyncSmtpBeforeAction={syncCurrentChannelsToServer}
          onNavigateToConfig={() => setActiveSubSection('channels')}
        />
      )}

      {activeSubSection === 'channels' && (
        <NotificationChannelsForm
          state={state ?? null}
          smtpEnabled={smtpEnabled}
          setSmtpEnabled={setSmtpEnabled}
          smtpHost={smtpHost}
          setSmtpHost={setSmtpHost}
          smtpPort={smtpPort}
          setSmtpPort={setSmtpPort}
          smtpSecure={smtpSecure}
          setSmtpSecure={setSmtpSecure}
          smtpUser={smtpUser}
          setSmtpUser={setSmtpUser}
          smtpPass={smtpPass}
          setSmtpPass={setSmtpPass}
          smtpFrom={smtpFrom}
          setSmtpFrom={setSmtpFrom}
          smtpRecipientsText={smtpRecipientsText}
          setSmtpRecipientsText={setSmtpRecipientsText}
          mailpitUiUrl={mailpitUiUrl}
          setMailpitUiUrl={setMailpitUiUrl}
          webhookEnabled={webhookEnabled}
          setWebhookEnabled={setWebhookEnabled}
          webhookUrl={webhookUrl}
          setWebhookUrl={setWebhookUrl}
          webhookSecret={webhookSecret}
          setWebhookSecret={setWebhookSecret}
          webhookTimeoutMs={webhookTimeoutMs}
          setWebhookTimeoutMs={setWebhookTimeoutMs}
          isSavingChannels={isSavingChannels}
          testingChannel={testingChannel}
          onApplyMailpitPreset={applyMailpitPreset}
          onSaveChannels={handleSaveChannels}
          onTestChannel={handleTestChannel}
          onOpenDiagnostics={() => setActiveSubSection('smtp-diagnostics')}
        />
      )}

      {/* Tab 2: Alert Rules Section */}
      {activeSubSection === 'rules' && (
        <SectionCard>
          <div className="px-4 sm:px-5 py-4 border-b border-hairline bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-[13.5px] font-semibold text-ink tracking-tight">
              {t('configuration:notifications.rulesSection.heading', { count: allRules.length })}
            </h2>
            <ActionBar className="shrink-0">
              <Button variant="primary" size="sm" onClick={() => setRuleDrawerOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                {t('configuration:notifications.rulesSection.newRule')}
              </Button>
            </ActionBar>
          </div>

          <DataTable
            minWidthClass="min-w-[760px]"
            colCount={6}
            isLoading={isLoading && !state}
            head={
              <tr className={ERP_TABLE_HEAD_ROW_CLASS}>
                <th className="py-2.5 px-4">{t('configuration:notifications.rulesSection.colName')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.rulesSection.colCondition')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.rulesSection.colSeverity')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.rulesSection.colChannels')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.rulesSection.colCooldown')}</th>
                <th className="py-2.5 px-4 text-right w-16">
                  {t('configuration:notifications.rulesSection.colActions')}
                </th>
              </tr>
            }
            pagination={{
              currentPage: safeRulesPage,
              totalItems: allRules.length,
              pageSize: DEFAULT_TABLE_PAGE_SIZE,
              maxVisiblePages: 3,
              onPageChange: setRulesPage,
              itemLabel: t('configuration:notifications.pagination.rules'),
              hideWhenSinglePage: true,
            }}
          >
            {pagedRules.map((rule) => (
              <tr
                key={rule.id}
                className={
                  rule.enabled ? ERP_TABLE_ROW_TONE_CLASS.default : ERP_TABLE_ROW_TONE_CLASS.disabled
                }
              >
                <td className="py-2.5 px-4 font-medium text-slate-900">{rule.name}</td>
                <td className="py-2.5 px-3 font-mono text-slate-700">
                  {rule.metric} {rule.operator} {rule.threshold}
                </td>
                <td className="py-2.5 px-3">
                  <StatusIndicator
                    tone={
                      rule.severity === 'critical'
                        ? 'danger'
                        : rule.severity === 'warning'
                          ? 'warn'
                          : 'neutral'
                    }
                    label={rule.severity.toUpperCase()}
                    mono
                  />
                </td>
                <td className="py-2.5 px-3 font-mono text-slate-700">{rule.channels.join(', ')}</td>
                <td className="py-2.5 px-3 font-mono text-slate-600 tabular-nums">{rule.cooldownSec}s</td>
                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                  <RowActionMenu
                    ariaLabel={t('configuration:notifications.rulesSection.actionsAria', { name: rule.name })}
                    items={[
                      {
                        id: 'toggle',
                        label: rule.enabled
                          ? t('configuration:notifications.rulesSection.disableRule')
                          : t('configuration:notifications.rulesSection.enableRule'),
                        icon: <Power className="w-3.5 h-3.5" />,
                        onClick: () => void handleToggleRule(rule),
                      },
                      {
                        id: 'delete',
                        label: t('configuration:notifications.rulesSection.deleteRule'),
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        tone: 'danger',
                        dividerBefore: true,
                        onClick: () => void handleDeleteRule(rule.id),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </DataTable>
        </SectionCard>
      )}

      {/* Tab 3: Recent Triggered Alerts & Delivery Outcomes */}
      {activeSubSection === 'history' && (
        <SectionCard>
          <div className="px-4 sm:px-5 py-4 border-b border-hairline bg-surface flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[13.5px] font-semibold text-ink tracking-tight">
                {t('configuration:notifications.historySection.heading', { count: allEvents.length })}
              </h2>
              <div
                role="group"
                aria-label={t('configuration:notifications.historySection.filterAria')}
                className={`${ERP_SEGMENTED_GROUP_CLASS} max-w-full overflow-x-auto`}
              >
                {(
                  [
                    { id: 'all', label: t('configuration:notifications.historySection.filterAll') },
                    { id: 'pending', label: t('configuration:notifications.historySection.filterPending') },
                    { id: 'ack', label: t('configuration:notifications.historySection.filterAck') },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setHistoryFilter(opt.id);
                      setHistoryPage(1);
                    }}
                    className={`px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      historyFilter === opt.id
                        ? 'bg-brand text-white'
                        : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {t('configuration:notifications.historySection.updatedAt', {
                time: formatPlantTimestamp(state?.updatedAt),
              })}
            </span>
          </div>

          <DataTable
            minWidthClass="min-w-[880px]"
            maxHeightClass="max-h-[580px] overflow-y-auto"
            stickyHeader
            colCount={6}
            isLoading={isLoading && !state}
            isEmpty={filteredEvents.length === 0}
            emptyMessage={
              allEvents.length === 0
                ? t('configuration:notifications.historySection.emptyAll')
                : t('configuration:notifications.historySection.emptyFiltered')
            }
            head={
              <tr>
                <th className="py-2.5 px-4">{t('configuration:notifications.historySection.colTimestamp')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.historySection.colAsset')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.historySection.colRuleValue')}</th>
                <th className="py-2.5 px-3">{t('configuration:notifications.historySection.colDelivery')}</th>
                <th className="py-2.5 px-3 text-right">
                  {t('configuration:notifications.historySection.colStatus')}
                </th>
                <th className="py-2.5 px-4 text-right w-14">
                  {t('configuration:notifications.historySection.colActions')}
                </th>
              </tr>
            }
            pagination={
              filteredEvents.length > 0
                ? {
                    currentPage: safeHistoryPage,
                    totalItems: filteredEvents.length,
                    pageSize: historyPageSize,
                    maxVisiblePages: 3,
                    onPageChange: setHistoryPage,
                    onPageSizeChange: setHistoryPageSize,
                    itemLabel: t('configuration:notifications.pagination.alerts'),
                  }
                : undefined
            }
          >
            {pagedEvents.map((ev) => {
              const rowToneClass = !ev.acknowledgedAt
                ? ev.severity === 'critical'
                  ? ERP_TABLE_ROW_TONE_CLASS.danger
                  : ERP_TABLE_ROW_TONE_CLASS.warn
                : ERP_TABLE_ROW_TONE_CLASS.default;
              return (
                <tr
                  key={ev.id}
                  onClick={() => openEventDetails(ev)}
                  className={`${rowToneClass} cursor-pointer`}
                >
                  <td className="py-2 px-4 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                    {formatPlantTimestamp(ev.triggeredAt)}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-900 whitespace-nowrap">
                    {ev.machineId} <span className="text-slate-500">({ev.lineId})</span>
                  </td>
                  <td className="py-2 px-3 text-slate-800">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{ev.ruleName}</span>
                      <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                        {ev.metric}={ev.observedValue}
                      </span>
                      {ev.acknowledgementNote && (
                        <span
                          title={ev.acknowledgementNote}
                          className="inline-flex items-center gap-0.5 text-[10px] font-mono erp-table-cue"
                        >
                          <MessageSquare className="w-3 h-3" />
                          {t('configuration:notifications.historySection.noteTag')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] space-y-0.5">
                    {ev.deliveries.map((d, i) => (
                      <div key={`${ev.id}-${i}`} className="flex flex-wrap items-center gap-1.5 text-slate-700">
                        <span className="uppercase font-semibold">{d.channel}:</span>
                        <StatusIndicator
                          tone={d.status === 'sent' ? 'ok' : d.status === 'failed' ? 'danger' : 'neutral'}
                          label={d.status}
                          mono
                        />
                        {d.error ? <span className="text-slate-500">({d.error})</span> : null}
                      </div>
                    ))}
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {ev.acknowledgedAt ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEventDetails(ev);
                        }}
                        title={t('configuration:notifications.historySection.ackTooltip', {
                          time: formatPlantTimestamp(ev.acknowledgedAt),
                        })}
                        className="inline-flex flex-col items-end text-right group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand rounded"
                      >
                        <StatusIndicator
                          tone="ok"
                          label={t('configuration:notifications.historySection.ackBadge', {
                            actor: ev.acknowledgedBy,
                          })}
                          className="group-hover:underline"
                        />
                        <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                          {formatPlantTimestamp(ev.acknowledgedAt)}
                        </span>
                      </button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleAcknowledge(ev.id);
                        }}
                      >
                        {t('configuration:notifications.historySection.ackButton')}
                      </Button>
                    )}
                  </td>
                  <td className="py-2 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <RowActionMenu
                      ariaLabel={t('configuration:notifications.historySection.actionsAria', { id: ev.id })}
                      items={[
                        {
                          id: 'details',
                          label: t('configuration:notifications.historySection.viewDetails'),
                          icon: <Eye className="w-3.5 h-3.5" />,
                          onClick: () => openEventDetails(ev),
                        },
                        ev.acknowledgedAt
                          ? {
                              id: 'reopen',
                              label: t('configuration:notifications.historySection.reopenPending'),
                              icon: <RotateCcw className="w-3.5 h-3.5" />,
                              tone: 'danger',
                              dividerBefore: true,
                              onClick: () => void handleReopenEvent(ev.id),
                            }
                          : {
                              id: 'ack',
                              label: t('configuration:notifications.historySection.ackAlert'),
                              icon: <CheckCircle2 className="w-3.5 h-3.5" />,
                              tone: 'primary',
                              dividerBefore: true,
                              onClick: () => void handleAcknowledge(ev.id),
                            },
                      ]}
                    />
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </SectionCard>
      )}

      {/* Right-Side Drawer: New Alert Rule */}
      <NotificationRuleDrawer
        open={ruleDrawerOpen}
        onClose={() => setRuleDrawerOpen(false)}
        onCreateRule={handleCreateRule}
      />

      {/* Right-Side Drawer: Alert Event Details, Notes & Reopen */}
      <NotificationEventDrawer
        selectedEvent={selectedEvent}
        eventNoteDraft={eventNoteDraft}
        setEventNoteDraft={setEventNoteDraft}
        isUpdatingEvent={isUpdatingEvent}
        onClose={() => setSelectedEventId(null)}
        onAcknowledge={handleAcknowledge}
        onReopenEvent={handleReopenEvent}
        onSaveEventNote={handleSaveEventNote}
      />
    </div>
  );
}
