import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Mail, Send, Webhook } from 'lucide-react';
import type { AlertChannelType, AlertsStateResponse } from '../../types/pipeline';
import { ERP_INPUT_COMPACT_CLASS } from '../../theme/tokens';
import { ActionBar, Button } from '../ui';

const MAILPIT_DOCKER_CMD = 'docker compose -f docker-compose.mailpit.yml up -d';

export interface NotificationChannelsFormProps {
  state: AlertsStateResponse | null;
  smtpEnabled: boolean;
  setSmtpEnabled: (v: boolean) => void;
  smtpHost: string;
  setSmtpHost: (v: string) => void;
  smtpPort: number;
  setSmtpPort: (v: number) => void;
  smtpSecure: boolean;
  setSmtpSecure: (v: boolean) => void;
  smtpUser: string;
  setSmtpUser: (v: string) => void;
  smtpPass: string;
  setSmtpPass: (v: string) => void;
  smtpFrom: string;
  setSmtpFrom: (v: string) => void;
  smtpRecipientsText: string;
  setSmtpRecipientsText: (v: string) => void;
  mailpitUiUrl: string;
  setMailpitUiUrl: (v: string) => void;
  webhookEnabled: boolean;
  setWebhookEnabled: (v: boolean) => void;
  webhookUrl: string;
  setWebhookUrl: (v: string) => void;
  webhookSecret: string;
  setWebhookSecret: (v: string) => void;
  webhookTimeoutMs: number;
  setWebhookTimeoutMs: (v: number) => void;
  isSavingChannels: boolean;
  testingChannel: AlertChannelType | null;
  onApplyMailpitPreset: (mode: 'local' | 'docker') => void;
  onSaveChannels: (e: FormEvent) => Promise<void>;
  onTestChannel: (channel: AlertChannelType) => Promise<void>;
  onOpenDiagnostics: () => void;
}

export function NotificationChannelsForm({
  state,
  smtpEnabled,
  setSmtpEnabled,
  smtpHost,
  setSmtpHost,
  smtpPort,
  setSmtpPort,
  smtpSecure,
  setSmtpSecure,
  smtpUser,
  setSmtpUser,
  smtpPass,
  setSmtpPass,
  smtpFrom,
  setSmtpFrom,
  smtpRecipientsText,
  setSmtpRecipientsText,
  mailpitUiUrl,
  setMailpitUiUrl,
  webhookEnabled,
  setWebhookEnabled,
  webhookUrl,
  setWebhookUrl,
  webhookSecret,
  setWebhookSecret,
  webhookTimeoutMs,
  setWebhookTimeoutMs,
  isSavingChannels,
  testingChannel,
  onApplyMailpitPreset,
  onSaveChannels,
  onTestChannel,
  onOpenDiagnostics,
}: NotificationChannelsFormProps) {
  const { t } = useTranslation(['configuration', 'common']);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const copyMailpitCmd = () => {
    void navigator.clipboard?.writeText(MAILPIT_DOCKER_CMD);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* Restrained Architectural Mailpit Utility Strip */}
      <div className="bg-[#f8f9fb] border border-hairline rounded-md px-4 sm:px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-semibold text-ink">
            {t('configuration:notifications.mailpitStrip.title')}
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {t('configuration:notifications.mailpitStrip.descPrefix')}{' '}
            <span className="font-mono font-medium text-brand">
              {t('configuration:notifications.mailpitStrip.portLabel')}
            </span>
            {t('configuration:notifications.mailpitStrip.webUiLabel')}{' '}
            <span className="font-mono font-medium text-brand">{mailpitUiUrl}</span>.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
          <code className="h-10 sm:h-9 px-3 inline-flex items-center bg-surface border border-hairline-strong rounded-md text-[11px] font-mono text-ink max-w-full overflow-x-auto whitespace-nowrap">
            {MAILPIT_DOCKER_CMD}
          </code>
          <Button variant="secondary" size="sm" onClick={copyMailpitCmd} className="w-full sm:w-auto">
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCmd
              ? t('configuration:notifications.mailpitStrip.copied')
              : t('configuration:notifications.mailpitStrip.copy')}
          </Button>
        </div>
      </div>

      {/* Channels Configuration Form (SMTP + Webhook) */}
      <form onSubmit={(e) => void onSaveChannels(e)} className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {/* Email / SMTP / Mailpit Card */}
        <section className="bg-surface border border-hairline rounded-md shadow-[0_1px_2px_rgba(11,22,34,0.04)] dark:shadow-none p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-brand" />
              <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">
                {t('configuration:notifications.smtpCard.title')}
              </h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={smtpEnabled}
                onChange={(e) => setSmtpEnabled(e.target.checked)}
                className="rounded border-hairline-strong accent-brand"
              />
              {t('configuration:notifications.smtpCard.enabled')}
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="xs" onClick={() => onApplyMailpitPreset('local')}>
              {t('configuration:notifications.smtpCard.presetLocal')}
            </Button>
            <Button variant="secondary" size="xs" onClick={() => onApplyMailpitPreset('docker')}>
              {t('configuration:notifications.smtpCard.presetDocker')}
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.host')}
              </label>
              <input
                type="text"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder={t('configuration:notifications.smtpCard.hostPlaceholder')}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.port')}
              </label>
              <input
                type="number"
                value={smtpPort}
                onChange={(e) => setSmtpPort(Number(e.target.value))}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.fromAddress')}
              </label>
              <input
                type="email"
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.mailpitUrl')}
              </label>
              <input
                type="text"
                value={mailpitUiUrl}
                onChange={(e) => setMailpitUiUrl(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {t('configuration:notifications.smtpCard.recipients')}
            </label>
            <input
              type="text"
              value={smtpRecipientsText}
              onChange={(e) => setSmtpRecipientsText(e.target.value)}
              placeholder="maintenance@plant.local, shiftlead@plant.local"
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.username')}
              </label>
              <input
                type="text"
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.smtpCard.password')}{' '}
                {state?.smtp.passwordSet
                  ? t('configuration:notifications.smtpCard.configured')
                  : t('configuration:notifications.smtpCard.optional')}
              </label>
              <input
                type="password"
                value={smtpPass}
                onChange={(e) => setSmtpPass(e.target.value)}
                placeholder={state?.smtp.passwordSet ? '••••••••' : ''}
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-hairline">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
                className="rounded border-hairline-strong accent-brand"
              />
              {t('configuration:notifications.smtpCard.implicitTls')}
            </label>
            <ActionBar className="shrink-0">
              <Button variant="secondary" size="sm" onClick={onOpenDiagnostics}>
                {t('configuration:notifications.tabs.smtpDiagnostics')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={testingChannel === 'email'}
                onClick={() => void onTestChannel('email')}
              >
                <Send className="w-3.5 h-3.5" />
                {testingChannel === 'email'
                  ? t('configuration:notifications.smtpCard.sending')
                  : t('configuration:notifications.smtpCard.sendTest')}
              </Button>
            </ActionBar>
          </div>
        </section>

        {/* Webhook Card */}
        <section className="bg-surface border border-hairline rounded-md shadow-[0_1px_2px_rgba(11,22,34,0.04)] dark:shadow-none p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
              <div className="flex items-center gap-2">
                <Webhook className="w-4 h-4 text-brand" />
                <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">
                  {t('configuration:notifications.webhookCard.title')}
                </h2>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={webhookEnabled}
                  onChange={(e) => setWebhookEnabled(e.target.checked)}
                  className="rounded border-hairline-strong accent-brand"
                />
                {t('configuration:notifications.webhookCard.enabled')}
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t('configuration:notifications.webhookCard.endpointUrl')}
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://erp.company.local/api/hooks/telemetry-alerts"
                className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {t('configuration:notifications.webhookCard.ssrfHint')}{' '}
                <code className="font-mono">X-Telemetry-Signature: sha256=...</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {t('configuration:notifications.webhookCard.secret')}{' '}
                  {state?.webhook.signingSecretSet
                    ? t('configuration:notifications.smtpCard.configured')
                    : t('configuration:notifications.smtpCard.optional')}
                </label>
                <input
                  type="password"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  placeholder={state?.webhook.signingSecretSet ? '••••••••' : 'whsec_...'}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {t('configuration:notifications.webhookCard.timeout')}
                </label>
                <input
                  type="number"
                  min={1000}
                  max={15000}
                  value={webhookTimeoutMs}
                  onChange={(e) => setWebhookTimeoutMs(Number(e.target.value))}
                  className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
                />
              </div>
            </div>
          </div>

          <ActionBar className="w-full sm:w-full sm:justify-between pt-3 border-t border-hairline">
            <Button
              variant="secondary"
              size="sm"
              disabled={testingChannel === 'webhook'}
              onClick={() => void onTestChannel('webhook')}
            >
              <Send className="w-3.5 h-3.5" />
              {testingChannel === 'webhook'
                ? t('configuration:notifications.smtpCard.sending')
                : t('configuration:notifications.webhookCard.testWebhook')}
            </Button>

            <Button type="submit" variant="primary" size="sm" disabled={isSavingChannels}>
              {isSavingChannels
                ? t('common:actions.saving')
                : t('configuration:notifications.webhookCard.saveChannels')}
            </Button>
          </ActionBar>
        </section>
      </form>
    </div>
  );
}
