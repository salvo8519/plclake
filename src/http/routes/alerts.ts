import type { Router } from 'express';
import { OPTIONAL_FEATURES } from '../../config/features.ts';
import type { HttpContext } from '../context.ts';
import { getRequestContext, logInternalError } from '../requestInput.ts';

/** Notifications and alerting: channels, rules, alert events, SMTP diagnostics and the Mailpit inbox. */
export function registerAlertRoutes(apiRouter: Router, ctx: HttpContext): void {
  const { alertEngine, authAuditManager, resolveActor, requireScope, requireFeature, probeRateLimit } = ctx;
  const mailInboxEnabled = requireFeature(OPTIONAL_FEATURES.mailInbox);
  const isPolicyBlocked = (error: string | null | undefined): boolean =>
    Boolean(
      error &&
        (error.includes('SSRF_BLOCKED') ||
          error.startsWith('Invalid Mailpit URL') ||
          error.startsWith('Mailpit URL') ||
          error.startsWith('Mailpit Web UI'))
    );

  apiRouter.get('/alerts', requireScope('read'), (req, res) => {
    // Chat and incident webhook URLs usually embed their own access token (Slack, Teams), so
    // the full URL is shown only to callers allowed to change the channels, the same check as
    // PUT /alerts/channels; everyone else sees its scheme and host.
    const grantedScope = String(res.getHeader('X-Auth-Scope') ?? '');
    const { actorRole } = resolveActor(req);
    const isUserRole = actorRole === 'admin' || actorRole === 'operator' || actorRole === 'viewer';
    const canManageChannels =
      grantedScope === 'anonymous' ||
      (grantedScope === 'admin' &&
        (!isUserRole || authAuditManager.getPermissionsForRole(actorRole).canManageAlerts));
    res.json(alertEngine.getPublicState({ revealWebhookUrl: canManageChannels }));
  });

  apiRouter.put('/alerts/channels', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const updated = await alertEngine.updateChannels({
        smtp: req.body?.smtp,
        webhook: req.body?.webhook,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update notification channels',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/alerts/rules', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const saved = await alertEngine.upsertRule(req.body ?? {});
      res.status(req.body?.id ? 200 : 201).json(saved);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save alert rule',
        tier,
        requestId,
      });
    }
  });

  apiRouter.delete('/alerts/rules/:id', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    const removed = await alertEngine.deleteRule(req.params.id);
    if (!removed.deleted) {
      res.status(404).json({ error: 'Alert rule not found', tier, requestId });
      return;
    }
    res.json(removed);
  });

  apiRouter.post('/alerts/test-channel', probeRateLimit, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    const channel = req.body?.channel === 'webhook' ? 'webhook' : 'email';
    try {
      const outcome = await alertEngine.testChannel(channel, {
        recipient: typeof req.body?.recipient === 'string' ? req.body.recipient : undefined,
        webhookUrl: typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl : undefined,
      });
      res.status(outcome.status !== 'sent' && isPolicyBlocked(outcome.error) ? 502 : 200).json({ outcome });
    } catch (err) {
      logInternalError(err, 'Alert channel test failed', requestId);
      res.status(500).json({
        error: 'Alert channel test failed',
        tier,
        requestId,
      });
    }
  });

  apiRouter.post('/alerts/events/:id/ack', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    const { actor } = resolveActor(req);
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    const event = await alertEngine.acknowledgeEvent(req.params.id, actor, note);
    if (!event) {
      res.status(404).json({ error: 'Alert event not found', tier, requestId });
      return;
    }
    res.json({ event, state: alertEngine.getPublicState() });
  });

  apiRouter.post('/alerts/events/:id/unack', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    const { actor } = resolveActor(req);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const event = await alertEngine.reopenEvent(req.params.id, actor, reason);
    if (!event) {
      res.status(404).json({ error: 'Alert event not found', tier, requestId });
      return;
    }
    res.json({ event, state: alertEngine.getPublicState() });
  });

  apiRouter.patch('/alerts/events/:id/note', requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    const { actor } = resolveActor(req);
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const event = await alertEngine.updateEventNote(req.params.id, actor, note);
    if (!event) {
      res.status(404).json({ error: 'Alert event not found', tier, requestId });
      return;
    }
    res.json({ event, state: alertEngine.getPublicState() });
  });

  // SMTP Diagnostics & Mailpit REST API Proxy
  apiRouter.post('/alerts/smtp/verify', probeRateLimit, requireScope('admin', 'canManageAlerts'), async (_req, res) => {
    const result = await alertEngine.verifySmtpConnection();
    res.status(!result.reachable && isPolicyBlocked(result.error) ? 502 : 200).json(result);
  });

  apiRouter.post('/alerts/smtp/send-test', probeRateLimit, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const { requestId, tier } = getRequestContext(req, res);
    try {
      const result = await alertEngine.sendDiagnosticEmail({
        recipient: typeof req.body?.recipient === 'string' ? req.body.recipient : undefined,
        subject: typeof req.body?.subject === 'string' ? req.body.subject : undefined,
        body: typeof req.body?.body === 'string' ? req.body.body : undefined,
      });
      res.status(result.outcome.status !== 'sent' && isPolicyBlocked(result.outcome.error) ? 502 : 200).json(result);
    } catch (err) {
      logInternalError(err, 'SMTP diagnostic send failed', requestId);
      res.status(500).json({
        error: 'SMTP diagnostic send failed',
        tier,
        requestId,
      });
    }
  });

  apiRouter.get('/alerts/mailpit/status', mailInboxEnabled, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const apiBaseUrl = typeof req.query.apiBaseUrl === 'string' ? req.query.apiBaseUrl : undefined;
    const result = await alertEngine.fetchMailpitStatus(apiBaseUrl);
    res.status(!result.connected && isPolicyBlocked(result.error) ? 502 : 200).json(result);
  });

  apiRouter.get('/alerts/mailpit/messages', mailInboxEnabled, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 25;
    const query = typeof req.query.query === 'string' ? req.query.query : undefined;
    const apiBaseUrl = typeof req.query.apiBaseUrl === 'string' ? req.query.apiBaseUrl : undefined;
    const result = await alertEngine.fetchMailpitMessages({ limit, query, apiBaseUrl });
    res.status(!result.reachable && isPolicyBlocked(result.error) ? 502 : 200).json(result);
  });

  apiRouter.get('/alerts/mailpit/messages/:id', mailInboxEnabled, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const apiBaseUrl = typeof req.query.apiBaseUrl === 'string' ? req.query.apiBaseUrl : undefined;
    const result = await alertEngine.fetchMailpitMessageDetail(req.params.id, apiBaseUrl);
    res.status(!result.reachable && isPolicyBlocked(result.error) ? 502 : 200).json(result);
  });

  apiRouter.delete('/alerts/mailpit/messages', mailInboxEnabled, requireScope('admin', 'canManageAlerts'), async (req, res) => {
    const apiBaseUrl = typeof req.query.apiBaseUrl === 'string' ? req.query.apiBaseUrl : undefined;
    const result = await alertEngine.clearMailpitInbox(apiBaseUrl);
    res.status(!result.cleared && isPolicyBlocked(result.error) ? 502 : 200).json(result);
  });
}
