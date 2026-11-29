---
source: reference/configuration.md
source_hash: aac50a90f99c
---
# Configurazione

<!-- content: owner TBD -->

<!-- BEGIN GENERATED: env-server -->

**Server**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PORT` | `3000` |  |
| `NODE_ENV` | `development` |  |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `DATABASE_URL` |  | Leave empty in local dev to run with automatic atomic .state/*.json fallback. In on-premise / production, point to your PostgreSQL 16+ instance: Example: `postgres://mlops:<strong-password>@localhost:5432/machine_logs` |
| `DATABASE_SSL` | `false` |  |
| `DATABASE_POOL_MAX` | `10` |  |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `true` (commentata) | Server certificate verification when TLS is on (default: true). Keep it on; mount the CA instead. |
| `DATABASE_SSL_CA_FILE` | (commentata) | CA bundle used to verify the PostgreSQL server certificate (private CA, e.g. CloudNativePG). |
| `DATABASE_CONNECT_RETRIES` | `10` (commentata) | Connection attempts at boot before giving up (default: 10). |

**Autenticazione API**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `API_ENFORCE_AUTH` | `false` | Authentication is ALWAYS enforced when NODE_ENV=production (this flag cannot disable it). Outside production, set API_ENFORCE_AUTH=true to require Bearer / X-API-Key / X-Gateway-Token on all routes. |
| `API_ADMIN_TOKEN` |  |  |
| `API_READ_TOKEN` |  |  |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `SECRETS_ENCRYPTION_KEY` |  | Master AES-256-GCM encryption key for persisted secrets (SMTP password, webhook signing secret). Generate in production with: openssl rand -hex 32 Required in production (boot fails without it). In local dev, if left empty, an auto-generated 0600 key is stored in .state/.master.key |

**Rete e verifiche di raggiungibilità**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `CORS_ORIGIN` |  | Optional comma-separated CORS allowlist (empty = same-origin only) |
| `ALLOW_LOOPBACK_PROBE` | `false` | Set true only when probing a local PLC simulator on 127.0.0.1 / localhost |

**Credenziali di campo dell'edge collector**

| Variabile | Valore nell'esempio | Descrizione |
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

**Canali di notifica**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SMTP_HOST` | `127.0.0.1` | Local `npm run dev`: 127.0.0.1 (Mailpit on the host). The Docker quick stack defaults to the `mailpit` service: leave SMTP_HOST unset there. |
| `SMTP_PORT` | `1025` |  |
| `SMTP_SECURE` | `false` |  |
| `SMTP_USER` |  |  |
| `SMTP_PASS` |  |  |
| `SMTP_FROM` | `alerts@telemetry.plant.local` |  |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (commentata) | TLS certificate verification for implicit TLS and STARTTLS relays (default: true). Set to false only for an internal relay with a self-signed certificate. |
| `ALERT_EMAIL_TO` | `maintenance@plant.local` |  |
| `MAILPIT_UI_URL` | `http://localhost:8025` | Docker quick stack: leave unset (defaults to http://mailpit:8025 inside the network). |
| `ALERT_WEBHOOK_URL` |  |  |
| `ALERT_WEBHOOK_SECRET` |  |  |

**Utenti e proxy di identità**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `AUTH_ADMIN_EMAIL` | `admin@plant.local` |  |
| `AUTH_ADMIN_PASSWORD` |  | Required in production (min 12 chars). Outside production a random password is generated and printed once at first boot when left empty. |
| `AUTH_SEED_DEMO_USERS` | `false` | Demo operator/viewer accounts are seeded only outside production and only when set to true. |
| `AUTH_DEMO_OPERATOR_PASSWORD` | (commentata) | Password of the demo operator account; generated at first boot when unset. |
| `AUTH_DEMO_VIEWER_PASSWORD` | (commentata) | Password of the demo viewer account; generated at first boot when unset. |
| `TRUST_PROXY_AUTH_HEADERS` | `false` | Trust identity headers (X-Auth-Request-Email / X-Forwarded-Email) set by an authenticating proxy such as oauth2-proxy. Requires TRUST_PROXY_AUTH_SECRET (32+ characters): the proxy must send it as the X-PLCLake-Proxy-Secret header, so direct clients cannot forge an identity. |
| `TRUST_PROXY_AUTH_SECRET` | (commentata) | Shared secret (32+ characters) the authenticating proxy sends as X-PLCLake-Proxy-Secret. |
| `TRUST_PROXY` | `false` | Express trust proxy: number of hops, true/false, or trusted subnets (e.g. loopback,10.0.0.0/8). Set it when running behind an ingress/reverse proxy so rate limits and audit IPs see real clients. |

**Osservabilità e log**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PLANT_SITE_ID` | `plant-01` |  |
| `LOG_LEVEL` | `info` |  |
| `METRICS_AUTH_REQUIRED` | (commentata) | /metrics requires a credential (any read/edge/admin key, sent as Bearer) when NODE_ENV=production; set METRICS_AUTH_REQUIRED=false only if the endpoint is reachable from the scraper alone. |

**Reti di impianto offline**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SCALAR_CDN_URL` |  | Optional internal URL hosting @scalar/api-reference standalone JS bundle for /api/docs Leave empty to use the default Scalar CDN. |

**Stack Docker Compose**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_PASSWORD` |  | Root docker-compose.yml, production mode: required before `docker compose up`. |
| `GRAFANA_ADMIN_PASSWORD` |  |  |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Internal services (PostgreSQL, Mailpit, Prometheus, Grafana) listen on 127.0.0.1 by default. Set a specific address (e.g. the server LAN IP) only if they must be reachable from other hosts. |

<!-- END GENERATED -->

<!-- BEGIN GENERATED: env-edge -->

**Stack**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `ENV` | `local` |  |
| `SERVICE_NAME` | `machine-simulator` |  |

**Buffer di oggetti sull'edge (RustFS, compatibile S3)**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `RUSTFS_ACCESS_KEY` |  |  |
| `RUSTFS_SECRET_KEY` |  |  |
| `S3_RAW_BUCKET` | `machine-raw` |  |
| `S3_QUARANTINE_BUCKET` | `machine-quarantine` |  |
| `S3_ML_BUCKET` | `machine-ml` |  |
| `S3_ENDPOINT` | (commentata) | S3 endpoint of the hot buffer; docker-compose.yml sets it to http://rustfs:9000. |
| `S3_ACCESS_KEY` | (commentata) | Access key of the hot buffer; docker-compose.yml sets it from RUSTFS_ACCESS_KEY. |
| `S3_SECRET_KEY` | (commentata) | Secret key of the hot buffer; docker-compose.yml sets it from RUSTFS_SECRET_KEY. |

**Archivio storico a oggetti (Garage, compatibile S3)**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | `http://garage-cold:3900` |  |
| `GARAGE_ACCESS_KEY` |  | Garage key format: access key GK + 24 hex chars, secret key 64 hex chars |
| `GARAGE_SECRET_KEY` |  |  |
| `GARAGE_RPC_SECRET` |  | Required by Garage (it refuses to start without it): 64 hex chars, openssl rand -hex 32 |
| `S3_COLD_BUCKET` | `machine-ml-cold` |  |
| `S3_COLD_ACCESS_KEY` | (commentata) | Access key of the cold tier used by the dataset builder; falls back to S3_ACCESS_KEY when S3_COLD_ENDPOINT is unset. |
| `S3_COLD_SECRET_KEY` | (commentata) | Secret key of the cold tier used by the dataset builder. |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_USER` | `mlops` |  |
| `POSTGRES_PASSWORD` |  |  |
| `POSTGRES_DB` | `machine_logs` |  |
| `PG_DSN` | (commentata) | Connection string used by the dataset builder to upsert feature windows; docker-compose.yml builds it from the POSTGRES_* values. Unset: the builder writes no rows to PostgreSQL. |

**Grafana**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `GF_SECURITY_ADMIN_USER` | `admin` | Provisioning admin (empty = local-dev default) |
| `GF_SECURITY_ADMIN_PASSWORD` |  |  |

**Simulatore**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SIM_RATE_HZ` | `2.0` |  |
| `SIM_ROTATE_MAX_LINES` | `2000` |  |
| `SIM_MACHINES` | `M-01:line-01:plc-controller,M-02:line-01:cnc-mill,M-03:line-02:gas-flow-meter,M-04:line-03:power-meter` |  |

**Dataset builder**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `BUILDER_WINDOW_MINUTES` | `5` |  |
| `BUILDER_WATERMARK_LOOKBACK_MIN` | `15` |  |
| `BUILDER_HORIZON_WINDOWS` | `1` |  |
| `BUILDER_WATCH_INTERVAL_SEC` | `30` |  |
| `BUILDER_PARTITION_LAYOUT` | `domain/dt` |  |
| `BUILDER_PARQUET_COMPRESSION` | `zstd` |  |
| `BUILDER_SEGMENT_RETENTION_HOURS` | `48` |  |

**Collector dell'edge gateway**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `EDGE_CONFIG_URL` |  | In the on-premise stack these go in deploy/on-premise/.env; files referenced below live in deploy/on-premise/certs/ (mounted read-only at /etc/edge-gateway/certs). |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `EDGE_CONFIG_SYNC_SEC` | `30` (commentata) | Seconds between configuration syncs from EDGE_CONFIG_URL (default 30). |
| `EDGE_INGEST_URL` | (commentata) | URL of the ingestion endpoint the collector pushes batches to. |
| `EDGE_SPOOL_DB` | `/var/spool/edge-gateway/spool.db` (commentata) | Path of the local SQLite spool (store-and-forward buffer). |
| `EDGE_SPOOL_MAX_MB` | `1024` (commentata) | Maximum size of the local spool in MB (default 1024). |
| `EDGE_MAX_FLUSH_SEC` | `2` | Max seconds spent draining the local spool per collection cycle (default 2). |
| `EDGE_OPCUA_USERNAME` |  | OPC UA auth_mode "username" |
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
