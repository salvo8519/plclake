# Deploy on premise

The on-premise stack in `deploy/onprem` is the production installation for one plant server:
it runs a released image behind a TLS reverse proxy, with connection pooling and verified
database backups. Everything it mounts lives in that directory, so the directory can be copied
alone to the server, also without internet access.

## What the stack runs

| Service | Role |
| --- | --- |
| `proxy` | Caddy 2: the only published entry point (ports 80 and 443), TLS, compression, unbuffered live streams |
| `plclake` | The platform (console, API, ingestion), non-root, memory limit `PLCLAKE_MEM_LIMIT` |
| `pgbouncer` | Connection pooler in transaction mode between the app and PostgreSQL |
| `postgres` | PostgreSQL 18 with `scram-sha-256` authentication and `/var/lib/postgresql` volume; not published on the network |
| `pg-backup` | A verified database dump every `BACKUP_INTERVAL_SEC` (one day by default) |
| `prometheus`, `grafana` | Optional, in `docker-compose.observability.yml` |

Every service runs with `no-new-privileges` and rotates its container logs (5 files of 20 MB).

## Before you start

- A Linux server with Docker Engine and Docker Compose v2.
- Access to `ghcr.io` and Docker Hub, or the offline image archive described below.
- The name or address users will type to reach the console, and a decision on TLS.
- The required secrets: see [Installation](../getting-started/installation.md#prepare-the-secrets-before-the-first-command).

## Install

```bash
cd deploy/onprem
cp .env.onprem.example .env
chmod 600 .env
```

Edit `.env`:

1. Set `AUTH_ADMIN_PASSWORD`, `SECRETS_ENCRYPTION_KEY` and `POSTGRES_PASSWORD`.
2. Set `PLCLAKE_SITE_ADDRESS` (see [TLS](#tls)) and, if needed, `PLANT_SITE_ID` and
   `AUTH_ADMIN_EMAIL`.
3. Set `SMTP_HOST` and the other `SMTP_*` values of your mail relay to receive alert e-mail.

Start and check:

```bash
docker compose up -d
docker compose ps                              # plclake-app "healthy"
curl -fsS http://localhost/readyz
curl -fsS http://localhost/api/v1/version
```

Compose stops with an explicit message while a required value is missing. If the app
container restarts in a loop, `docker compose logs plclake` shows the reason (for example a
password shorter than 12 characters).

Log in at the site address with `AUTH_ADMIN_EMAIL` (default `admin@plant.local`) and
`AUTH_ADMIN_PASSWORD`. Then create a second administrator in **Users**, so that a lost password never
locks the plant out; a forgotten password can also be reset from the server, see
[Reset a password from the server](operations.md#reset-a-password-from-the-server).

## Main settings

The complete list of variables is in [Configuration](../reference/configuration.md); the
template `.env.onprem.example` comments each one.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PLCLAKE_IMAGE` | The current release | Image of the platform; change it to upgrade |
| `PLCLAKE_SITE_ADDRESS` | `:80` | Address served by Caddy; selects the TLS mode |
| `HTTP_PORT`, `HTTPS_PORT` | 80, 443 | Published ports of Caddy |
| `PLCLAKE_MEM_LIMIT` | `1024M` | Memory limit of the app container |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Address on which Prometheus and Grafana are published |
| `TRUST_PROXY` | `1` | Proxy hops in front of the app. Caddy is one; set `2` (or the proxy subnets) when a load balancer sits in front of Caddy, so that rate limits and the audit log see real client addresses |
| `METRICS_AUTH_REQUIRED` | `true` | `/metrics` requires a credential |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` | Verifies the mail relay certificate, also with STARTTLS. Set `false` only for an internal relay with a self-signed certificate |
| `BACKUP_INTERVAL_SEC`, `BACKUP_RETENTION_DAYS`, `BACKUP_KEEP_MIN` | 86400, 14, 3 | Dump frequency, retention, and the number of newest dumps always kept |

The console is reachable only through Caddy. PostgreSQL has no published port: BI tools that
need SQL access require a change to the Compose file, see
[Grafana and Power BI](../data/bi-grafana-power-bi.md).

## TLS

`PLCLAKE_SITE_ADDRESS` selects how Caddy serves the console. Caddy sends
`Strict-Transport-Security` only on responses served over TLS.

| Case | Setting | What else is needed |
| --- | --- | --- |
| Public DNS name, certificate from Let's Encrypt | `PLCLAKE_SITE_ADDRESS=plclake.example.com` | The name resolves to the server and ports 80 and 443 are reachable from the internet for the certificate challenge |
| Plant network without internet, internal CA | `PLCLAKE_SITE_ADDRESS=https://plclake.plant.local` and `tls internal` in the `Caddyfile` | Distribute the Caddy root certificate to clients |
| TLS ends on an existing load balancer or firewall | `PLCLAKE_SITE_ADDRESS=:80` (default) | `TRUST_PROXY` set to the number of proxies; Caddy does not listen on 443 |

For the internal CA:

1. In `Caddyfile`, remove the `#` in front of `tls internal`.
2. Set `PLCLAKE_SITE_ADDRESS=https://plclake.plant.local` (your name) and run
   `docker compose up -d`.
3. Export the root certificate:

    ```bash
    docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./plclake-root.crt
    ```

4. Install `plclake-root.crt` as a trusted root on the browsers' computers, on the Power BI
   gateway, and on every edge gateway (`SSL_CERT_FILE`, see
   [Edge gateway](edge-gateway.md#platform-address-and-gateway-key)).

The CA lives in the `plclake_caddy_data` volume, which `backup.sh` saves: restoring it keeps
the clients' trust.

To use a certificate issued by your company CA, put the `tls <cert-file> <key-file>` directive
in the `Caddyfile` and mount the two files into the `proxy` service. The shipped files do not
include this case.

## Observability

Prometheus and Grafana are optional. They live in `docker-compose.observability.yml` and are
not read until you enable them.

1. Create a credential with the `read` scope: a personal API token from **API Tokens**, or
   `API_READ_TOKEN` in `.env`. Choose an expiry you will track, or **Never**: when the token
   expires, scraping fails with 401.
2. Store it for Prometheus, which runs as user `nobody`:

    ```bash
    install -d -m 700 secrets
    printf '%s' 'pat_live_...' > secrets/metrics_token
    chmod 644 secrets/metrics_token
    ```

3. In `.env`, uncomment `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml`, set
   `GRAFANA_ADMIN_PASSWORD` and `GRAFANA_DB_PASSWORD` (`openssl rand -hex 24`).
4. Run `docker compose up -d`.

With `COMPOSE_FILE` in `.env`, every plain `docker compose` command in this directory includes
both files.

| Item | Detail |
| --- | --- |
| Grafana | `http://127.0.0.1:3001` (`GRAFANA_PORT`), login `GRAFANA_ADMIN_USER` (default `admin`) |
| Prometheus | `http://127.0.0.1:9090` (`PROMETHEUS_PORT`), retention `PROMETHEUS_RETENTION` (30 days) |
| Database access of Grafana | Role `plclake_grafana_ro`, created by the one-shot job `grafana-db-role` at every `up`: read-only, limited to the dashboard tables and views, no access to users or stored secrets |
| Opening Grafana to the LAN | `GRAFANA_BIND_ADDR=0.0.0.0` (or the server address). Grafana has its own login; Prometheus has none, keep it on `127.0.0.1` |

`PLCLAKE_BIND_ADDR` moves both Prometheus and Grafana to another address; prefer
`GRAFANA_BIND_ADDR`, which moves Grafana only. Metric names and dashboards are described in
[Observability](../reference/observability.md) and [Operations](operations.md#monitoring).

## Air-gapped installation

On a machine with internet access, pull every image the stack uses and save them to one file.
The version is read from the template, so the list matches the files you copy.

```bash
cd deploy/onprem
VERSION=$(sed -n 's|^PLCLAKE_IMAGE=.*:||p' .env.onprem.example)
IMAGES="ghcr.io/salvo8519/plclake:$VERSION postgres:18-alpine edoburu/pgbouncer:v1.26.1-p0 caddy:2.11.9-alpine prom/prometheus:v3.13.7 grafana/grafana:12.4.17"
for i in $IMAGES; do docker pull "$i"; done
docker save $IMAGES | gzip > plclake-$VERSION-offline-images.tar.gz
```

Check the list against the Compose files, with a filled `.env`:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml docker compose config --images
```

Copy the archive and the whole `deploy/onprem` directory to the plant server, then:

```bash
gunzip -c plclake-<version>-offline-images.tar.gz | docker load
cd onprem
cp .env.onprem.example .env && chmod 600 .env    # fill it as in Install
docker compose up -d --pull never
```

Also bring the edge gateway image (see [Edge gateway](edge-gateway.md#install-the-gateway)).
The interactive API reference loads its script from a public CDN; on an offline network set
`SCALAR_CDN_URL` to an internal copy of the `@scalar/api-reference` standalone script.

## Next steps

- Back up, restore, upgrade and monitor: [Operations](operations.md).
- Users, roles and keys: [API keys and users](api-keys-and-users.md).
- Connect the first device: [Your first PLC in Grafana](../getting-started/first-plc-to-grafana.md).
