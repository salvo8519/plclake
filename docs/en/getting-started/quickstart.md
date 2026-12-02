# Quickstart

Start the evaluation stack on one machine, log in to the console, generate simulated plant
data and see it in Grafana and through the API. No PLC is needed. Allow 10 to 15 minutes,
most of it for the first image build.

!!! warning "Evaluation only"
    This stack serves plain HTTP, sends alert e-mail to Mailpit, takes no backups and builds
    the image on the machine. Do not keep production data in it; use the
    [on-premise stack](../guides/deploy-on-premise.md) for a plant.

## Before you start

- Docker Engine with Docker Compose v2, and Git.
- Internet access: the first start builds the image from source.
- Free local ports 3000 (console), 3001 (Grafana), 5432 (PostgreSQL), 8025 (Mailpit) and 9090
  (Prometheus). All of them are bound to `127.0.0.1`.

## Start the stack

```bash
git clone https://github.com/salvo8519/plclake
cd plclake
cat > .env <<EOF
AUTH_ADMIN_PASSWORD=$(openssl rand -base64 18)
SECRETS_ENCRYPTION_KEY=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 18)
EOF
chmod 600 .env
docker compose up -d --build
```

These four values are the ones the stack requires; [Installation](installation.md) explains
what each protects. Every other setting has a default suited to evaluation.

!!! note "Starting from .env.example"
    `.env.example` is written for local development. If you copy it to `.env` for this stack,
    delete the `SMTP_HOST` and `MAILPIT_UI_URL` lines: their development values point the
    container at itself, and alert e-mail would never reach Mailpit.

Wait until the app is healthy, then check it:

```bash
docker compose ps                         # plclake-platform: "healthy"
curl -fsS http://127.0.0.1:3000/readyz    # "status":"ready","storageMode":"postgres"
```

If the app keeps restarting, read the reason with `docker compose logs app` and see
[Troubleshooting](../guides/troubleshooting.md).

## Log in

Open `http://127.0.0.1:3000`.

- User: `admin@plant.local` (the value of `AUTH_ADMIN_EMAIL` if you set one).
- Password: the value of `AUTH_ADMIN_PASSWORD`, shown by `grep AUTH_ADMIN_PASSWORD .env`.

The session lasts 12 hours. To change the password, open **Users** in the console: changing
`.env` after the first start has no effect on existing accounts.

To open the console from other computers, add `PLCLAKE_APP_BIND_ADDR=0.0.0.0` (or the server
address) to `.env` and run `docker compose up -d` again. Traffic stays plain HTTP.

## Generate simulated data

The platform includes a plant simulator that produces readings for the machine types of the
PLC catalog, so you can see every screen without hardware.

1. Open **Live Simulation**.
2. Choose a profile (for example **Mixed Industrial Fleet**), a duration and a speed.
3. Click **Start Stream**.

The **Full Log Buffer** tab shows each reading as it arrives, **Feature Windows** the
aggregated time windows (5 minutes by default, set in **Job Configuration**) and
**Quarantine Sink** the readings that failed validation.

![Live Simulation console](../assets/screenshots/01-live-console-en.png)

**Fleet Evaluation** summarises availability, faults, thermal peaks and consumption per machine
across lines and domains, with one-click CSV export for operational reporting.

![Fleet Evaluation view](../assets/screenshots/09-fleet-evaluation-en.png)

Simulated machines are stored in the same tables as real ones (flagged with `is_simulated = true`
so production SQL views leave them out). Use the simulator only on an evaluation installation.

## See the data in Grafana

Open `http://127.0.0.1:3001` and log in as `admin` with `GRAFANA_ADMIN_PASSWORD`. Two
dashboards are provisioned:

- **01. Platform Health, System Metrics & Functional Logs**: process, HTTP, ingestion and alert
  metrics from Prometheus, plus the audit log.
- **02. Plant & PLC Operations Monitoring**: availability, faults, temperatures and the
  primary measure of each machine from PostgreSQL (datasource **PostgreSQL Telemetry**).

Set the time range to the last hour if the panels look empty.

## Read the data through the API

1. Open **API Tokens** and create a key with the `read` scope. Copy it: it is shown once.
2. Query the daily indicators:

```bash
curl -fsS -H "X-API-Key: pat_live_..." "http://127.0.0.1:3000/api/v1/ba/kpi?format=csv"
```

The interactive API reference is at `http://127.0.0.1:3000/api/v1/docs`. See
[Extraction](../data/extraction.md) for the endpoints and their filters.

## Where things are

| Service | Address | Credentials |
| --- | --- | --- |
| Console and API | `http://127.0.0.1:3000` | `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` |
| API reference | `http://127.0.0.1:3000/api/v1/docs` | A short-lived test key from the page |
| Grafana | `http://127.0.0.1:3001` | `admin` and `GRAFANA_ADMIN_PASSWORD` |
| Prometheus | `http://127.0.0.1:9090` | None |
| Mailpit (alert e-mail) | `http://127.0.0.1:8025` | None |
| PostgreSQL | `127.0.0.1:5432`, database `machine_logs` | User `mlops` and `POSTGRES_PASSWORD` |

## Stop and clean up

```bash
docker compose down        # stops the stack, keeps the data volumes
docker compose down -v     # also deletes every volume: database, state, Grafana
```

`down -v` cannot be undone.

## Next steps

- Connect a device through an edge gateway: [Your first PLC in Grafana](first-plc-to-grafana.md).
- Install for production: [Deploy on premise](../guides/deploy-on-premise.md).
