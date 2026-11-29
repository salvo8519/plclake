# API Reference & Scalar OpenAPI 3.1

The OpenAPI 3.1 specification describes every operation of the API (<!-- BEGIN GENERATED: api-operation-count -->60<!-- END GENERATED --> operations), in English and Italian.

- **Preferred Authentication**: `X-API-Key: pat_live_...` (`ApiKeyHeaderAuth`, managed via **Administration → API Tokens** or minted for 1 hour via the live Scalar **API Key / Test Auth** button).
- **Live Interactive Reference**: `http://<host>:3000/api/v1/docs?lang=en`
- **OpenAPI 3.1 JSON (EN)**: [Download `openapi.en.json`](../api/openapi.en.json)
- **Fullscreen Editorial Scalar Viewer (EN)**: [Open Scalar Fullscreen](../api/scalar.html?lang=en){ target="_blank" }

---

## How to Query & Extract Saved Data via REST API

Yes — the REST API is both the **ingestion gateway** (Edge Gateways pushing PLC batches in) and the **query/extraction interface** (Power BI, ERP, Python notebooks, or scripts pulling KPIs, ML windows, raw log buffers, and audit records out). Every protected call sends your key in the `X-API-Key` header (or `Authorization: Bearer pat_live_...`).

### 1. Query Business Analytics KPIs (JSON or CSV)

Queries PostgreSQL view `vw_ba_controllo_gestione_daily` automatically when `DATABASE_URL` is configured (falling back to the active live snapshot in local dev):

```bash
# JSON query with domain, date range, and field projection
curl -sS "http://localhost:3000/api/v1/ba/kpi?domain=manufacturing&fromDate=2026-01-01&toDate=2026-12-31&fields=dt,machine_id,availability_oee_pct,primary_metric_avg" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY"

# CSV export ready for Power BI ("Get Data -> Web") or Excel
curl -sS "http://localhost:3000/api/v1/ba/kpi?format=csv" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY" -o ba_kpi_export.csv
```

### 2. Fetch Live Run Snapshots, ML Feature Windows, Full Log Buffer & Quarantine

```bash
# Latest run snapshot (includes features[], recentLogs[], quarantineRecords[], segments[])
curl -sS "http://localhost:3000/api/v1/pipeline/runs/latest" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY"

# Specific run by ID or real-time Server-Sent Events (SSE) stream
curl -sS "http://localhost:3000/api/v1/pipeline/runs/<runId>" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY"
curl -N "http://localhost:3000/api/v1/pipeline/runs/<runId>/stream" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY"
```

### 3. Push External PLC / Edge Telemetry Batches (Scope: `edge`)

```bash
curl -X POST "http://localhost:3000/api/v1/ingest/batch" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pat_live_YOUR_EDGE_KEY" \
  -d '{
    "events": [
      {
        "event_id": "evt-line01-0001",
        "timestamp": "2026-06-15T10:15:00.000Z",
        "machine_id": "M-01",
        "line_id": "line-01",
        "machine_type": "siemens-s7-1500",
        "domain": "manufacturing",
        "state": "RUNNING",
        "level": "INFO",
        "metrics": { "temp_c": 64.2, "cycle_ms": 945, "vibration_mm_s": 1.42 }
      }
    ]
  }'
```

### 4. Export Immutable Security & Operations Audit Logs

```bash
curl -sS "http://localhost:3000/api/v1/audit?limit=100&format=csv" \
  -H "X-API-Key: pat_live_YOUR_READ_KEY" -o audit_log.csv
```

> **Direct BI / SQL Alternative**: For heavy historical analytics across millions of rows, connect Grafana, Power BI, or DuckDB directly to PostgreSQL (`ml_machine_features`, `vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) or query compacted Parquet partitions on Garage S3. See [Hot/Cold Lakehouse Storage](../concepts/hot-cold-storage.md).

---

<div class="pl-scalar-frame">
  <iframe
    src="../../api/scalar.html?lang=en"
    title="Industrial Telemetry OpenAPI 3.1 Scalar Reference (EN)"
    style="width: 100%; height: 100%; border: 0;"
    loading="lazy"
  ></iframe>
</div>

<!-- BEGIN GENERATED: api-endpoints -->

| Method | Path | Scope | Role capability | Rate limit | Summary |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/version` | none |  |  | Centralized platform release version, API contract & build metadata (also mounted at /version) |
| GET | `/api/v1/health` | none |  |  | Service health & active run heartbeat |
| GET | `/healthz` | none |  |  | Kubernetes / Docker liveness probe |
| GET | `/readyz` | none |  |  | Kubernetes / Docker readiness probe |
| GET | `/api/v1/metrics` | none |  |  | Prometheus OpenMetrics exposition endpoint (also mounted at /metrics) |
| GET | `/api/v1/auth/whoami` | none |  |  | Verify active Bearer / X-API-Key credential & granted scope |
| GET | `/api/v1/catalog/machines` | `read` |  |  | List all PLC & industrial meter catalog profiles (scope: read) |
| POST | `/api/v1/catalog/machines` | `admin` | `canWriteConfig` |  | Register or parameterize a PLC profile in the catalog (scope: admin) |
| GET | `/api/v1/catalog/machines/{typeId}` | `read` |  |  | Retrieve a single PLC profile specification (scope: read) |
| DELETE | `/api/v1/catalog/machines/{typeId}` | `admin` | `canWriteConfig` |  | Delete custom PLC profile or reset built-in preset (scope: admin) |
| POST | `/api/v1/catalog/machines/{typeId}/preview-output` | `read` |  |  | Preview parameterized telemetry, ML window, and BA KPI output (scope: read) |
| POST | `/api/v1/ingest/batch` | `edge` |  | `ingest` | Ingest normalized Common Telemetry Envelope batches |
| GET | `/api/v1/edge/config` | `edge` |  |  | Plug & Play Edge Collector auto-sync configuration |
| GET | `/api/v1/connections` | `read` |  |  | List configured PLC & industrial meter endpoints (scope: read) |
| POST | `/api/v1/connections` | `admin` | `canWriteConfig` |  | Create or update a PLC/Meter endpoint (scope: admin) |
| PUT | `/api/v1/connections/settings` | `admin` | `canWriteConfig` |  | Update corporate OT/IT deployment topology & auth policy (scope: admin) |
| POST | `/api/v1/connections/gateway-token/rotate` | `admin` | `canWriteConfig` | `key-rotate` | Issue or rotate Edge Gateway Bearer token (scope: admin) |
| POST | `/api/v1/connections/api-keys/rotate` | `admin` | `canWriteConfig`, `canManageUsers` (admin keys only) | `key-rotate` | Issue or rotate scoped API key (`edge`, `read`, `admin`) (scope: admin) |
| POST | `/api/v1/connections/{id}/probe` | `admin` | `canWriteConfig` | `probe` | Run SSRF-hardened TCP/HTTP reachability & RTT probe (scope: admin) |
| POST | `/api/v1/connections/{id}/send-test-batch` | `admin` | `canWriteConfig` |  | Dispatch live test envelope through ingest pipeline (scope: admin) |
| DELETE | `/api/v1/connections/{id}` | `admin` | `canWriteConfig` |  | Remove a configured PLC/Meter endpoint (scope: admin) |
| GET | `/api/v1/connections/deploy-bundle` | `admin` | `canWriteConfig` |  | Generate On-Premise Docker Compose, Edge config & installer script (scope: admin) |
| GET | `/api/v1/job/config` | `read` |  |  | Retrieve active Dataset Builder & Lakehouse job policy (scope: read) |
| PUT | `/api/v1/job/config` | `admin` | `canWriteConfig` |  | Update & persist Dataset Builder and Tiering job policy (scope: admin) |
| POST | `/api/v1/pipeline/runs` | `admin` | `canControlSimulation` | `run-create` | Start real-time multi-domain telemetry simulation stream (scope: admin) |
| GET | `/api/v1/pipeline/runs/latest` | `read` |  |  | Fetch latest run snapshot (ML windows, logs, quarantine, tiering) (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}` | `read` |  |  | Fetch a run snapshot by id (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}/stream` | `read` |  |  | Stream run snapshots as Server-Sent Events (scope: read) |
| POST | `/api/v1/pipeline/runs/{id}/pause` | `admin` | `canControlSimulation` |  | Pause active simulation stream (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/resume` | `admin` | `canControlSimulation` |  | Resume paused simulation stream (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/stop` | `admin` | `canControlSimulation` |  | Stop active or paused simulation stream (scope: admin) |
| GET | `/api/v1/ba/kpi` | `read` |  |  | Query daily OEE, energy (kWh) & gas volume (Nm3) KPIs (scope: read) |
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
| GET | `/api/v1/auth/me` | none |  |  | Current session user, auth enforcement flag and role permissions |
| POST | `/api/v1/auth/login` | none |  | `login` | Authenticate operator with email & password to issue revocable session token |
| GET | `/api/v1/users` | `admin` | `canManageUsers` |  | List RBAC operator accounts (scope: admin) |
| POST | `/api/v1/users` | `admin` | `canManageUsers` |  | Create a new RBAC user (admin / operator / viewer) (scope: admin) |
| PATCH | `/api/v1/users/{id}` | `admin` | `canManageUsers` |  | Update the role, status, name or password of a user (scope: admin) |
| GET | `/api/v1/audit/logs` | `read` |  |  | Query immutable Audit Log (JSON or CSV) (scope: read) |
| GET | `/api/v1/roles/permissions` | `read` |  |  | Get configurable ERP Role Permissions Matrix (menu views & capabilities per role) (scope: read) |
| PUT | `/api/v1/roles/permissions` | `admin` | `canManageUsers` |  | Update ERP Role Permissions Matrix for operator and viewer roles (admin stays locked to full access) (scope: admin) |
| GET | `/api/v1/tokens` | `admin` | `canManageUsers` |  | List managed API keys and usage telemetry (secrets never returned) (scope: admin) |
| POST | `/api/v1/tokens` | `admin` | `canManageUsers` | `key-rotate` | Issue a new scoped X-API-Key (returned once, stored encrypted at rest) (scope: admin) |
| POST | `/api/v1/tokens/sandbox` | none |  | `login` | Mint a short-lived 1-hour sandbox X-API-Key for Scalar or integration testing |
| POST | `/api/v1/tokens/{id}/rotate` | `admin` | `canManageUsers` | `key-rotate` | Atomically rotate an API key (revokes previous key and returns new secret once) (scope: admin) |
| DELETE | `/api/v1/tokens/{id}` | `admin` | `canManageUsers` |  | Immediately revoke an API key (scope: admin) |

<!-- END GENERATED -->
