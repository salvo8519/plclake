import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LiveRunConfig, LiveRunSnapshot } from '../types/pipeline';
import { apiFetch } from '../utils/apiAuth';
import { openEventStream, type EventStreamHandle } from '../utils/eventStream';

export interface UseLiveRunStreamResult {
  liveRun: LiveRunSnapshot | null;
  isSimulating: boolean;
  startLiveRun: (config: LiveRunConfig) => Promise<void>;
  controlLiveRun: (action: 'pause' | 'resume' | 'stop') => Promise<void>;
  refreshLatestRun: () => Promise<void>;
  loadLatestRunAndAttach: () => Promise<void>;
  closeStream: () => void;
}

/**
 * Encapsulates live simulation SSE streaming, automatic polling fallback,
 * and run lifecycle controls so the root App shell stays lean and readable.
 */
export function useLiveRunStream(
  onError: (message: string | null) => void
): UseLiveRunStreamResult {
  const { t } = useTranslation('common');
  const [liveRun, setLiveRun] = useState<LiveRunSnapshot | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);

  const liveStreamRef = useRef<EventStreamHandle | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const runRequestSeqRef = useRef<number>(0);

  const closeStream = useCallback(() => {
    if (liveStreamRef.current) {
      liveStreamRef.current.close();
      liveStreamRef.current = null;
    }
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPollingFallback = useCallback(
    (runId: string) => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
      }
      let paused = false;
      let tick = 0;
      const stopPolling = () => {
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
      };
      pollTimerRef.current = setInterval(async () => {
        if (activeRunIdRef.current !== runId) {
          stopPolling();
          return;
        }
        tick += 1;
        if (paused && tick % 5 !== 0) return;
        try {
          const resp = await apiFetch(`/api/v1/pipeline/runs/${encodeURIComponent(runId)}`);
          if (resp.status === 401 || resp.status === 403) {
            stopPolling();
            return;
          }
          if (!resp.ok) return;
          const snap = (await resp.json()) as LiveRunSnapshot;
          if (activeRunIdRef.current !== runId || snap.runId !== runId) return;
          paused = snap.status === 'paused';
          setLiveRun(snap);
          if (snap.status === 'completed' || snap.status === 'stopped') {
            closeStream();
          }
        } catch {
          // Ignore transient network errors
        }
      }, 1000);
    },
    [closeStream]
  );

  const attachStream = useCallback(
    (runId: string) => {
      closeStream();
      activeRunIdRef.current = runId;
      const fallback = () => {
        if (liveStreamRef.current === stream) {
          liveStreamRef.current = null;
        }
        if (activeRunIdRef.current !== runId) return;
        startPollingFallback(runId);
      };
      const stream = openEventStream(`/api/v1/pipeline/runs/${encodeURIComponent(runId)}/stream`, {
        onMessage: (data) => {
          if (activeRunIdRef.current !== runId || liveStreamRef.current !== stream) {
            stream.close();
            return;
          }
          try {
            const snapshot = JSON.parse(data) as LiveRunSnapshot;
            if (snapshot.runId !== runId) return;
            setLiveRun(snapshot);
            if (snapshot.status === 'completed' || snapshot.status === 'stopped') {
              closeStream();
            }
          } catch {
            // Ignore malformed frames
          }
        },
        onError: fallback,
        onEnd: fallback,
      });
      liveStreamRef.current = stream;
    },
    [closeStream, startPollingFallback]
  );

  useEffect(
    () => () => {
      closeStream();
    },
    [closeStream]
  );

  const startLiveRun = useCallback(
    async (config: LiveRunConfig) => {
      const reqSeq = ++runRequestSeqRef.current;
      closeStream();
      activeRunIdRef.current = null;
      setLiveRun(null);
      setIsSimulating(true);
      onError(null);
      try {
        const resp = await apiFetch('/api/v1/pipeline/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(config),
        });
        if (!resp.ok) {
          const payload = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || t('errors.startStreamStatus', { status: resp.status }));
        }
        const snap = (await resp.json()) as LiveRunSnapshot;
        if (runRequestSeqRef.current !== reqSeq) return;
        activeRunIdRef.current = snap.runId;
        setLiveRun(snap);
        attachStream(snap.runId);
      } catch (err) {
        if (runRequestSeqRef.current !== reqSeq) return;
        onError(err instanceof Error ? err.message : t('errors.startStream'));
      } finally {
        if (runRequestSeqRef.current === reqSeq) {
          setIsSimulating(false);
        }
      }
    },
    [attachStream, closeStream, onError, t]
  );

  const controlLiveRun = useCallback(
    async (action: 'pause' | 'resume' | 'stop') => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      try {
        const resp = await apiFetch(
          `/api/v1/pipeline/runs/${encodeURIComponent(runId)}/${action}`,
          { method: 'POST' }
        );
        if (!resp.ok) {
          throw new Error(t('errors.controlRunStatus', { action, status: resp.status }));
        }
        const snap = (await resp.json()) as LiveRunSnapshot;
        setLiveRun(snap);
        if (action === 'resume') {
          attachStream(snap.runId);
        } else if (action === 'stop') {
          closeStream();
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : t('errors.controlRun', { action }));
      }
    },
    [attachStream, closeStream, onError, t]
  );

  const refreshLatestRun = useCallback(async () => {
    try {
      const latestResp = await apiFetch('/api/v1/pipeline/runs/latest');
      if (latestResp.ok) {
        const latestData = (await latestResp.json()) as { run: LiveRunSnapshot | null };
        if (latestData.run) {
          activeRunIdRef.current = latestData.run.runId;
          setLiveRun(latestData.run);
        }
      }
    } catch {
      // Non-fatal background refresh
    }
  }, []);

  const loadLatestRunAndAttach = useCallback(async () => {
    const latestResp = await apiFetch('/api/v1/pipeline/runs/latest');
    if (latestResp.ok) {
      const latestData = (await latestResp.json()) as { run: LiveRunSnapshot | null };
      if (latestData.run) {
        activeRunIdRef.current = latestData.run.runId;
        setLiveRun(latestData.run);
        if (latestData.run.status === 'running') {
          attachStream(latestData.run.runId);
        }
      }
    }
  }, [attachStream]);

  return {
    liveRun,
    isSimulating,
    startLiveRun,
    controlLiveRun,
    refreshLatestRun,
    loadLatestRunAndAttach,
    closeStream,
  };
}
