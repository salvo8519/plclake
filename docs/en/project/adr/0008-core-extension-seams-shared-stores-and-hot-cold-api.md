# ADR 0008: Shared PostgreSQL session and rate-limit stores, unified hot/cold data API, and ingestion port seam

Status: Accepted · 2026-12-13 (supersedes [ADR 0007](0007-single-replica-in-memory-sessions.md) when PostgreSQL is configured)

## Context

PLCLake runs as a single-plant on-premise connector whose primary operational dependencies are
Node.js and PostgreSQL. Four operational gaps remained for enterprise single-plant deployments
and for future multi-plant horizontal scaling:

1. Console sessions and rate-limit buckets lived only in process memory (ADR 0007, issue #4),
   so restarting the process signed users out and prevented running multiple API replicas against
   the same PostgreSQL database.
2. Feature window upserts used per-row positional SQL parameters in batches of 50, creating
   unnecessary round-trips under burst ingestion, and BI queries lacked a `site_id` filter and
   composite index for multi-site readiness.
3. Consumers needed both granular hot-tier feature windows (`1/5/15` min) and archived cold-tier
   datasets (Parquet partitions on Garage S3 or local snapshots) over authenticated, audited APIs
   with ready-to-use Power BI and Grafana snippets in the console.
4. `POST /api/v1/ingest/batch` called the embedded in-process aggregator directly without a
   bounded backpressure contract or port boundary for extracting ingestion workers later.

## Decision

1. **Shared PostgreSQL stores (`SessionStore` and `RateLimitStore`).** When `DATABASE_URL` is
   configured, sessions are persisted in `auth_sessions` and rate-limit counters are atomically
   incremented in `rate_limit_buckets` using `INSERT ... ON CONFLICT DO UPDATE`. Process memory
   remains the automatic fallback for local development without PostgreSQL.
2. **Columnar `UNNEST` batch upserts and `site_id` indexing.** `upsertFeatureRows` sends up to
   500 deduplicated rows per query using 43 columnar PostgreSQL array parameters (`UNNEST`).
   `ml_machine_features` gains `idx_ml_machine_features_site_dt (site_id, dt, machine_id)` and
   `vw_ba_controllo_gestione_daily` exposes `site_id`.
3. **Unified hot/cold data API.**
   - `GET /api/v1/features` serves granular `1/5/15`-minute feature windows in JSON, formula-safe
     CSV, or NDJSON with `siteId`, `domain`, `lineId`, `machineId`, `windowMinutes`, date range,
     and `anomalousOnly` filters.
   - `GET /api/v1/datasets`, `POST /api/v1/datasets/snapshot`, and `GET /api/v1/datasets/:id/download`
     expose archived Parquet objects from Garage S3 (via native Node.js AWS SigV4 requests) and
     snapshots from a path-confined local cold archive (`COLD_ARCHIVE_DIR`), with audit logging on
     exports, snapshot creation, and downloads.
   - The Fleet Evaluation console view adds a dedicated Data Export & BI tab surfacing hot
     exports, the cold dataset catalog, and parameterized Power BI (M) and Grafana (PostgreSQL)
     snippets.
4. **Ingestion port and golden contract fixtures.** HTTP ingestion routes through an
   `IngestionPort` interface. The default `EmbeddedIngestionAdapter` enforces bounded pending
   write backpressure (`INGEST_MAX_PENDING_WRITES`, responding with HTTP `503` and `Retry-After`
   when saturated). Language-agnostic golden telemetry fixtures verify windowing, null-safe
   channel preservation, and quarantine rules so an external broker or worker implementation can
   be swapped behind the same contract later without changing the API or database schema.

## Consequences

- No extra infrastructure service is required for a single plant: PostgreSQL hosts both feature
  data and shared session/rate-limit state.
- Restarts no longer sign users out when PostgreSQL is active, and multiple API replicas share
  sessions and rate limits consistently.
- BI teams can connect Power BI and Grafana to both daily KPIs and granular windows or download
  cold datasets through audited read-only API keys.
- Future multi-plant scaling (external message broker and dedicated ingestion workers) can plug
  into `IngestionPort` and be validated directly against the golden fixtures.

## Alternatives considered

- **Requiring Redis/Valkey and Kafka in the default single-plant stack.** Rejected: adds two
  stateful clusters to operate for plants whose steady throughput fits PostgreSQL and a single
  plant server.
- **Exposing raw S3 credentials or direct bucket URLs to the browser.** Rejected: keeps Garage
  S3 credentials strictly server-side and routes every dataset download through `requireScope`
  and the audit log.
