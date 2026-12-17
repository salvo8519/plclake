import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  FlaskConical,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  ShieldOff,
  Terminal,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SupportedLanguage } from '../i18n/types';
import type {
  ApiTokenIssueResponse,
  ApiTokenListResponse,
  ApiTokenPublic,
  ApiTokenScope,
  SessionUserInfo,
  UserAccountPublic,
} from '../types/pipeline';
import {
  ERP_INPUT_CLASS,
  ERP_INPUT_COMPACT_CLASS,
  ERP_SCOPE_BADGE_CLASS,
  ERP_SEGMENTED_GROUP_CLASS,
  ERP_TABLE_HEAD_ROW_CLASS,
  ERP_TABLE_ROW_TONE_CLASS,
} from '../theme/tokens';
import { apiFetch } from '../utils/apiAuth';
import { extractErrorMessage, formatPlantTimestamp } from '../utils/formatters';
import { invalidateQueryCache, useCachedQuery } from '../utils/queryCache';
import {
  Button,
  buttonStyles,
  DataTable,
  DEFAULT_TABLE_PAGE_SIZE,
  ErpCheckbox,
  paginateItems,
  RowActionMenu,
  SectionCard,
  SectionHeader,
  SlideOverDrawer,
  StatusBanner,
  StatusIndicator,
} from './ui';

interface ApiTokensSectionProps {
  currentUser: SessionUserInfo | null;
  activeLang: SupportedLanguage;
  onInspectAuditTrail: (actionFilter: string) => void;
}

const ALL_SCOPES: ApiTokenScope[] = ['read', 'edge', 'admin'];

type StatusFilter = 'all' | 'active' | 'inactive';

export function ApiTokensSection({
  currentUser,
  activeLang,
  onInspectAuditTrail,
}: ApiTokensSectionProps) {
  const { t } = useTranslation(['administration', 'common']);

  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Newly issued plaintext key (shown once in secure reveal banner)
  const [revealedSecret, setRevealedSecret] = useState<{
    token: string;
    record: ApiTokenPublic;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Filter & pagination state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [currentPage, setCurrentPage] = useState(1);

  // Issue drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formOwnerId, setFormOwnerId] = useState('');
  const [formScopes, setFormScopes] = useState<ApiTokenScope[]>(['read']);
  const [formTtlHours, setFormTtlHours] = useState<string>('2160'); // 90d default
  const [isIssuing, setIsIssuing] = useState(false);
  const [isMintingSandbox, setIsMintingSandbox] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const isAdminSession = !currentUser || currentUser.role === 'admin';

  const {
    data: tokensPayload,
    error: tokensError,
    isLoading: isLoadingTokens,
    refresh: refreshTokens,
  } = useCachedQuery<ApiTokenListResponse>('/api/v1/tokens');

  const { data: usersPayload, refresh: refreshUsers } = useCachedQuery<{
    users: UserAccountPublic[];
  }>('/api/v1/users');

  const tokens = useMemo(() => tokensPayload?.tokens ?? [], [tokensPayload]);
  const summary: ApiTokenListResponse['summary'] = tokensPayload?.summary ?? {
    total: 0,
    active: 0,
    expiringSoon: 0,
    revokedOrExpired: 0,
    totalUsageCount: 0,
  };
  const users = useMemo(
    () => (usersPayload?.users ?? []).filter((u) => u.active),
    [usersPayload]
  );
  const isLoading = isLoadingTokens;

  useEffect(() => {
    if (tokensError) {
      setBanner({ kind: 'err', text: t('common:errors.loadFailed', { error: tokensError }) });
    }
  }, [tokensError, t]);

  const loadAll = async () => {
    invalidateQueryCache('/api/v1/tokens');
    await Promise.all([refreshTokens(), refreshUsers()]);
  };

  const filteredTokens = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tokens.filter((item) => {
      if (statusFilter === 'active' && item.status !== 'active') return false;
      if (statusFilter === 'inactive' && item.status === 'active') return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.tokenPrefix.toLowerCase().includes(q) ||
        item.ownerEmail.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.scopes.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [tokens, searchQuery, statusFilter]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the filters are the trigger; pagination resets whenever they change.
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const { pageItems: pagedTokens, safePage } = paginateItems(
    filteredTokens,
    currentPage,
    DEFAULT_TABLE_PAGE_SIZE
  );

  const openIssueDrawer = () => {
    setFormName('');
    setFormDescription('');
    const defaultOwner =
      users.find((u) => currentUser && u.id === currentUser.id)?.id ??
      users.find((u) => u.role === 'admin')?.id ??
      users[0]?.id ??
      '';
    setFormOwnerId(defaultOwner);
    setFormScopes(['read']);
    setFormTtlHours('2160');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const toggleFormScope = (scope: ApiTokenScope) => {
    setFormScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleIssueKey = async (e: FormEvent) => {
    e.preventDefault();
    setDrawerError(null);
    const trimmedName = formName.trim();
    if (trimmedName.length < 2) {
      setDrawerError(t('administration:tokens.messages.errNameRequired'));
      return;
    }
    if (formScopes.length === 0) {
      setDrawerError(t('administration:tokens.messages.errScopeRequired'));
      return;
    }

    setIsIssuing(true);
    setBanner(null);
    try {
      const ttlHours = formTtlHours === 'never' ? null : Number(formTtlHours);
      const resp = await apiFetch('/api/v1/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: formDescription.trim(),
          scopes: formScopes,
          ownerUserId: formOwnerId || undefined,
          ttlHours,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as Partial<ApiTokenIssueResponse> & {
        error?: string;
      };
      if (!resp.ok || !payload.token || !payload.record) {
        throw new Error(
          payload.error || t('administration:tokens.messages.errIssue', { status: resp.status })
        );
      }

      setRevealedSecret({ token: payload.token, record: payload.record });
      setCopiedKey(false);
      setCopiedCurl(false);
      setDrawerOpen(false);
      setBanner({
        kind: 'ok',
        text: t('administration:tokens.messages.issuedOk', { name: payload.record.name }),
      });
      await loadAll();
    } catch (err) {
      setDrawerError(extractErrorMessage(err, t('administration:tokens.messages.errIssue', { status: 400 })));
    } finally {
      setIsIssuing(false);
    }
  };

  const handleMintSandbox = async () => {
    setIsMintingSandbox(true);
    setBanner(null);
    try {
      const resp = await apiFetch('/api/v1/tokens/sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: currentUser?.role ?? 'admin',
          name: `Scalar Sandbox (${currentUser?.role ?? 'admin'})`,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as Partial<ApiTokenIssueResponse> & {
        error?: string;
      };
      if (!resp.ok || !payload.token || !payload.record) {
        throw new Error(
          payload.error || t('administration:tokens.messages.errSandbox', { status: resp.status })
        );
      }
      setRevealedSecret({ token: payload.token, record: payload.record });
      setCopiedKey(false);
      setCopiedCurl(false);
      setBanner({
        kind: 'ok',
        text: t('administration:tokens.messages.sandboxOk', { name: payload.record.name }),
      });
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'err',
        text: extractErrorMessage(err, t('administration:tokens.messages.errSandbox', { status: 400 })),
      });
    } finally {
      setIsMintingSandbox(false);
    }
  };

  const handleRotateKey = async (item: ApiTokenPublic) => {
    setBanner(null);
    try {
      const resp = await apiFetch(`/api/v1/tokens/${encodeURIComponent(item.id)}/rotate`, {
        method: 'POST',
      });
      const payload = (await resp.json().catch(() => ({}))) as Partial<ApiTokenIssueResponse> & {
        error?: string;
      };
      if (!resp.ok || !payload.token || !payload.record) {
        throw new Error(
          payload.error || t('administration:tokens.messages.errRotate', { status: resp.status })
        );
      }
      setRevealedSecret({ token: payload.token, record: payload.record });
      setCopiedKey(false);
      setCopiedCurl(false);
      setBanner({
        kind: 'ok',
        text: t('administration:tokens.messages.rotatedOk', { name: payload.record.name }),
      });
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'err',
        text: extractErrorMessage(err, t('administration:tokens.messages.errRotate', { status: 400 })),
      });
    }
  };

  const handleRevokeKey = async (item: ApiTokenPublic) => {
    setBanner(null);
    try {
      const resp = await apiFetch(`/api/v1/tokens/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      const payload = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        throw new Error(
          payload.error || t('administration:tokens.messages.errRevoke', { status: resp.status })
        );
      }
      if (revealedSecret?.record.id === item.id) {
        setRevealedSecret(null);
      }
      setBanner({
        kind: 'ok',
        text: t('administration:tokens.messages.revokedOk', { name: item.name }),
      });
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'err',
        text: extractErrorMessage(err, t('administration:tokens.messages.errRevoke', { status: 400 })),
      });
    }
  };

  const copyToClipboard = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      // Fallback for restricted clipboard contexts
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      onDone();
    }
  };

  const scalarOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const revealedScalarHref = revealedSecret
    ? `/api/v1/docs?lang=${activeLang}#token=${encodeURIComponent(revealedSecret.token)}`
    : `/api/v1/docs?lang=${activeLang}`;

  return (
    <div className="space-y-4">
      {/* Page Header + 4-Column KPI Strip */}
      <SectionCard>
        <SectionHeader
          as="h1"
          title={t('administration:tokens.title')}
          subtitle={t('administration:tokens.subtitle')}
          actions={
            <>
              {!isAdminSession && (
                <span className="col-span-2 sm:col-span-1 justify-center sm:justify-start inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 sm:mr-1 whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  {t('administration:tokens.readOnlyHint')}
                </span>
              )}

              <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                {t('common:actions.refresh')}
              </Button>

              <a
                href={`/api/v1/docs?lang=${activeLang}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonStyles('secondary', 'sm')}
              >
                <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                {t('administration:tokens.openScalar')}
              </a>

              <Button
                variant="secondary"
                size="sm"
                disabled={isMintingSandbox}
                onClick={() => void handleMintSandbox()}
              >
                <FlaskConical className="w-3.5 h-3.5 text-accent-ink" />
                {isMintingSandbox
                  ? t('administration:tokens.mintingSandbox')
                  : t('administration:tokens.mintSandbox')}
              </Button>

              <Button
                variant="primary"
                size="sm"
                disabled={!isAdminSession}
                onClick={openIssueDrawer}
              >
                <Plus className="w-3.5 h-3.5" />
                {t('administration:tokens.issueKey')}
              </Button>
            </>
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
          <div className="bg-surface px-4 sm:px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">
              {t('administration:tokens.kpi.activeKeys')}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold text-ink tabular-nums">
              {summary.active}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {t('administration:tokens.kpi.activeSub')}
            </div>
          </div>

          <div className="bg-surface px-4 sm:px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">
              {t('administration:tokens.kpi.totalCalls')}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold text-brand tabular-nums">
              {summary.totalUsageCount.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {t('administration:tokens.kpi.totalCallsSub')}
            </div>
          </div>

          <div className="bg-surface px-4 sm:px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">
              {t('administration:tokens.kpi.expiringSoon')}
            </div>
            <div
              className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
                summary.expiringSoon > 0 ? 'text-accent-ink' : 'text-ink'
              }`}
            >
              {summary.expiringSoon}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {t('administration:tokens.kpi.expiringSoonSub')}
            </div>
          </div>

          <div className="bg-surface px-4 sm:px-5 py-4">
            <div className="text-[11px] font-medium text-slate-500">
              {t('administration:tokens.kpi.revokedExpired')}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold text-slate-600 tabular-nums">
              {summary.revokedOrExpired}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {t('administration:tokens.kpi.revokedExpiredSub')}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Show-Once Newly Issued Plaintext Key Banner */}
      {revealedSecret && (
        <div
          role="region"
          aria-label={t('administration:tokens.reveal.title')}
          className="bg-chrome text-slate-100 border-l-[3px] border-accent rounded-md px-4 sm:px-5 py-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-accent">
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>{t('administration:tokens.reveal.title')}</span>
                <span className="font-mono text-slate-400 font-normal break-all">
                  · {revealedSecret.record.name}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1">
                {t('administration:tokens.reveal.warning')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRevealedSecret(null)}
              aria-label={t('administration:tokens.reveal.dismiss')}
              className="p-1 text-slate-400 hover:text-white rounded cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-[#071019] border border-slate-700/80 rounded-md px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <code className="font-mono text-xs text-[#e5c886] break-all select-all">
              {revealedSecret.token}
            </code>
            <div className="grid grid-cols-2 items-stretch sm:flex sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto shrink-0">
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(revealedSecret.token, () => {
                    setCopiedKey(true);
                    window.setTimeout(() => setCopiedKey(false), 2000);
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 min-h-9 sm:h-8 px-2.5 py-1.5 sm:py-0 text-center leading-snug text-[11px] font-medium bg-accent text-chrome hover:bg-[#d4b36d] rounded cursor-pointer transition-colors whitespace-normal sm:whitespace-nowrap [&>svg]:shrink-0"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey
                  ? t('administration:tokens.reveal.copiedKey')
                  : t('administration:tokens.reveal.copyKey')}
              </button>

              <button
                type="button"
                onClick={() => {
                  const curlCmd = `curl -sS -H "X-API-Key: ${revealedSecret.token}" "${scalarOrigin}/api/v1/auth/whoami"`;
                  void copyToClipboard(curlCmd, () => {
                    setCopiedCurl(true);
                    window.setTimeout(() => setCopiedCurl(false), 2000);
                  });
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-9 sm:h-8 px-2.5 py-1.5 sm:py-0 text-center leading-snug text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded cursor-pointer transition-colors whitespace-normal sm:whitespace-nowrap [&>svg]:shrink-0"
              >
                {copiedCurl ? <Check className="w-3.5 h-3.5" /> : <Terminal className="w-3.5 h-3.5" />}
                {copiedCurl
                  ? t('administration:tokens.reveal.copiedCurl')
                  : t('administration:tokens.reveal.copyCurl')}
              </button>

              <a
                href={revealedScalarHref}
                target="_blank"
                rel="noopener noreferrer"
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 min-h-9 sm:h-8 px-2.5 py-1.5 sm:py-0 text-center leading-snug text-[11px] font-medium text-white bg-brand hover:bg-brand-hover border border-brand-hover rounded transition-colors whitespace-normal sm:whitespace-nowrap [&>svg]:shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {t('administration:tokens.reveal.testInScalar')}
              </a>
            </div>
          </div>
        </div>
      )}

      {banner && (
        <StatusBanner
          kind={banner.kind}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* API Keys Table Card */}
      <SectionCard>
        {/* Filter & Status Bar */}
        <div className="px-4 sm:px-5 py-3 bg-surface border-b border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('administration:tokens.filters.searchPlaceholder')}
              aria-label={t('administration:tokens.filters.searchAria')}
              className={`${ERP_INPUT_COMPACT_CLASS} pl-9`}
            />
          </div>

          <div className={`${ERP_SEGMENTED_GROUP_CLASS} max-w-full overflow-x-auto`}>
            {(['all', 'active', 'inactive'] as StatusFilter[]).map((key) => {
              const selected = statusFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-brand text-white'
                      : 'text-slate-600 hover:bg-[#f4f6f9] hover:text-ink'
                  }`}
                >
                  {t(`administration:tokens.filters.${key}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Borderless Editorial Table */}
        <DataTable
          minWidthClass="min-w-[960px]"
          colCount={7}
          isLoading={isLoading && !tokensPayload}
          isEmpty={filteredTokens.length === 0}
          emptyMessage={
            tokens.length === 0
              ? t('administration:tokens.table.emptyInitial')
              : t('administration:tokens.table.empty')
          }
          head={
            <tr className={ERP_TABLE_HEAD_ROW_CLASS}>
              <th className="py-2.5 px-5">{t('administration:tokens.table.colName')}</th>
              <th className="py-2.5 px-3">{t('administration:tokens.table.colOwner')}</th>
              <th className="py-2.5 px-3">{t('administration:tokens.table.colScopes')}</th>
              <th className="py-2.5 px-3">{t('administration:tokens.table.colStatus')}</th>
              <th className="py-2.5 px-3">{t('administration:tokens.table.colUsage')}</th>
              <th className="py-2.5 px-3">{t('administration:tokens.table.colExpiry')}</th>
              <th className="py-2.5 px-5 text-right">{t('administration:tokens.table.colActions')}</th>
            </tr>
          }
          pagination={
            filteredTokens.length > 0
              ? {
                  currentPage: safePage,
                  totalItems: filteredTokens.length,
                  pageSize: DEFAULT_TABLE_PAGE_SIZE,
                  maxVisiblePages: 3,
                  onPageChange: setCurrentPage,
                  itemLabel: t('administration:tokens.pagination.keys'),
                }
              : undefined
          }
        >
          {pagedTokens.map((item) => {
            const isActive = item.status === 'active';
            const rowToneClass =
              item.status === 'active'
                ? ERP_TABLE_ROW_TONE_CLASS.default
                : item.status === 'expiring_soon'
                  ? ERP_TABLE_ROW_TONE_CLASS.warn
                  : ERP_TABLE_ROW_TONE_CLASS.disabled;
            return (
              <tr key={item.id} className={rowToneClass}>
                <td className="py-3 px-5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-ink">{item.name}</span>
                    {item.isSandbox && (
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-1.5 py-0.5 rounded border ${ERP_SCOPE_BADGE_CLASS.sandbox}`}
                      >
                        {t('administration:tokens.table.sandboxTag')}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                    <code className="font-mono text-slate-600">{item.tokenPrefix}••••</code>
                    {item.description && (
                      <span className="text-slate-500 truncate max-w-[260px]">
                        · {item.description}
                      </span>
                    )}
                  </div>
                </td>

                <td className="py-3 px-3 whitespace-nowrap">
                  <div className="font-mono text-ink">{item.ownerEmail}</div>
                  <div className="text-[11px] font-mono text-slate-500">{item.ownerRole}</div>
                </td>

                <td className="py-3 px-3 whitespace-nowrap">
                  <div className="flex flex-wrap gap-1.5">
                    {item.scopes.map((scope) => (
                      <span
                        key={scope}
                        className={`font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-1.5 py-0.5 rounded border ${
                          scope === 'admin'
                            ? ERP_SCOPE_BADGE_CLASS.admin
                            : scope === 'edge'
                              ? ERP_SCOPE_BADGE_CLASS.edge
                              : ERP_SCOPE_BADGE_CLASS.read
                        }`}
                      >
                        {scope}
                      </span>
                    ))}
                  </div>
                </td>

                <td className="py-3 px-3 whitespace-nowrap">
                  <StatusIndicator
                    tone={
                      item.status === 'active'
                        ? 'ok'
                        : item.status === 'expiring_soon' || item.status === 'expired'
                          ? 'warn'
                          : 'neutral'
                    }
                    label={t(`administration:tokens.status.${item.status}`).toUpperCase()}
                    mono
                  />
                </td>

                <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                  <div className="font-mono text-ink">
                    {t('administration:tokens.table.callsCount', {
                      count: item.usageCount,
                    })}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {item.lastUsedAt
                      ? `${formatPlantTimestamp(item.lastUsedAt)}${
                          item.lastUsedIp ? ` · ${item.lastUsedIp}` : ''
                        }`
                      : t('administration:tokens.table.neverUsed')}
                  </div>
                </td>

                <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                  {item.expiresAt
                    ? formatPlantTimestamp(item.expiresAt)
                    : t('administration:tokens.table.noExpiry')}
                </td>

                <td className="py-3 px-5 text-right whitespace-nowrap">
                  <RowActionMenu
                    ariaLabel={t('administration:tokens.table.actionsAria', {
                      name: item.name,
                    })}
                    items={[
                      {
                        id: 'rotate',
                        label: t('administration:tokens.table.rotateKey'),
                        icon: <RotateCw className="w-3.5 h-3.5" />,
                        disabled: !isAdminSession || !isActive,
                        onClick: () => void handleRotateKey(item),
                      },
                      {
                        id: 'copy-prefix',
                        label: t('administration:tokens.table.copyPrefix'),
                        icon: <Copy className="w-3.5 h-3.5" />,
                        onClick: () =>
                          void copyToClipboard(item.tokenPrefix, () => {
                            setBanner({
                              kind: 'ok',
                              text: t('administration:tokens.messages.prefixCopied', {
                                prefix: item.tokenPrefix,
                              }),
                            });
                          }),
                      },
                      {
                        id: 'inspect-audit',
                        label: t('administration:tokens.table.inspectAudit'),
                        icon: <FileText className="w-3.5 h-3.5" />,
                        onClick: () => onInspectAuditTrail('token'),
                      },
                      {
                        id: 'revoke',
                        label: t('administration:tokens.table.revokeKey'),
                        icon: <ShieldOff className="w-3.5 h-3.5" />,
                        tone: 'danger',
                        dividerBefore: true,
                        disabled: !isAdminSession || !isActive,
                        onClick: () => void handleRevokeKey(item),
                      },
                    ]}
                  />
                </td>
              </tr>
            );
          })}
        </DataTable>
      </SectionCard>

      {/* Slide-Over Drawer: Issue New Managed X-API-Key */}
      <SlideOverDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t('administration:tokens.drawer.title')}
        subtitle={t('administration:tokens.drawer.subtitle')}
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDrawerOpen(false)}
              disabled={isIssuing}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              form="issue-api-key-form"
              disabled={isIssuing}
            >
              <KeyRound className="w-3.5 h-3.5" />
              {isIssuing
                ? t('administration:tokens.drawer.submitting')
                : t('administration:tokens.drawer.submit')}
            </Button>
          </>
        }
      >
        <form id="issue-api-key-form" onSubmit={(e) => void handleIssueKey(e)} className="space-y-5">
          {drawerError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-900 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{drawerError}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="api-key-name"
              className="block text-xs font-medium text-ink mb-1.5"
            >
              {t('administration:tokens.drawer.keyName')}
            </label>
            <input
              id="api-key-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder={t('administration:tokens.drawer.keyNamePlaceholder')}
              className={ERP_INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="api-key-description"
              className="block text-xs font-medium text-ink mb-1.5"
            >
              {t('administration:tokens.drawer.description')}
            </label>
            <input
              id="api-key-description"
              type="text"
              maxLength={240}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder={t('administration:tokens.drawer.descriptionPlaceholder')}
              className={ERP_INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor="api-key-owner"
              className="block text-xs font-medium text-ink mb-1.5"
            >
              {t('administration:tokens.drawer.owner')}
            </label>
            <select
              id="api-key-owner"
              value={formOwnerId}
              onChange={(e) => setFormOwnerId(e.target.value)}
              className={ERP_INPUT_CLASS}
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} — {u.email} ({u.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="text-xs font-medium text-ink mb-2">
              {t('administration:tokens.drawer.scopesLabel')}
            </div>
            <div className="divide-y divide-hairline border border-hairline rounded-md overflow-hidden">
              {ALL_SCOPES.map((scope) => {
                const checked = formScopes.includes(scope);
                return (
                  <label
                    key={scope}
                    className="flex items-start gap-3 px-3.5 py-2.5 hover:bg-[#f8f9fa] cursor-pointer"
                  >
                    <div className="pt-0.5">
                      <ErpCheckbox
                        checked={checked}
                        ariaLabel={scope}
                        onChange={() => toggleFormScope(scope)}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold uppercase text-ink">
                        {t(`administration:tokens.scopes.${scope}`)}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {t(`administration:tokens.scopes.${scope}Desc`)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="api-key-ttl"
              className="block text-xs font-medium text-ink mb-1.5"
            >
              {t('administration:tokens.drawer.ttlLabel')}
            </label>
            <select
              id="api-key-ttl"
              value={formTtlHours}
              onChange={(e) => setFormTtlHours(e.target.value)}
              className={ERP_INPUT_CLASS}
            >
              <option value="1">{t('administration:tokens.drawer.ttl1h')}</option>
              <option value="24">{t('administration:tokens.drawer.ttl24h')}</option>
              <option value="168">{t('administration:tokens.drawer.ttl7d')}</option>
              <option value="720">{t('administration:tokens.drawer.ttl30d')}</option>
              <option value="2160">{t('administration:tokens.drawer.ttl90d')}</option>
              <option value="8760">{t('administration:tokens.drawer.ttl365d')}</option>
              <option value="never">{t('administration:tokens.drawer.ttlNever')}</option>
            </select>
          </div>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
