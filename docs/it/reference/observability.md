---
source: reference/observability.md
source_hash: a4d8238383ff
---
# Osservabilità

<!-- content: owner TBD -->

<!-- BEGIN GENERATED: metrics -->

| Metrica | Tipo | Etichette | Descrizione |
| --- | --- | --- | --- |
| `telemetry_process_uptime_seconds` | gauge | `site_id` | Platform process uptime in seconds |
| `telemetry_process_memory_rss_bytes` | gauge | `site_id` | Resident set memory in bytes |
| `telemetry_process_heap_used_bytes` | gauge | `site_id` | V8 heap used in bytes |
| `telemetry_db_connected` | gauge | `site_id` | PostgreSQL connection status (1=connected, 0=file-fallback) |
| `telemetry_active_connections_total` | gauge | `site_id` | Configured OT/PLC connections |
| `telemetry_feature_rows_stored` | gauge | `site_id` | Current ML feature windows stored |
| `telemetry_plant_oee_availability_pct` | gauge | `site_id` | Latest aggregate plant OEE availability percentage |
| `telemetry_plant_fault_windows_total` | gauge | `site_id` | Latest anomalous/fault feature windows observed |
| `telemetry_events_ingested_total` | counter | `site_id` | Total valid telemetry events ingested via API |
| `telemetry_events_quarantined_total` | counter | `site_id` | Total malformed telemetry events quarantined |
| `telemetry_alerts_dispatched_total` | counter | `site_id`, `channel`, `status` | Total alert deliveries attempted by channel and status |
| `telemetry_http_requests_total` | counter | `site_id`, `method`, `route`, `status_class` | Total HTTP requests handled by method, route, and status class |
| `telemetry_http_request_duration_ms` | histogram | `site_id`, `le` | HTTP request latency histogram in milliseconds |

<!-- END GENERATED -->
