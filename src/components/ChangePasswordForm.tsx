import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERP_INPUT_CLASS } from '../theme/tokens';
import { apiFetch } from '../utils/apiAuth';
import { extractErrorMessage } from '../utils/formatters';
import { Button } from './ui';

interface ChangePasswordFormProps {
  /** Minimum length from the server policy (GET /auth/policy). */
  minLength: number;
  /** True right after a sign-in with a password set by someone else: no way around it. */
  mandatory?: boolean;
  onChanged: () => void;
  onCancel?: () => void;
}

/**
 * Replaces the password of the signed-in user (POST /auth/password). The server checks the
 * current password again and ends the other sessions of the account.
 */
export function ChangePasswordForm({ minLength, mandatory = false, onChanged, onCancel }: ChangePasswordFormProps) {
  const { t } = useTranslation('common');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < minLength) {
      setError(t('password.errors.tooShort', { min: minLength }));
      return;
    }
    if (next !== confirm) {
      setError(t('password.errors.mismatch'));
      return;
    }
    setSubmitting(true);
    try {
      const resp = await apiFetch('/api/v1/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (!resp.ok) {
        const payload = (await resp.json().catch(() => ({}))) as { error?: string; code?: string };
        const known = payload.code === 'wrong_password' || payload.code === 'same_password' ? payload.code : null;
        throw new Error(known ? t(`password.errors.${known}`) : payload.error || t('password.errors.failed'));
      }
      onChanged();
    } catch (err) {
      setError(extractErrorMessage(err, t('password.errors.failed')));
    } finally {
      setSubmitting(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    autoComplete: string,
    autoFocus = false
  ) => (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
        {label}
      </label>
      <input
        id={id}
        type="password"
        required
        autoComplete={autoComplete}
        // biome-ignore lint/a11y/noAutofocus: the form opens on purpose to be filled in; focus belongs on its first field.
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${ERP_INPUT_CLASS} font-mono dark:bg-[#0B1622] dark:border-[#243A52] dark:text-slate-100 dark:focus:border-accent`}
      />
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        {mandatory ? t('password.mandatoryIntro') : t('password.intro')} {t('password.rules', { min: minLength })}
      </p>
      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 rounded-md text-xs text-red-900 dark:text-red-200"
        >
          {error}
        </div>
      )}
      {field('pw-current', t('password.current'), current, setCurrent, 'current-password', true)}
      {field('pw-new', t('password.new'), next, setNext, 'new-password')}
      {field('pw-confirm', t('password.confirm'), confirm, setConfirm, 'new-password')}
      <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:items-center">
        {onCancel && (
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={onCancel}
            className="w-full sm:w-auto dark:bg-transparent dark:border-[#243A52] dark:text-slate-200 dark:hover:bg-[#14263B]"
          >
            {mandatory ? t('header.signOut') : t('password.cancel')}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={submitting}
          className={`w-full sm:flex-1 font-semibold dark:bg-accent dark:text-[#0B1622] dark:hover:bg-accent-hover ${
            !onCancel ? 'col-span-2' : ''
          }`}
        >
          {submitting ? t('password.saving') : t('password.submit')}
        </Button>
      </div>
    </form>
  );
}
