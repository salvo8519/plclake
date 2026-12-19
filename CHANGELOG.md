# Changelog

All notable changes to this project are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

### Fixed

- **Helm: the chart refuses several replicas in every configuration.** It refused `replicaCount > 1` and autoscaling only with the ReadWriteOnce state volume, and its notes said several replicas were possible without it. They are not: each process computes the feature windows in its own memory and writes them whole, so two replicas that receive the batches of one gateway overwrite each other's windows and acknowledged readings are lost (in a test, 20 readings sent in turn to two processes left 12 stored). The notes of the chart, the Kubernetes guide, the roadmap and ADR 0007 also said that sessions and rate limits live in process memory: they have been shared through PostgreSQL since 1.3.0.

## [1.3.1] - 2026-12-19

Reliability release prepared with fault-injection and long-running tests on a bench (protocol servers, a real edge gateway, PostgreSQL): every fix below comes from a fault that was caused on purpose. A new installation needs no special step. An existing installation reads the upgrade notes first.

### Upgrade notes

- **Back up first.** The schema changes at the first start (new table `ingest_batches`, column `time_zone` in the daily and monthly views, SQL function `plclake_plant_time_zone()`): going back to 1.3.0 needs the backup taken before the upgrade.
- **Set `PLANT_TIMEZONE`** (for example `Europe/Rome`) in `.env` before the first reports. The default is `UTC`: nothing changes until it is set. Once set, the console shows plant time and the `dt` of `vw_ba_controllo_gestione_daily` and `vw_ba_plant_cost_kpi` is the plant day; Power BI and Grafana reports built on those views show days cut at plant midnight from then on, also for past data.
- **Upgrade the edge gateways too.** The new gateway sends its id and a batch id; the protection against a second gateway and against a batch counted twice works only with it. An older gateway keeps working as before.
- **Direct API clients must send the UTC offset.** A reading whose timestamp has no `Z` or offset is now quarantined (`timestamp_without_offset`), and a reading older than 30 days too (`timestamp_too_old`; `INGEST_MAX_EVENT_AGE_DAYS=0` for historical imports). The edge gateway always sent UTC.
- **Machine ids must be unique.** Saving a connection whose machine id is used by another one is refused. Stored connections are not changed: if two share an id, give one a new id.
- **A new alert rule appears once**: "No data for more than 10 minutes" (warning, e-mail and webhook). Adjust or delete it in **Notifications & Alerts**; a deleted rule is not added again.
- New connection status `stale` and new fields in the API (`lastDataAt`, `gatewayConflict`, `plantTimeZone`, `time_zone`, `duplicateGateway`): clients that validate answers strictly need to accept them.

### Added

- **Plant time zone (`PLANT_TIMEZONE`).** Data stay stored in UTC; an IANA name such as `Europe/Rome` (default `UTC`, so nothing changes until it is set) now decides how times are shown and days are cut for people:
  - the console shows every date and time in plant time, in the format of the interface language (`17/12/2026 10:10:00 CET` in Italian), with the zone; it used to show UTC, so a stop at 10:10 in Italy appeared as 09:10 (08:10 in summer), and a few screens used the time of the browser instead;
  - the daily and monthly BI views (`vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) and the KPI API cut the day at midnight of the plant, with a new `time_zone` column: with UTC days the night shift of an Italian plant was split across two days. The `dt` of `ml_machine_features` stays the UTC day;
  - alert e-mails give the plant time and the UTC time;
  - `GET /api/v1/version` returns `plantTimeZone`. An unknown name stops the server at start.

### Fixed

- **After an upgrade from 1.3.0 a connection knows its last reading.** The stored connections of 1.3.0 have no `lastDataAt`: a connection whose gateway did not come back after the upgrade stayed "connected" and never turned **NO RECENT DATA**. The last contact of a connected connection is now used.
- **A batch stored but not acknowledged is no longer counted twice after a hard stop of the server.** The duplicate check on event ids lives in memory: after a crash or a power cut it was empty, and the batch the gateway sent again was added a second time to its windows (10 readings stored as 20 on the bench; up to 5,000 readings while a gateway drains a backlog). The gateway now gives each batch an id (`X-PLCLake-Batch-Id`) and keeps the batch in flight in its spool, so a resend carries the same id and readings also after a gateway restart. The server stores the id in the new table `ingest_batches` by the same SQL statement as the readings, and answers a batch it already holds with every reading counted as `deduplicated`. Ids are kept 7 days. Needs PostgreSQL; clients that send no batch id behave as before.
- **Edge gateway: the spool no longer leaves database connections open.** Each spool operation opened a SQLite connection that was closed only when the garbage collector ran. In a 15-minute long-running test a gateway with two devices held up to 245 file descriptors; with more devices it could reach the limit of the process and stop collecting. Every operation now closes its connection: the same gateway holds about 10.
- **The server no longer rewrites its snapshot file on every ingest batch.** `latest-run.json` (the last view of the console, restored after a restart; up to about half a megabyte) was rewritten in full for each batch, every two seconds per gateway: tens of gigabytes a day of needless writes on the disk of a plant server. It is now written at most every 5 seconds and at shutdown.
- **Two edge gateways with the same configuration no longer store every reading twice.** A test gateway left running next to the production one (same token, same connections) read every device too: on the bench a window that expects 145 samples held 290, with a data quality of 100%, and nothing reported it. Each gateway now has an id (`gateway-id` next to the spool, or `EDGE_GATEWAY_ID`) sent in `X-PLCLake-Gateway-Id`. The platform accepts the readings of a machine from one gateway at a time: the copies of a second one are quarantined as `duplicate_gateway`, the connection shows **Two gateways are sending**, the server logs a warning and the second gateway logs an error. When the first gateway is silent for 20 seconds the second takes over, so a spare gateway needs no action; the backlog of a replaced gateway is accepted for the time nobody else delivered. Clients that send no id are not checked.
- **A restart of the server no longer resets the status, the last reading and the reading count of the connections.** They were rebuilt empty at every start: a connection whose gateway died while the server restarted stayed "configured" with no last reading, so it never turned **NO RECENT DATA** and the no-data alert never fired for it.
- **A reading whose time has no UTC offset is quarantined instead of being shifted by one or two hours.** The envelope requires an offset, but the ingest API accepted `2026-12-17T10:00:00` and read it in the time zone of the server process: UTC in the container, so a reading sent in Italian local time landed one hour off (two in summer), with no error. Such readings are now quarantined as `timestamp_without_offset`. The edge gateway always sends UTC and is not affected; scripts, MES integrations and other direct clients must send `Z` or an offset.
- **Two connections can no longer share a machine id.** A copied connection that kept its machine id was saved, and the readings of the two devices were merged into the same windows: doubled sample counts, averaged values and a data quality of 100%, so the mistake looked like good data. The console and `POST /api/v1/connections` now refuse it (`409`, case ignored) and name the other connection. The console also proposes the first free id (`M-01`, `M-02`, ...) for a new connection: it used to count the connections, and after a deletion it proposed an id already in use. Stored connections are not changed.
- **A machine that stops sending data is now visible and notified.** A connection stayed green ("connected") in the console forever after its last reading, and no alert could fire: alert rules ran on feature windows, and a silent machine produces none. An expired or rotated gateway token, a stopped gateway, a cut network or a switched-off device went unnoticed until someone looked at a report. Connections now carry `lastDataAt` and turn `stale` (**NO RECENT DATA**) after five poll intervals without readings, at least two minutes; the console shows the time of the last reading. The new alert metric `minutes_without_data` is evaluated every minute, and the rule **No data for more than 10 minutes** (warning, e-mail and webhook, one notification per machine per hour) is created on new installations and added once on upgrade; a rule deleted by the operator is not added again.
- **Edge gateway: a device that does not answer no longer slows the other machines.** The gateway polls its connections one after the other, and every failed poll of a dead or stuck device cost its timeout at each interval: in the contingency run, three such devices cut the readings of two healthy machines from one every 2 seconds to one every 5. A failing connection is now retried after a growing delay (twice the poll interval, then 4, 8 and so on up to one minute), reset by the first good poll or a new configuration; the healthy machines kept their rate. A poll error is never logged with an empty message any more (an OPC UA timeout showed as `""`).
- **Readings from a gateway whose clock restarted at 1970 or 2000 are no longer stored in windows of that year.** A gateway without a battery-backed clock or NTP restarts at such a date after a power cut; its readings were accepted and filled windows decades in the past, while the dashboards of today stayed empty. The ingest API now quarantines readings older than `INGEST_MAX_EVENT_AGE_DAYS` (30 days by default, 0 turns the check off for historical imports) as `timestamp_too_old`, and the edge gateway measures its clock against the server (`clock_offset_sec`) and logs a warning beyond 2 minutes.
- **The server no longer stops when PostgreSQL restarts, and no reading is lost during a database outage.** A restart, upgrade or failover of PostgreSQL closed the idle connections of the pool, and the unhandled error stopped the whole server. Ingest also acknowledged batches while PostgreSQL rejected writes, keeping them only in memory: a restart of the server during the outage lost them although the gateway had deleted them from its spool. The server now stays up, acknowledges a batch only after PostgreSQL has stored it, and answers 503 with `Retry-After: 10` while writes fail, so the readings wait in the gateway spool. Measured on the test bench: PostgreSQL stopped for one minute and the server killed during the outage, 173 readings collected and 173 stored.
- **Ingest no longer slows down as the windows in memory grow.** Every batch recomputed the statistics of every window held in memory (up to 5,000 per run, reached after about one day by a 20-machine plant with 5-minute windows), blocking the server for about 300 ms per batch, console requests included. Only the windows that received a reading are recomputed now. Measured with 5,000 windows of real readings: one-reading batch from about 300 ms to about 25 ms, 200-reading batches from 81 ms to 12 ms (median).
- **Edge gateway, OPC UA: one session per connection instead of one per poll.** The gateway opened a session (with the secure-channel handshake of SignAndEncrypt) at every poll and closed it right after: 30 sessions a minute per connection at a 2-second interval, on PLCs that allow few sessions. The session now stays open; after an error (a restarted PLC, a cut network) the gateway connects again within the same poll, a change of the connection settings opens a new session, and removed connections and a gateway stop close theirs. In the interoperability run a secure poll went from about 340 ms to under 1 ms. Closes #38.
- **A changed `SECRETS_ENCRYPTION_KEY` no longer deletes API keys and alert secrets.** With a key different from the one that encrypted them (for example after a restore with a newly generated `.env`), stored API keys were dropped without any log line and erased at the next write, and the SMTP password and webhook secret were blanked at the next save of the alert settings, so putting the original key back did not restore them. They are now kept unchanged and refused, the log reports them as an error at start, and they work again when the original key is set.
- **The dataset list shows the newest Garage partitions.** `GET /api/v1/datasets` read only the first page of the Garage S3 listing (500 keys). Keys come in ascending order, so once the bucket held more partitions than that, the newest days were missing from the list and the console. The listing now follows the continuation token, up to 20000 objects, and logs a warning beyond that.
- **Edge gateway, OPC UA: one bad node no longer loses the whole machine.** A node with a status other than Good (for example `BadSensorFailure` from a disconnected sensor), a node the server does not know or a malformed node id made the whole poll of the connection fail, so its valid readings were lost too. Each node now fails alone and is reported in `invalid_values`; values with a bad status are never stored. All nodes of a connection are read in one request instead of one request per node. Found in the 1.4 interoperability run.
- **A connection that would lose all its data is refused when saved.** The console and `POST /api/v1/connections` accepted a machine type outside the PLC catalog (it was then treated as a generic PLC) or tag bindings without the primary channel of the type; the ingest API then quarantined every reading of the machine (`missing_primary_metric`), visible only in the gateway log. Such a connection is now refused with the reason (`422`), and the console says which channel to bind. Existing connections are not changed. Found in the 1.4 interoperability run.

### Documentation

- **Go-live checklist**: a control sheet for whoever installs PLCLake and for the plant that accepts it, used like a commissioning form. Numbered checks with how to verify, the expected result and a column for the result: installation and settings, alerts, devices, continuous run of 24 to 72 hours, fault tests, backup and restore, pilot line compared with a trusted source, and the go-live decision with signatures. The commands for the checks on the server are in an annex. English and Italian.
- **First test on a real PLC**: a 30-minute checklist for the first time PLCLake reads a real device (configure, compare with the HMI, interrupt the network and the device, export), with what to keep as evidence. English and Italian.

## [1.3.0] - 2026-12-16

First published release after 1.1.0: it contains all of 1.2.0, which was not published on its own, and the changes below. A new installation needs no special step. An existing installation reads the upgrade notes first: the move to PostgreSQL 18 copies the data into a new volume.

### Upgrade notes

- **PostgreSQL 18**: all Docker Compose stacks, the backup and restore helpers, the generated edge bundles (`local-db` profile) and CI use `postgres:18-alpine`, mounted on `/var/lib/postgresql` in a new volume (`plclake_pgdata_18`, `telemetry_pgdata_18`, `postgres_data_18`). A new installation needs nothing. An installation that already holds data in PostgreSQL 16 moves it with `./backup.sh` before the update and `./restore.sh` after it, as described in [Operations, upgrade PostgreSQL from 16 to 18](https://salvo8519.github.io/plclake/guides/operations/#upgrade-postgresql-from-16-to-18). The PostgreSQL 16 volume is left untouched, so the previous version can be started again until the new one has been checked. The edge gateway spool and the Garage metadata are not affected.
- **Node.js 26 and Python 3.14**: the platform image runs on Node.js 26 (`node:26-alpine`). The edge gateway, the virtual PLC and the dataset builder need Python 3.14 (`requires-python = ">=3.14"`, image `python:3.14-slim`): an edge gateway installed directly on a plant PC, without the container, needs Python 3.14 there before the update.
- **Password reset with the server running**: `admin-reset-password` no longer needs the server to be stopped or restarted. Run it in the running app container (`docker compose exec`, `kubectl exec`); the server applies the new password at the next sign-in and ends the sessions of the account within 10 seconds.
- **ML kit development stack**: start it with `make up` (or `scripts/dev-up.sh`), which generates the secrets left empty in `.env` and prepares the Garage cold tier. `docker-compose.yml` no longer has the invalid default Garage keys `garageadmin`.

### Added

- **Feature windows and archived datasets through the API**: `GET /api/v1/features` exports 1, 5 or 15-minute feature windows as JSON, formula-safe CSV or NDJSON, with the filters of the daily KPIs plus `windowMinutes` and `anomalousOnly`. `GET /api/v1/datasets`, `POST /api/v1/datasets/snapshot` and `GET /api/v1/datasets/:id/download` list and download the Parquet partitions in Garage S3 (requests signed by the server with AWS SigV4) and the snapshots of a local archive (`COLD_ARCHIVE_DIR`). Exports, snapshots and downloads are recorded in the audit log. See [Extraction](https://salvo8519.github.io/plclake/data/extraction/).
- **Data export & BI tab** in Fleet evaluation: export filtered feature windows, browse and download datasets, create snapshots, and copy ready-made Power BI (Power Query M) and Grafana (PostgreSQL) queries.
- **Console redesign**: light and dark theme, a preferences panel (language, sidebar layout, account), a new sign-in page, and a layout that also works on a phone.
- **Shared PostgreSQL stores for sessions and rate limits**: with `DATABASE_URL` set, console sessions (`auth_sessions`) and rate-limit counters (`rate_limit_buckets`) are kept in PostgreSQL behind the `SessionStore` and `RateLimitStore` interfaces ([ADR 0008](https://salvo8519.github.io/plclake/project/adr/0008-core-extension-seams-shared-stores-and-hot-cold-api/)). Sessions survive a restart. A single replica stays the supported setup until the multi-replica rollout is tested (issue #4).
- **Ingestion backpressure**: `POST /api/v1/ingest/batch` goes through an `IngestionPort` that limits the writes waiting for PostgreSQL (`INGEST_MAX_PENDING_WRITES`) and answers `503` with `Retry-After` when it is full, so the edge gateway keeps the readings in its spool and sends them again. Golden telemetry fixtures check the contract in every language.
- **Role preview for development**: when authentication is not enforced (development, never production), the sign-in page offers Admin, Operator and User buttons that show the console as that role would see it. They change only the interface; the server does not apply that role's permissions.

### Changed

- **Feature writes and site filter**: `upsertFeatureRows` writes batches of up to 500 de-duplicated rows with `UNNEST`; `ml_machine_features` has an index on `(site_id, dt, machine_id)` and `GET /api/v1/ba/kpi` accepts `siteId`.
- **Runtimes and images**: Node.js 26 with Express 5, Python 3.14, PostgreSQL 18, PgBouncer 1.26.1, Caddy 2.11.9, Prometheus 3.13.7, Grafana 12.4.17, Mailpit 1.35.0, Garage 1.1.0, Zensical 0.1.6.
- **README badges** are SVG files in the repository, generated by `npm run sync:badges`, instead of images from an external service.
- **API reference**: the Scalar page follows the console style.
- **IEC 62443 self-assessment**: the page states the version the rows were checked against (`assessed_version` in `docs/assessments/iec62443-4-2.yaml`), which no longer follows the product version by itself.

### Fixed

- **A cold snapshot holds every matching window**: `POST /api/v1/datasets/snapshot` read only the first 5000 feature windows and cut the rest without saying so. It now pages through all of them, up to 50000 per snapshot, and answers `413` with `maxRows` when more match, so that the date range or the machines can be narrowed.
- **Cold snapshots of simulation runs are marked as such**: the catalog entry of a snapshot carries `simulatedRowCount` (shown in the console next to the dataset), and CSV snapshots now include the `is_simulated` column on every row. Before, a CSV snapshot built with `includeSimulated` could not be told apart from measured data.
- User accounts are saved with a write counter (`control_plane_state.version`, or the modification time of `users.json` without PostgreSQL). A save made over accounts that someone else changed in the meantime, for example `admin-reset-password` while a user signs in, is refused with 409 instead of erasing that change; the server reloads the accounts before a change and every 10 seconds (issue #17).
- ML kit: the Garage cold tier is prepared by one idempotent script, `scripts/garage-bootstrap.sh`, used by `install-onprem.sh` and by the new `scripts/dev-up.sh`. It also creates the quarantine bucket, which the builder's key cannot create, so the quarantine upload no longer fails on Garage. A CI job starts Garage, runs the bootstrap twice and uploads through the builder's own code (issue #16).

## [1.2.0] - 2026-11-30

Not published on its own: these changes are part of 1.3.0.

Second hardening round, from an independent review panel and four security/reliability scouts, and a correction of the data path so that stored values are measured, never invented. The only additions serve those fixes: a quarantine read endpoint and a password reset command.

### Upgrade notes
- **Role permissions are now enforced by the server.** The role matrix (Roles & Permissions) used to affect only the console. An Operator with the default policy can no longer change connections, catalog or job configuration, nor manage users and API tokens through the API. Review the matrix before upgrading if operators relied on those actions.
- **Personal API tokens follow their owner's current role**: a demoted user's tokens lose the old permissions immediately.
- **`/metrics` requires a credential in production** (any read, edge or admin key as `Authorization: Bearer`). Set `METRICS_AUTH_REQUIRED=false` only if the endpoint is reachable by the scraper alone. Helm: add `API_READ_TOKEN` to the secret when the ServiceMonitor is enabled. On-prem: put a read-scope token in `deploy/onprem/secrets/metrics_token`.
- **SMTP over STARTTLS (port 587) now verifies the server certificate.** For an internal relay with a self-signed certificate set `SMTP_TLS_REJECT_UNAUTHORIZED=false`.
- **`TRUST_PROXY_AUTH_HEADERS=true` requires `TRUST_PROXY_AUTH_SECRET`** (32+ characters), sent by the authenticating proxy as `X-PLCLake-Proxy-Secret`; production refuses to start otherwise.
- **Passwords**: minimum 12 characters for every account when a password is set (existing passwords keep working).
- **On-prem Compose**: Prometheus and Grafana moved to `docker-compose.observability.yml`; enable them with `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml` in `.env` (the `observability` profile no longer exists) and set `GRAFANA_DB_PASSWORD`. Use `backup.sh`, `restore.sh` and `upgrade-1.0-to-1.1.sh`.
- **Correction to the 1.1.0 notes**: upgrading an existing 1.0 installation is not free of required steps. Setting a new `POSTGRES_PASSWORD` does not change the password of an existing database, and a newly generated `SECRETS_ENCRYPTION_KEY` makes tokens and secrets encrypted with the 1.0 key unreadable. `deploy/onprem/upgrade-1.0-to-1.1.sh` handles both (dry run by default).
- **Helm (breaking values)**: `serviceMonitor.*` moved to `metrics.serviceMonitor.*`; `values.schema.json` rejects unknown keys; the template fails for more than one replica or autoscaling with a ReadWriteOnce state volume; a private database CA is mounted with `db.caSecret`.
- **Quick-start Docker stack**: the app port binds to `127.0.0.1` (`PLCLAKE_APP_BIND_ADDR` to open it) and every setting in `.env` now reaches the app.
- **ML pipeline on-prem kit**: `install-onprem.sh` generates every secret into `deploy/on-premise/.env`; ports bind to loopback; containers run as uid 10001 (the installer hands existing volumes over).
- **Edge gateway**: OPC UA `x509-cert` connections need `EDGE_OPCUA_SERVER_CERT_PATH` (the server certificate is pinned); missing OPC UA or MQTT credentials fail explicitly instead of falling back to anonymous; Modbus unit ids must be 0-255.
- **Releases**: the `latest` image tag is no longer published; use the version tag.
- **Data path (behaviour change)**: an event must carry the primary channel of its machine type (for example `cycle_ms`, `flow_nm3_h`, `power_kw`); `temp_c` and `state` are optional. Events without the primary channel, previously accepted with the temperature in its place, are now quarantined with reason `missing_primary_metric`. Optional channels that are missing are stored as NULL instead of 0, 1000 or the catalog nominal value, and availability is NULL when no reading carries a state. The schema migration adds per-channel sample counts and `is_simulated` at startup.
- **Edge gateway state**: the gateway no longer sends `state=RUNNING` by default. Bind the machine state (and optionally the error code) to a tag with a value map in the console, otherwise availability and fault KPIs stay empty for that machine.
- **Audit log and user management**: viewing the audit log needs the Audit Log view of the role (the default matrix no longer gives it to viewers); user, role and API token management is reserved to the admin role.
- **Connection test** ("send test batch") checks the envelope against the ingestion rules but no longer stores it.
- **`AUTH_ADMIN_PASSWORD`** is needed in production only to create the first accounts on an empty installation; when set, it must still be at least 12 characters.
- **Edge spool cap**: `EDGE_SPOOL_MAX_MB` set in the gateway environment now pins the cap, like `EDGE_INGEST_URL`. Bundles generated before this release set it explicitly: comment the line out to keep following the console.
- **`npm run dev`** loads `.env` when it exists; variables already exported win.
- **Forced password change**: users created by an administrator, or whose password an administrator, `admin-reset-password` or the first start set, must choose a new password at the next sign-in; until then the API refuses their other requests, sandbox keys included, with code `password_change_required`, and personal API keys created before a reset by someone else are suspended. Keys an administrator issues afterwards work. Accounts seeded from `AUTH_ADMIN_PASSWORD` are not affected.
- **Idle sign-out**: the console signs out after 30 minutes without keyboard or pointer input, and the server ends a session left unused for that time (`AUTH_SESSION_IDLE_MINUTES`, 0 to disable). Consoles left on a wall display will sign out; use Grafana there.
- **New settings, validated at start**: `AUTH_SESSION_TTL_HOURS`, `AUTH_SESSION_IDLE_MINUTES`, `AUTH_PASSWORD_MIN_LENGTH`, `AUTH_LOGIN_FREE_ATTEMPTS`, `AUTH_LOGIN_MAX_DELAY_SEC`, `AUTH_LOGIN_NOTICE`, `AUDIT_RETENTION_DAYS` and `PLCLAKE_DISABLED_FEATURES`. A value out of range stops the server instead of falling back to a default.
- **Upgrade the whole on-prem stack** (`docker compose pull && docker compose up -d`), not only the app container: this release also changes the Compose definitions. `AUTH_ADMIN_PASSWORD` is no longer required by the Compose files after the first start.
- **OPC UA event time**: OPC UA readings are stamped with the poll time. The source timestamp kept by the server is the time of the last value change, so a steady value repeated an old time on every poll.
- **ML pipeline kit anomaly rule**: the dataset builder now uses the thresholds of the server catalog and the server Job Configuration defaults (manufacturing temperature 82 °C, vibration p95 3.5 mm/s, set with `BUILDER_TEMP_ANOMALY_C` and `BUILDER_VIB_P95_THRESHOLD`), and the kit simulator generates values around the catalog nominals. Kit datasets built with 1.1 flag a different set of windows as anomalous: rebuild them before comparing with new ones.
- **`will_fail_next_window`**: the label is the anomaly flag of the window that starts one horizon later in time, on the server and in the builder. After a gap it stays empty instead of pointing at the next window hours later.
- **ML pipeline kit database**: a `postgres-migrate` step applies `deploy/postgres/init.sql` at every start, so a database created by the 1.1 kit receives the 1.2 columns. The builder honours the `sample_interval_ms` declared by the gateway.
- **ML pipeline kit**: `S3_ML_BUCKET`, `ENV` and `SERVICE_NAME` are removed (no code read them; the builder uses `S3_COLD_BUCKET`); `SIM_MACHINES` now reaches the simulator. The development stack starts the builder with `--mark-simulated`, so its rows are flagged as simulated.

### Security
- Admin API routes check the capability the role matrix grants (`canWriteConfig`, `canManageUsers`, `canManageAlerts`, `canControlSimulation`) for sessions, OIDC-proxy users and personal tokens. Rotating the admin machine key also needs `canManageUsers`.
- Listing users and API tokens requires `canManageUsers`; Mailpit diagnostics (which accept a target URL) require `canManageAlerts`.
- The last active administrator cannot be demoted or disabled; a token for an unknown owner is rejected instead of being assigned to an administrator; admin sandbox keys are owned by the requesting admin.
- Per-account login throttle with exponential back-off (no hard lock-out); failed and throttled logins are logged. Password checks of one account run one at a time, so parallel guesses cannot all slip past the throttle, and a flood of failures on random addresses cannot evict the record of the account under attack.
- A personal API token, whatever its scope, can no longer obtain an administrator sandbox key through the token of its administrator owner: only an interactive session can request one.
- The full alert webhook URL, which often embeds the receiver's token, is shown only to roles that may change the alert channels; others see its scheme and host.
- Switch User ends the previous session on the server once the new sign-in succeeds.
- The console ships its fonts instead of loading them from Google Fonts: it looks the same on a plant network without internet, operators' browsers no longer contact a third party, and the Content Security Policy no longer allows the Google font origins.
- Network settings written into the generated install script and edge env file accept only safe single-line values, and the generator quotes every value: a console value can no longer inject a shell command on the plant host.
- Alert e-mails escape telemetry fields (`machine_id`, `line_id`) and each rule delivers at most 20 notifications per minute.
- On-prem and ML Grafana use read-only database roles; the ML on-prem kit no longer exposes PostgreSQL, Garage or Grafana on all interfaces with default credentials.
- Edge gateway: credentials are stripped on cross-origin redirects and https-to-http redirects with a token are refused.
- PostgreSQL TLS settings (`DATABASE_SSL_REJECT_UNAUTHORIZED`, new `DATABASE_SSL_CA_FILE`) are honoured even when `sslmode` is in `DATABASE_URL`.
- Helm pods run with a read-only root filesystem and no service-account token; an optional NetworkPolicy is enabled in production. Images run as non-root users.
- Releases run the full CI first, check that the tag matches every versioned file, and limit `packages: write` to the push job.

### Added
- Sign-in policy a plant can tune: notice on the sign-in page, idle sign-out, session lifetime, minimum password length and login delay thresholds.
- `POST /api/v1/auth/password` and **Change password** in the console header; `POST /api/v1/users/{id}/sessions/end` and **End Sessions** in Users, which also shows the open sessions; `GET /api/v1/auth/policy` (public) for the sign-in page.
- `PLCLAKE_DISABLED_FEATURES` switches off the live simulation (`simulation`), the Mailpit test mailbox (`mail-inbox`), the interactive API reference (`api-docs`) and the sandbox keys (`sandbox-keys`).
- `AUDIT_RETENTION_DAYS` and the `telemetry_audit_log_entries` gauge; `telemetry_persistence_failures_total{store}` counts failed durable writes.
- `GET /api/v1/ingest/quarantine` (read scope) lists quarantined events with `limit`, `offset`, `reason` and `since`.
- `npm run admin:reset-password` resets a password, reactivates the account and writes an audit entry.
- Edge gateway: device credentials per connection (`VAR__CONNECTION_ID`); state and error code from tag bindings with a value map; `sample_interval_ms` on every event.

### Fixed
- Data path: every changed or evicted feature window is persisted and merged with the stored row after a restart (previously only the latest 360 were written and partial rows overwrote complete ones); shutdown waits for the queued windows; completeness uses `sample_interval_ms`; Job Configuration applies to the live stream at the next window boundary; quarantine is persisted for 30 days; `/ba/kpi` is paginated and no longer falls back silently to memory when PostgreSQL is configured.
- Aggregates of optional channels are computed over the readings that carry them; a window without vibration is no longer flagged anomalous for vibration; the temperature mean is no longer diluted by readings without temperature.
- Failed writes of audit entries, users, the role matrix and API keys (to PostgreSQL, or to the local files when they are the only store) were ignored; they are now logged and counted. A lost key revocation could bring a revoked key back after a restart.
- The security model page described pre-1.2 defaults (admin password at every start, audit view for viewers); the OpenAPI schema of `POST /users` declared an 8-character password.
- `telemetry_plant_oee_availability_pct` is computed from known-state readings only and omitted when none is known, instead of reporting 100 %.
- Ingested data lives in its own run; simulated rows are flagged and excluded from views and KPIs.
- The dataset builder of the ML kit validates channels with the same rules as the server, and its PostgreSQL schema matches the server migration.
- Compacted Parquet files no longer embed the partition columns, so pandas reads them.
- The install bundle never ships an empty gateway token silently and mounts `./certs`; no demo connections are created on new stores or in production.
- Quick-start `.env.example`: SMTP and Mailpit values no longer point the server container at itself, breaking alert email.
- Audit trail: logout, password changes and token self-revocation are recorded under the real actor; login attempts record the email tried; anonymous 401/404 noise is not recorded, so it cannot push real entries out of the local log.
- Ingestion: oversized fields and timestamps more than 5 minutes in the future are quarantined in every validation tier (a burst of future timestamps no longer makes later valid events disappear); the response reports `lateDropped`.
- Live streams are capped and skip snapshots while a client is slow; a malformed language cookie no longer returns 500; CSV exports keep negative numbers numeric; client request ids are bounded.
- Fatal errors are logged and exit through the graceful shutdown path.
- Edge gateway: the spool holds data across repeated outages; one invalid value no longer dead-letters a whole batch; a broken remote configuration no longer crash-loops the gateway; OPC UA polls no longer leak threads; catch-up drains no longer stop polling; MQTT clients follow configuration changes; source timestamps of MQTT and HTTP meters are used when available; flushes back off while the server is down.
- Pre-release review: the console live stream works with authentication enforced (it read Server-Sent Events through a browser API that cannot send the session token and fell back to polling); the Compose files and Helm values pass the new sign-in and audit settings and the quick stack passes `DATABASE_SSL*`; the dataset builder advances its checkpoint only after Parquet, object store and PostgreSQL writes succeed; the p95 and the time in fault of very dense windows cover the whole window; the late-event limit is kept per machine, so a gateway catching up after an outage is not dropped because of other machines; the database write of feature windows no longer waits for alert delivery; one use of an API key is counted once; `whoami` reports the scopes capped to the owner's role; two requests creating the same user can no longer both succeed.
- Data consistency between server and ML kit: the builder and the server flag the same windows as anomalous (issue #18); a window merged with its stored row after a restart is flagged when its two parts hold one DEGRADED reading each; the builder no longer recomputes its whole event store on idle cycles, which also rewrote the oldest window cut by the retention prune with part of its readings, and it recomputes the windows before new data so their label is filled; a connection counts as receiving data only for accepted events (a gateway sending only rejected events showed as connected); the gateway does not publish a retained MQTT message again after a reconnection; the live view polls a paused run every 5 seconds and stops polling when the session ends.
- Edge gateway: a Modbus tag refused by the device (exception response) is reported in `invalid_values` while the other tags are still collected; Modbus polls no longer retry three times inside one cycle; 6-digit Modicon addresses (`400001`) are accepted; MQTT tag bindings edited in the console apply without a new session and a broker refusal (bad credentials) is reported by every poll; scaled readings keep six decimals.
- Console: Switch User can be cancelled; views that fail to load show the error and a Retry button instead of loading forever or an empty table; roles without the configuration permission see Plant Connections and PLC Catalog read-only, without controls that the server would refuse; Power BI CSV and BA JSON downloads send the session token; the fleet volume is computed only for flow and power channels; the side panels keep keyboard focus; the idle sign-out message uses the singular for one minute; the sign-in page has a language switch.
- On-prem stack: `backup.sh` also saves `secrets/` (metrics token); `restore.sh` restores without the Grafana role grants, which the observability job recreates, instead of aborting on a new host; the image ships the favicon; the app health check allows 90 seconds for the first start.
- On-prem stack: starts without the Grafana password when monitoring is off; Prometheus scrapes the right service with credentials; backups are verified and never pruned after a failed dump; restore and upgrade scripts run as documented; the deploy bundle generated by the console works on a clean host.

### Documentation
- New pages: threat model, IEC 62443 capability mapping (a self-assessment against IEC 62443-4-2, generated from a data file whose evidence is checked by CI; not a certification), verify a release image, and a decommissioning procedure in the operations guide.
- Every variable in both `.env.example` files has its own description, checked against the code; the Italian descriptions of the generated tables are locked to the English text they were reviewed against, and `check:docs` reports any that went stale. A table column without a description also fails the check.
- New PLC rack mark; the documentation header shows the PLCLake name only.
- The documentation site is rebuilt: English source with a separate Italian edition under `/it/`, sections for getting started, guides, data (collection, catalog, extraction, joining, Grafana and Power BI starters, datasets), concepts, reference and project decisions. Old `/en/...` and `/it/...` URLs redirect to the new pages.
- Reference tables (API endpoints with scope and role permission, role policy, configuration variables, PLC types, telemetry envelope and dataset schema, Prometheus metrics) are generated from the code.
- The OpenAPI specification now lists the 9 routes it was missing and states the scope each route actually enforces (5 summaries declared `read` for admin routes).
- Console and API texts describe PLCLake as a data connector and no longer claim features that do not exist (immutable audit log, spool event estimates, ERP/SCADA integrations).

### Build and supply chain
- CI runs the tests against a real PostgreSQL 16 database on every change.
- Release images are signed with cosign keyless signing and carry an SLSA build provenance and an SPDX software bill of materials.
- Build and test tooling (Vite, Vitest, React, test libraries) is no longer installed in the production image.
- Renovate pins Docker image and GitHub Action digests.

## [1.1.0] - 2026-11-28

Hardening release (issue #2). No new features.

### Upgrade notes
- **Helm and on-prem Compose**: no new required values; `TRUST_PROXY` is preset behind the nginx ingress (staging/prod values) and Caddy. Existing users, tokens and data are kept; demo accounts are only created on an empty installation.
- **Root `docker-compose.yml` (quick-start stack)**: set `AUTH_ADMIN_PASSWORD`, `SECRETS_ENCRYPTION_KEY`, `POSTGRES_PASSWORD` and `GRAFANA_ADMIN_PASSWORD` in `.env`. Internal services now listen on `127.0.0.1` (use `PLCLAKE_BIND_ADDR` to change it).
- **Edge gateway**: HTTP meters that send a bearer token need HTTPS (`useTls`) or `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true`.
- **API**: backward compatible; new response fields `useTls`, `authEnforcedByEnvironment` and `lateEventsDropped`.

### Security
- Production always enforces API authentication (`NODE_ENV=production`): `API_ENFORCE_AUTH=false` and the console "trusted-lan" toggle can no longer open admin routes to anonymous callers.
- No default passwords in the code base: built-in accounts read `AUTH_ADMIN_PASSWORD`, `AUTH_DEMO_OPERATOR_PASSWORD`, `AUTH_DEMO_VIEWER_PASSWORD`; outside production, missing ones are generated and written once to `.state/initial-credentials.txt` (0600). Demo operator/viewer accounts are seeded only with `AUTH_SEED_DEMO_USERS=true` and never in production. The login screen no longer ships prefilled credentials.
- Outbound SSRF policy now validates every DNS-resolved address (webhook, Mailpit, SMTP, PLC probes); TCP probes connect to the validated IP.
- Login hashing is asynchronous and constant-cost for unknown accounts (no event-loop blocking, no user enumeration by timing). Password changes revoke existing sessions; short passwords are rejected instead of silently ignored.
- Edge gateway never sends the HTTP meter bearer token over plain HTTP unless `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true`.
- CI runs with `contents: read` permissions; actions upgraded to the Node 24 runtime.
- Outbound webhook, Mailpit, SMTP and HTTP meter probes connect only to the DNS addresses already approved by the SSRF policy (closes the DNS rebinding window); TLS still verifies the configured host name.
- Content-Security-Policy in production (strict `default-src 'none'` on API responses, `'self'`-based policy for the console) and HSTS over TLS. The Scalar API reference is excluded because it loads from a CDN.
- Unexpected handler failures return the handler's generic message; internal error details are logged with the request id instead of being sent to the client.
- HTTP REST meters have an explicit `useTls` flag (HTTPS on any port, e.g. 8443); legacy records keep the previous port-443 rule. The console locks the "trusted LAN" option when the server environment enforces authentication.

- Deployment stacks that run in production mode (root `docker-compose.yml`, on-prem Compose files and the bundle generated by the console) require `POSTGRES_PASSWORD` instead of shipping a weak default, publish internal services (PostgreSQL, Mailpit, Prometheus, Grafana, Garage) on `127.0.0.1` unless `PLCLAKE_BIND_ADDR` is set, and pin Mailpit to `v1.34.0`. The generated `edge-gateway.env` no longer carries database credentials the gateway never uses.

- `TRUST_PROXY` is preset where a proxy is the only client: `1` in the on-prem Compose (Caddy) and in the staging/production Helm values (nginx ingress); `false` in the base Helm values, where the Service may be exposed directly.

### Fixed
- The on-prem runbook referenced `deploy/onprem/.env.onprem.example`, which was never committed (`.gitignore` excluded every `.env*` file except `.env.example`). The template now exists and lists every variable of the on-prem Compose; `.gitignore` keeps all `.env*.example` templates.
- `npm run lint:fix` reformatted the whole code base with the Biome formatter, conflicting with ESLint. The Biome formatter is now disabled for JavaScript/TypeScript (ESLint is the style authority) and `lint:fix` runs Biome lint plus ESLint.
- Unhandled errors in async API handlers no longer crash the process: they return a generic JSON 500 (details logged server-side); malformed JSON returns 400.
- PostgreSQL configured but unreachable at boot: the app retries with backoff and then fails to start, instead of silently running on ephemeral local files. `/readyz` returns 503 while the database is unavailable.
- Continuous ingestion no longer grows memory and per-batch CPU without bound: aggregation windows are capped and evicted with exact cumulative counters.
- Readiness probes use `SELECT 1`; the feature row count uses the planner estimate on large tables instead of a full `COUNT(*)` on every probe and metrics scrape.
- Late events for aggregation windows already evicted from memory are counted in `lateEventsDropped` instead of re-creating the window and counting it twice.
- Deduplication keeps remembering recent events across its size limit (two-generation set instead of `clear()`).
- Edge spool: batches permanently rejected (HTTP 400/422) move to a dead-letter table instead of blocking all later telemetry; HTTP 413 splits the batch.

### Build and supply chain
- Biome lint is warning-free and CI fails on new warnings (`--error-on-warnings`); the configuration was migrated to the Biome 2.6 schema. React hook dependency warnings were false positives (filters that intentionally trigger a pagination reset, a run-once boot effect) and are documented in place.
- Reproducible builds: committed `package-lock.json` (npm is the only Node package manager; the unused `bun.lock` was removed). CI, GitLab CI and the Dockerfile use `npm ci`, with npm caching in GitHub Actions.
- Python dependencies pinned with hashes in `project_repo/machine-logs-ml-pipeline/src/requirements-lock.txt`; CI and the Python Dockerfile install with `--require-hashes`. `ruff` and `pip-audit` are pinned as dev dependencies.
- CI now runs every Python test file, including the simulator and dataset builder tests, plus a `pip-audit` vulnerability check.
- Renovate refreshes the npm lockfile weekly and tracks `pyproject.toml`.

### Changed (action required on upgrade)
- Production boot requires `AUTH_ADMIN_PASSWORD` (min 12 characters) and `SECRETS_ENCRYPTION_KEY`; the root `docker-compose.yml` now requires them and `GRAFANA_ADMIN_PASSWORD`.
- New `TRUST_PROXY` setting: set it when running behind an ingress so rate limits and audit logs see real client IPs.
- Tests read credentials from `vitest.config.ts`.

### Documentation
- READMEs (EN/IT), CONTRIBUTING, the on-prem runbook and the security, topology and governance guides (EN/IT) describe the production fail-closed baseline, required variables, `TRUST_PROXY`, `PLCLAKE_BIND_ADDR`, `useTls`, CSP/HSTS, reproducible builds, the `src/http` router layout and the route-table authorization snapshot. EN/IT pages verified for structural parity in addition to `check:i18n`.

## [1.0.0] - 2026-11-22

### Added
- **Versioned OpenAPI 3.1 API (`/api/v1/*`) & Scalar Reference**:
  - Two-Tier Zod validation (`permissive` default with SHA-256 quarantine vs `X-Validation-Mode: strict`).
  - RFC 9745 / 8594 deprecation headers on legacy `/api/*` alias.
  - Multi-scope M2M authentication (`admin`, `read`, `edge`) verifiable via `/api/v1/auth/whoami`.
- **Parameterizable PLC Catalog & Edge Drivers**:
  - 8 built-in industrial profiles (Siemens S7-1500, Rockwell ControlLogix, CNC, Gas Metering, Power Generation) + custom PLC CRUD and output preview API.
  - Real Python OT Edge Collectors for Modbus TCP (pymodbus + zero-dep binary MBAP), OPC-UA, MQTT Sparkplug B, and HTTP REST meters with auto-sync config polling.
- **PostgreSQL Live Persistence & BI Connectors**:
  - Auto-bootstrapped `control_plane_state`, `ml_machine_features` (with forward-compatible `site_id`), `audit_log`, and `vw_ba_controllo_gestione_daily` SQL view.
  - Transparent atomic `.state/*.json` fallback for zero-dependency local execution.
  - Formula-safe RFC 4180 CSV & JSON endpoints for Power BI and Grafana.
- **Notifications, Alerting & SMTP Diagnostics (Mailpit + Webhook)**:
  - Dedicated **Notifications & Alerts** workspace supporting Email (SMTP / Mailpit via `nodemailer`) and HMAC-SHA256 signed HTTP Webhooks with SSRF protection.
  - Dedicated **SMTP Diagnostics** sub-section with embedded Mailpit Queue Depth & Connection Status card, SMTP handshake verification, custom diagnostic test email sender, and live Mailpit REST API inbox/message inspector.
- **RBAC Users & Immutable Audit Log**:
  - Dedicated **Users & Audit** workspace with `scrypt` password hashing, revocable `sess_...` sessions, optional OIDC proxy headers, and searchable/CSV-exportable Audit Log.
- **Platform Observability & Open-Source Packaging**:
  - Structured NDJSON logging (`src/logger.ts`) with deep recursive secret & token redaction.
  - Prometheus `/metrics` (and `/api/v1/metrics`), Kubernetes `/healthz` & `/readyz` probes, and `SIGTERM`/`SIGINT` graceful shutdown.
  - Two pre-provisioned Grafana dashboards (**Platform & System Observability** and **Plant & PLC Operations Monitoring**) and one-command root `docker-compose.yml`.
  - Zensical static documentation site with Mermaid architecture diagrams and automated GitHub Pages & CI workflows.
