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

From `.env.example` at the root of the repository, read by the server at start. A change takes
effect after a restart.

<!-- BEGIN GENERATED: env-server -->

**Server**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `PORT` | `3000` |  |
| `NODE_ENV` | `development` |  |

**PostgreSQL**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `DATABASE_URL` |  | Leave empty in local dev to run with automatic atomic .state/*.json fallback. In on-premise / production, point to your PostgreSQL 16+ instance: Example: `postgres://mlops:<strong-password>@localhost:5432/machine_logs` |
| `DATABASE_SSL` | `false` |  |
| `DATABASE_POOL_MAX` | `10` |  |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `true` (commented out) | Server certificate verification when TLS is on (default: true). Keep it on; mount the CA instead. |
| `DATABASE_SSL_CA_FILE` | (commented out) | CA bundle used to verify the PostgreSQL server certificate (private CA, e.g. CloudNativePG). |
| `DATABASE_CONNECT_RETRIES` | `10` (commented out) | Connection attempts at boot before giving up (default: 10). |

**API authentication**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `API_ENFORCE_AUTH` | `false` | Authentication is ALWAYS enforced when NODE_ENV=production (this flag cannot disable it). Outside production, set API_ENFORCE_AUTH=true to require Bearer / X-API-Key / X-Gateway-Token on all routes. |
| `API_ADMIN_TOKEN` |  |  |
| `API_READ_TOKEN` |  |  |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `SECRETS_ENCRYPTION_KEY` |  | Master AES-256-GCM encryption key for persisted secrets (SMTP password, webhook signing secret). Generate in production with: openssl rand -hex 32 Required in production (boot fails without it). In local dev, if left empty, an auto-generated 0600 key is stored in .state/.master.key |

**Network and probes**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `CORS_ORIGIN` |  | Optional comma-separated CORS allowlist (empty = same-origin only) |
| `ALLOW_LOOPBACK_PROBE` | `false` | Set true only when probing a local PLC simulator on 127.0.0.1 / localhost |
| `SEED_DEMO_CONNECTIONS` | `false` | Demo only: true adds three example plant connections (addresses that do not exist) to a fresh connection store. Ignored in production and when connections were already saved. |

**Edge collector field credentials**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `EDGE_OPCUA_USERNAME` |  | Used by the Python edge gateway collector (edge_gateway.collector). |
| `EDGE_OPCUA_PASSWORD` |  |  |
| `EDGE_OPCUA_CERT_PATH` |  |  |
| `EDGE_OPCUA_KEY_PATH` |  |  |
| `EDGE_MQTT_USERNAME` |  |  |
| `EDGE_MQTT_PASSWORD` |  |  |
| `EDGE_MQTT_TLS` | `false` |  |
| `EDGE_MQTT_CA_CERT` |  |  |
| `EDGE_HTTP_METER_TOKEN` |  |  |

**Alerting channels**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SMTP_HOST` | `127.0.0.1` | Local `npm run dev`: 127.0.0.1 (Mailpit on the host). The Docker quick stack defaults to the `mailpit` service: leave SMTP_HOST unset there. |
| `SMTP_PORT` | `1025` |  |
| `SMTP_SECURE` | `false` |  |
| `SMTP_USER` |  |  |
| `SMTP_PASS` |  |  |
| `SMTP_FROM` | `alerts@telemetry.plant.local` |  |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (commented out) | TLS certificate verification for implicit TLS and STARTTLS relays (default: true). Set to false only for an internal relay with a self-signed certificate. |
| `ALERT_EMAIL_TO` | `maintenance@plant.local` |  |
| `MAILPIT_UI_URL` | `http://localhost:8025` | Docker quick stack: leave unset (defaults to http://mailpit:8025 inside the network). |
| `ALERT_WEBHOOK_URL` |  |  |
| `ALERT_WEBHOOK_SECRET` |  |  |

**Users and identity proxy**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `AUTH_ADMIN_EMAIL` | `admin@plant.local` |  |
| `AUTH_ADMIN_PASSWORD` |  | Required in production (min 12 chars). Outside production a random password is generated and printed once at first boot when left empty. |
| `AUTH_SEED_DEMO_USERS` | `false` | Demo operator/viewer accounts are seeded only outside production and only when set to true. |
| `AUTH_DEMO_OPERATOR_PASSWORD` | (commented out) | Password of the demo operator account; generated at first boot when unset. |
| `AUTH_DEMO_VIEWER_PASSWORD` | (commented out) | Password of the demo viewer account; generated at first boot when unset. |
| `TRUST_PROXY_AUTH_HEADERS` | `false` | Trust identity headers (X-Auth-Request-Email / X-Forwarded-Email) set by an authenticating proxy such as oauth2-proxy. Requires TRUST_PROXY_AUTH_SECRET (32+ characters): the proxy must send it as the X-PLCLake-Proxy-Secret header, so direct clients cannot forge an identity. |
| `TRUST_PROXY_AUTH_SECRET` | (commented out) | Shared secret (32+ characters) the authenticating proxy sends as X-PLCLake-Proxy-Secret. |
| `TRUST_PROXY` | `false` | Express trust proxy: number of hops, true/false, or trusted subnets (e.g. loopback,10.0.0.0/8). Set it when running behind an ingress/reverse proxy so rate limits and audit IPs see real clients. |

**Observability and logging**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `PLANT_SITE_ID` | `plant-01` |  |
| `LOG_LEVEL` | `info` |  |
| `METRICS_AUTH_REQUIRED` | (commented out) | /metrics requires a credential when this is true, or unset with NODE_ENV=production: any valid read, edge or admin credential (machine or environment key, console session, personal API token within its owner's role), sent as Authorization: Bearer or X-API-Key. Set false only if the endpoint is reachable from the scraper alone. |

**Offline plant networks**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SCALAR_CDN_URL` |  | Optional internal URL hosting @scalar/api-reference standalone JS bundle for /api/docs Leave empty to use the default Scalar CDN. |

**Docker Compose stack**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `POSTGRES_PASSWORD` |  | Root docker-compose.yml, production mode: required before `docker compose up`. |
| `GRAFANA_ADMIN_PASSWORD` |  |  |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Internal services (PostgreSQL, Mailpit, Prometheus, Grafana) listen on 127.0.0.1 by default. Set a specific address (e.g. the server LAN IP) only if they must be reachable from other hosts. |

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
| `ENV` | `local` |  |
| `SERVICE_NAME` | `machine-simulator` |  |

**Hot edge object buffer (RustFS, S3-compatible)**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `RUSTFS_ACCESS_KEY` |  |  |
| `RUSTFS_SECRET_KEY` |  |  |
| `S3_RAW_BUCKET` | `machine-raw` |  |
| `S3_QUARANTINE_BUCKET` | `machine-quarantine` |  |
| `S3_ML_BUCKET` | `machine-ml` |  |
| `S3_ENDPOINT` | (commented out) | S3 endpoint of the hot buffer; docker-compose.yml sets it to http://rustfs:9000. |
| `S3_ACCESS_KEY` | (commented out) | Access key of the hot buffer; docker-compose.yml sets it from RUSTFS_ACCESS_KEY. |
| `S3_SECRET_KEY` | (commented out) | Secret key of the hot buffer; docker-compose.yml sets it from RUSTFS_SECRET_KEY. |

**Cold object storage (Garage, S3-compatible)**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | `http://garage-cold:3900` |  |
| `GARAGE_ACCESS_KEY` |  | Garage key format: access key GK + 24 hex chars, secret key 64 hex chars |
| `GARAGE_SECRET_KEY` |  |  |
| `GARAGE_RPC_SECRET` |  | Required by Garage (it refuses to start without it): 64 hex chars, openssl rand -hex 32 |
| `S3_COLD_BUCKET` | `machine-ml-cold` |  |
| `S3_COLD_ACCESS_KEY` | (commented out) | Access key of the cold tier used by the dataset builder; falls back to S3_ACCESS_KEY when S3_COLD_ENDPOINT is unset. |
| `S3_COLD_SECRET_KEY` | (commented out) | Secret key of the cold tier used by the dataset builder. |

**PostgreSQL**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `POSTGRES_USER` | `mlops` |  |
| `POSTGRES_PASSWORD` |  |  |
| `POSTGRES_DB` | `machine_logs` |  |
| `PG_DSN` | (commented out) | Connection string used by the dataset builder to upsert feature windows; docker-compose.yml builds it from the POSTGRES_* values. Unset: the builder writes no rows to PostgreSQL. |

**Grafana**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `GF_SECURITY_ADMIN_USER` | `admin` | Provisioning admin (empty = local-dev default) |
| `GF_SECURITY_ADMIN_PASSWORD` |  |  |

**Simulator**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `SIM_RATE_HZ` | `2.0` |  |
| `SIM_ROTATE_MAX_LINES` | `2000` |  |
| `SIM_MACHINES` | `M-01:line-01:plc-controller,M-02:line-01:cnc-mill,M-03:line-02:gas-flow-meter,M-04:line-03:power-meter` |  |

**Dataset builder**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `BUILDER_WINDOW_MINUTES` | `5` |  |
| `BUILDER_WATERMARK_LOOKBACK_MIN` | `15` |  |
| `BUILDER_HORIZON_WINDOWS` | `1` |  |
| `BUILDER_WATCH_INTERVAL_SEC` | `30` |  |
| `BUILDER_PARTITION_LAYOUT` | `domain/dt` |  |
| `BUILDER_PARQUET_COMPRESSION` | `zstd` |  |
| `BUILDER_SEGMENT_RETENTION_HOURS` | `48` |  |

**Edge gateway collector**

| Variable | Value in the example | Description |
| --- | --- | --- |
| `EDGE_CONFIG_URL` |  | In the on-premise stack these go in deploy/on-premise/.env; files referenced below live in deploy/on-premise/certs/ (mounted read-only at /etc/edge-gateway/certs). |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `EDGE_CONFIG_SYNC_SEC` | `30` (commented out) | Seconds between configuration syncs from EDGE_CONFIG_URL (default 30). When set, the value is pinned: a sync interval sent by the console is ignored (reported as a settings warning). |
| `EDGE_INGEST_URL` | (commented out) | URL of the ingestion endpoint the collector pushes batches to. When set, the value is pinned: an ingest URL changed in the console is ignored (reported as a settings warning). |
| `EDGE_SPOOL_DB` | `/var/spool/edge-gateway/spool.db` (commented out) | Path of the local SQLite spool (store-and-forward buffer). |
| `EDGE_SPOOL_MAX_MB` | `1024` (commented out) | Maximum size of the local spool in MB (default 1024). |
| `EDGE_MAX_FLUSH_SEC` | `2` | Max seconds spent draining the local spool per collection cycle (default 2). |
| `EDGE_OPCUA_USERNAME` |  | Device credentials below apply to every connection of the gateway. To give one connection its own value, set the same variable with __<CONNECTION_ID> appended (upper case, other characters as _), e.g. EDGE_OPCUA_USERNAME__CONN_PLC_LINE01 (on-premise stack: in deploy/on-premise/edge-credentials.env, read by the edge-gateway service). OPC UA auth_mode "username-password" |
| `EDGE_OPCUA_PASSWORD` |  |  |
| `EDGE_OPCUA_CERT_PATH` |  | OPC UA auth_mode "x509-cert": both required, the connection fails closed without them e.g. /etc/edge-gateway/certs/opcua-client.pem and /etc/edge-gateway/certs/opcua-client.key |
| `EDGE_OPCUA_KEY_PATH` |  |  |
| `EDGE_OPCUA_SERVER_CERT_PATH` |  | x509-cert mode: the OPC UA server certificate (.der or .pem) is pinned and required. |
| `EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT` | `false` | Explicit, discouraged opt-out: accept any server certificate (man-in-the-middle possible). |
| `EDGE_MQTT_USERNAME` |  | MQTT broker credentials; TLS is used on port 8883 or when EDGE_MQTT_TLS=true |
| `EDGE_MQTT_PASSWORD` |  |  |
| `EDGE_MQTT_TLS` | `false` |  |
| `EDGE_MQTT_CA_CERT` |  | CA bundle for a broker with a private CA, e.g. /etc/edge-gateway/certs/mqtt-ca.pem |
| `EDGE_HTTP_METER_TOKEN` |  | HTTP REST meter bearer token (sent only over HTTPS unless the next flag is true) |
| `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` | `false` |  |

<!-- END GENERATED -->
