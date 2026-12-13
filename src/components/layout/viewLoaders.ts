import { lazy } from 'react';
import { UI_CACHE_SETTINGS, VIEW_PREFETCH_ENDPOINTS } from '../../config/uiSettings';
import type { AppViewId } from '../../types/pipeline';
import { prefetchApiJson } from '../../utils/queryCache';

/**
 * Centralized lazy view loaders with chunk preloading & data prefetching.
 *
 * Hovering or focusing a sidebar item warms both the JS module and its primary
 * API payload into the SWR cache so switching views is instantaneous.
 */

const loaders = {
  apiTokens: () =>
    import('../ApiTokensSection').then((m) => ({ default: m.ApiTokensSection })),
  auditLog: () =>
    import('../AuditLogSection').then((m) => ({ default: m.AuditLogSection })),
  connections: () =>
    import('../ConnectionsSection').then((m) => ({ default: m.ConnectionsSection })),
  fleet: () =>
    import('../FleetEvaluationSection').then((m) => ({ default: m.FleetEvaluationSection })),
  jobConfig: () =>
    import('../JobConfigSection').then((m) => ({ default: m.JobConfigSection })),
  login: () =>
    import('../LoginScreen').then((m) => ({ default: m.LoginScreen })),
  notifications: () =>
    import('../NotificationsSection').then((m) => ({ default: m.NotificationsSection })),
  plcCatalog: () =>
    import('../PlcCatalogSection').then((m) => ({ default: m.PlcCatalogSection })),
  roles: () =>
    import('../RolesSection').then((m) => ({ default: m.RolesSection })),
  users: () =>
    import('../UsersSection').then((m) => ({ default: m.UsersSection })),
};

export const ApiTokensSection = lazy(loaders.apiTokens);
export const AuditLogSection = lazy(loaders.auditLog);
export const ConnectionsSection = lazy(loaders.connections);
export const FleetEvaluationSection = lazy(loaders.fleet);
export const JobConfigSection = lazy(loaders.jobConfig);
export const LoginScreen = lazy(loaders.login);
export const NotificationsSection = lazy(loaders.notifications);
export const PlcCatalogSection = lazy(loaders.plcCatalog);
export const RolesSection = lazy(loaders.roles);
export const UsersSection = lazy(loaders.users);

const VIEW_CHUNK_MAP: Partial<Record<AppViewId, () => Promise<unknown>>> = {
  fleet: loaders.fleet,
  connections: loaders.connections,
  plc_catalog: loaders.plcCatalog,
  job_config: loaders.jobConfig,
  notifications: loaders.notifications,
  users: loaders.users,
  roles: loaders.roles,
  tokens: loaders.apiTokens,
  audit: loaders.auditLog,
};

const preloadedChunks = new Set<AppViewId>();

export function preloadViewChunk(viewId: AppViewId): void {
  if (preloadedChunks.has(viewId)) return;
  const loader = VIEW_CHUNK_MAP[viewId];
  if (!loader) return;
  preloadedChunks.add(viewId);
  void loader().catch(() => {
    preloadedChunks.delete(viewId);
  });
}

export function prefetchView(viewId: AppViewId): void {
  preloadViewChunk(viewId);
  const endpoints = VIEW_PREFETCH_ENDPOINTS[viewId];
  if (!endpoints) return;
  for (const endpoint of endpoints) {
    prefetchApiJson(endpoint);
  }
}

export function scheduleIdleChunkWarmup(allowedViews: readonly AppViewId[]): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const queue = allowedViews.filter((viewId) => viewId in VIEW_CHUNK_MAP && !preloadedChunks.has(viewId));
  if (queue.length === 0) return () => undefined;

  let cancelled = false;
  const runNext = (idx: number) => {
    if (cancelled || idx >= queue.length) return;
    preloadViewChunk(queue[idx]);
    if (idx + 1 < queue.length) {
      window.setTimeout(() => runNext(idx + 1), 160);
    }
  };

  const timer = window.setTimeout(() => {
    if (!cancelled) {
      runNext(0);
    }
  }, UI_CACHE_SETTINGS.idleWarmupDelayMs);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
