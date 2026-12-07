<div align="center">

<a href="https://salvo8519.github.io/plclake/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/_shared/assets/brand/banner-dark.svg">
    <img alt="PLCLake. Collect and catalog PLC data." src="docs/_shared/assets/brand/banner-light.svg" width="100%">
  </picture>
</a>

**English** · [Italiano](README.it.md)

<h3>The open-source industrial connector that collects, validates, and catalogs PLC data.</h3>

PLCLake reads PLCs and industrial meters from the shop floor, validates every reading against a strict contract,<br/>
and serves clean time-windowed data to a live console, alerts, SQL, OpenAPI 3.1, Grafana, Power BI, and Parquet datasets.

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

**[Live Documentation](https://salvo8519.github.io/plclake/)** ·
**[Interactive API (Scalar)](https://salvo8519.github.io/plclake/api/scalar.html?lang=en)** ·
**[Architecture](https://salvo8519.github.io/plclake/concepts/architecture/)** ·
**[ADRs](https://salvo8519.github.io/plclake/project/adr/)** ·
**[Verify Release](https://salvo8519.github.io/plclake/guides/verify-release/)** ·
**[Installation](https://salvo8519.github.io/plclake/getting-started/installation/)**

</div>

> **Status & Scope:** Production-ready for a single plant on a single server (single replica; shared
> multi-replica session/rate-limit store is the open item on the
> [roadmap](https://salvo8519.github.io/plclake/project/roadmap/)). PLCLake is strictly read-only:
> it never commands a machine and is not a safety system ([disclaimer](DISCLAIMER.md)). Full release
> history in [CHANGELOG.md](CHANGELOG.md).

---

## Live Platform Showcase

<p align="center">
  <img src="docs/assets/showcase.png" alt="PLCLake live operations console with streaming telemetry and pipeline health" width="100%" />
</p>

### Real-Time Telemetry Streaming

<p align="center">
  <img src="docs/assets/showcase.gif" alt="PLCLake live telemetry streaming console demo" width="100%" />
</p>

<p align="center">
  <em>Real-time multi-domain telemetry streaming with live Pipeline Health status, rolling feature windows, automatic quarantine inspection, and Server-Sent Events updates.</em>
</p>

### Full Platform Tour — 12 Core Modules (2×6 Grid)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/01-live-console-en.png">
        <img src="docs/_shared/assets/screenshots/01-live-console-en.png" alt="Live Operations Console" width="100%" />
      </a>
      <br />
      <strong>1. Live Operations Console &amp; Pipeline Health</strong><br />
      <sub>Monitors the live multi-domain telemetry stream over Server-Sent Events with real-time Pipeline Health status, rolling feature windows, high-watermark tracking, live JSON payload inspection, and automatic quarantine feed for malformed records.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/09-fleet-evaluation-en.png">
        <img src="docs/_shared/assets/screenshots/09-fleet-evaluation-en.png" alt="Fleet Evaluation and Business KPIs" width="100%" />
      </a>
      <br />
      <strong>2. Fleet Evaluation &amp; Business KPIs</strong><br />
      <sub>Aggregates per-machine OEE availability, fault counts, thermal peaks, lead-failure signals, and energy/gas volumes by production line and domain, with instant filtering and one-click RFC 4180 CSV export for reporting.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/05-plant-connections-en.png">
        <img src="docs/_shared/assets/screenshots/05-plant-connections-en.png" alt="Plant Connections and Edge Gateway" width="100%" />
      </a>
      <br />
      <strong>3. Plant Connections &amp; Edge Gateway Kit</strong><br />
      <sub>Configures OPC UA, Modbus TCP, MQTT (JSON), and HTTP REST meters with tag-to-channel bindings, state value maps, SSRF-hardened reachability probes, and one-click generation of ready-to-deploy edge gateway kits.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/02-plc-catalog-en.png">
        <img src="docs/_shared/assets/screenshots/02-plc-catalog-en.png" alt="Parameterizable PLC and Meter Catalog" width="100%" />
      </a>
      <br />
      <strong>4. Parameterizable PLC &amp; Meter Catalog</strong><br />
      <sub>Defines the semantic data contract for 8 built-in industrial profiles (Siemens S7-1500, Rockwell ControlLogix, CNC, Gas Metering, Power Generation) plus custom machine types, with channel units, anomaly thresholds, and live output preview.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/06-job-config-en.png">
        <img src="docs/_shared/assets/screenshots/06-job-config-en.png" alt="Job Configuration and Storage Policy" width="100%" />
      </a>
      <br />
      <strong>5. Job Configuration &amp; Storage Policy</strong><br />
      <sub>Controls aggregation window duration (1, 5, or 15 min), look-ahead failure horizon, thermal and vibration thresholds, ignored fault codes, dataset versioning, and hot/cold storage tiering rules — applied live without server restart.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/10-notifications-alerts-en.png">
        <img src="docs/_shared/assets/screenshots/10-notifications-alerts-en.png" alt="Notifications, Alert Rules and Webhooks" width="100%" />
      </a>
      <br />
      <strong>6. Notifications, Threshold Rules &amp; Webhooks</strong><br />
      <sub>Manages encrypted SMTP/Mailpit e-mail relays and HMAC-SHA256 signed HTTP webhooks, defines threshold rules evaluated automatically on every closed feature window, and tracks operator acknowledgments and triage notes.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/12-smtp-diagnostics-en.png">
        <img src="docs/_shared/assets/screenshots/12-smtp-diagnostics-en.png" alt="SMTP Handshake and Mailpit Diagnostics" width="100%" />
      </a>
      <br />
      <strong>7. SMTP Handshake &amp; Mailpit Diagnostics</strong><br />
      <sub>Verifies live SMTP TCP/STARTTLS/AUTH handshakes, sends custom diagnostic test e-mails, and inspects Mailpit queue depth and captured alert messages directly from the console before rolling out to production relays.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/11-users-sessions-en.png">
        <img src="docs/_shared/assets/screenshots/11-users-sessions-en.png" alt="Users and Session Governance" width="100%" />
      </a>
      <br />
      <strong>8. Users &amp; Active Session Governance</strong><br />
      <sub>Manages operator, viewer, and administrator accounts backed by salted <code>scrypt</code> hashes, forced first-login password resets, per-user open session visibility, and remote session termination from the console.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/03-rbac-roles-en.png">
        <img src="docs/_shared/assets/screenshots/03-rbac-roles-en.png" alt="RBAC Roles and Permissions Matrix" width="100%" />
      </a>
      <br />
      <strong>9. Server-Enforced RBAC Matrix</strong><br />
      <sub>Configures visible console sections and server-side capabilities (<code>canWriteConfig</code>, <code>canManageAlerts</code>, <code>canControlSimulation</code>) per role, enforced consistently across interactive sessions, SSO proxies, and personal API tokens.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/07-api-tokens-en.png">
        <img src="docs/_shared/assets/screenshots/07-api-tokens-en.png" alt="Scoped API Tokens and Lifecycle" width="100%" />
      </a>
      <br />
      <strong>10. Scoped API Tokens &amp; Rotation Lifecycle</strong><br />
      <sub>Issues, rotates, tracks expiry on, and revokes scoped <code>edge</code>, <code>read</code>, and <code>admin</code> keys stored strictly as encrypted hashes, automatically capped to their owner's current role permissions.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/08-audit-log-en.png">
        <img src="docs/_shared/assets/screenshots/08-audit-log-en.png" alt="Searchable Audit Log" width="100%" />
      </a>
      <br />
      <strong>11. Searchable Audit Log &amp; Traceability</strong><br />
      <sub>Records every configuration mutation, login attempt, password reset, and token rotation with UTC timestamp, actor, role, HTTP outcome, and correlation <code>X-Request-Id</code>, with instant filtering and CSV export.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://salvo8519.github.io/plclake/api/scalar.html?lang=en">
        <img src="docs/_shared/assets/screenshots/04-api-docs-en.png" alt="Interactive Scalar OpenAPI 3.1 Portal" width="100%" />
      </a>
      <br />
      <strong>12. Interactive OpenAPI 3.1 (Scalar)</strong><br />
      <sub>Auto-generated from runtime Zod schemas covering all 64 versioned endpoints, request/response models, validation tiers, and live try-it-out execution in the <a href="https://salvo8519.github.io/plclake/api/scalar.html?lang=en">Scalar API Portal</a>.</sub>
    </td>
  </tr>
</table>

---

## Executive & Engineering Highlights

Designed as a production-grade open-source industrial platform — not a prototype. Every architectural trade-off, security boundary, and operational procedure is documented and automated in CI.

| Pillar | What is built and verified |
| --- | --- |
| **Security & OT/IT Isolation** | Outbound-only OT edge collector (zero inbound ports to the shop floor), fail-closed production boot, server-enforced RBAC, `scrypt` password hashing, AES-256-GCM encrypted secrets, SSRF-hardened probes, per-account login throttling, idle sign-out, [Threat Model](https://salvo8519.github.io/plclake/concepts/threat-model/), and [IEC 62443-4-2 self-assessment](https://salvo8519.github.io/plclake/concepts/iec-62443/). |
| **Supply Chain & CI Quality** | CI tests run against a live PostgreSQL 16 database, pinned lockfiles & Python hash-locked deps, zero-warning Biome + ESLint + Ruff gates, release images signed with **Sigstore cosign** plus **SLSA provenance** and **SPDX SBOM** ([verify guide](https://salvo8519.github.io/plclake/guides/verify-release/)). |
| **Contract-First Engineering** | 64 versioned OpenAPI 3.1 endpoints generated directly from runtime Zod validation schemas ([ADR 0003](https://salvo8519.github.io/plclake/project/adr/0003-contract-first-openapi-from-zod/)), code-generated reference tables, and automated EN/IT parity checks with source-hash tracking. |
| **Architectural Transparency** | 7 [Architecture Decision Records (ADRs)](https://salvo8519.github.io/plclake/project/adr/) documenting key trade-offs, full on-premise stack (`deploy/onprem/` with Caddy TLS, PgBouncer, verified `backup.sh`/`restore.sh`/`upgrade` scripts), and Kubernetes Helm chart (`deploy/helm/plclake/`). |
| **End-to-End Stack Ownership** | **TypeScript / Node.js 22 / Express / React 19** control plane & live console · **Python 3.11** OT edge drivers (OPC UA, Modbus TCP, MQTT, HTTP) & DuckDB/Parquet dataset kit · **PostgreSQL 16** hot store & SQL views · **Prometheus & Grafana** observability. |

### Scope Boundaries: What PLCLake Is & Is Not

| PLCLake **IS** | PLCLake **IS NOT** |
| --- | --- |
| A read-only **industrial telemetry connector** bridging OT protocols and IT analytics. | A **SCADA / PLC control system** — it never writes to machines or acts as a safety system. |
| A **validation, cataloging, and window-aggregation layer** with strict data integrity (no invented values; missing channels stay `NULL`). | A **black-box AI/ML platform** — it produces clean, labeled SQL & Parquet datasets for your own models ([ADR 0001](https://salvo8519.github.io/plclake/project/adr/0001-connector-not-ml-system/)). |
| A **self-hosted open-source platform** with production security, auditability, and BI-ready SQL/CSV/API access. | An **ERP or MES suite** — plant-specific financial reports and ERP integrations stay with your business systems. |

### Repository Map

| Path | Responsibility |
| --- | --- |
| `server.ts`, `src/` | Node.js 22 REST API (64 OpenAPI 3.1 ops), SSE live stream, RBAC/auth, alerting, PostgreSQL persistence, and React 19 console |
| `project_repo/machine-logs-ml-pipeline/` | Python 3.11 OT Edge Gateway (OPC UA, Modbus TCP, MQTT, HTTP + SQLite spool) and optional DuckDB/Parquet S3 dataset builder |
| `deploy/onprem/` | Production on-premise Docker Compose (Caddy TLS, PgBouncer, PostgreSQL 16, Prometheus, Grafana, backup/restore/upgrade scripts) |
| `deploy/helm/plclake/` | Kubernetes Helm chart with schema validation, NetworkPolicy, read-only rootfs, and ServiceMonitor support |
| `docs/`, `scripts/` | Bilingual Zensical documentation site (EN/IT), Scalar OpenAPI bundle, code-driven reference generators, and CI parity gates |

---

## Business Value & Target Audience

### Before vs After PLCLake

| Challenge on the shop floor | Without PLCLake | With PLCLake |
| --- | --- | --- |
| **Fragmented protocols** | Each line speaks a different vendor protocol with incompatible tag names. | One catalog maps OPC UA, Modbus TCP, MQTT, and HTTP meters into a single normalized schema. |
| **Network outages** | A WAN/LAN drop leaves silent holes in shift and energy reports. | The edge gateway buffers readings in a local SQLite spool and drains automatically on reconnect. |
| **Silent bad data** | Malformed readings corrupt averages or disappear without trace. | Every event is validated; bad payloads are quarantined for 30 days with an explicit reason; missing optional channels remain `NULL`. |
| **Manual reporting** | Teams export spreadsheets by hand before reviewing downtime or kWh. | Automated PostgreSQL feature windows, daily/monthly SQL views, CSV API, Grafana dashboards, and Power BI feeds. |

### Who It Is For

| Audience | What you immediately get | Start here |
| --- | --- | --- |
| **CTO / VP of Engineering** | Clear architecture, explicit trade-offs, fail-closed security baseline, signed supply chain, and zero vendor lock-in. | [Architecture](https://salvo8519.github.io/plclake/concepts/architecture/) · [ADRs](https://salvo8519.github.io/plclake/project/adr/) · [Security Model](https://salvo8519.github.io/plclake/concepts/security-model/) |
| **HR / Hiring Manager** | Tangible proof of full-stack, OT/IT, data engineering, security hardening, and DevOps execution in one cohesive open-source product. | [Live Showcase](#live-platform-showcase) · [Engineering Highlights](#executive--engineering-highlights) · [Changelog](CHANGELOG.md) |
| **Business & Solution Architects** | Clean separation between OT collection, catalog governance, and BI/analytics consumption with documented data contracts and SQL views. | [Data Overview](https://salvo8519.github.io/plclake/data/overview/) · [Hot & Cold Storage](https://salvo8519.github.io/plclake/concepts/hot-cold-storage/) · [Grafana & Power BI](https://salvo8519.github.io/plclake/data/bi-grafana-power-bi/) |
| **Data, OT/IT & Platform Engineers** | Outbound-only Python edge drivers, 64-op OpenAPI 3.1 contract, DuckDB/Parquet cold kit, Prometheus `/metrics`, Docker Compose & Helm. | [Installation](https://salvo8519.github.io/plclake/getting-started/installation/) · [Edge Gateway](https://salvo8519.github.io/plclake/guides/edge-gateway/) · [Scalar API](https://salvo8519.github.io/plclake/api/scalar.html?lang=en) |
| **Plant Operators & Maintenance** | Live operations console with Pipeline Health badge, instant e-mail/webhook threshold alerts, and searchable audit trail. | [Quick Start](https://salvo8519.github.io/plclake/getting-started/quickstart/) · [Operations](https://salvo8519.github.io/plclake/guides/operations/) |

---

## Architecture, Data Contract & Technical Diagrams

### End-to-End OT to IT Data Flow (Hot & Cold Paths)

```mermaid
flowchart LR
  subgraph OT["Shop Floor (OT Network)"]
    M["PLCs & Industrial Meters<br/>OPC UA · Modbus TCP · MQTT · HTTP"]
    G["Python Edge Gateway<br/>Tag Mapping · SQLite Store-and-Forward Spool"]
    M --> G
  end

  subgraph CORE["PLCLake Platform (Node.js 22 + React 19)"]
    I["Ingest & Two-Tier Validation<br/>Common Telemetry Envelope · Deduplication · Quarantine"]
    W["Window Aggregation<br/>1 / 5 / 15 min Features · Pipeline Health"]
    A["Alert Engine<br/>SMTP E-mail · HMAC-SHA256 Webhooks"]
    U["Web Console & OpenAPI 3.1<br/>Server-Enforced RBAC · Scoped Keys · Audit Log"]
    S["Built-in Simulation<br/>(is_simulated = true)"]
    I --> W
    S --> I
    W --> A
    W --> U
  end

  subgraph DATA["Hot Path (Live BI) & Optional Cold Path (ML/Archive)"]
    PG[("PostgreSQL 16 (Hot Path)<br/>ml_machine_features · vw_ba_* SQL Views<br/>control_plane_state · audit_log")]
    BI["Grafana · Power BI · SQL · CSV API"]
    ML["Optional Cold Dataset Kit<br/>DuckDB · Parquet ZSTD (domain/dt) · S3 / Garage"]
    PG --> BI
    W -. "Optional kit" .-> ML
  end

  G -- "Outbound HTTPS<br/>Bearer edge key" --> I
  W --> PG
  U --> PG
```

### OT/IT Network Boundary & Security Model

```mermaid
flowchart TB
  subgraph Z1["Plant OT Zone (Zero Inbound Ports)"]
    PLC["PLCs & Meters<br/>TCP 4840 / 502 / 1883 / 8883"]
    GW["Edge Gateway<br/>Outbound-only · Local SQLite Buffer<br/>Pinned OPC UA Certs & Per-Device Creds"]
    PLC <--> GW
  end

  subgraph Z2["Server / DMZ Zone (Fail-Closed Baseline)"]
    RP["TLS Reverse Proxy<br/>Caddy (On-Prem) / Ingress (K8s)"]
    APP["PLCLake Server<br/>RBAC · Scoped Tokens · AES-256-GCM Secrets<br/>Rate Limits · SSRF Protection · Audit Log"]
    DB[("PostgreSQL 16 + PgBouncer<br/>Encrypted Secrets · Read-Only BI Role")]
    OBS["Observability<br/>/healthz · /readyz · /metrics (Prometheus)"]
    RP --> APP
    APP --> DB
    APP --> OBS
  end

  subgraph Z3["Users & Downstream Consumers"]
    OPS["Operators & Admins<br/>HTTPS Console + Idle Timeout"]
    EXT["Grafana · Power BI · External Apps<br/>Scoped read API Keys / SQL Views"]
    OPS --> RP
    EXT --> RP
  end

  GW -- "HTTPS 443 (Outbound Only)<br/>POST /api/v1/ingest/batch<br/>GET /api/v1/edge/config" --> RP
```

### Data Contract: From Raw PLC Reading to Ready-to-Query SQL

Every reading follows one Common Telemetry Envelope, is deduplicated by `event_id`, and is aggregated into `ml_machine_features` and the `vw_ba_*` SQL views — without inventing missing values (`NULL` stays `NULL`) and with simulated runs isolated via `is_simulated = true`:

```json
// Input: POST /api/v1/ingest/batch (from Edge Gateway)
{
  "event_id": "evt-line01-cnc04-20261201T100500Z",
  "timestamp": "2026-12-01T10:05:00Z",
  "machine_id": "cnc-mill-04",
  "line_id": "line-01",
  "machine_type": "cnc-5axis",
  "state": "RUNNING",
  "sample_interval_ms": 2000,
  "metrics": { "cycle_ms": 1185.4, "temp_c": 61.2, "vibration_mm_s": 1.42 }
}
```

```sql
-- Output: daily KPI view ready for Power BI, Grafana, or REST CSV export (/api/v1/ba/kpi?format=csv)
SELECT dt, line_id, machine_id, monitored_hours, downtime_fault_hours,
       availability_oee_pct, avg_temp_c, primary_metric_avg, anomalous_windows
FROM vw_ba_controllo_gestione_daily
WHERE dt = '2026-12-01';
```

| Storage Tier | Engine & Format | Purpose |
| --- | --- | --- |
| **Hot Path** | PostgreSQL 16 (`ml_machine_features`, `vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) | Live console, threshold alerts, Grafana, Power BI, and `/api/v1/ba/kpi` JSON/CSV queries. |
| **Cold Path (Optional Kit)** | DuckDB + Parquet ZSTD (`domain=<d>/dt=<date>`) on S3 / Garage | Long-term historical archive and ML training datasets with `will_fail_next_window` label. |
| **Edge Buffer** | Local SQLite spool + dead-letter table on gateway host | Zero data loss across network outages; malformed batches isolated instead of blocking delivery. |

---

## Quick Start

Evaluate PLCLake locally on one machine with Docker. The evaluation stack starts the platform, PostgreSQL 16, Prometheus, Grafana, and a Mailpit test inbox, complete with a built-in multi-domain simulation so you can explore every screen before connecting a real PLC.

```bash
git clone https://github.com/salvo8519/plclake.git && cd plclake
cp .env.example .env    # set AUTH_ADMIN_PASSWORD (12+ chars), SECRETS_ENCRYPTION_KEY, POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Open **`http://127.0.0.1:3000`** and sign in as `admin@plant.local` with the password configured in `.env`.

> **Note:** The root `docker-compose.yml` is designed for evaluation. For plant installations, use the hardened on-premise stack (`deploy/onprem/`) or Kubernetes Helm chart (`deploy/helm/plclake/`). See the [Installation Guide](https://salvo8519.github.io/plclake/getting-started/installation/) for requirements and production settings.

---

## Documentation & API Portal

The full bilingual documentation is published online in **[English](https://salvo8519.github.io/plclake/)** and **[Italian](https://salvo8519.github.io/plclake/it/)**:

- **Live Interactive API (Scalar OpenAPI 3.1):** [Open Scalar Portal (EN)](https://salvo8519.github.io/plclake/api/scalar.html?lang=en) · [OpenAPI Spec JSON](https://salvo8519.github.io/plclake/api/openapi.en.json) · [API Reference](https://salvo8519.github.io/plclake/reference/api/)
- **Architecture & Governance:** [Architecture](https://salvo8519.github.io/plclake/concepts/architecture/) · [OT/IT Topology](https://salvo8519.github.io/plclake/concepts/ot-it-topology/) · [ADRs](https://salvo8519.github.io/plclake/project/adr/) · [Security Model](https://salvo8519.github.io/plclake/concepts/security-model/) · [Threat Model](https://salvo8519.github.io/plclake/concepts/threat-model/) · [IEC 62443 Mapping](https://salvo8519.github.io/plclake/concepts/iec-62443/)
- **Getting Started & Release Verification:** [Installation](https://salvo8519.github.io/plclake/getting-started/installation/) · [Quick Start](https://salvo8519.github.io/plclake/getting-started/quickstart/) · [First PLC to Grafana](https://salvo8519.github.io/plclake/getting-started/first-plc-to-grafana/) · [Verify Release Image](https://salvo8519.github.io/plclake/guides/verify-release/)
- **Operational Guides:** [On-Premise Deployment](https://salvo8519.github.io/plclake/guides/deploy-on-premise/) · [Kubernetes (Helm)](https://salvo8519.github.io/plclake/guides/deploy-kubernetes/) · [Edge Gateway](https://salvo8519.github.io/plclake/guides/edge-gateway/) · [Plant Connections](https://salvo8519.github.io/plclake/guides/plant-connections/) · [Users & API Keys](https://salvo8519.github.io/plclake/guides/api-keys-and-users/) · [Operations & Backup/Restore](https://salvo8519.github.io/plclake/guides/operations/)
- **Data & BI:** [Data Overview](https://salvo8519.github.io/plclake/data/overview/) · [PLC Catalog](https://salvo8519.github.io/plclake/data/catalog/) · [Extraction](https://salvo8519.github.io/plclake/data/extraction/) · [Grafana & Power BI](https://salvo8519.github.io/plclake/data/bi-grafana-power-bi/) · [Parquet Datasets](https://salvo8519.github.io/plclake/data/datasets/)

---

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); project governance and community standards are documented in [GOVERNANCE.md](GOVERNANCE.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md) — never in a public issue. Learn how PLCLake protects credentials and plant data in the [Security Model](https://salvo8519.github.io/plclake/concepts/security-model/); the [IEC 62443 capability mapping](https://salvo8519.github.io/plclake/concepts/iec-62443/) is a self-assessment of platform coverage, not a formal certification.

## License

Licensed under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE) and the [Disclaimer](DISCLAIMER.md).
