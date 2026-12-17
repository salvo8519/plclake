import type { NextFunction, Request, Response, Router } from 'express';
import { findMachineIdOwner } from '../../utils/machineIds.ts';
import {
  ConnectionUpsertPermissiveSchema,
  ConnectionUpsertStrictSchema,
  formatZodIssues,
  NetworkSettingsPermissiveSchema,
  NetworkSettingsStrictSchema,
  ScopedKeyRotateRequestSchema,
} from '../../apiSchemas.ts';
import { resolveMachineSpec } from '../../machineCatalog.ts';
import { validateEventChannels } from '../../simulationRunner.ts';
import type { NetworkDeploymentSettings, PlcConnection } from '../../types/pipeline.ts';
import {
  getRequestContext,
  logInternalError,
  normalizePermissiveConnectionInput,
} from '../requestInput.ts';
import { withName } from '../../utils/asyncRouter.ts';
import type { HttpContext } from '../context.ts';

/**
 * A connection must name a machine type of the PLC catalog and, when it sets its tag bindings,
 * map the primary channel of that type. Without it the ingest API quarantines every reading
 * of the machine (missing_primary_metric), and the plant notices only in the gateway log.
 * Returns the reason to refuse the connection, or null.
 */
export function primaryChannelProblem(
  payload: Partial<PlcConnection>,
  existing: PlcConnection | undefined,
  getProfile: (typeId: string) => { typeId: string; primaryKey: string } | null
): string | null {
  const machineType = payload.machineType ?? existing?.machineType;
  if (!machineType) return null;
  const profile = getProfile(machineType);
  if (!profile) {
    return `Machine type "${machineType}" is not in the PLC catalog. Choose a catalog type, or add a custom type with its primary channel in the PLC catalog first.`;
  }
  const bindings = payload.tagBindings;
  if (!bindings || bindings.length === 0) return null;
  if (bindings.some((b) => b.targetMetric?.trim() === profile.primaryKey)) return null;
  return `Machine type "${profile.typeId}" needs a tag bound to its primary channel "${profile.primaryKey}". Without it every reading of this machine is quarantined (missing_primary_metric). Bind the tag that measures ${profile.primaryKey}, or choose the machine type whose primary channel this machine measures.`;
}

/** Plant OT/IT connections: network settings, gateway and scoped key rotation, endpoints, probes, test batches and the on-premise deploy bundle. */
export function registerConnectionRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { connectionManager, requireScope, probeRateLimit, keyRotateRateLimit } = ctx;

  apiRouter.get('/connections', requireScope('read'), (_req, res) => {
    res.json(connectionManager.getPublicState());
  });

  apiRouter.put('/connections/settings', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const schema = tier === 'strict' ? NetworkSettingsStrictSchema : NetworkSettingsPermissiveSchema;
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: `Validation failed (${tier})`,
          tier,
          requestId,
          issues: formatZodIssues(parsed.error),
        });
        return;
      }
      const updated = await connectionManager.updateSettings(
        parsed.data as Partial<NetworkDeploymentSettings>
      );
      res.json(updated);
    } catch (err) {
      logInternalError(err, 'Failed to update network deployment settings', requestId);
      res.status(500).json({
        error: 'Failed to update network deployment settings',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/connections/gateway-token/rotate', keyRotateRateLimit, requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const rotated = await connectionManager.rotateGatewayToken();
      res.json(rotated);
    } catch (err) {
      logInternalError(err, 'Failed to rotate gateway token', requestId);
      res.status(500).json({
        error: 'Failed to rotate gateway token',
        tier,
        requestId,
      });
    }
  });

  // Rotating the admin machine key mints a credential with full administrative power, so it also
  // needs the user-management permission: config rights alone must not become a path to admin.
  const requireAdminKeyRotationRights = requireScope('admin', 'canManageUsers');
  apiRouter.post(
    '/connections/api-keys/rotate',
    keyRotateRateLimit,
    requireScope('admin', 'canWriteConfig'),
    withName(
      (req: Request, res: Response, next: NextFunction) =>
        req.body?.scope === 'admin' ? requireAdminKeyRotationRights(req, res, next) : next(),
      'requireScope(admin, canManageUsers) if scope=admin'
    ),
    async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const parsed = ScopedKeyRotateRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: 'Specify scope as one of: edge, read, admin.',
          tier,
          requestId,
          issues: formatZodIssues(parsed.error),
        });
        return;
      }
      const rotated = await connectionManager.rotateScopedKey(parsed.data.scope);
      res.json(rotated);
    } catch (err) {
      logInternalError(err, 'Failed to rotate scoped API key', requestId);
      res.status(500).json({
        error: 'Failed to rotate scoped API key',
        tier,
        requestId,
      });
    }
  }
  );

  apiRouter.post('/connections', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const schema = tier === 'strict' ? ConnectionUpsertStrictSchema : ConnectionUpsertPermissiveSchema;
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: `Validation failed (${tier})`,
          tier,
          requestId,
          issues: formatZodIssues(parsed.error),
        });
        return;
      }
      const payload =
        tier === 'strict'
          ? (parsed.data as Partial<PlcConnection>)
          : normalizePermissiveConnectionInput(parsed.data as Record<string, unknown>);
      const existing = payload.id ? connectionManager.getConnection(payload.id) : undefined;
      const problem = primaryChannelProblem(payload, existing, (typeId) => ctx.plcCatalogManager.getProfile(typeId));
      if (problem) {
        res.status(422).json({ error: problem, tier, requestId });
        return;
      }
      const machineId = payload.machineId ?? existing?.machineId ?? '';
      const owner = findMachineIdOwner(machineId, connectionManager.getPublicState().connections, payload.id);
      if (owner) {
        res.status(409).json({
          error: `Machine id "${machineId.trim()}" is already used by connection "${owner.name}" (${owner.id}). Each connection needs its own machine id: two devices with the same id are merged into the same windows. A machine with two devices gets one id per device, for example PRESS-01 and PRESS-01-ENERGY.`,
          conflictingConnectionId: owner.id,
          tier,
          requestId,
        });
        return;
      }
      const saved = await connectionManager.upsertConnection(payload);
      res.status(payload.id ? 200 : 201).json(saved);
    } catch (err) {
      logInternalError(err, 'Failed to save connection', requestId);
      res.status(500).json({
        error: 'Failed to save connection',
        tier,
        requestId,
      });
    }
  });

  apiRouter.delete('/connections/:id', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const removed = await connectionManager.deleteConnection(req.params.id);
      if (!removed.deleted) {
        res.status(404).json({ error: 'Connection not found', tier, requestId });
        return;
      }
      res.json(removed);
    } catch (err) {
      logInternalError(err, 'Failed to delete connection', requestId);
      res.status(500).json({
        error: 'Failed to delete connection',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/connections/:id/probe', probeRateLimit, requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const probe = await connectionManager.probeConnection(req.params.id);
      if (!probe) {
        res.status(404).json({ error: 'Connection not found', tier, requestId });
        return;
      }
      res.json({ probe, state: connectionManager.getPublicState() });
    } catch (err) {
      logInternalError(err, 'Connection probe failed', requestId);
      res.status(500).json({
        error: 'Connection probe failed',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/connections/:id/send-test-batch', requireScope('admin', 'canWriteConfig'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const conn = connectionManager.getConnection(req.params.id);
      if (!conn) {
        res.status(404).json({ error: 'Connection not found', tier, requestId });
        return;
      }
      const spec = resolveMachineSpec(conn.machineType);
      const envelope = {
        event_id: `gw-test-${conn.machineId}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        machine_id: conn.machineId,
        line_id: conn.lineId,
        machine_type: conn.machineType,
        domain: spec.domain,
        level: 'INFO',
        error_code: null,
        metrics: {
          temp_c: Number((spec.tempNominalC + 0.8).toFixed(2)),
          [spec.primaryKey]: Number(spec.primaryNominal.toFixed(2)),
          [spec.secondaryKey]: Number(spec.secondaryNominal.toFixed(3)),
        },
        source_protocol: conn.protocol,
        source_host: `${conn.host}:${conn.port}`,
      };

      // A test envelope is checked with the same channel rules as real ingestion but never
      // stored: synthetic readings must not enter the plant's data, KPIs or datasets.
      const check = validateEventChannels(conn.machineType, envelope.metrics);
      const result = {
        runId: 'test-not-stored',
        accepted: check.ok ? 1 : 0,
        deduplicated: 0,
        quarantined: check.ok ? 0 : 1,
        ...(check.ok ? {} : { reason: check.reason, detail: check.detail }),
      };

      res.status(202).json({
        result,
        envelope,
        state: connectionManager.getPublicState(),
      });
    } catch (err) {
      logInternalError(err, 'Test batch dispatch failed', requestId);
      res.status(500).json({
        error: 'Test batch dispatch failed',
        tier,
        requestId,
      });
    }
  });

  apiRouter.get('/connections/deploy-bundle', requireScope('admin', 'canWriteConfig'), (_req, res) => {
    res.json(connectionManager.buildDeployBundle());
  });
}
