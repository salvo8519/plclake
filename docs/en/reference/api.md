# API reference

Every operation of the PLCLake HTTP API, from the OpenAPI 3.1 document
(<!-- BEGIN GENERATED: api-operation-count -->68<!-- END GENERATED --> operations), with the
credential each one needs. For worked examples see [Extraction](../data/extraction.md) and
[API keys and users](../guides/api-keys-and-users.md).

## The OpenAPI document

| What | Where |
| --- | --- |
| Interactive reference of a running installation | `<base URL>/api/v1/docs?lang=en` (or `?lang=it`); `/docs` redirects there |
| OpenAPI document of a running installation | `GET <base URL>/api/v1/openapi.json`, in the language of `?lang=`, the language cookie or `Accept-Language` |
| Copies of this release | [openapi.en.json](../api/openapi.en.json), [openapi.it.json](../api/openapi.it.json), [full-screen viewer](../api/scalar.html?lang=en){ target="_blank" } |

The interactive reference of a running installation can also issue a one-hour sandbox key with
its **API Key / Test Auth** button, to try calls from the browser (see
[sandbox keys](../guides/api-keys-and-users.md#sandbox-keys)).

## Authentication

Send the credential in one of these headers; they are equivalent:

```http
X-API-Key: pat_live_...
Authorization: Bearer pat_live_...
X-Gateway-Token: gw_live_...
```

| Credential | Prefix | Issued in | Authorizes |
| --- | --- | --- | --- |
| Personal API token | `pat_live_` | Administration, API Tokens (or the sandbox button, for one hour) | Its scopes, capped by the owner's current role, and the capabilities of that role |
| Machine key | `adm_live_`, `bi_live_`, `gw_live_` | Plant Connections | Its scope (`admin`, `read`, `edge`) only |
| Environment key | Any value | `API_ADMIN_TOKEN`, `API_READ_TOKEN`, `EDGE_GATEWAY_TOKEN` | Its scope only, like a machine key |
| Console session | `sess_` | `POST /api/v1/auth/login` | The scope and capabilities of the user's role |

A credential with the `admin` scope satisfies every scope; `read` and `edge` satisfy only
themselves. How scopes and role capabilities combine is described in
[Credentials and scopes](credentials-and-scopes.md).

Authentication is always enforced when `NODE_ENV=production`. Outside production it is
enforced when `API_ENFORCE_AUTH=true` or when **Ingest API Token Enforcement** in Plant
Connections is set to strict; otherwise requests without a credential are accepted. A
credential that is sent but not valid is rejected in every mode.

| Status | Meaning |
| --- | --- |
| 401 | No credential where one is required, or an unknown, expired or revoked credential (the message says which) |
| 403 | Valid credential without the scope, or without the role capability, the operation needs |
| 429 | Rate limit exceeded; `Retry-After` gives the seconds to wait |

## Validation tiers

Request bodies are validated in one of two tiers, chosen per request with the `X-Validation-Mode`
header or the `?mode=` query parameter (the query wins when both are present):

| Tier | Selected by | Behaviour |
| --- | --- | --- |
| `permissive` | Default, or any value other than `strict` | Accepts camelCase alternatives (`machineId` for `machine_id`) and unknown extra fields |
| `strict` | `X-Validation-Mode: strict` or `?mode=strict` | The body must match the strict schema of the OpenAPI document exactly; otherwise `400` with the list of problems |

For telemetry batches the difference is described in
[The telemetry envelope](../concepts/telemetry-envelope.md#permissive-and-strict-validation).
The tier used is returned in the `X-API-Validation-Tier` response header.

## Response headers

| Header | Content |
| --- | --- |
| `X-Request-Id` | Correlation id: yours if you sent a short `X-Request-Id`, otherwise a new one. It also appears in error bodies and logs |
| `X-API-Validation-Tier` | `permissive` or `strict` |
| `API-Version`, `X-API-Contract` | Release and API contract of the server |
| `X-Auth-Scope` | Scope the request was authorized with |
| `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` | On rate-limited operations: limit per client address and minute, calls left, reset time (Unix seconds) |

## Deprecated /api alias

Every operation is also reachable without the version, under `/api/...` instead of
`/api/v1/...`. This alias is deprecated: its responses carry `Deprecation: true`, a `Sunset`
header with the date after which it may be removed, and `X-API-Deprecated`. Use `/api/v1/` in
new integrations and move existing ones before the sunset date.

## Interactive reference

<div class="pl-scalar-frame">
  <iframe
    src="../api/scalar.html?lang=en"
    title="PLCLake OpenAPI reference (EN)"
    style="width: 100%; height: 100%; border: 0;"
    loading="lazy"
  ></iframe>
</div>

## Operations

One row per operation. **Scope** is the API scope the credential needs (`none`: no credential).
**Role capability** is the permission of the role matrix that a person's credential also needs;
machine keys do not need it. **Rate limit** names the limiter shared by the operations in that
group. `GET /api/v1/metrics` shows no scope because its protection depends on
`METRICS_AUTH_REQUIRED` (see [Observability](observability.md)).

<!-- BEGIN GENERATED: api-endpoints -->

| Method | Path | Scope | Role capability | Rate limit | Summary |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/version` | none |  |  | Release version, API contract & build metadata (also mounted at /version) |
| GET | `/api/v1/health` | none |  |  | Service health & active run heartbeat |
| GET | `/healthz` | none |  |  | Kubernetes / Docker liveness probe |
| GET | `/readyz` | none |  |  | Kubernetes / Docker readiness probe |
| GET | `/api/v1/metrics` | none |  |  | Prometheus OpenMetrics exposition endpoint (also mounted at /metrics) |
| GET | `/api/v1/auth/whoami` | none |  |  | Verify active Bearer / X-API-Key credential & granted scope |
| GET | `/api/v1/catalog/machines` | `read` |  |  | List all PLC & industrial meter catalog profiles (scope: read) |
| POST | `/api/v1/catalog/machines` | `admin` | `canWriteConfig` |  | Register or parameterize a PLC profile in the catalog (scope: admin) |
| GET | `/api/v1/catalog/machines/{typeId}` | `read` |  |  | Retrieve a single PLC profile specification (scope: read) |
| DELETE | `/api/v1/catalog/machines/{typeId}` | `admin` | `canWriteConfig` |  | Delete custom PLC profile or reset built-in preset (scope: admin) |
| POST | `/api/v1/catalog/machines/{typeId}/preview-output` | `read` |  |  | Preview the telemetry envelope, feature window, and BA KPI output of a PLC profile (scope: read) |
| POST | `/api/v1/ingest/batch` | `edge` |  | `ingest` | Ingest normalized Common Telemetry Envelope batches |
| GET | `/api/v1/ingest/quarantine` | `read` |  |  | List quarantined telemetry events (scope: read) |
| GET | `/api/v1/edge/config` | `edge` |  |  | Edge gateway configuration sync (connections and settings) |
| GET | `/api/v1/connections` | `read` |  |  | List configured PLC & industrial meter endpoints (scope: read) |
| POST | `/api/v1/connections` | `admin` | `canWriteConfig` |  | Create or update a PLC/Meter endpoint (scope: admin) |
| PUT | `/api/v1/connections/settings` | `admin` | `canWriteConfig` |  | Update plant OT/IT deployment topology & auth policy (scope: admin) |
| POST | `/api/v1/connections/gateway-token/rotate` | `admin` | `canWriteConfig` | `key-rotate` | Issue or rotate Edge Gateway Bearer token (scope: admin) |
| POST | `/api/v1/connections/api-keys/rotate` | `admin` | `canWriteConfig`, `canManageUsers` (admin keys only) | `key-rotate` | Issue or rotate scoped API key (`edge`, `read`, `admin`) (scope: admin) |
| POST | `/api/v1/connections/{id}/probe` | `admin` | `canWriteConfig` | `probe` | Run SSRF-hardened TCP/HTTP reachability & RTT probe (scope: admin) |
| POST | `/api/v1/connections/{id}/send-test-batch` | `admin` | `canWriteConfig` |  | Check a test envelope against the ingestion rules without storing it (scope: admin) |
| DELETE | `/api/v1/connections/{id}` | `admin` | `canWriteConfig` |  | Remove a configured PLC/Meter endpoint (scope: admin) |
| GET | `/api/v1/connections/deploy-bundle` | `admin` | `canWriteConfig` |  | Generate On-Premise Docker Compose, Edge config & installer script (scope: admin) |
| GET | `/api/v1/job/config` | `read` |  |  | Retrieve the active Dataset Builder & storage job policy (scope: read) |
| PUT | `/api/v1/job/config` | `admin` | `canWriteConfig` |  | Update & persist the Dataset Builder and storage job policy (scope: admin) |
| POST | `/api/v1/pipeline/runs` | `admin` | `canControlSimulation` | `run-create` | Start real-time multi-domain telemetry simulation stream (scope: admin) |
| GET | `/api/v1/pipeline/runs/latest` | `read` |  |  | Fetch latest run snapshot (feature windows, logs, quarantine, tiering) (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}` | `read` |  |  | Fetch a run snapshot by id (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}/stream` | `read` |  |  | Stream run snapshots as Server-Sent Events (scope: read) |
| POST | `/api/v1/pipeline/runs/{id}/pause` | `admin` | `canControlSimulation` |  | Pause active simulation stream (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/resume` | `admin` | `canControlSimulation` |  | Resume paused simulation stream (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/stop` | `admin` | `canControlSimulation` |  | Stop active or paused simulation stream (scope: admin) |
| GET | `/api/v1/ba/kpi` | `read` |  |  | Query daily OEE, energy (kWh) & gas volume (Nm3) KPIs (scope: read) |
| GET | `/api/v1/features` | `read` |  |  | Query granular 1/5/15-minute feature windows in JSON, CSV, or NDJSON (scope: read) |
| GET | `/api/v1/datasets` | `read` |  |  | List cold-tier Parquet and archived datasets from Garage S3 and local archive (scope: read) |
| POST | `/api/v1/datasets/snapshot` | `admin` | `canWriteConfig` |  | Create a local cold-archive dataset snapshot from current feature windows (scope: admin) |
| GET | `/api/v1/datasets/{id}/download` | `read` |  |  | Download a cold-tier Parquet, NDJSON, or CSV dataset artifact (scope: read) |
| GET | `/api/v1/alerts` | `read` |  |  | Fetch SMTP/Mailpit channel config, Webhook config, alert rules, and recent events (scope: read) |
| PUT | `/api/v1/alerts/channels` | `admin` | `canManageAlerts` |  | Update SMTP / Mailpit and HTTP Webhook notification channels (scope: admin) |
| POST | `/api/v1/alerts/rules` | `admin` | `canManageAlerts` |  | Create or update a telemetry threshold alert rule (scope: admin) |
| DELETE | `/api/v1/alerts/rules/{id}` | `admin` | `canManageAlerts` |  | Delete a telemetry threshold alert rule (scope: admin) |
| POST | `/api/v1/alerts/events/{id}/ack` | `admin` | `canManageAlerts` |  | Acknowledge an alert event with an optional note (scope: admin) |
| POST | `/api/v1/alerts/events/{id}/unack` | `admin` | `canManageAlerts` |  | Reopen an acknowledged alert event with an optional reason (scope: admin) |
| PATCH | `/api/v1/alerts/events/{id}/note` | `admin` | `canManageAlerts` |  | Update the operator note of an alert event (scope: admin) |
| POST | `/api/v1/alerts/test-channel` | `admin` | `canManageAlerts` | `probe` | Send a live test email via SMTP/Mailpit or HTTP POST via Webhook (scope: admin) |
| POST | `/api/v1/alerts/smtp/verify` | `admin` | `canManageAlerts` | `probe` | Verify active SMTP server TCP/EHLO/AUTH handshake (scope: admin) |
| POST | `/api/v1/alerts/smtp/send-test` | `admin` | `canManageAlerts` | `probe` | Send a custom diagnostic test email via configured SMTP settings (scope: admin) |
| GET | `/api/v1/alerts/mailpit/status` | `admin` | `canManageAlerts` |  | Query Mailpit API connection status, queue depth, and runtime stats (scope: admin) |
| GET | `/api/v1/alerts/mailpit/messages` | `admin` | `canManageAlerts` |  | Query captured test emails from Mailpit REST API (scope: admin) |
| DELETE | `/api/v1/alerts/mailpit/messages` | `admin` | `canManageAlerts` |  | Clear all captured messages in Mailpit inbox (scope: admin) |
| GET | `/api/v1/alerts/mailpit/messages/{id}` | `admin` | `canManageAlerts` |  | Inspect a single Mailpit message body, HTML, and headers (scope: admin) |
| POST | `/api/v1/auth/logout` | none |  |  | Revoke the current session token |
| GET | `/api/v1/auth/policy` | none |  |  | Sign-in notice, idle timeout and minimum password length (public) |
| POST | `/api/v1/auth/password` | none |  | `login` | Change the password of the signed-in user (console session) |
| GET | `/api/v1/auth/me` | none |  |  | Current session user, auth enforcement flag and role permissions |
| POST | `/api/v1/auth/login` | none |  | `login` | Authenticate operator with email & password to issue revocable session token |
| GET | `/api/v1/users` | `admin` | `canManageUsers` |  | List RBAC operator accounts (scope: admin) |
| POST | `/api/v1/users` | `admin` | `canManageUsers` |  | Create a new RBAC user (admin / operator / viewer) (scope: admin) |
| PATCH | `/api/v1/users/{id}` | `admin` | `canManageUsers` |  | Update the role, status, name or password of a user (scope: admin) |
| POST | `/api/v1/users/{id}/sessions/end` | `admin` | `canManageUsers` |  | End every console session of a user (scope: admin) |
| GET | `/api/v1/audit/logs` | `read` | `view:audit` |  | Query the audit log (JSON or CSV) (scope: read) |
| GET | `/api/v1/roles/permissions` | `read` |  |  | Get the configurable role permissions matrix (menu views & capabilities per role) (scope: read) |
| PUT | `/api/v1/roles/permissions` | `admin` | `canManageUsers` |  | Update the role permissions matrix for operator and viewer roles (admin stays locked to full access) (scope: admin) |
| GET | `/api/v1/tokens` | `admin` | `canManageUsers` |  | List managed API keys and usage telemetry (secrets never returned) (scope: admin) |
| POST | `/api/v1/tokens` | `admin` | `canManageUsers` | `key-rotate` | Issue a new scoped X-API-Key (returned once, stored encrypted at rest) (scope: admin) |
| POST | `/api/v1/tokens/sandbox` | none |  | `login` | Mint a short-lived 1-hour sandbox X-API-Key for Scalar or integration testing |
| POST | `/api/v1/tokens/{id}/rotate` | `admin` | `canManageUsers` | `key-rotate` | Atomically rotate an API key (revokes previous key and returns new secret once) (scope: admin) |
| DELETE | `/api/v1/tokens/{id}` | `admin` | `canManageUsers` |  | Immediately revoke an API key (scope: admin) |

<!-- END GENERATED -->
