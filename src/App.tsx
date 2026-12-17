import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChangePasswordForm } from './components/ChangePasswordForm';
import { ConsoleHeader } from './components/layout/ConsoleHeader';
import { ConsoleSidebar } from './components/layout/ConsoleSidebar';
import {
  ApiTokensSection,
  AuditLogSection,
  ConnectionsSection,
  FleetEvaluationSection,
  JobConfigSection,
  LoginScreen,
  NotificationsSection,
  PlcCatalogSection,
  RolesSection,
  scheduleIdleChunkWarmup,
  UsersSection,
} from './components/layout/viewLoaders';
import { PreferencesDrawer, type ConsoleTheme } from './components/PreferencesDrawer';
import { SlideOverDrawer } from './components/SlideOverDrawer';
import { StatusBanner } from './components/ui';
import { WorkbenchSection } from './components/WorkbenchSection';
import { setDisplayTimeZone } from './utils/formatters';
import type { RuntimeVersionInfo } from './config/appMeta';
import {
  DEFAULT_SECURITY_POLICY,
  type PublicSecurityPolicy,
  toPublicSecurityPolicy,
} from './config/securityPolicy';
import {
  ALL_NAV_ITEMS,
  FULL_PERMISSIONS,
  INITIAL_JOB_CONFIG,
  NAV_GROUPS,
  UI_STORAGE_KEYS,
} from './config/uiSettings';
import { useLiveRunStream } from './hooks/useLiveRunStream';
import { normalizeLanguage } from './i18n/types';
import type {
  AppViewId,
  AuthMeResponse,
  JobConfig,
  JobConfigResponse,
  PlcCatalogListResponse,
  RolePermissionPolicy,
  SessionUserInfo,
} from './types/pipeline';
import { apiFetch, setSessionApiKey } from './utils/apiAuth';
import { useIdleTimeout } from './utils/idleTimeout';
import { clearQueryCache, setCachedQuery } from './utils/queryCache';
import { readStoredTheme, writeStoredTheme } from './utils/theme';

export default function App() {
  const { t, i18n } = useTranslation('common');
  const activeLang = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [activeView, setActiveView] = useState<AppViewId>('workbench');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(UI_STORAGE_KEYS.sidebarPinned) === 'true';
    } catch {
      return false;
    }
  });
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [selectedCatalogPlc, setSelectedCatalogPlc] = useState<string | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('');

  const setSidebarPinState = useCallback((next: boolean) => {
    setSidebarPinned(next);
    try {
      window.localStorage.setItem(UI_STORAGE_KEYS.sidebarPinned, String(next));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    if (!next) {
      setSidebarHovered(false);
    }
  }, []);

  const toggleSidebarPin = useCallback(() => {
    setSidebarPinState(!sidebarPinned);
  }, [setSidebarPinState, sidebarPinned]);

  const [consoleTheme, setConsoleThemeState] = useState<ConsoleTheme>(readStoredTheme);

  const setConsoleTheme = useCallback((next: ConsoleTheme) => {
    setConsoleThemeState(next);
    writeStoredTheme(next);
  }, []);

  const toggleConsoleTheme = useCallback(() => {
    setConsoleTheme(consoleTheme === 'dark' ? 'light' : 'dark');
  }, [consoleTheme, setConsoleTheme]);

  // Auth & Role Permissions state
  const [authReady, setAuthReady] = useState(false);
  const [authEnforced, setAuthEnforced] = useState(false);
  const [currentUser, setCurrentUser] = useState<SessionUserInfo | null>(null);
  const [permissions, setPermissions] = useState<RolePermissionPolicy>(FULL_PERMISSIONS);
  const [showLoginModal, setShowLoginModal] = useState(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', consoleTheme === 'dark');
  }, [consoleTheme]);

  const [securityPolicy, setSecurityPolicy] = useState<PublicSecurityPolicy>(() =>
    toPublicSecurityPolicy(DEFAULT_SECURITY_POLICY)
  );
  const [showPreferencesDrawer, setShowPreferencesDrawer] = useState(false);
  const [showPasswordDrawer, setShowPasswordDrawer] = useState(false);
  const [signedOutForIdle, setSignedOutForIdle] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [jobConfig, setJobConfig] = useState<JobConfig>(INITIAL_JOB_CONFIG);
  const [jobConfigUpdatedAt, setJobConfigUpdatedAt] = useState<string | null>(null);
  const [isSavingJobConfig, setIsSavingJobConfig] = useState(false);
  const [plcCatalog, setPlcCatalog] = useState<PlcCatalogListResponse | null>(null);
  const [runtimeVersion, setRuntimeVersion] = useState<RuntimeVersionInfo | null>(null);

  const {
    liveRun,
    isSimulating,
    startLiveRun,
    controlLiveRun,
    refreshLatestRun,
    loadLatestRunAndAttach,
    closeStream,
  } = useLiveRunStream(setErrorMsg);

  const loadPlcCatalog = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/v1/catalog/machines');
      if (resp.ok) {
        const data = (await resp.json()) as PlcCatalogListResponse;
        setPlcCatalog(data);
        setCachedQuery('/api/v1/catalog/machines', data);
      }
    } catch {
      // Non-fatal fallback
    }
  }, []);

  const saveJobConfig = useCallback(
    async (nextConfig: JobConfig): Promise<boolean> => {
      setIsSavingJobConfig(true);
      setErrorMsg(null);
      try {
        const resp = await apiFetch('/api/v1/job/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextConfig),
        });
        if (!resp.ok) {
          const payload = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            payload.error || t('errors.saveJobConfigStatus', { status: resp.status })
          );
        }
        const data = (await resp.json()) as JobConfigResponse;
        setJobConfig(data.config);
        setJobConfigUpdatedAt(data.updatedAt);
        return true;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('errors.saveJobConfig'));
        return false;
      } finally {
        setIsSavingJobConfig(false);
      }
    },
    [t]
  );

  const refreshAuthState = useCallback(async (): Promise<AuthMeResponse | null> => {
    try {
      const resp = await apiFetch('/api/v1/auth/me');
      if (!resp.ok) return null;
      const data = (await resp.json()) as AuthMeResponse;
      setCurrentUser(data.user ?? null);
      setAuthEnforced(Boolean(data.authEnforced));
      if (data.permissions) {
        setPermissions(data.permissions);
      }
      return data;
    } catch {
      return null;
    }
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      // Fire catalog, job configuration, and latest pipeline run concurrently instead of serially
      const loadJobConfig = async () => {
        const jobResp = await apiFetch('/api/v1/job/config');
        if (jobResp.ok) {
          const jobData = (await jobResp.json()) as JobConfigResponse;
          setJobConfig(jobData.config);
          setJobConfigUpdatedAt(jobData.updatedAt);
        }
      };

      await Promise.all([loadPlcCatalog(), loadJobConfig(), loadLatestRunAndAttach()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('errors.initWorkspace'));
    }
  }, [loadLatestRunAndAttach, loadPlcCatalog, t]);

  // Parallel boot: auth policy, active session, and runtime version resolve together
  // biome-ignore lint/correctness/useExhaustiveDependencies: boot runs once on mount; re-running on language change would reload the workspace.
  useEffect(() => {
    let active = true;
    const boot = async () => {
      const fetchPolicy = async () => {
        try {
          const policyResp = await apiFetch('/api/v1/auth/policy');
          if (policyResp.ok) {
            const policy = (await policyResp.json()) as PublicSecurityPolicy;
            if (active) {
              setSecurityPolicy(policy);
            }
            setCachedQuery('/api/v1/auth/policy', policy);
          }
        } catch {
          // Keep built-in defaults: the server enforces its own policy anyway.
        }
      };

      const fetchVersion = async () => {
        try {
          const res = await fetch('/api/v1/version');
          if (res.ok) {
            const data = (await res.json()) as RuntimeVersionInfo;
            if (active && data?.version) {
              // Before the state update, so that the re-render shows plant time everywhere.
              setDisplayTimeZone(data.plantTimeZone);
              setRuntimeVersion(data);
            }
          }
        } catch {
          // Fallback silently to compile-time APP_META
        }
      };

      const [, auth] = await Promise.all([fetchPolicy(), refreshAuthState(), fetchVersion()]);
      if (!active) return;

      if (!auth?.user) {
        setShowLoginModal(true);
      }
      setAuthReady(true);
      if (!auth?.user) {
        return;
      }
      await loadWorkspaceData();
    };
    void boot();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Warm up allowed lazy JS chunks during idle time after authentication settles
  useEffect(() => {
    if (!authReady || showLoginModal || (authEnforced && !currentUser)) return;
    return scheduleIdleChunkWarmup(permissions.allowedViews);
  }, [authEnforced, authReady, currentUser, permissions.allowedViews, showLoginModal]);

  const visibleNavGroups = useMemo(() => {
    const allowed = new Set<AppViewId>(permissions.allowedViews);
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => allowed.has(item.id)),
    })).filter((group) => group.items.length > 0);
  }, [permissions.allowedViews]);

  useEffect(() => {
    if (permissions.allowedViews.length > 0 && !permissions.allowedViews.includes(activeView)) {
      setActiveView(permissions.allowedViews[0]);
    }
  }, [permissions.allowedViews, activeView]);

  const handleAuthenticated = useCallback(
    async (payload: { user: SessionUserInfo; permissions: RolePermissionPolicy }) => {
      clearQueryCache();
      setCachedQuery('/api/v1/auth/policy', securityPolicy);
      setCurrentUser(payload.user);
      setPermissions(payload.permissions);
      setShowLoginModal(false);
      setSignedOutForIdle(false);
      setErrorMsg(null);
      if (
        payload.permissions.allowedViews.length > 0 &&
        !payload.permissions.allowedViews.includes(activeView)
      ) {
        setActiveView(payload.permissions.allowedViews[0]);
      }
      await loadWorkspaceData();
    },
    [activeView, loadWorkspaceData, securityPolicy]
  );

  const handleSignOut = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setSessionApiKey(null);
    clearQueryCache();
    setShowPreferencesDrawer(false);
    setShowPasswordDrawer(false);
    setInfoMsg(null);
    closeStream();
    await refreshAuthState();
    setShowLoginModal(true);
  }, [closeStream, refreshAuthState]);

  const handleSignOutOrLogin = useCallback(() => {
    if (currentUser) {
      void handleSignOut();
    } else {
      setShowLoginModal(true);
    }
  }, [currentUser, handleSignOut]);

  const handleSelectNavView = useCallback((viewId: AppViewId) => {
    // Opening a view from the sidebar starts without a cross-link filter
    setAuditActionFilter('');
    setActiveView(viewId);
  }, []);

  const handleOpenMobileMenu = useCallback(() => setMobileMenuOpen(true), []);
  const handleCloseMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  const handleOpenPreferences = useCallback(() => setShowPreferencesDrawer(true), []);

  const canRunSimulation =
    permissions.canControlSimulation && !securityPolicy.disabledFeatures.includes('simulation');

  useIdleTimeout(
    securityPolicy.sessionIdleMinutes,
    Boolean(currentUser) && currentUser?.authSource === 'session',
    () => {
      setSignedOutForIdle(true);
      void handleSignOut();
    }
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center text-xs text-slate-600 font-mono">
        {t('app.initializing')}
      </div>
    );
  }

  if (showLoginModal || (authEnforced && !currentUser)) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-canvas flex items-center justify-center text-xs text-slate-600 font-mono">
            {t('app.loadingModule')}
          </div>
        }
      >
        <LoginScreen
          authEnforced={authEnforced}
          policy={securityPolicy}
          theme={consoleTheme}
          onSetTheme={setConsoleTheme}
          info={
            signedOutForIdle
              ? t('header.signedOutIdle', {
                  count: securityPolicy.sessionIdleMinutes,
                  minutes: securityPolicy.sessionIdleMinutes,
                })
              : null
          }
          onAuthenticated={(payload) => {
            void handleAuthenticated(payload);
          }}
          onCancel={currentUser ? () => setShowLoginModal(false) : undefined}
        />
      </Suspense>
    );
  }

  const activeNavMeta = ALL_NAV_ITEMS.find((n) => n.id === activeView) ?? ALL_NAV_ITEMS[0];
  const scalarDocsUrl = `/api/v1/docs?lang=${activeLang}`;
  const isStreaming = liveRun?.status === 'running';
  const showApiDocs =
    !securityPolicy.disabledFeatures.includes('api-docs') && permissions.canManageUsers;

  return (
    <div className="plclake-console min-h-screen bg-canvas text-ink flex flex-col md:flex-row overflow-x-clip">
      <ConsoleSidebar
        visibleNavGroups={visibleNavGroups}
        activeView={activeView}
        isStreaming={isStreaming}
        sidebarPinned={sidebarPinned}
        sidebarHovered={sidebarHovered}
        mobileMenuOpen={mobileMenuOpen}
        showApiDocs={showApiDocs}
        scalarDocsUrl={scalarDocsUrl}
        runtimeVersion={runtimeVersion}
        onSelectView={handleSelectNavView}
        onSetSidebarHovered={setSidebarHovered}
        onToggleSidebarPin={toggleSidebarPin}
        onCloseMobileMenu={handleCloseMobileMenu}
      />

      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ease-out motion-reduce:transition-none ${
          sidebarPinned ? 'md:pl-60' : 'md:pl-14'
        }`}
      >
        <ConsoleHeader
          activeGroupKey={activeNavMeta.groupKey}
          activeViewId={activeNavMeta.id}
          environment={jobConfig.environment}
          currentUser={currentUser}
          consoleTheme={consoleTheme}
          onOpenMobileMenu={handleOpenMobileMenu}
          onToggleTheme={toggleConsoleTheme}
          onOpenPreferences={handleOpenPreferences}
          onSignOutOrLogin={handleSignOutOrLogin}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {infoMsg && (
            <StatusBanner
              kind="ok"
              message={infoMsg}
              onDismiss={() => setInfoMsg(null)}
              className="mb-4"
            />
          )}
          {errorMsg && (
            <StatusBanner
              kind="err"
              message={errorMsg}
              onDismiss={() => setErrorMsg(null)}
              className="mb-4"
            />
          )}

          <Suspense
            fallback={
              <div className="bg-surface border border-hairline rounded-md px-5 py-8 text-xs text-slate-600 font-mono">
                {t('app.loadingModule')}
              </div>
            }
          >
            {activeView === 'workbench' && (
              <WorkbenchSection
                liveRun={liveRun}
                jobConfig={jobConfig}
                plcCatalog={plcCatalog}
                isSimulating={isSimulating}
                canControlSimulation={canRunSimulation}
                initialSelectedPlcType={selectedCatalogPlc}
                onStartLiveRun={(cfg) => startLiveRun(cfg)}
                onControlLiveRun={controlLiveRun}
                onOpenJobConfig={() => setActiveView('job_config')}
                onOpenPlcCatalog={() => setActiveView('plc_catalog')}
              />
            )}

            {activeView === 'fleet' && (
              <FleetEvaluationSection
                liveRun={liveRun}
                canWriteConfig={permissions.canWriteConfig}
              />
            )}

            {activeView === 'connections' && (
              <ConnectionsSection
                plcCatalog={plcCatalog}
                onBatchDispatched={refreshLatestRun}
                canWriteConfig={permissions.canWriteConfig}
              />
            )}

            {activeView === 'plc_catalog' && (
              <PlcCatalogSection
                plcCatalog={plcCatalog}
                canWriteConfig={permissions.canWriteConfig}
                onCatalogUpdated={(nextCatalog) => setPlcCatalog(nextCatalog)}
                onUseInSimulation={(typeId) => {
                  setSelectedCatalogPlc(typeId);
                  setActiveView('workbench');
                  if (canRunSimulation) {
                    void startLiveRun({
                      durationMinutes: 15,
                      eventsPerSec: 10,
                      speedMultiplier: 10,
                      windowMinutes: jobConfig.windowMinutes,
                      machineCount: 4,
                      machinesPerLine: jobConfig.machinesPerLine,
                      machineProfileMode: typeId,
                      selectedPlcTypes: [typeId],
                      faultProbabilityPct: 5,
                      malformedRatePct: 7,
                      outOfOrderRatePct: 8,
                      rotateMaxLines: jobConfig.rotateMaxLines,
                      seed: 42,
                      customMachineTopology: jobConfig.customMachineTopology,
                      ignoredErrorCodes: jobConfig.ignoredErrorCodes,
                      horizonWindows: jobConfig.horizonWindows,
                      tempAnomalyThresholdC: jobConfig.tempAnomalyThresholdC,
                      vibrationP95Threshold: jobConfig.vibrationP95Threshold,
                      minValidSampleRatio: jobConfig.minValidSampleRatio,
                      dedupStrategy: jobConfig.dedupStrategy,
                      malformedPolicy: jobConfig.malformedPolicy,
                      parquetCompression: jobConfig.parquetCompression,
                      datasetVersion: jobConfig.datasetVersion,
                      partitionLayout: jobConfig.partitionLayout,
                      lakehouseFormat: jobConfig.lakehouseFormat,
                      hotRetentionDays: jobConfig.hotRetentionDays,
                      coldRetentionDays: jobConfig.coldRetentionDays,
                      coldStorageEndpoint: jobConfig.coldStorageEndpoint,
                      compactionSchedule: jobConfig.compactionSchedule,
                      ingestTransport: jobConfig.ingestTransport,
                    });
                  }
                }}
              />
            )}

            {activeView === 'job_config' && (
              <JobConfigSection
                jobConfig={jobConfig}
                plcCatalog={plcCatalog}
                updatedAt={jobConfigUpdatedAt}
                isSaving={isSavingJobConfig}
                onSaveJobConfig={saveJobConfig}
              />
            )}

            {activeView === 'notifications' && <NotificationsSection />}

            {activeView === 'users' && <UsersSection currentUser={currentUser} />}

            {activeView === 'roles' && (
              <RolesSection
                currentUser={currentUser}
                onPermissionsUpdated={() => {
                  void refreshAuthState();
                }}
              />
            )}

            {activeView === 'tokens' && (
              <ApiTokensSection
                currentUser={currentUser}
                activeLang={activeLang}
                onInspectAuditTrail={(actionFilter) => {
                  setAuditActionFilter(actionFilter);
                  setActiveView('audit');
                }}
              />
            )}

            {activeView === 'audit' && (
              <AuditLogSection initialActionFilter={auditActionFilter} />
            )}
          </Suspense>
        </main>
      </div>

      <PreferencesDrawer
        open={showPreferencesDrawer}
        onClose={() => setShowPreferencesDrawer(false)}
        activeLang={activeLang}
        theme={consoleTheme}
        onSetTheme={setConsoleTheme}
        sidebarPinned={sidebarPinned}
        onSetSidebarPinned={setSidebarPinState}
        currentUser={currentUser}
        environment={jobConfig.environment}
        onOpenChangePassword={() => setShowPasswordDrawer(true)}
      />

      <SlideOverDrawer
        open={showPasswordDrawer}
        onClose={() => setShowPasswordDrawer(false)}
        title={t('header.changePassword')}
        size="md"
      >
        {showPasswordDrawer && (
          <ChangePasswordForm
            minLength={securityPolicy.passwordMinLength}
            onChanged={() => {
              setShowPasswordDrawer(false);
              setErrorMsg(null);
              setInfoMsg(t('password.changedOk'));
            }}
            onCancel={() => setShowPasswordDrawer(false)}
          />
        )}
      </SlideOverDrawer>
    </div>
  );
}
