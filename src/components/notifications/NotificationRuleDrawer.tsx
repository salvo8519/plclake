import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AlertChannelType,
  AlertMetric,
  AlertOperator,
  AlertSeverity,
} from '../../types/pipeline';
import { ERP_INPUT_COMPACT_CLASS } from '../../theme/tokens';
import { Button, SlideOverDrawer } from '../ui';

const METRIC_KEYS: AlertMetric[] = [
  'temp_max',
  'temp_mean',
  'primary_metric_mean',
  'primary_metric_p95',
  'fault_count',
  'availability_pct',
  'is_anomalous_window',
  'minutes_without_data',
];

const OPERATOR_OPTIONS: Array<{ value: AlertOperator; label: string }> = [
  { value: 'gt', label: '>' },
  { value: 'gte', label: '>=' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '<=' },
];

export interface CreateAlertRuleInput {
  name: string;
  metric: AlertMetric;
  operator: AlertOperator;
  threshold: number;
  severity: AlertSeverity;
  cooldownSec: number;
  channels: AlertChannelType[];
}

export interface NotificationRuleDrawerProps {
  open: boolean;
  onClose: () => void;
  onCreateRule: (input: CreateAlertRuleInput) => Promise<boolean>;
}

export function NotificationRuleDrawer({
  open,
  onClose,
  onCreateRule,
}: NotificationRuleDrawerProps) {
  const { t } = useTranslation(['configuration', 'common']);
  const [ruleName, setRuleName] = useState('');
  const [ruleMetric, setRuleMetric] = useState<AlertMetric>('temp_max');
  const [ruleOperator, setRuleOperator] = useState<AlertOperator>('gt');
  const [ruleThreshold, setRuleThreshold] = useState(85);
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('critical');
  const [ruleCooldownSec, setRuleCooldownSec] = useState(180);
  const [ruleUseEmail, setRuleUseEmail] = useState(true);
  const [ruleUseWebhook, setRuleUseWebhook] = useState(true);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const channels: AlertChannelType[] = [];
    if (ruleUseEmail) channels.push('email');
    if (ruleUseWebhook) channels.push('webhook');

    const ok = await onCreateRule({
      name: ruleName.trim() || `${ruleMetric} ${ruleOperator} ${ruleThreshold}`,
      metric: ruleMetric,
      operator: ruleOperator,
      threshold: Number(ruleThreshold),
      severity: ruleSeverity,
      cooldownSec: Number(ruleCooldownSec),
      channels,
    });
    if (ok) {
      setRuleName('');
      onClose();
    }
  };

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title={t('configuration:notifications.ruleDrawer.title')}
      subtitle={t('configuration:notifications.ruleDrawer.subtitle')}
      size="md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" form="erp-alert-rule-form" variant="primary" size="sm">
            {t('configuration:notifications.ruleDrawer.createBtn')}
          </Button>
        </>
      }
    >
      <form id="erp-alert-rule-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4 text-xs">
        <div>
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            {t('configuration:notifications.ruleDrawer.name')}
          </label>
          <input
            type="text"
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            placeholder={t('configuration:notifications.ruleDrawer.namePlaceholder')}
            className={ERP_INPUT_COMPACT_CLASS}
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            {t('configuration:notifications.ruleDrawer.metric')}
          </label>
          <select
            value={ruleMetric}
            onChange={(e) => setRuleMetric(e.target.value as AlertMetric)}
            className={ERP_INPUT_COMPACT_CLASS}
          >
            {METRIC_KEYS.map((metricKey) => (
              <option key={metricKey} value={metricKey}>
                {t(`configuration:notifications.metrics.${metricKey}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('configuration:notifications.ruleDrawer.operator')}
            </label>
            <select
              value={ruleOperator}
              onChange={(e) => setRuleOperator(e.target.value as AlertOperator)}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            >
              {OPERATOR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('configuration:notifications.ruleDrawer.threshold')}
            </label>
            <input
              type="number"
              step="any"
              value={ruleThreshold}
              onChange={(e) => setRuleThreshold(Number(e.target.value))}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('configuration:notifications.ruleDrawer.severity')}
            </label>
            <select
              value={ruleSeverity}
              onChange={(e) => setRuleSeverity(e.target.value as AlertSeverity)}
              className={ERP_INPUT_COMPACT_CLASS}
            >
              <option value="critical">{t('configuration:notifications.ruleDrawer.severityCritical')}</option>
              <option value="warning">{t('configuration:notifications.ruleDrawer.severityWarning')}</option>
              <option value="info">{t('configuration:notifications.ruleDrawer.severityInfo')}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {t('configuration:notifications.ruleDrawer.cooldown')}
            </label>
            <input
              type="number"
              min={10}
              max={3600}
              value={ruleCooldownSec}
              onChange={(e) => setRuleCooldownSec(Number(e.target.value))}
              className={`${ERP_INPUT_COMPACT_CLASS} font-mono`}
            />
          </div>
        </div>

        <div className="pt-2 border-t border-hairline space-y-2">
          <div className="text-[11px] font-medium text-slate-700">
            {t('configuration:notifications.ruleDrawer.dispatchChannels')}
          </div>
          <div className="flex items-center gap-5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ruleUseEmail}
                onChange={(e) => setRuleUseEmail(e.target.checked)}
                className="rounded border-hairline-strong accent-brand"
              />
              {t('configuration:notifications.ruleDrawer.channelEmail')}
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ruleUseWebhook}
                onChange={(e) => setRuleUseWebhook(e.target.checked)}
                className="rounded border-hairline-strong accent-brand"
              />
              {t('configuration:notifications.ruleDrawer.channelWebhook')}
            </label>
          </div>
        </div>
      </form>
    </SlideOverDrawer>
  );
}
