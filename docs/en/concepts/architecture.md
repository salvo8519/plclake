# Architecture

PLCLake has two parts that run in different places: an edge gateway on the plant network and
a platform on a server. This page shows what each part does, where data is kept and which
parts of the repository are optional.

## The parts at a glance

```mermaid
flowchart LR
  M["PLCs and meters<br/>OPC UA, Modbus TCP, MQTT, HTTP"] --> G["Edge gateway<br/>polling, local spool"]
  G -- "HTTPS, edge key" --> P["Platform<br/>validation, windows, alerts"]
  S["Built-in simulation"] --> P
  P --> D[("PostgreSQL<br/>feature windows, views,<br/>configuration, audit")]
  P --> C["Console and REST API"]
  D --> B["Grafana, Power BI, SQL"]
  P --> A["Alert e-mail and webhooks"]
```

| Part | Runs on | Written in | Lives in |
| --- | --- | --- | --- |
| Edge gateway | A host of the plant network (industrial PC, VM) | Python 3.11 | `project_repo/machine-logs-ml-pipeline/src/edge_gateway/` |
| Platform | A server or a Kubernetes cluster | Node.js 22, React console | `server.ts`, `src/` |
| Database | Next to the platform | PostgreSQL 16 | created by the platform at start-up |
| Dataset kit (optional) | A separate host or the same server | Python 3.11 | `project_repo/machine-logs-ml-pipeline/` |

## Edge gateway

The edge gateway is the only part that talks to the machines. It:

- polls each configured connection over OPC UA, Modbus TCP, MQTT (JSON payloads) or HTTP,
  each on its own poll interval;
- maps the values read to the channel names of the machine type, and builds one reading per
  machine in the [telemetry envelope](telemetry-envelope.md);
- writes every reading to a local SQLite spool before sending it, so a network outage does
  not lose data as long as the spool has room (1024 MB by default, 256 MB or 4096 MB
  selectable in the console); when the spool is full the oldest readings are evicted, and
  every eviction is logged and counted;
- sends readings in batches to `POST /api/v1/ingest/batch` and downloads its list of
  connections from `GET /api/v1/edge/config`, both over one outbound HTTP(S) connection with
  an API key of scope `edge`;
- moves batches the platform rejects for good (malformed content) to a dead-letter table
  instead of retrying them forever.

The console generates an install kit for the gateway (Docker Compose file, environment file,
connection list and install script). The gateway image is built from this repository; no
published image exists yet. Details are in the [edge gateway guide](../guides/edge-gateway.md)
and the [OT/IT topology](ot-it-topology.md).

## Platform

The platform is one Node.js process that serves the console, the REST API and the API
reference. Its main functions are:

| Function | What it does |
| --- | --- |
| Ingestion | Accepts batches of up to 5,000 readings, validates each one, quarantines invalid readings with a reason and drops duplicates by event id |
| Aggregation | Groups valid readings per machine into time windows of 1, 5 or 15 minutes and computes the feature row of each window |
| Live console | Shows recent readings, quarantined records, windows and pipeline counters as they arrive; runs the built-in simulation |
| Catalog | Keeps the machine types with their channels, units and thresholds |
| Plant connections | Keeps the list of connections the gateways poll, probes endpoints and generates the gateway install kit |
| Alerts | Evaluates rules on feature windows and notifies by e-mail and signed webhook |
| Access control | Users, roles, sessions, API keys and the audit log; see the [security model](security-model.md) |
| Observability | `/healthz`, `/readyz`, `/api/v1/version` and Prometheus metrics; see [observability](../reference/observability.md) |

Readings from the edge gateway and readings of the built-in simulation go through the same
validation and aggregation. A fresh installation shows simulated data until a gateway sends
real readings.

The API is described by an OpenAPI 3.1 document generated from the same schemas that validate
the requests; see the [API reference](../reference/api.md).

## Where data is kept

The platform keeps aggregated windows, not every raw reading.

| Data | Where | For how long |
| --- | --- | --- |
| Feature windows | PostgreSQL table `ml_machine_features` | Until deleted: the platform does not prune it |
| Daily and monthly indicators | SQL views `vw_ba_controllo_gestione_daily` and `vw_ba_plant_cost_kpi` over the windows | Computed on read |
| Configuration, users, API keys, connections, alert rules | PostgreSQL table `control_plane_state` (JSON, secrets encrypted) | Until changed |
| Audit log | PostgreSQL table `audit_log` | Until deleted |
| Recent readings and quarantined records | Memory of the platform, for the console | The latest 180 readings and 200 quarantine records |
| Readings not yet delivered | SQLite spool of the edge gateway | Until delivered, or evicted when the spool is full |

Without `DATABASE_URL` (local development) the platform keeps configuration, users and the
audit log in JSON files under `.state/`. With `DATABASE_URL` set and the database unreachable,
it retries and then stops instead of falling back to files. The columns of the table and the
views are listed in the [dataset schema](../reference/dataset-schema.md); how long to keep data
and what the cold tier is today are explained in [hot and cold storage](hot-cold-storage.md).

## Deployments

| Deployment | Files | Use |
| --- | --- | --- |
| Evaluation stack | `docker-compose.yml` at the repository root | One machine, plain HTTP, test mail inbox, no backups |
| On-premise stack | `deploy/onprem/` | Plant server: TLS proxy (Caddy), PgBouncer, PostgreSQL, backup, restore and upgrade scripts, optional Prometheus and Grafana |
| Kubernetes | `deploy/helm/plclake/` | Helm chart, one replica |

The platform runs as a single replica because sessions and rate-limit counters are kept in
memory ([ADR 0007](../project/adr/0007-single-replica-in-memory-sessions.md)). See the
[installation guide](../getting-started/installation.md) to choose a deployment.

## The optional dataset kit

`project_repo/machine-logs-ml-pipeline/` also contains tools that are not part of the
platform: a dataset builder that reads readings written as JSON lines, computes the same kind
of feature windows, writes them as partitioned Parquet files (DuckDB, ZSTD compression) and
uploads them to an S3-compatible store; an on-premise kit that runs it with its own
PostgreSQL, Garage object store and Grafana; and a log simulator. In that kit the edge gateway
writes readings to local files for the builder instead of sending them to the platform. It is
for teams that want a long history of windows as files on object storage, for analytics or
machine learning; see [hot and cold storage](hot-cold-storage.md) and
[datasets](../data/datasets.md).
