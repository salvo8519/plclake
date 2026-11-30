# Observability

The health endpoints and Prometheus metrics of the PLCLake server. How to use them day to day,
with alert conditions and logs, is described in [Operations](../guides/operations.md).

## Health endpoints

None of them needs a credential.

| Endpoint | Use | Answer |
| --- | --- | --- |
| `/healthz` | Liveness probe | 200 with `status: alive` while the process runs; the database is not checked |
| `/readyz` | Readiness probe | 200 with `status: ready`, `storageMode` and `dbConnected`; 503 with `status: database_unavailable` when a configured database does not answer, or `status: shutting_down` during a stop |
| `/api/v1/health` | Status page, scripts | Version, environment, storage status and the id and state of the latest run |
| `/api/v1/version` (also `/version`) | Inventory | Release, API contract, build commit and time, site id |

`/readyz` only pings the database, so it can be called every few seconds. Without
`DATABASE_URL` the server runs on local files and `/readyz` answers 200 with
`storageMode: file-fallback`.

## Metrics endpoint

`/metrics` and `/api/v1/metrics` serve the same Prometheus text exposition. Whether they need a
credential depends on `METRICS_AUTH_REQUIRED`, which is why the operations table shows no scope
for them:

| `METRICS_AUTH_REQUIRED` | `NODE_ENV=production` | Other environments |
| --- | --- | --- |
| unset | Credential required | Open |
| `true` | Credential required | Credential required |
| `false` | Open | Open |

When required, the endpoint accepts the same credentials as the API operations with the `read`
or `edge` scope, sent as `Authorization: Bearer` (the usual Prometheus setting) or as
`X-API-Key`:

- a machine key or environment key of any scope (`edge`, `read` or `admin`);
- a console session of any role, or a user signed in through the identity proxy;
- a personal API token with the `read`, `edge` or `admin` scope. As on the API, the token holds
  no more than its owner's current role: a token whose only scope is `admin` stops working on
  `/metrics` when its owner loses the `admin` or `operator` role.

A missing, unknown, expired or revoked credential gets 401; a valid token without a usable scope
gets 403. With `METRICS_AUTH_REQUIRED=true` the credential is required even where API
authentication is off (outside production).

Set `METRICS_AUTH_REQUIRED=false` in production only when nothing but the scraper can reach the
endpoint.

## Metrics

Every metric carries the `site_id` label, from `PLANT_SITE_ID`. Notes on reading them:

- `telemetry_plant_oee_availability_pct` and `telemetry_plant_fault_windows_total` are computed
  at each scrape from the feature windows of the latest run snapshot, not from the database.
  Availability is the share of window time not spent in `FAULT`, as in the
  [daily KPI view](dataset-schema.md#bi-views).
- The `route` label of `telemetry_http_requests_total` is the request path with ids replaced by
  `:id`; the number of route series is bounded, and paths beyond the bound are counted under
  `/other`. `status_class` is `2xx`, `4xx`, `5xx` and so on.
- `telemetry_http_request_duration_ms` is one histogram for all routes together (buckets in the
  `le` label).
- Counters start from zero at every restart of the server; use `rate()` or `increase()`.

<!-- BEGIN GENERATED: metrics -->

| Metric | Type | Labels | Description |
| --- | --- | --- | --- |
| `telemetry_process_uptime_seconds` | gauge | `site_id` | Platform process uptime in seconds |
| `telemetry_process_memory_rss_bytes` | gauge | `site_id` | Resident set memory in bytes |
| `telemetry_process_heap_used_bytes` | gauge | `site_id` | V8 heap used in bytes |
| `telemetry_db_connected` | gauge | `site_id` | PostgreSQL connection status (1=connected, 0=file-fallback) |
| `telemetry_active_connections_total` | gauge | `site_id` | Configured OT/PLC connections |
| `telemetry_feature_rows_stored` | gauge | `site_id` | Current ML feature windows stored |
| `telemetry_plant_oee_availability_pct` | gauge | `site_id` | Availability over the latest windows, from readings with a known machine state (absent when none is known) |
| `telemetry_plant_fault_windows_total` | gauge | `site_id` | Latest anomalous/fault feature windows observed |
| `telemetry_events_ingested_total` | counter | `site_id` | Total valid telemetry events ingested via API |
| `telemetry_events_quarantined_total` | counter | `site_id` | Total malformed telemetry events quarantined |
| `telemetry_audit_log_entries` | gauge | `site_id` | Audit entries stored (PostgreSQL table, or the local file without a database), refreshed at most hourly |
| `telemetry_persistence_failures_total` | counter | `site_id`, `store` | Durable writes that failed, by store (audit_log, audit_retention, auth_users, role_permissions, api_tokens; with a _file suffix for the local files that are the only store without PostgreSQL); the data may be lost |
| `telemetry_alerts_dispatched_total` | counter | `site_id`, `channel`, `status` | Total alert deliveries attempted by channel and status |
| `telemetry_http_requests_total` | counter | `site_id`, `method`, `route`, `status_class` | Total HTTP requests handled by method, route, and status class |
| `telemetry_http_request_duration_ms` | histogram | `site_id`, `le` | HTTP request latency histogram in milliseconds |

<!-- END GENERATED -->
