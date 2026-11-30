<div align="center">

<a href="https://salvo8519.github.io/plclake/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/_shared/assets/brand/banner-dark.svg">
    <img alt="PLCLake. Collect and catalog PLC data." src="docs/_shared/assets/brand/banner-light.svg" width="100%">
  </picture>
</a>

**English** · [Italiano](README.it.md)

<h3>The open-source connector that collects and catalogs industrial PLC data.</h3>

PLCLake reads your PLCs and meters, checks every reading and keeps it in one catalog,<br/>
ready for a live console, alerts, SQL, an API, Grafana, Power BI and datasets.

<!-- BADGES:START -->
<p align="center">
  <a href="https://github.com/salvo8519/plclake/actions/workflows/ci.yml"><img src="https://github.com/salvo8519/plclake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://salvo8519.github.io/plclake/"><img src="https://github.com/salvo8519/plclake/actions/workflows/docs.yml/badge.svg" alt="Docs" /></a>
  <a href="https://salvo8519.github.io/plclake/project/release-notes/"><img src="https://img.shields.io/badge/release-v1.2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="License" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/getting-started/installation/"><img src="https://img.shields.io/badge/Node.js-22-16324F?style=flat-square&labelColor=0B1622" alt="Node.js" /></a>
  <a href="https://salvo8519.github.io/plclake/guides/edge-gateway/"><img src="https://img.shields.io/badge/edge%20gateway-Python%203.11-16324F?style=flat-square&labelColor=0B1622" alt="Python" /></a>
  <a href="https://salvo8519.github.io/plclake/concepts/hot-cold-storage/"><img src="https://img.shields.io/badge/PostgreSQL-16-16324F?style=flat-square&labelColor=0B1622" alt="PostgreSQL" /></a>
  <a href="https://salvo8519.github.io/plclake/reference/api/"><img src="https://img.shields.io/badge/OpenAPI-3.1.0%20%C2%B7%2064%20operations-16324F?style=flat-square&labelColor=0B1622" alt="OpenAPI" /></a>
  <a href="https://salvo8519.github.io/plclake/guides/deploy-on-premise/"><img src="https://img.shields.io/badge/deploy-Docker%20Compose%20%C2%B7%20Helm-16324F?style=flat-square&labelColor=0B1622" alt="Deploy" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/reference/plc-types/"><img src="https://img.shields.io/badge/protocols-OPC%20UA%20%C2%B7%20Modbus%20TCP%20%C2%B7%20MQTT%20%C2%B7%20HTTP-16324F?style=flat-square&labelColor=0B1622" alt="Protocols" /></a>
  <a href="https://salvo8519.github.io/plclake/data/bi-grafana-power-bi/"><img src="https://img.shields.io/badge/BI-Grafana%20%C2%B7%20Power%20BI-16324F?style=flat-square&labelColor=0B1622" alt="BI" /></a>
  <a href="https://salvo8519.github.io/plclake/"><img src="https://img.shields.io/badge/docs-English%20%C2%B7%20Italiano-16324F?style=flat-square&labelColor=0B1622" alt="Docs EN IT" /></a>
</p>
<!-- BADGES:END -->

**[Documentation](https://salvo8519.github.io/plclake/)** ·
**[Installation](https://salvo8519.github.io/plclake/getting-started/installation/)** ·
**[Architecture](https://salvo8519.github.io/plclake/concepts/architecture/)** ·
**[API](https://salvo8519.github.io/plclake/reference/api/)** ·
**[Roadmap](https://salvo8519.github.io/plclake/project/roadmap/)** ·
**[Contributing](CONTRIBUTING.md)**

</div>

> Status: in use for a single plant on a single server. The platform runs as one replica
> (sessions and rate limits are kept in memory); a shared store for several replicas is the
> open item of the [roadmap](https://salvo8519.github.io/plclake/project/roadmap/). Every
> change is recorded in the [changelog](CHANGELOG.md).

## Why PLCLake

In most plants the data already exists: every PLC, CNC and meter knows its state, its
temperatures, its counters. It rarely leaves the machine in a usable form. Each line speaks
its own protocol, readings have no common names, a network outage leaves holes, and every
report starts with someone exporting values by hand.

PLCLake is the layer between the machines and the people who use their data:

- an **edge gateway** on the plant network polls OPC UA, Modbus TCP, MQTT and HTTP devices,
  keeps readings in a local buffer while the network is down and sends them out over one
  outbound HTTPS connection;
- the **platform** validates every reading against one envelope, quarantines what is wrong
  instead of losing it silently, aggregates readings into time windows per machine and stores
  them in PostgreSQL;
- **people and tools** use the result: operators in the live console and in alert e-mails,
  analysts with SQL views, the API, Grafana and Power BI, data teams with datasets.

PLCLake reads data; it never commands a machine and is not a safety system. See the
[disclaimer](DISCLAIMER.md).

## What it does

| Area | What you get |
| --- | --- |
| Collection | Edge gateway for OPC UA, Modbus TCP, MQTT (JSON payloads) and HTTP meters, with a local store-and-forward buffer and configuration pulled from the console |
| Catalog | Machine types with their channels, units and thresholds; eight built-in types and your own |
| Operations | Live console, threshold alerts on temperature, faults and anomalous windows by e-mail and signed webhook, audit log of logins and changes |
| Data access | PostgreSQL table of feature windows, daily and monthly SQL views, REST API with CSV export, starter Grafana dashboards, Power BI connection |
| Security | Users with roles enforced by the server, scoped API keys, encrypted secrets at rest, production refuses insecure settings |
| Deployment | On-premise Docker Compose stack with TLS proxy and backup scripts, Helm chart for Kubernetes |

## Quick start

Evaluate PLCLake on one machine with Docker. The stack starts the platform, PostgreSQL,
Prometheus, Grafana and a test mail inbox, with a built-in simulation as data source.

```bash
git clone https://github.com/salvo8519/plclake.git && cd plclake
cp .env.example .env    # set AUTH_ADMIN_PASSWORD, SECRETS_ENCRYPTION_KEY, POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Open `http://127.0.0.1:3000` and sign in as `admin@plant.local` with the password you set.
This stack is for evaluation only: plant installations use the on-premise stack. The
[installation guide](https://salvo8519.github.io/plclake/getting-started/installation/) lists
the requirements, the values to set and the production options.

## Documentation

- [Getting started](https://salvo8519.github.io/plclake/getting-started/installation/):
  installation, quick start, first PLC to Grafana.
- [Guides](https://salvo8519.github.io/plclake/guides/deploy-on-premise/): on-premise and
  Kubernetes deployment, edge gateway, plant connections, users and API keys, operations,
  troubleshooting.
- [Data](https://salvo8519.github.io/plclake/data/overview/): collection, catalog,
  extraction, BI, datasets.
- [Concepts](https://salvo8519.github.io/plclake/concepts/architecture/) and
  [reference](https://salvo8519.github.io/plclake/reference/api/): architecture, security
  model, configuration, API.

The documentation is published in [English](https://salvo8519.github.io/plclake/) and
[Italian](https://salvo8519.github.io/plclake/it/).

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); the
project rules are in [GOVERNANCE.md](GOVERNANCE.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), never in a
public issue. How PLCLake protects access and data is explained in the
[security model](https://salvo8519.github.io/plclake/concepts/security-model/); the
[IEC 62443 capability mapping](https://salvo8519.github.io/plclake/concepts/iec-62443/) is a
self-assessment of what the platform covers, not a certification.

## License

[Apache License 2.0](LICENSE). See also [NOTICE](NOTICE) and the [disclaimer](DISCLAIMER.md).
