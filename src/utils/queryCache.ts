import { useCallback, useEffect, useState } from 'react';
import { UI_CACHE_SETTINGS } from '../config/uiSettings';
import { fetchApiJson, type ApiJsonResult } from './apiJson';

/**
 * Lightweight in-memory Stale-While-Revalidate (SWR) client cache for PLCLake console reads.
 *
 * Guarantees:
 * - Instant 0 ms render when returning to a previously visited section or prefetched route.
 * - Automatic deduplication of concurrent in-flight GET requests across views (e.g., /api/v1/users).
 * - Explicit invalidation on mutations and full wipe on sign-out / user switch.
 */

interface CacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
}

const cacheStore = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<ApiJsonResult<unknown>>>();
const keySubscribers = new Map<string, Set<() => void>>();

function notifySubscribers(key: string): void {
  const subs = keySubscribers.get(key);
  if (!subs) return;
  for (const listener of subs) {
    listener();
  }
}

export function subscribeQueryKey(key: string, listener: () => void): () => void {
  let subs = keySubscribers.get(key);
  if (!subs) {
    subs = new Set();
    keySubscribers.set(key, subs);
  }
  subs.add(listener);
  return () => {
    const current = keySubscribers.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      keySubscribers.delete(key);
    }
  };
}

export function getCachedQuery<T>(key: string): T | undefined {
  return cacheStore.get(key)?.data as T | undefined;
}

export function isQueryFresh(
  key: string,
  staleTimeMs: number = UI_CACHE_SETTINGS.defaultStaleMs
): boolean {
  const entry = cacheStore.get(key);
  if (!entry) return false;
  return Date.now() - entry.updatedAt < staleTimeMs;
}

export function setCachedQuery<T>(key: string, data: T): void {
  cacheStore.set(key, { data, updatedAt: Date.now() });
  notifySubscribers(key);
}

/**
 * Fetches a JSON endpoint through `fetchApiJson` with in-flight deduplication and updates the cache.
 * When `force` is false and the entry is still fresh within `staleTimeMs`, returns cached data immediately.
 */
export async function fetchCachedApiJson<T>(
  url: string,
  options?: { force?: boolean; staleTimeMs?: number }
): Promise<ApiJsonResult<T>> {
  const staleTimeMs = options?.staleTimeMs ?? UI_CACHE_SETTINGS.defaultStaleMs;
  if (!options?.force && isQueryFresh(url, staleTimeMs)) {
    const cached = getCachedQuery<T>(url);
    if (cached !== undefined) {
      return { ok: true, data: cached };
    }
  }

  const existing = inFlightRequests.get(url) as Promise<ApiJsonResult<T>> | undefined;
  if (existing) {
    return existing;
  }

  const requestPromise = fetchApiJson<T>(url).then((result) => {
    if (result.ok) {
      setCachedQuery(url, result.data);
    }
    return result;
  });

  inFlightRequests.set(url, requestPromise as Promise<ApiJsonResult<unknown>>);
  try {
    return await requestPromise;
  } finally {
    if (inFlightRequests.get(url) === (requestPromise as Promise<ApiJsonResult<unknown>>)) {
      inFlightRequests.delete(url);
    }
  }
}

/**
 * Warms an endpoint in the background without throwing or blocking UI rendering.
 */
export function prefetchApiJson(
  url: string,
  staleTimeMs: number = UI_CACHE_SETTINGS.defaultStaleMs
): void {
  if (isQueryFresh(url, staleTimeMs) || inFlightRequests.has(url)) {
    return;
  }
  void fetchCachedApiJson(url, { staleTimeMs });
}

/**
 * Invalidates cache entries matching any exact key or prefix (e.g., '/api/v1/users').
 */
export function invalidateQueryCache(...keysOrPrefixes: string[]): void {
  if (keysOrPrefixes.length === 0) return;
  for (const cachedKey of Array.from(cacheStore.keys())) {
    const matches = keysOrPrefixes.some(
      (target) => cachedKey === target || cachedKey.startsWith(`${target}?`) || cachedKey.startsWith(`${target}/`)
    );
    if (matches) {
      cacheStore.delete(cachedKey);
      notifySubscribers(cachedKey);
    }
  }
}

/**
 * Clears every cached entry (called on sign-out or session/user change to maintain strict RBAC isolation).
 */
export function clearQueryCache(): void {
  const keys = Array.from(cacheStore.keys());
  cacheStore.clear();
  inFlightRequests.clear();
  for (const key of keys) {
    notifySubscribers(key);
  }
}

export interface UseCachedQueryOptions {
  enabled?: boolean;
  staleTimeMs?: number;
}

export interface UseCachedQueryResult<T> {
  data: T | undefined;
  error: string | null;
  /** True only when there is no cached data yet and the initial request is still running. */
  isInitialLoading: boolean;
  /** True whenever any fetch (initial or background revalidation) is active. */
  isFetching: boolean;
  /** Alias for isFetching. */
  isLoading: boolean;
  refetch: (force?: boolean) => Promise<ApiJsonResult<T>>;
  /** Alias for refetch. */
  refresh: (force?: boolean) => Promise<ApiJsonResult<T>>;
}

export function useCachedQuery<T>(
  url: string | null,
  options?: UseCachedQueryOptions
): UseCachedQueryResult<T> {
  const enabled = options?.enabled ?? true;
  const staleTimeMs = options?.staleTimeMs ?? UI_CACHE_SETTINGS.defaultStaleMs;

  const [data, setData] = useState<T | undefined>(() => (url ? getCachedQuery<T>(url) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [isFetching, setIsFetching] = useState<boolean>(
    () => Boolean(enabled && url && getCachedQuery<T>(url) === undefined)
  );

  // Synchronize local state immediately when the cache key changes or another view updates it
  useEffect(() => {
    if (!url) {
      setData(undefined);
      return;
    }
    setData(getCachedQuery<T>(url));
    return subscribeQueryKey(url, () => {
      setData(getCachedQuery<T>(url));
    });
  }, [url]);

  const refetch = useCallback(
    async (force = true): Promise<ApiJsonResult<T>> => {
      if (!url) {
        return { ok: false, status: 0, error: 'Missing query URL' };
      }
      setIsFetching(true);
      const result = await fetchCachedApiJson<T>(url, { force, staleTimeMs });
      if (result.ok) {
        setData(result.data);
        setError(null);
      } else {
        setError(result.error);
      }
      setIsFetching(false);
      return result;
    },
    [staleTimeMs, url]
  );

  useEffect(() => {
    if (!enabled || !url) return;
    let active = true;
    const cached = getCachedQuery<T>(url);
    if (cached !== undefined) {
      setData(cached);
    }
    if (isQueryFresh(url, staleTimeMs)) {
      setIsFetching(false);
      return;
    }
    setIsFetching(true);
    void fetchCachedApiJson<T>(url, { force: true, staleTimeMs }).then((result) => {
      if (!active) return;
      if (result.ok) {
        setData(result.data);
        setError(null);
      } else {
        setError(result.error);
      }
      setIsFetching(false);
    });
    return () => {
      active = false;
    };
  }, [enabled, staleTimeMs, url]);

  return {
    data,
    error,
    isInitialLoading: Boolean(enabled && url && data === undefined && isFetching),
    isFetching,
    isLoading: isFetching,
    refetch,
    refresh: refetch,
  };
}
