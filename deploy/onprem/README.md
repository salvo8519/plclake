# PLCLake — On-Premise & Air-Gapped Deployment Runbook

Deploy the immutable **PLCLake** container stack on any Linux server (Ubuntu/RHEL/Debian) with Docker Engine + Compose v2 — with or without Internet access. Everything the stack mounts lives in this directory, so `deploy/onprem/` can be copied alone.

## Included Services

| Service | Role |
| :--- | :--- |
| `proxy` (Caddy 2) | TLS termination, gzip/zstd compression, unbuffered SSE streaming to PLCLake |
| `plclake` | Hardened non-root Node.js 26 app serving UI, REST API, OpenAPI 3.1, and `/metrics` |
| `pgbouncer` | Transaction-mode connection pooler for high-throughput concurrent PLC batch ingestion |
| `postgres` | PostgreSQL 18 (`scram-sha-256`, WAL compression, persistent volume `/var/lib/postgresql`, 256 MB `/dev/shm`) |
| `pg-backup` | Verified compressed `pg_dump` every `BACKUP_INTERVAL_SEC` with safe retention |
| `prometheus` + `grafana` | Optional observability (`docker-compose.observability.yml`, section 5) |

All services run with `no-new-privileges` and rotate their logs (`json-file`, 5 x 20 MB per container), so an unattended server does not fill its disk with container logs.

---

## 1. Online Installation (Server with Registry Access)

```bash
cd deploy/onprem
cp .env.onprem.example .env
chmod 600 .env
openssl rand -hex 32          # value for SECRETS_ENCRYPTION_KEY
# Edit .env: AUTH_ADMIN_PASSWORD, SECRETS_ENCRYPTION_KEY, POSTGRES_PASSWORD, PLCLAKE_SITE_ADDRESS
docker compose up -d
```

The stack runs in production mode and fails closed: `docker compose up` stops with an explicit message until the required values in `.env` are set.

| Variable | Requirement |
| :--- | :--- |
| `AUTH_ADMIN_PASSWORD` | Initial administrator (login `AUTH_ADMIN_EMAIL`, default `admin@plant.local`), at least 12 characters. Applied only on an empty installation. |
| `SECRETS_ENCRYPTION_KEY` | 64 hex characters (`openssl rand -hex 32`); keep it stable, it decrypts stored API tokens and alert secrets. |
| `POSTGRES_PASSWORD` | Database password shared by PostgreSQL, PgBouncer, backups and the app. Applied by PostgreSQL only when the volume is created (see section 4.3 to change it). |

If the app container restarts in a loop, read the reason with `docker compose logs plclake` (for example a password shorter than 12 characters).

`TRUST_PROXY=1` is preset because Caddy is the only client of the app container: rate limits and the audit log then record real client IPs. Change it only if another proxy sits in front of Caddy.

SSO through an authenticating proxy (oauth2-proxy or similar): set `TRUST_PROXY_AUTH_HEADERS=true` **and** `TRUST_PROXY_AUTH_SECRET` (32+ characters); the proxy must send that value as the `X-PLCLake-Proxy-Secret` header on every request. The app refuses to boot with the first and not the second.

Verify deployment version & readiness:

```bash
curl -fsS http://localhost/readyz
curl -fsS http://localhost/api/v1/version
```

### TLS and HSTS

`PLCLAKE_SITE_ADDRESS` selects the mode (see the comments in `Caddyfile`): a public DNS name gets a Let's Encrypt certificate (needs ACME reachability); `https://<name>` plus uncommenting `tls internal` uses Caddy's internal CA, whose root certificate (`docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt .`) must be trusted by browsers, Power BI gateways and edge collectors. `Strict-Transport-Security` is sent only on responses served over TLS. With the default `:80` Caddy does not listen on 443: the published port refuses connections.

---

## 2. Air-Gapped / Offline Plant Installation

On a connected workstation (pull **every** image the stack uses, including the optional observability ones):

```bash
IMAGES="ghcr.io/salvo8519/plclake:1.3.0 postgres:18-alpine edoburu/pgbouncer:v1.26.1-p0 caddy:2.11.9-alpine prom/prometheus:v3.13.7 grafana/grafana:12.4.17"
for i in $IMAGES; do docker pull "$i"; done
docker save $IMAGES | gzip > plclake-1.3.0-offline-images.tar.gz
# Cross-check against the compose files (run inside deploy/onprem with a filled .env):
#   COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml docker compose config --images
```

Transfer `plclake-1.3.0-offline-images.tar.gz` and the whole `deploy/onprem/` directory to the plant server, then run:

```bash
gunzip -c plclake-1.3.0-offline-images.tar.gz | docker load
cd onprem            # the copied deploy/onprem directory
cp .env.onprem.example .env
# Fill .env as in section 1; set SCALAR_CDN_URL to an internal asset server if offline API docs are needed
docker compose up -d --pull never
```

---

## 3. Upgrade & Rollback (short downtime)

The app runs as one container: an upgrade restarts it (downtime of one restart plus the health check). Always take a backup first; the app migrates its schema at boot, so rolling back to an older image after a schema change requires restoring that backup.

```bash
./backup.sh                                  # section 4.1
# Update PLCLAKE_IMAGE in .env (e.g. 1.1.0 -> 1.3.0), then:
docker compose pull
docker compose up -d
curl -fsS http://localhost/api/v1/version
```

Update the whole stack, not only the app: Compose recreates just the services whose image or settings changed, and a release can change `pg-backup`, `pgbouncer` or the proxy too.

Rollback: revert `PLCLAKE_IMAGE` and run `docker compose up -d plclake`. If the new version changed the schema, restore the pre-upgrade backup (section 4.2).

### Upgrade from 1.0 to 1.1

1.1 requires `SECRETS_ENCRYPTION_KEY` and `POSTGRES_PASSWORD`, and both are traps on an existing installation:

- a **new** encryption key makes every stored API key, SMTP password and webhook secret undecryptable; if 1.0 ran without it, the key it generated in `/app/.state/.master.key` must become `SECRETS_ENCRYPTION_KEY`;
- PostgreSQL applies `POSTGRES_PASSWORD` only when the volume is created; a different value in `.env` locks the app out of its database (the 1.0 quick stack used `mlops_local_dev` implicitly). Never run `docker compose down -v` to "fix" it: that deletes all data.

`upgrade-1.0-to-1.1.sh` handles both. Run it with the 1.0 containers still present, after filling `.env` and before starting 1.1:

```bash
./upgrade-1.0-to-1.1.sh              # check only: prints what it found and would do
./upgrade-1.0-to-1.1.sh --apply      # adopts .master.key into .env if needed, dumps the DB
                                     # (pre-1.1-<time>.dump), sets the DB role password to
                                     # POSTGRES_PASSWORD from .env, starts the stack
# Root quick stack: pass its directory, e.g. deploy/onprem/upgrade-1.0-to-1.1.sh . --apply
```

### Upgrade PostgreSQL from 16 to 18 (dedicated volume + backup/restore)

PostgreSQL 18 changes both the on-disk cluster format and the official container volume mount (`/var/lib/postgresql`, with `PGDATA=/var/lib/postgresql/18/docker`). The updated Compose stack therefore uses a dedicated volume (`plclake_pgdata_18`) so your existing PostgreSQL 16 volume (`plclake_pgdata`) stays untouched as a rollback safety net.

Migrate an existing PostgreSQL 16 installation in four steps:

```bash
# 1. Before replacing deploy/onprem/, take a full verified backup while PG 16 is still running:
./backup.sh

# 2. Replace the Compose files with the PostgreSQL 18 stack (keeping your .env and secrets/),
#    then pull and start the stack on the fresh plclake_pgdata_18 volume:
docker compose pull
docker compose up -d

# 3. Restore the custom-format dump into PostgreSQL 18 (single transaction, app stopped meanwhile):
./restore.sh backups/plclake-<time>

# 4. Verify readiness and dashboards; if observability is enabled, re-run `docker compose up -d`
#    so grafana-db-role grants read-only privileges on the restored objects:
curl -fsS http://localhost/readyz
```

Only after verifying console login, historical KPIs and Grafana dashboards, remove the old PostgreSQL 16 volume (`docker volume rm onprem_plclake_pgdata`, adjusting the Compose project prefix if needed).

---

## 4. Backup & Restore

### 4.1 What is backed up

`pg-backup` writes a verified dump every `BACKUP_INTERVAL_SEC` to the `plclake_backups` volume (`plclake_YYYYMMDDTHHMMSSZ.dump`). A failed dump is logged (`docker compose logs pg-backup`) and never deletes older dumps; the newest `BACKUP_KEEP_MIN` dumps are always kept; the container turns **unhealthy** when the last good dump is older than two intervals (`docker compose ps`).

The database alone is not enough to recover. `./backup.sh [destination]` writes one directory with everything needed:

| File | Content |
| :--- | :--- |
| `plclake.dump` | fresh, verified database dump |
| `state.tgz` | `plclake_state` volume (`/app/.state`) |
| `caddy-data.tgz` | Caddy data (TLS certificates and keys, ACME account, internal CA) |
| `env` | copy of `.env`, including `SECRETS_ENCRYPTION_KEY`; without it the encrypted secrets in the dump are useless |

Copy the directory off the server (the dumps volume lives on the same disk) and keep a copy of `SECRETS_ENCRYPTION_KEY` offline, separately from the dumps. Grafana dashboards are provisioned from files in this directory; Prometheus history is not backed up.

### 4.2 Restore

```bash
# Same host, database only (the app is stopped during the restore, one transaction):
./restore.sh backups/plclake-<time>
# Also the app state volume and Caddy data:
./restore.sh backups/plclake-<time> --with-state --with-caddy
# A dump taken by pg-backup (copy it out of the volume first):
docker cp plclake-pg-backup:/backups/plclake_<time>.dump . && ./restore.sh plclake_<time>.dump
```

New host: copy `deploy/onprem/` and the backup directory, `cp <backup>/env .env`, `docker compose up -d`, then `./restore.sh <backup> --with-state --with-caddy`. Test a restore on a spare host periodically.

### 4.3 Rotate the database password

```bash
NEW=$(openssl rand -hex 24)
docker compose exec -T postgres psql -U "${POSTGRES_USER:-plclake}" -d postgres \
  -v pw="$NEW" -v u="${POSTGRES_USER:-plclake}" <<'SQL'
ALTER ROLE :"u" WITH PASSWORD :'pw';
SQL
# Put $NEW into POSTGRES_PASSWORD in .env, then recreate the services that use it:
docker compose up -d
```

---

## 5. Observability (Prometheus + Grafana, optional)

The services live in `docker-compose.observability.yml`; without it nothing of the following is required. To enable:

1. Create a token with the **read** scope: a managed API key from the console (preferred) or `API_READ_TOKEN` in `.env`. The app requires a credential on `/metrics` in production (`METRICS_AUTH_REQUIRED` defaults to on).
2. Store it for Prometheus (readable by the container user `nobody`):
   ```bash
   install -d -m 700 secrets
   printf '%s' '<token>' > secrets/metrics_token && chmod 644 secrets/metrics_token
   ```
3. In `.env`: uncomment `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml`, set `GRAFANA_ADMIN_PASSWORD` and `GRAFANA_DB_PASSWORD` (`openssl rand -hex 24`).
4. `docker compose up -d`.

Grafana reads PostgreSQL through the read-only role `plclake_grafana_ro` (created by the `grafana-db-role` job; SELECT on the dashboard tables and views only, read-only transactions, no access to users or stored secrets); datasources are not editable in the UI. Grafana (`GRAFANA_PORT`, default 3001) and Prometheus (`PROMETHEUS_PORT`, default 9090) publish on `PLCLAKE_BIND_ADDR` (default `127.0.0.1`). To open Grafana to the plant LAN without exposing Prometheus (which has no login), set `GRAFANA_BIND_ADDR=0.0.0.0` or the server address.
