import express, { type Express, type Request, type Response, type Router } from 'express';
import { resolvePlantTimeZone } from '../../config/plantTimeZone.ts';
import { generateOpenApiSpec } from '../../apiSchemas.ts';
import {
  API_CONTRACT,
  APP_NAME,
  APP_VERSION,
  buildRuntimeVersionInfo,
} from '../../config/appMeta.ts';
import { isMetricsAuthRequired } from '../../config/runtimeEnv.ts';
import { resolveSiteId } from '../../logger.ts';
import { metricsRegistry } from '../../observability.ts';
import { forwardAsyncErrors } from '../../utils/asyncRouter.ts';
import { getRequestContext, resolveRequestLanguage } from '../requestInput.ts';
import type { HttpContext } from '../context.ts';

export type PrometheusMetricsHandler = (req: Request, res: Response) => Promise<void>;

/** Prometheus OpenMetrics payload builder and scrape handler (optionally authenticated). */
export function createPrometheusMetricsHandler(ctx: HttpContext): PrometheusMetricsHandler {
  const { dbStore, runManager, connectionManager, requireScope } = ctx;

  const buildPrometheusMetricsText = async (): Promise<string> => {
    const storageHealth = await dbStore.getHealthStatus();
    const latestSnap = runManager.getLatestSnapshot();
    const features = latestSnap?.features ?? [];
    const activeConns = connectionManager.getPublicState().connections.length;

    // Availability is weighted by the readings whose machine state is known; windows without any
    // known state do not count (reporting 100 % for them would hide that the state is unmapped).
    let knownStateSamples = 0;
    let weightedAvailability = 0;
    let faultWindows = 0;
    for (const f of features) {
      if (f.availability_pct !== null && f.availability_pct !== undefined) {
        const weight = Math.max(1, f.state_known_count ?? 1);
        knownStateSamples += weight;
        weightedAvailability += weight * f.availability_pct;
      }
      if (f.fault_count > 0 || f.is_anomalous_window > 0) {
        faultWindows += 1;
      }
    }
    const oeePct =
      knownStateSamples > 0 ? Number((weightedAvailability / knownStateSamples).toFixed(2)) : null;

    return metricsRegistry.renderPrometheusText({
      dbConnected: storageHealth.connected,
      activeConnectionsCount: activeConns,
      featureRowsStored: storageHealth.featureRowsStored ?? features.length,
      plantOeeAvailabilityPct: oeePct,
      plantFaultWindows: faultWindows,
    });
  };

  // When protected, /metrics accepts the same credentials as the API read and edge routes:
  // sessions, personal tokens (capped by the owner's current role) and the admin, read and edge
  // machine keys. Unlike API routes it refuses anonymous scrapes even when API authentication is
  // not enforced, because METRICS_AUTH_REQUIRED=true is an explicit request for a credential.
  const metricsGuard = requireScope(['read', 'edge'], { credentialRequired: true });

  // Prometheus OpenMetrics scrape endpoint
  const servePrometheusMetrics = async (req: Request, res: Response) => {
    if (isMetricsAuthRequired()) {
      // The guard either calls next() or answers 401/403 itself (which finishes the response).
      const admitted = await new Promise<boolean>((resolve) => {
        res.once('finish', () => resolve(false));
        metricsGuard(req, res, () => resolve(true));
      });
      if (!admitted) return;
    }
    const payload = await buildPrometheusMetricsText();
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(payload);
  };

  return servePrometheusMetrics;
}

/** Kubernetes / Docker probes, deployment version and the top-level Prometheus endpoint. */
export function registerProbeRoutes(
  app: Express,
  ctx: HttpContext,
  lifecycle: { isShuttingDown: () => boolean; servePrometheusMetrics: PrometheusMetricsHandler }
): void {
  const { dbStore, jobConfig } = ctx;
  const { isShuttingDown, servePrometheusMetrics } = lifecycle;
  // Same guarantee as the API router: a rejected async handler reaches the JSON error handler
  // instead of becoming an unhandled rejection (which terminates the process).
  const probes = forwardAsyncErrors(express.Router());

  // Kubernetes / Docker liveness probe (always 200 while event loop is alive)
  probes.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'alive',
      name: APP_NAME,
      version: APP_VERSION,
      siteId: resolveSiteId(),
      uptimeSec: Number(process.uptime().toFixed(2)),
      timestamp: new Date().toISOString(),
    });
  });

  // Kubernetes / Docker readiness probe (returns 503 during graceful shutdown)
  probes.get('/readyz', async (_req, res) => {
    if (isShuttingDown()) {
      res.status(503).json({
        status: 'shutting_down',
        name: APP_NAME,
        version: APP_VERSION,
        siteId: resolveSiteId(),
        timestamp: new Date().toISOString(),
      });
      return;
    }
    // Readiness must stay O(1): a ping, never a table scan (probes run every few seconds).
    const dbConnected = dbStore.isConfigured() ? await dbStore.ping() : false;
    if (dbStore.isConfigured() && !dbConnected) {
      res.status(503).json({
        status: 'database_unavailable',
        name: APP_NAME,
        version: APP_VERSION,
        siteId: resolveSiteId(),
        timestamp: new Date().toISOString(),
      });
      return;
    }
    res.status(200).json({
      status: 'ready',
      name: APP_NAME,
      version: APP_VERSION,
      siteId: resolveSiteId(),
      storageMode: dbStore.isPostgresActive() ? 'postgres' : 'file-fallback',
      dbConnected,
      timestamp: new Date().toISOString(),
    });
  });

  // Top-level deployment version endpoint (mirrors GET /api/v1/version)
  probes.get('/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      buildRuntimeVersionInfo({
        environment: jobConfig.current.environment,
        plantSiteId: resolveSiteId(),
        plantTimeZone: resolvePlantTimeZone(),
      })
    );
  });

  probes.get('/metrics', (req, res) => servePrometheusMetrics(req, res));

  app.use(probes);
}

/** API-wide middleware (version headers, audit trail of every write) and service endpoints. */
export function registerApiBaseRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { authAuditManager, jobConfig, resolveActor, runManager, dbStore } = ctx;

  apiRouter.use((req, res, next) => {
    const { requestId } = getRequestContext(req, res);
    res.setHeader('API-Version', APP_VERSION);
    res.setHeader('X-API-Contract', API_CONTRACT);
    res.setHeader('Vary', 'X-Validation-Mode');

    // Automatically record Audit Log entries for all state-changing API operations
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.path.startsWith('/ingest/batch') && !req.path.startsWith('/edge/ingest')) {
      // The actor is captured before the handler runs: logout, password changes and token
      // self-revocation invalidate the caller's credential, and resolving it afterwards would
      // record the operation as anonymous.
      const before = resolveActor(req);
      res.on('finish', () => {
        const { actor, actorRole } = before.actor === 'console-anonymous' ? resolveActor(req) : before;
        // Anonymous requests rejected as unauthenticated or aimed at unknown routes are noise an
        // attacker can generate at will: recording them would let anyone rotate real entries out
        // of the bounded local audit trail. Failed logins are still recorded (status 401 with an
        // attempted email), as are every authenticated request and every denial of a known caller.
        const anonymousNoise =
          actor === 'console-anonymous' &&
          (res.statusCode === 404 || (res.statusCode === 401 && req.path !== '/auth/login'));
        if (anonymousNoise) return;
        const attemptedEmail =
          req.path === '/auth/login' && typeof req.body?.email === 'string'
            ? req.body.email.trim().toLowerCase().slice(0, 254)
            : undefined;
        const status: 'ok' | 'denied' | 'error' =
          res.statusCode >= 200 && res.statusCode < 300
            ? 'ok'
            : res.statusCode === 401 || res.statusCode === 403
            ? 'denied'
            : 'error';
        void authAuditManager.recordAudit({
          actor,
          actorRole,
          action: `${req.method} ${req.path}`,
          resource: req.originalUrl,
          status,
          requestId,
          details: { statusCode: res.statusCode, ...(attemptedEmail ? { attemptedEmail } : {}) },
        });
      });
    }
    next();
  });

  apiRouter.get('/openapi.json', (req, res) => {
    const lang = resolveRequestLanguage(req);
    const host = req.get('host');
    const origin = host ? `${req.protocol}://${host}` : undefined;
    res.setHeader('Content-Language', lang);
    res.setHeader('Vary', 'Accept-Language, Cookie');
    res.json(generateOpenApiSpec(origin, lang));
  });

  apiRouter.get('/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      buildRuntimeVersionInfo({
        environment: jobConfig.current.environment,
        plantSiteId: resolveSiteId(),
        plantTimeZone: resolvePlantTimeZone(),
      })
    );
  });

  apiRouter.get('/health', async (_req, res) => {
    const latest = runManager.getLatestSnapshot();
    const storage = await dbStore.getHealthStatus();
    res.json({
      status: 'ok',
      name: APP_NAME,
      version: APP_VERSION,
      environment: jobConfig.current.environment,
      apiVersion: APP_VERSION,
      activeRunId: latest?.runId ?? null,
      activeRunStatus: latest?.status ?? null,
      storage,
      updatedAt: new Date().toISOString(),
    });
  });
}

/** API Prometheus alias and the strict JSON 404 for unmatched API routes (registered last). */
export function registerApiTailRoutes(apiRouter: Router, servePrometheusMetrics: PrometheusMetricsHandler): void {
  apiRouter.get('/metrics', (req, res) => servePrometheusMetrics(req, res));

  // Strict JSON 404 fallback for unmatched API routes (never fall through to SPA HTML)
  apiRouter.use((req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
      tier,
      requestId,
    });
  });
}
