# Installation

This page lists what PLCLake needs, helps you choose a deployment and prepare the secrets
that every deployment asks for before its first start.

## What you install

PLCLake has two parts that run in different places.

| Part | Where it runs | Delivered as |
| --- | --- | --- |
| Platform: console, API, ingestion, alerts | One server in the plant or data centre | Container image `ghcr.io/salvo8519/plclake:<version>` (the evaluation stack builds it locally) |
| PostgreSQL 16 | Same server (Compose stacks) or an external database (Kubernetes) | `postgres:16-alpine` image, or your own PostgreSQL |
| Edge gateway | A PC or IPC on the plant network that can reach the PLCs and the platform | Built from `project_repo/machine-logs-ml-pipeline/src` (no published image) |
| Prometheus and Grafana (optional) | Same server | Public images, started by the Compose files |

The platform never connects to a PLC to read data: every reading arrives from an edge
gateway, which opens all connections itself. See [Edge gateway](../guides/edge-gateway.md).

## Requirements

| Item | Requirement |
| --- | --- |
| Server operating system | Linux with Docker Engine and Docker Compose v2 (Compose stacks), or a Kubernetes cluster with Helm 3 |
| Internet access | The evaluation stack builds the image and needs the npm registry and Docker Hub. The on-premise stack only pulls images, and can be installed offline from an image archive |
| Database | PostgreSQL 16, included in the Compose stacks; provided by you on Kubernetes |
| Edge gateway host | Linux with Docker, network routes to the PLC ports (502, 4840, 1883 or 8883, HTTP or HTTPS) and an outbound route to the platform |
| Browser | A current browser for the console and Grafana |

The project publishes no sizing table. The shipped defaults are a starting point: the
on-premise stack limits the app container to 1 GiB of memory (`PLCLAKE_MEM_LIMIT`) and gives
PostgreSQL 256 MB of shared buffers; the Helm chart requests 200m CPU and 256 MiB and limits
the pod to 1 CPU and 1 GiB (`values-prod.yaml`: 2 CPU, 2 GiB). Disk use grows with the number
of machines, the polling interval and the retention you keep.

## Choose a deployment

| Deployment | Use it for | What you get | What it does not include |
| --- | --- | --- | --- |
| Evaluation stack (root `docker-compose.yml`) | Trying PLCLake on one machine | Console, PostgreSQL, Prometheus, Grafana and Mailpit; ports bound to `127.0.0.1` | TLS, real alert e-mail (alerts go to Mailpit), backups, an upgrade path |
| On-premise stack (`deploy/onprem`) | A production installation on a plant server | Caddy reverse proxy with TLS, PgBouncer, verified daily database dumps, backup, restore and upgrade scripts, optional Prometheus and Grafana | High availability (one app container) |
| Kubernetes (`deploy/helm/plclake`) | Clusters that already run PostgreSQL and an ingress controller | Hardened pod, startup and readiness probes, optional ServiceMonitor and NetworkPolicy | PostgreSQL itself, more than one replica |

!!! warning "The evaluation stack is not a production install"
    It serves plain HTTP, sends alert e-mail to Mailpit (a mail catcher), takes no backups and
    builds an image tagged `plclake:latest` on the machine. For a plant use the on-premise
    stack or Kubernetes.

## Prepare the secrets before the first command

Every deployment runs in production mode and refuses to start until these values are set.
Prepare them first and keep them in a password manager.

| Value | Evaluation stack | On-premise stack | Kubernetes Secret |
| --- | --- | --- | --- |
| `AUTH_ADMIN_PASSWORD`, at least 12 characters | Required | Required | Required for the first install |
| `SECRETS_ENCRYPTION_KEY` | Required | Required | Required |
| `POSTGRES_PASSWORD` | Required | Required | Part of `DATABASE_URL` |
| `GRAFANA_ADMIN_PASSWORD` | Required | Only with the observability file | Not used |
| `GRAFANA_DB_PASSWORD` and a metrics token file | Not used | Only with the observability file | `API_READ_TOKEN` when the ServiceMonitor is on |
| `AUTH_ADMIN_EMAIL` (login name) | Optional, default `admin@plant.local` | Optional, same default | Optional, same default |

### Generate the values

```bash
openssl rand -hex 32       # SECRETS_ENCRYPTION_KEY: 64 hexadecimal characters
openssl rand -base64 18    # AUTH_ADMIN_PASSWORD, GRAFANA_ADMIN_PASSWORD: 24 characters
openssl rand -hex 24       # POSTGRES_PASSWORD, GRAFANA_DB_PASSWORD: 48 hexadecimal characters
```

Use hexadecimal values for `POSTGRES_PASSWORD`: the Compose files insert it into a database
URL, where characters such as `/`, `@` or `:` would break the address. The server accepts any
non-empty `SECRETS_ENCRYPTION_KEY` and derives a key from a value that is not 64 hexadecimal
characters, but a random 64-character hex key is the intended form.

### Values you must keep

- `SECRETS_ENCRYPTION_KEY` encrypts the stored API keys, the SMTP password and the webhook
  secret. With a different key these become unreadable. Never generate a new one for an
  existing installation; keep a copy offline, apart from the backups.
- `POSTGRES_PASSWORD` is applied by PostgreSQL only when the data volume is created. Changing
  it later in `.env` locks the app out of its database: rotate it with the procedure in
  [Operations](../guides/operations.md#rotate-the-database-password).
- `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` create the first administrator on an empty
  installation only. Later changes in `.env` have no effect (change the password in the
  console), but the password is still checked at every start, so keep a valid value.

## Install

| Deployment | Next page |
| --- | --- |
| Evaluation stack | [Quickstart](quickstart.md) |
| On-premise stack | [Deploy on premise](../guides/deploy-on-premise.md) |
| Kubernetes | [Deploy on Kubernetes](../guides/deploy-kubernetes.md) |
| Edge gateway, after the platform | [Your first PLC in Grafana](first-plc-to-grafana.md) and [Edge gateway](../guides/edge-gateway.md) |

Upgrading an existing 1.0 installation is not a fresh install: follow
[Upgrade from 1.0 to 1.1](../guides/operations.md#upgrade-from-10-to-11) before you set the new
values.

## Check the installation

Replace the address with the one of your deployment (`http://127.0.0.1:3000` for the
evaluation stack, `http://localhost` or your host name for the on-premise stack).

```bash
curl -fsS http://localhost/healthz          # the process is alive
curl -fsS http://localhost/readyz           # "status":"ready" and "storageMode":"postgres"
curl -fsS http://localhost/api/v1/version   # release and build information
docker compose ps                           # every service running, the app "healthy"
```

`/readyz` answers 503 while the database is unreachable. If a container restarts in a loop or
Compose refuses to start, see [Troubleshooting](../guides/troubleshooting.md).
