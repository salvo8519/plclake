# Configuration

The environment variables of the PLCLake server and of the edge gateway kit, as listed in their
`.env.example` files. For installers: which values to set, which are required in production and
what each one does.

## How to read the tables

- Variables are grouped as in the example file; each bold title is a section of the file.
- **Value in the example** is the value the file ships with; an empty cell means the variable
  is set to nothing. Secrets are empty in the example files.
- "(commented out)" marks an optional variable that is unset by default; the value shown is an
  example, and the description names the default where there is one.

The on-premise stack and the Helm chart take the same server variables from their own files,
`deploy/onprem/.env.onprem.example` and the chart values; see
[Deploy on premise](../guides/deploy-on-premise.md) and
[Deploy on Kubernetes](../guides/deploy-kubernetes.md).

## Required in production

With `NODE_ENV=production` the server refuses to start, and names the variable, when one of
these checks fails:

| Variable | Requirement |
| --- | --- |
| `AUTH_ADMIN_PASSWORD` | At least 12 characters |
| `SECRETS_ENCRYPTION_KEY` | Set (generate it with `openssl rand -hex 32`) and kept across restarts and upgrades: tokens and secrets encrypted with another key cannot be read |
| `TRUST_PROXY_AUTH_SECRET` | At least 32 characters, when `TRUST_PROXY_AUTH_HEADERS=true` |

In production some variables cannot loosen security: `API_ENFORCE_AUTH=false` is ignored (with a
warning in the log), demo users are never created, and `/metrics` requires a credential unless
`METRICS_AUTH_REQUIRED=false` (see [Observability](observability.md#metrics-endpoint)). The
Compose files also stop with an explicit message when a password they need, such as
`POSTGRES_PASSWORD`, is missing.

## Server

From `.env.example` at the root of the repository. The server reads its process environment at
start: Docker Compose fills it from `.env`, and `npm run dev` loads `.env` too when the file
exists, without overriding variables already exported. A change takes effect after a restart.

<!-- BEGIN GENERATED: env-server -->

**Server**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port the server listens on, on all network interfaces (default 3000). |
| `NODE_ENV` | `development` | Runtime mode: `production` enforces API authentication and the production start checks and serves the built console from dist/; any other value, or unset, runs development mode with the Vite dev server. |

**PostgreSQL**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `DATABASE_URL` |  | PostgreSQL (16 or later) connection string; empty: the server keeps its state in local .state/*.json files (development); set, the server stops at start if the database stays unreachable. Example: `postgres://mlops:<strong-password>@localhost:5432/machine_logs` |
| `DATABASE_SSL` | `false` | true: connect to PostgreSQL over TLS, also used when DATABASE_URL carries an sslmode other than disable, allow or prefer (default false). |
| `DATABASE_POOL_MAX` | `10` | Maximum number of connections in the server's PostgreSQL pool (default 10). |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `true` (commented out) | With TLS on, false disables the verification of the PostgreSQL server certificate (default true); keep it on and set DATABASE_SSL_CA_FILE for a private CA. |
| `DATABASE_SSL_CA_FILE` | (commented out) | Path of the PEM CA bundle that verifies the PostgreSQL server certificate when TLS is on, for a private CA such as CloudNativePG (unset: the Node.js default CAs). |
| `DATABASE_CONNECT_RETRIES` | `10` (commented out) | Connection attempts at start, with a backoff of up to 5 seconds between them, before the server stops with an error (default 10). |

**API authentication**

In production every API route that needs a scope requires a credential. Outside production this happens only with API_ENFORCE_AUTH=true or with the strict token setting of the console. The three tokens are environment keys, accepted as "Authorization: Bearer" or X-API-Key next to the API keys managed in the console, which are preferred.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `API_ENFORCE_AUTH` | `false` | true: require a credential (Bearer, X-API-Key or X-Gateway-Token) on every API route that needs a scope and lock the console token setting to strict; ignored in production, where this is always the case (default false). |
| `API_ADMIN_TOKEN` |  | Environment key with the admin scope (empty: none). |
| `API_READ_TOKEN` |  | Environment key with the read scope (empty: none); the bundled Prometheus sends it to /metrics. |
| `EDGE_GATEWAY_TOKEN` |  | Environment key with the edge scope, used by edge gateways for ingestion and configuration sync (empty: none). |
| `SECRETS_ENCRYPTION_KEY` |  | Master key that encrypts stored secrets (SMTP password, webhook signing secret, API token digests): 64 hex characters (openssl rand -hex 32) or a passphrase; required in production and to be kept across restarts; empty outside production: a key is generated in .state/.master.key. |

**Network and probes**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `CORS_ORIGIN` |  | Comma-separated origins allowed for cross-origin requests (empty: same origin only); `*` applies to non-API paths only. |
| `ALLOW_LOOPBACK_PROBE` | `false` | true: allow connection probes and alert webhooks to reach loopback addresses (localhost, 127.0.0.0/8, ::1), e.g. a local PLC simulator (default false). |
| `SEED_DEMO_CONNECTIONS` | `false` | true: add three example plant connections, with addresses that do not exist, to a new connection store; ignored in production and once a connection store exists (default false). |

**Alerting channels**

Initial settings of the email and webhook channels. They apply only until the alert state is first stored (a channel, rule or event change in the console, or the first alert raised): from then on the stored settings are used and changes here have no effect. The exception is SMTP_TLS_REJECT_UNAUTHORIZED, read at every connection.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SMTP_HOST` |  | SMTP relay host; a non-empty value enables the email channel (empty: channel disabled). Docker quick stack: leave it empty to use the `mailpit` service; with npm and a local Mailpit, use 127.0.0.1. Example: `127.0.0.1` |
| `SMTP_PORT` | `1025` | SMTP relay port (default 1025, the Mailpit port). |
| `SMTP_SECURE` | `false` | true: implicit TLS from the first byte (usually port 465); false: plain connection, upgraded with STARTTLS when the relay offers it (default false). |
| `SMTP_USER` |  | User name for SMTP authentication (empty: no authentication). |
| `SMTP_PASS` |  | Password for SMTP authentication, stored encrypted with SECRETS_ENCRYPTION_KEY. |
| `SMTP_FROM` | `alerts@telemetry.plant.local` | Sender address of alert emails (default alerts@telemetry.plant.local). |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (commented out) | false: accept a relay certificate that cannot be verified, for implicit TLS and STARTTLS alike (default true); only for an internal relay with a self-signed certificate. |
| `ALERT_EMAIL_TO` | `maintenance@plant.local` | Comma-separated recipients of alert emails (default maintenance@plant.local). |
| `MAILPIT_UI_URL` |  | Base URL of Mailpit (web UI and API), queried by the server for the test mailbox of the console (default http://localhost:8025); Docker quick stack: leave it empty to use http://mailpit:8025. |
| `ALERT_WEBHOOK_URL` |  | URL that receives each alert event as a JSON POST; a non-empty value enables the webhook channel (empty: channel disabled). |
| `ALERT_WEBHOOK_SECRET` |  | Secret that signs each webhook body with HMAC-SHA256 in the X-Telemetry-Signature header (empty: unsigned); stored encrypted. |

**Users and identity proxy**

The built-in accounts are created once, when the user store is empty (first start): later changes to AUTH_ADMIN_EMAIL or to the passwords do not alter existing accounts. Passwords generated outside production are written once to .state/initial-credentials.txt (owner-only), never to the log.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `AUTH_ADMIN_EMAIL` | `admin@plant.local` | Email address, used to sign in, of the built-in admin account (default admin@plant.local). |
| `AUTH_ADMIN_PASSWORD` |  | Password of the built-in admin account, used only to create it on an empty installation: required there in production; when set, at least AUTH_PASSWORD_MIN_LENGTH characters (default 12, checked at every production start); empty outside production: a random password is generated. |
| `AUTH_SEED_DEMO_USERS` | `false` | true: also create the demo accounts operator@plant.local (operator role) and controller@plant.local (viewer role); ignored in production (default false). |
| `AUTH_DEMO_OPERATOR_PASSWORD` | (commented out) | Password of the demo operator account (unset: a random password is generated). |
| `AUTH_DEMO_VIEWER_PASSWORD` | (commented out) | Password of the demo viewer account (unset: a random password is generated). |
| `TRUST_PROXY_AUTH_HEADERS` | `false` | true: accept the identity in the X-Auth-Request-Email or X-Forwarded-Email header of an authenticating proxy (e.g. oauth2-proxy) on requests that carry TRUST_PROXY_AUTH_SECRET; unknown emails get the viewer role (default false). |
| `TRUST_PROXY_AUTH_SECRET` | (commented out) | Secret of at least 32 characters that the authenticating proxy sends in the X-PLCLake-Proxy-Secret header; required in production when TRUST_PROXY_AUTH_HEADERS=true. |
| `TRUST_PROXY` | `false` | Express trust proxy setting: hop count, true/false or trusted subnets (e.g. loopback,10.0.0.0/8); set it behind an ingress or reverse proxy so rate limits, audit IPs and HTTPS detection see the real client (default false). |

**Sign-in, sessions and passwords**

Each plant can align these rules with its own security policy. A value outside its range stops the server at start instead of falling back to a default.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `AUTH_LOGIN_NOTICE` | `Authorized personnel only. Activity is recorded.` (commented out) | Text shown on the sign-in page before login, such as an acceptable-use notice; use \n for a line break, at most 2000 characters (empty: none). |
| `AUTH_SESSION_IDLE_MINUTES` | `30` (commented out) | Minutes without keyboard or pointer activity after which the console signs the user out, 0 to disable, at most 1440 (default 30). |
| `AUTH_SESSION_TTL_HOURS` | `12` (commented out) | Maximum lifetime of a console session in hours, whatever the activity, from 1 to 168 (default 12). |
| `AUTH_PASSWORD_MIN_LENGTH` | `12` (commented out) | Minimum length of user passwords, including AUTH_ADMIN_PASSWORD, from 12 to 128 (default 12). |
| `AUTH_LOGIN_FREE_ATTEMPTS` | `5` (commented out) | Failed sign-ins on one account before each further attempt must wait, from 1 to 50 (default 5). |
| `AUTH_LOGIN_MAX_DELAY_SEC` | `900` (commented out) | Longest wait between sign-in attempts on one account, in seconds, from 1 to 86400 (default 900); the wait doubles at each failure up to this value. |
| `PLCLAKE_DISABLED_FEATURES` | `simulation,mail-inbox,api-docs,sandbox-keys` (commented out) | Optional functions to switch off, comma-separated: simulation (live simulation of the workbench), mail-inbox (reading the Mailpit test mailbox; SMTP checks stay), api-docs (interactive API reference, loaded from a CDN), sandbox-keys (one-hour keys to try the API); an unknown name stops the server (default: none, all on). |

**Observability and logging**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `PLANT_SITE_ID` | `plant-01` | Site identifier written in logs, metrics, health probes and simulated feature rows (default plant-01, at most 64 characters). |
| `PLANT_TIMEZONE` | `Europe/Rome` (commented out) | Time zone of the plant, an IANA name such as Europe/Rome (default UTC). Data stay stored in UTC; the console shows times in this zone, the daily BI views cut the day at its midnight and alert e-mails give its time. An unknown name stops the server. Change it with a restart. |
| `LOG_LEVEL` | `info` | Minimum level of the JSON logs: debug, info, warn or error (default info, also used for any other value). |
| `METRICS_AUTH_REQUIRED` | (commented out) | true: /metrics requires a read, edge or admin credential (Bearer or X-API-Key); false: /metrics is open; unset: a credential is required only with NODE_ENV=production. |
| `AUDIT_RETENTION_DAYS` | `0` (commented out) | Days an audit entry is kept, from 0 to 3650; older entries are deleted at start and then hourly, and each purge is itself recorded; 0 keeps every entry (default 0). Align it with the plant's record-keeping policy before setting it. |

**Offline plant networks**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SCALAR_CDN_URL` |  | URL of a self-hosted standalone bundle of @scalar/api-reference for the API reference at /api/v1/docs (empty: the default Scalar CDN). |

**Ingestion backpressure**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `INGEST_MAX_PENDING_WRITES` | `64` (commented out) | Maximum number of concurrent pending PostgreSQL feature-window writes allowed before POST /api/v1/ingest/batch responds with 503 and Retry-After (default 64, range 1 to 10000). |
| `INGEST_MAX_EVENT_AGE_DAYS` | `30` (commented out) | Oldest accepted reading, in days (default 30, 0 turns the check off for historical imports). Older readings are quarantined as timestamp_too_old: a gateway whose clock restarted at 1970 or 2000 after a power cut would otherwise fill windows of that year. |

**Cold-tier dataset catalog**

Optional Garage S3 or S3-compatible cold storage connection used by GET /api/v1/datasets and GET /api/v1/datasets/:id/download. When unset, the server serves and creates snapshots in the confined local cold archive directory.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | (commented out) | Base URL of the Garage S3 or S3-compatible endpoint holding compacted Parquet partitions (empty: S3 cold catalog disabled). |
| `S3_COLD_BUCKET` | (commented out) | Bucket name on S3_COLD_ENDPOINT that stores cold Parquet datasets (empty: S3 cold catalog disabled). |
| `S3_COLD_REGION` | `garage` (commented out) | AWS SigV4 region for S3_COLD_ENDPOINT (default garage). |
| `S3_COLD_ACCESS_KEY` | (commented out) | Access key ID used to sign S3_COLD_ENDPOINT requests with AWS SigV4 (empty: S3 cold catalog disabled). |
| `S3_COLD_SECRET_KEY` | (commented out) | Secret access key used to sign S3_COLD_ENDPOINT requests with AWS SigV4 (empty: S3 cold catalog disabled). |
| `S3_COLD_PREFIX` | (commented out) | Optional key prefix filter applied when listing cold datasets in S3_COLD_BUCKET (empty: bucket root). |
| `COLD_ARCHIVE_DIR` | `.state/cold-archive` (commented out) | Local directory used for confined NDJSON/CSV cold snapshots created via POST /api/v1/datasets/snapshot (default .state/cold-archive). |

**Docker Compose stack**

Read by docker-compose.yml at the repository root, not by the server. The stack runs in production mode: Compose stops with a message when POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD, AUTH_ADMIN_PASSWORD or SECRETS_ENCRYPTION_KEY is missing.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `POSTGRES_PASSWORD` |  | Password of the PostgreSQL user mlops, also used in the server connection string and by Grafana; required; applied only when the database volume is created. |
| `GRAFANA_ADMIN_PASSWORD` |  | Password of the Grafana admin account; required. |
| `GRAFANA_ADMIN_USER` | `admin` (commented out) | User name of the Grafana admin account (default admin). |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Address on which every service of the stack publishes its ports (default 127.0.0.1); set the server LAN address only if PostgreSQL, Mailpit, Prometheus and Grafana must be reachable from other hosts. |
| `PLCLAKE_APP_BIND_ADDR` | (commented out) | Address on which the console alone (port 3000) is published, e.g. 0.0.0.0 or the server LAN address (default: PLCLAKE_BIND_ADDR). |

<!-- END GENERATED -->

## Edge gateway kit

From `project_repo/machine-logs-ml-pipeline/.env.example`, used by the local stack of the kit
(edge gateway collector, simulator, dataset builder, object storage). The on-premise installer
of the kit, `project_repo/machine-logs-ml-pipeline/deploy/on-premise/install-onprem.sh`, writes
its own `deploy/on-premise/.env` (in the same folder) with generated secrets; see [Edge gateway](../guides/edge-gateway.md).

<!-- BEGIN GENERATED: env-edge -->

**Stack**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` (commented out) | Address on which every service of docker-compose.yml publishes its ports (default 127.0.0.1); the stack uses local-dev credentials, so keep it on loopback. |

**Hot edge object buffer (RustFS, S3-compatible)**

Receives the raw telemetry segments and the quarantined records uploaded by the simulator. docker-compose.yml passes the endpoint and the keys to the simulator and the dataset builder itself: S3_ENDPOINT, S3_ACCESS_KEY and S3_SECRET_KEY apply only to the Python modules run outside Compose.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `RUSTFS_ACCESS_KEY` |  | Root access key of RustFS, also used by the simulator and the dataset builder (docker-compose.yml default rustfsadmin). |
| `RUSTFS_SECRET_KEY` |  | Root secret key of RustFS, also used by the simulator and the dataset builder (docker-compose.yml default rustfsadmin). |
| `S3_RAW_BUCKET` | `machine-raw` | Bucket where the simulator uploads the raw telemetry segments (default machine-raw). |
| `S3_QUARANTINE_BUCKET` | `machine-quarantine` | Bucket of the quarantined records: the simulator writes it on the hot buffer, the dataset builder on the cold tier (default machine-quarantine). |
| `S3_ENDPOINT` | (commented out) | S3 endpoint of the hot buffer (unset: no upload); docker-compose.yml sets it to http://rustfs:9000. |
| `S3_ACCESS_KEY` | (commented out) | Access key of the hot buffer; docker-compose.yml sets it from RUSTFS_ACCESS_KEY. |
| `S3_SECRET_KEY` | (commented out) | Secret key of the hot buffer; docker-compose.yml sets it from RUSTFS_SECRET_KEY. |

**Cold object storage (Garage, S3-compatible)**

Receives the Parquet dataset and the quarantine file uploaded by the dataset builder. docker-compose.yml starts Garage but does not create its layout, key and bucket: deploy/on-premise/install-onprem.sh does that in the on-premise stack.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | `http://garage-cold:3900` | S3 endpoint of the cold tier for the dataset builder (docker-compose.yml default http://garage-cold:3900); unset: the builder uploads to the hot buffer with its keys. |
| `GARAGE_ACCESS_KEY` |  | Access key of the dataset builder on Garage, passed as S3_COLD_ACCESS_KEY; Garage format: GK followed by 24 hex characters; scripts/dev-up.sh generates it when empty. |
| `GARAGE_SECRET_KEY` |  | Secret key of the dataset builder on Garage, passed as S3_COLD_SECRET_KEY; Garage format: 64 hex characters; scripts/dev-up.sh generates it when empty. |
| `GARAGE_RPC_SECRET` |  | Secret of the Garage cluster RPC, 64 hex characters (openssl rand -hex 32); required: Garage refuses to start without it. |
| `S3_COLD_BUCKET` | `machine-ml-cold` | Bucket of the Parquet dataset on the cold tier (default machine-ml-cold). |
| `S3_COLD_ACCESS_KEY` | (commented out) | Access key of the cold tier for the dataset builder run outside Compose (docker-compose.yml sets it from GARAGE_ACCESS_KEY); ignored when S3_COLD_ENDPOINT is unset. |
| `S3_COLD_SECRET_KEY` | (commented out) | Secret key of the cold tier for the dataset builder run outside Compose (docker-compose.yml sets it from GARAGE_SECRET_KEY); ignored when S3_COLD_ENDPOINT is unset. |

**PostgreSQL**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `POSTGRES_USER` | `mlops` | PostgreSQL user of the stack, also used by Grafana and the dataset builder (default mlops). |
| `POSTGRES_PASSWORD` |  | Password of POSTGRES_USER (docker-compose.yml default mlops, local development only); applied only when the database volume is created. |
| `POSTGRES_DB` | `machine_logs` | Database of the feature tables (default machine_logs). |
| `PG_DSN` | (commented out) | Connection string the dataset builder uses to upsert feature windows; docker-compose.yml builds it from the POSTGRES_* values; unset: the builder writes no rows to PostgreSQL. |

**Grafana**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `GF_SECURITY_ADMIN_USER` | `admin` | User name of the Grafana admin account (default admin). |
| `GF_SECURITY_ADMIN_PASSWORD` |  | Password of the Grafana admin account; required: docker-compose.yml stops without it. |

**Simulator**

The simulator service writes synthetic telemetry of four demo machines for development.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SIM_RATE_HZ` | `2.0` | Events per second the simulator writes across all machines (default 2.0). |
| `SIM_ROTATE_MAX_LINES` | `2000` | Lines after which the simulator rotates telemetry.jsonl into a segment (default 2000). |
| `SIM_MACHINES` | `M-01:line-01:plc-controller,M-02:line-01:cnc-mill,M-03:line-02:gas-flow-meter,M-04:line-03:power-meter` | Simulated machines as machine:line:type, comma-separated, passed to the simulator with --machines (default: the four machines of the example value, one per machine type). |

**Dataset builder**

Options of the dataset-builder service, passed as command-line flags by docker-compose.yml. deploy/on-premise/docker-compose.onprem.yml passes only BUILDER_PARTITION_LAYOUT, BUILDER_PARQUET_COMPRESSION and BUILDER_WATCH_INTERVAL_SEC.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `BUILDER_WINDOW_MINUTES` | `5` | Length of a feature window in minutes (default 5). |
| `BUILDER_WATERMARK_LOOKBACK_MIN` | `15` | Minutes before the last processed event that every run recomputes, so late events update their windows (default 15). |
| `BUILDER_HORIZON_WINDOWS` | `1` | Number of windows ahead that the will_fail_next_window label looks at (default 1). |
| `BUILDER_TEMP_ANOMALY_C` | `82` | Temperature limit in °C of manufacturing windows: a higher maximum marks the window anomalous, as Thermal Anomaly Cutoff in the server Job Configuration (default 82); other domains use the catalog limit of the machine type. |
| `BUILDER_VIB_P95_THRESHOLD` | `3.5` | Vibration p95 limit in mm/s of manufacturing windows: a higher value marks the window anomalous, as Vibration p95 Cutoff in the server Job Configuration (default 3.5). |
| `BUILDER_WATCH_INTERVAL_SEC` | `30` | Seconds between two runs of the builder (docker-compose.yml default 30); 0 runs once and exits. |
| `BUILDER_PARTITION_LAYOUT` | `domain/dt` | Folder layout of the Parquet output: `domain/dt` gives `domain=<domain>/dt=<date>` (default); any other value gives `dt=<date>/machine_id=<machine>`. |
| `BUILDER_PARQUET_COMPRESSION` | `zstd` | Parquet compression codec, e.g. zstd (default) or snappy. |
| `BUILDER_SEGMENT_RETENTION_HOURS` | `48` | Hours after which rotated segments already processed are deleted from the local disk (default 48). |

**Edge gateway collector**

Read by the edge gateway collector, which docker-compose.yml does not run. In the on-premise stack set them in deploy/on-premise/.env; the files they name go in deploy/on-premise/certs/, mounted read-only at /etc/edge-gateway/certs. Device credentials apply to every connection of the gateway; the same name with `__<CONNECTION_ID>` appended (upper case, other characters as _) sets one for a single connection, e.g. `EDGE_OPCUA_USERNAME__CONN_PLC_LINE01`, which the on-premise stack reads from deploy/on-premise/edge-credentials.env.

| Variable | Value in the example | Description |
| --- | --- | --- |
| `EDGE_CONFIG_URL` |  | URL of the console edge configuration, `https://<server>/api/v1/edge/config` (empty: no sync, the gateway polls the connections of its local connections.json). |
| `EDGE_GATEWAY_TOKEN` |  | API key with the edge scope, sent as Bearer token on configuration sync and ingest requests. |
| `EDGE_CONFIG_SYNC_SEC` | `30` (commented out) | Seconds between configuration syncs from EDGE_CONFIG_URL (default 30); the console has no setting for it. |
| `EDGE_INGEST_URL` | (commented out) | Ingest endpoint of the batches, `https://<server>/api/v1/ingest/batch`; when set it is pinned and an ingest URL from the console is ignored with a settings warning (unset: the console URL, else `http://localhost:3000/api/v1/ingest/batch`). |
| `EDGE_SPOOL_DB` | `/var/spool/edge-gateway/spool.db` (commented out) | Path of the local SQLite spool, the store-and-forward buffer (default /var/spool/edge-gateway/spool.db). |
| `EDGE_GATEWAY_ID` | (commented out) | Id of this gateway, sent with every batch (8 to 64 letters, digits, `_`, `.`, `:`, `-`); the platform accepts the readings of a machine from one gateway at a time and quarantines the copies of a second one as `duplicate_gateway` (unset: a random id created at the first start and kept in the file `gateway-id` next to the spool). |
| `EDGE_SPOOL_MAX_MB` | `1024` (commented out) | Size cap of the local spool in MB, oldest rows evicted first when full (default 1024, minimum 16); when set, it is pinned: a different spool size sent by the console is ignored and reported as a settings warning. |
| `EDGE_MAX_FLUSH_SEC` | `2` | Seconds spent at most draining the local spool in each collection cycle; at least one batch is always sent (default 2). |
| `EDGE_OPCUA_USERNAME` |  | OPC UA user name for connections with auth mode username-password (required in that mode). |
| `EDGE_OPCUA_PASSWORD` |  | OPC UA password for connections with auth mode username-password. |
| `EDGE_OPCUA_CERT_PATH` |  | Path of the OPC UA client certificate for auth mode x509-cert, e.g. /etc/edge-gateway/certs/opcua-client.pem (required in that mode: the connection fails closed without it). |
| `EDGE_OPCUA_KEY_PATH` |  | Path of the private key of the OPC UA client certificate for auth mode x509-cert, e.g. /etc/edge-gateway/certs/opcua-client.key (required in that mode). |
| `EDGE_OPCUA_SERVER_CERT_PATH` |  | Path of the trusted OPC UA server certificate (.der or .pem), pinned in auth mode x509-cert; required in that mode unless EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true. |
| `EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT` | `false` | true: in auth mode x509-cert without a pinned server certificate, accept any server certificate; discouraged, a man in the middle becomes possible (default false). |
| `EDGE_MQTT_USERNAME` |  | MQTT broker user name for connections with auth mode username-password (required in that mode). |
| `EDGE_MQTT_PASSWORD` |  | MQTT broker password for connections with auth mode username-password. |
| `EDGE_MQTT_TLS` | `false` | true: connect to the MQTT broker over TLS; TLS is always used on port 8883 (default false). |
| `EDGE_MQTT_CA_CERT` |  | Path of the CA bundle that verifies the MQTT broker certificate, for a private CA, e.g. /etc/edge-gateway/certs/mqtt-ca.pem (empty: the system CAs). |
| `EDGE_HTTP_METER_TOKEN` |  | Bearer token sent to HTTP REST meters with auth mode bearer-token; over plain HTTP the poll is refused unless EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true. |
| `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` | `false` | true: send EDGE_HTTP_METER_TOKEN over plain HTTP as well, e.g. to a meter without TLS on an isolated OT segment (default false). |

<!-- END GENERATED -->
