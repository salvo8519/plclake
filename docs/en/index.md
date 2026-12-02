---
hide:
  - navigation
  - toc
---

<div class="pl-hero" markdown>

![PLCLake](assets/brand/mark.svg){ width="96" }

# PLCLake

<p class="pl-tagline">Collect and catalog PLC data.</p>

<p class="pl-promise">From the machines on the shop floor to the console, SQL, Grafana, Power BI and datasets.</p>

PLCLake is an open-source connector for industrial plants. An edge gateway reads PLCs and
meters over OPC UA, Modbus TCP, MQTT and HTTP; the platform validates every reading, catalogs
it by machine type, aggregates it into time windows and makes it available to the people and
tools that need it.

[Install PLCLake](getting-started/installation.md){ .md-button .md-button--primary }
[How it works](concepts/architecture.md){ .md-button }

</div>

!!! note "Status"
    Version <!-- BEGIN GENERATED: version -->1.2.0<!-- END GENERATED -->, for one plant on
    one server. The platform runs as a single replica; support for several replicas is the
    open item of the [roadmap](project/roadmap.md). PLCLake reads data and never commands a
    machine: see the [disclaimer](disclaimer.md).

## Live platform preview

![PLCLake live telemetry streaming console](assets/screenshots/00-live-stream-demo-en.gif)

<div class="grid cards pl-features" markdown>

-   __One gateway for the plant network__

    ---

    The edge gateway polls OPC UA, Modbus TCP, MQTT (JSON) and HTTP devices, keeps readings
    in a local buffer while the network is down and sends them over one outbound connection.
    No inbound port is opened towards the machines.

    [OT/IT topology](concepts/ot-it-topology.md)

-   __Every reading checked__

    ---

    Readings follow one envelope. Invalid ones are quarantined with a reason, and every batch
    reports how many readings were accepted, deduplicated, quarantined or arrived too late.

    [The telemetry envelope](concepts/telemetry-envelope.md)

-   __A catalog of your machines__

    ---

    Each machine type declares its channels, units and thresholds. Eight types are built in;
    you add your own from the console, without code.

    [PLC catalog](data/catalog.md)

-   __Data ready to use__

    ---

    Readings become feature windows per machine in PostgreSQL, with daily and monthly SQL
    views, a REST API with CSV export, starter Grafana dashboards and a Power BI connection.

    [Data overview](data/overview.md)

-   __Alerts and a live console__

    ---

    Operators follow machines live and receive threshold alerts by e-mail or signed webhook.
    Logins and configuration changes are written to the audit log.

    [Operations](guides/operations.md)

-   __Secure by default in production__

    ---

    Roles enforced by the server, scoped API keys, encrypted secrets, and a production mode
    that refuses to start with insecure settings.

    [Security model](concepts/security-model.md)

</div>

## Product modules at a glance

PLCLake is organised into four functional areas in the web console so technical and non-technical
teams share the same source of truth:

| Area | Console modules | Functional role | Guide |
| --- | --- | --- | --- |
| Operations | **Live Simulation**, **Fleet Evaluation**, **Plant Connections** | Real-time telemetry & Pipeline Health monitoring, per-machine OEE/energy KPIs, and OT protocol endpoint setup | [Quick start](getting-started/quickstart.md), [Plant connections](guides/plant-connections.md) |
| Configuration | **PLC Catalog**, **Job Configuration**, **Notifications & Alerts** | Machine data contracts, aggregation windows and anomaly thresholds, SMTP/webhook alerting, and Mailpit diagnostics | [PLC catalog](data/catalog.md), [Data overview](data/overview.md), [Operations](guides/operations.md) |
| Administration | **Users**, **Roles & Permissions**, **API Tokens**, **Audit Log** | Account and session lifecycle, server-enforced RBAC matrix, scoped key rotation, and searchable compliance trail | [API keys and users](guides/api-keys-and-users.md), [Security model](concepts/security-model.md) |
| API & BI | **API Docs (Scalar)**, PostgreSQL views, Grafana & Power BI | 64-operation OpenAPI 3.1 contract, CSV/JSON extraction, starter dashboards, and optional Parquet cold storage | [API reference](reference/api.md), [Grafana and Power BI](data/bi-grafana-power-bi.md) |

## Who it is for

| You are | You get | Start with |
| --- | --- | --- |
| CTO or technical director | Explicit architecture trade-offs, fail-closed security baseline, signed supply chain and zero vendor lock-in | [Architecture](concepts/architecture.md), [ADRs](project/adr/index.md), [security model](concepts/security-model.md), [verify release](guides/verify-release.md) |
| Business or solution architect | Clear boundaries between OT collection, catalog governance, SQL/BI views and optional cold Parquet storage | [Data overview](data/overview.md), [hot and cold storage](concepts/hot-cold-storage.md), [Grafana and Power BI](data/bi-grafana-power-bi.md) |
| Installer or system integrator | Requirements, installation on-premise or on Kubernetes, edge gateway set-up, backup, upgrade and troubleshooting | [Installation](getting-started/installation.md), [on-premise deployment](guides/deploy-on-premise.md), [edge gateway](guides/edge-gateway.md) |
| Administrator or operator | Users and roles, plant connections, alerts, the catalog and the live console | [Quick start](getting-started/quickstart.md), [API keys and users](guides/api-keys-and-users.md), [plant connections](guides/plant-connections.md) |
| Analyst or BI technician | Where the data lives, how to extract it, join it with other sources and use it in Grafana, Power BI or datasets | [Data overview](data/overview.md), [extraction](data/extraction.md), [datasets](data/datasets.md) |

## What you get on day one

- A running platform with a built-in simulation, so the console, alerts, SQL views and
  dashboards can be explored before any PLC is connected.
- A path to the first real machine: register a connection in the console, download the
  edge gateway install kit, start it on a host of the plant network (the gateway image is
  built from this repository) and watch the readings arrive.
- Data that BI tools can read: one PostgreSQL table, two SQL views and an API with CSV export.

What PLCLake does not provide is project work: the choice of indicators, the data model of
your reports and integrations with ERP or MES systems depend on each plant and are left to
the people who know it.
