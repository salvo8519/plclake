<!-- i18n source: README.md source_hash: cd2d152a7d8f -->
<div align="center">

<a href="https://salvo8519.github.io/plclake/it/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/_shared/assets/brand/banner-dark.svg">
    <img alt="PLCLake. Collect and catalog PLC data." src="docs/_shared/assets/brand/banner-light.svg" width="100%">
  </picture>
</a>

[English](README.md) · **Italiano**

<h3>Il connettore industriale open source che raccoglie, valida e cataloga i dati dei PLC.</h3>

PLCLake legge PLC e contatori industriali dal reparto produttivo, valida ogni lettura rispetto a un contratto rigoroso<br/>
e rende disponibili dati puliti per finestre temporali a console live, alert, SQL, OpenAPI 3.1, Grafana, Power BI e dataset Parquet.

<!-- BADGES:START -->
<p align="center">
  <a href="https://github.com/salvo8519/plclake/actions/workflows/ci.yml"><img src="https://github.com/salvo8519/plclake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/"><img src="https://github.com/salvo8519/plclake/actions/workflows/docs.yml/badge.svg" alt="Docs" /></a>
  <a href="https://salvo8519.github.io/plclake/project/release-notes/"><img src="https://img.shields.io/badge/versione-v1.2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licenza-Apache--2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="License" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/it/getting-started/installation/"><img src="https://img.shields.io/badge/Node.js-22-16324F?style=flat-square&labelColor=0B1622" alt="Node.js" /></a>
  <a href="https://salvo8519.github.io/plclake/it/guides/edge-gateway/"><img src="https://img.shields.io/badge/edge%20gateway-Python%203.11-16324F?style=flat-square&labelColor=0B1622" alt="Python" /></a>
  <a href="https://salvo8519.github.io/plclake/it/concepts/hot-cold-storage/"><img src="https://img.shields.io/badge/PostgreSQL-16-16324F?style=flat-square&labelColor=0B1622" alt="PostgreSQL" /></a>
  <a href="https://salvo8519.github.io/plclake/it/reference/api/"><img src="https://img.shields.io/badge/OpenAPI-3.1.0%20%C2%B7%2064%20operazioni-16324F?style=flat-square&labelColor=0B1622" alt="OpenAPI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/guides/deploy-on-premise/"><img src="https://img.shields.io/badge/deploy-Docker%20Compose%20%C2%B7%20Helm-16324F?style=flat-square&labelColor=0B1622" alt="Deploy" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/it/reference/plc-types/"><img src="https://img.shields.io/badge/protocolli-OPC%20UA%20%C2%B7%20Modbus%20TCP%20%C2%B7%20MQTT%20%C2%B7%20HTTP-16324F?style=flat-square&labelColor=0B1622" alt="Protocols" /></a>
  <a href="https://salvo8519.github.io/plclake/it/data/bi-grafana-power-bi/"><img src="https://img.shields.io/badge/BI-Grafana%20%C2%B7%20Power%20BI-16324F?style=flat-square&labelColor=0B1622" alt="BI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/"><img src="https://img.shields.io/badge/docs-English%20%C2%B7%20Italiano-16324F?style=flat-square&labelColor=0B1622" alt="Docs EN IT" /></a>
</p>
<!-- BADGES:END -->

**[Documentazione Live](https://salvo8519.github.io/plclake/it/)** ·
**[API Interattive (Scalar)](https://salvo8519.github.io/plclake/it/api/scalar.html?lang=it)** ·
**[Architettura](https://salvo8519.github.io/plclake/it/concepts/architecture/)** ·
**[ADR](https://salvo8519.github.io/plclake/project/adr/)** ·
**[Verifica Release](https://salvo8519.github.io/plclake/it/guides/verify-release/)** ·
**[Installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/)**

</div>

> **Stato e Confini:** Pronto per l'uso in produzione su un singolo stabilimento e un singolo server
> (singola replica; uno store condiviso per sessioni e rate-limit su più repliche è il punto aperto
> nella [roadmap](https://salvo8519.github.io/plclake/project/roadmap/)). PLCLake opera
> esclusivamente in sola lettura: non comanda mai una macchina e non è un sistema di sicurezza
> ([avvertenze](DISCLAIMER.it.md)). Cronologia completa in [CHANGELOG.md](CHANGELOG.md).

---

## Panoramica Visiva della Piattaforma

<p align="center">
  <img src="docs/assets/showcase.png" alt="Console operativa live di PLCLake con telemetria in streaming e salute della pipeline" width="100%" />
</p>

### Streaming Telemetrico in Tempo Reale

<p align="center">
  <img src="docs/_shared/assets/screenshots/00-live-stream-demo-it.gif" alt="Demo live streaming telemetria PLCLake" width="100%" />
</p>

<p align="center">
  <em>Streaming telemetrico multi-dominio in tempo reale con stato Salute Pipeline, finestre temporali aggiornate live, ispezione automatica della quarantena e flusso Server-Sent Events.</em>
</p>

### Tour Completo della Piattaforma — 12 Moduli Principali (Griglia 2×6)

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/01-live-console-it.png">
        <img src="docs/_shared/assets/screenshots/01-live-console-it.png" alt="Console Operativa Live" width="100%" />
      </a>
      <br />
      <strong>1. Console Operativa Live e Salute Pipeline</strong><br />
      <sub>Monitora lo streaming telemetrico multi-dominio via Server-Sent Events con indicatore di Salute Pipeline, finestre temporali aggiornate live, tracciamento high-watermark, ispezione JSON e coda quarantena per i record malformati.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/09-fleet-evaluation-it.png">
        <img src="docs/_shared/assets/screenshots/09-fleet-evaluation-it.png" alt="Valutazione Flotta e KPI di Business" width="100%" />
      </a>
      <br />
      <strong>2. Valutazione Flotta e KPI di Business</strong><br />
      <sub>Aggrega disponibilità OEE per macchina, conteggio guasti, picchi termici, segnali predittivi di anomalia e volumi energia/gas per linea e dominio industriale, con filtri istantanei ed export CSV RFC 4180 in un clic.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/05-plant-connections-it.png">
        <img src="docs/_shared/assets/screenshots/05-plant-connections-it.png" alt="Connessioni Impianto ed Edge Gateway" width="100%" />
      </a>
      <br />
      <strong>3. Connessioni Impianto e Kit Edge Gateway</strong><br />
      <sub>Configura endpoint OPC UA, Modbus TCP, MQTT (JSON) e contatori HTTP REST con mappatura tag-canale, mappe di stato macchina, sonde di raggiungibilità protette da SSRF e generazione automatica del kit di deploy edge.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/02-plc-catalog-it.png">
        <img src="docs/_shared/assets/screenshots/02-plc-catalog-it.png" alt="Catalogo PLC e Contatori Parametrizzabile" width="100%" />
      </a>
      <br />
      <strong>4. Catalogo PLC e Contatori Parametrizzabile</strong><br />
      <sub>Definisce il contratto dati semantico per 8 profili industriali predefiniti (Siemens S7-1500, Rockwell ControlLogix, CNC, Gas Metering, Power Generation) più tipologie custom, con unità di misura, soglie di anomalia e anteprima output live.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/06-job-config-it.png">
        <img src="docs/_shared/assets/screenshots/06-job-config-it.png" alt="Configurazione Job e Policy Storage" width="100%" />
      </a>
      <br />
      <strong>5. Configurazione Job e Policy Storage</strong><br />
      <sub>Regola durata delle finestre di aggregazione (1, 5 o 15 min), orizzonte di previsione guasti, soglie termiche e di vibrazione, codici errore ignorati, versioning dataset e regole di tiering hot/cold applicate live senza riavvio.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/10-notifications-alerts-it.png">
        <img src="docs/_shared/assets/screenshots/10-notifications-alerts-it.png" alt="Notifiche, Regole di Allerta e Webhook" width="100%" />
      </a>
      <br />
      <strong>6. Notifiche, Regole di Soglia e Webhook</strong><br />
      <sub>Gestisce relay e-mail SMTP/Mailpit cifrati e webhook HTTP firmati HMAC-SHA256, definisce regole di soglia valutate automaticamente su ogni finestra chiusa e registra prese in carico (Ack) e note operative.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/12-smtp-diagnostics-it.png">
        <img src="docs/_shared/assets/screenshots/12-smtp-diagnostics-it.png" alt="Diagnostica Handshake SMTP e Mailpit" width="100%" />
      </a>
      <br />
      <strong>7. Diagnostica SMTP e Casella Mailpit</strong><br />
      <sub>Verifica in tempo reale handshake TCP/STARTTLS/AUTH del relay SMTP, invia e-mail diagnostiche personalizzate e ispeziona coda e messaggi catturati da Mailpit direttamente dalla console prima del rilascio in produzione.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/11-users-sessions-it.png">
        <img src="docs/_shared/assets/screenshots/11-users-sessions-it.png" alt="Utenti e Governance Sessioni" width="100%" />
      </a>
      <br />
      <strong>8. Utenti e Governance Sessioni Attive</strong><br />
      <sub>Amministra account operatore, visualizzatore e amministratore con hash <code>scrypt</code> con sale, cambio password forzato al primo accesso, visibilità delle sessioni aperte e chiusura remota delle sessioni dalla console.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/03-rbac-roles-it.png">
        <img src="docs/_shared/assets/screenshots/03-rbac-roles-it.png" alt="Matrice Ruoli e Permessi RBAC" width="100%" />
      </a>
      <br />
      <strong>9. Matrice RBAC Applicata dal Server</strong><br />
      <sub>Configura le viste visibili e le capacità lato server (<code>canWriteConfig</code>, <code>canManageAlerts</code>, <code>canControlSimulation</code>) per ruolo, applicate in modo uniforme su sessioni console, proxy SSO e token API personali.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/07-api-tokens-it.png">
        <img src="docs/_shared/assets/screenshots/07-api-tokens-it.png" alt="Token API con Scope e Ciclo di Vita" width="100%" />
      </a>
      <br />
      <strong>10. Token API con Scope e Rotazione</strong><br />
      <sub>Emette, ruota, monitora la scadenza e revoca chiavi <code>edge</code>, <code>read</code> e <code>admin</code> conservate solo come hash cifrati, limitate automaticamente ai permessi correnti del ruolo del proprietario.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/_shared/assets/screenshots/08-audit-log-it.png">
        <img src="docs/_shared/assets/screenshots/08-audit-log-it.png" alt="Registro di Audit Ricercabile" width="100%" />
      </a>
      <br />
      <strong>11. Registro di Audit e Tracciabilità</strong><br />
      <sub>Registra ogni modifica di configurazione, tentativo di accesso, reset password e rotazione chiavi con timestamp UTC, attore, ruolo, esito HTTP e <code>X-Request-Id</code> di correlazione, con filtri ed export CSV.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://salvo8519.github.io/plclake/it/api/scalar.html?lang=it">
        <img src="docs/_shared/assets/screenshots/04-api-docs-it.png" alt="Portale API Interattivo Scalar OpenAPI 3.1" width="100%" />
      </a>
      <br />
      <strong>12. API Interattive OpenAPI 3.1 (Scalar)</strong><br />
      <sub>Generate automaticamente dagli schemi Zod di validazione con tutte le 64 operazioni versionate, modelli richiesta/risposta, modalità permissive/strict e test live nel <a href="https://salvo8519.github.io/plclake/it/api/scalar.html?lang=it">Portale API Scalar</a>.</sub>
    </td>
  </tr>
</table>

---

## Punti di Forza Ingegneristici e di Produzione

Progettato come piattaforma industriale open source pronta per l'esercizio — non un prototipo. Ogni compromesso architetturale, confine di sicurezza e procedura operativa è documentato e verificato in CI.

| Pilastro | Cosa è costruito e verificato |
| --- | --- |
| **Sicurezza e Isolamento OT/IT** | Collector OT solo in uscita (zero porte in ingresso verso il reparto), avvio fail-closed in produzione, RBAC applicato lato server, hashing `scrypt`, segreti cifrati AES-256-GCM, sonde protette da SSRF, throttling per account, timeout per inattività, [Threat Model](https://salvo8519.github.io/plclake/it/concepts/threat-model/) e [autovalutazione IEC 62443-4-2](https://salvo8519.github.io/plclake/it/concepts/iec-62443/). |
| **Supply Chain e Qualità CI** | Test CI eseguiti su un database PostgreSQL 16 reale, dipendenze bloccate (inclusi hash Python), gate a zero warning con Biome + ESLint + Ruff, immagini firmate con **Sigstore cosign**, **provenienza SLSA** e **SBOM SPDX** ([guida verifica](https://salvo8519.github.io/plclake/it/guides/verify-release/)). |
| **Ingegneria Contract-First** | 64 endpoint OpenAPI 3.1 versionati generati direttamente dagli schemi Zod di validazione ([ADR 0003](https://salvo8519.github.io/plclake/project/adr/0003-contract-first-openapi-from-zod/)), tabelle di riferimento generate dal codice e verifiche automatiche di parità EN/IT con `source_hash`. |
| **Trasparenza Architetturale** | 7 [Architecture Decision Records (ADR)](https://salvo8519.github.io/plclake/project/adr/) sui compromessi chiave, stack on-premise completo (`deploy/onprem/` con Caddy TLS, PgBouncer, script verificati `backup.sh`/`restore.sh`/`upgrade`) e chart Helm Kubernetes (`deploy/helm/plclake/`). |
| **Padronanza End-to-End dello Stack** | Control plane e console live in **TypeScript / Node.js 22 / Express / React 19** · Driver edge OT in **Python 3.11** (OPC UA, Modbus TCP, MQTT, HTTP) e kit dataset DuckDB/Parquet · **PostgreSQL 16** hot store e viste SQL · **Prometheus e Grafana**. |

### Confini di Progetto: Cosa PLCLake È e Cosa NON È

| PLCLake **È** | PLCLake **NON È** |
| --- | --- |
| Un **connettore telemetrico industriale** in sola lettura tra protocolli OT e analytics IT. | Un **sistema SCADA o di controllo PLC** — non comanda mai macchine e non è un sistema di sicurezza. |
| Uno **strato di validazione, catalogo e aggregazione** ad alta integrità (nessun valore inventato; i canali mancanti restano `NULL`). | Una **piattaforma AI/ML black-box** — produce dataset SQL e Parquet puliti ed etichettati per i tuoi modelli ([ADR 0001](https://salvo8519.github.io/plclake/project/adr/0001-connector-not-ml-system/)). |
| Una **piattaforma open source self-hosted** con sicurezza di produzione, audit e accesso dati BI via SQL/CSV/API. | Una **suite ERP o MES** — i report gestionali specifici d'impianto e le integrazioni ERP restano nei sistemi aziendali. |

### Mappa del Repository

| Percorso | Responsabilità |
| --- | --- |
| `server.ts`, `src/` | API REST Node.js 22 (64 operazioni OpenAPI 3.1), streaming SSE, auth/RBAC, alerting, persistenza PostgreSQL e console React 19 |
| `project_repo/machine-logs-ml-pipeline/` | Edge Gateway OT in Python 3.11 (OPC UA, Modbus TCP, MQTT, HTTP + spool SQLite) e kit dataset builder opzionale DuckDB/Parquet S3 |
| `deploy/onprem/` | Stack Docker Compose on-premise (Caddy TLS, PgBouncer, PostgreSQL 16, Prometheus, Grafana, script backup/ripristino/aggiornamento) |
| `deploy/helm/plclake/` | Chart Helm Kubernetes con validazione schema, NetworkPolicy, rootfs in sola lettura e supporto ServiceMonitor |
| `docs/`, `scripts/` | Sito documentazione bilingue Zensical (EN/IT), bundle Scalar OpenAPI, generatori dal codice e controlli CI di parità |

---

## Valore di Business e Pubblico di Riferimento

### Prima e Dopo PLCLake

| Problema in reparto | Senza PLCLake | Con PLCLake |
| --- | --- | --- |
| **Protocolli frammentati** | Ogni linea parla un protocollo diverso con nomi tag incompatibili. | Un unico catalogo mappa OPC UA, Modbus TCP, MQTT e HTTP in un solo schema normalizzato. |
| **Interruzioni di rete** | Un calo di rete lascia buchi silenziosi nei report di turno ed energia. | L'edge gateway accumula le letture nello spool SQLite locale e le invia appena la rete torna attiva. |
| **Dati sporchi silenziosi** | Letture malformate falsano le medie o spariscono senza traccia. | Ogni evento è validato; gli errori vanno in quarantena per 30 giorni con motivazione chiara; i canali opzionali assenti restano `NULL`. |
| **Report manuali** | I team esportano fogli Excel a mano prima di analizzare fermi o kWh. | Finestre PostgreSQL automatiche, viste SQL giornaliere/mensili, API CSV, dashboard Grafana e Power BI pronti. |

### A Chi si Rivolge

| Profilo | Cosa ottiene subito | Da dove partire |
| --- | --- | --- |
| **CTO / VP of Engineering** | Architettura chiara, compromessi espliciti, sicurezza fail-closed, supply chain firmata e zero lock-in proprietario. | [Architettura](https://salvo8519.github.io/plclake/it/concepts/architecture/) · [ADR](https://salvo8519.github.io/plclake/project/adr/) · [Modello di Sicurezza](https://salvo8519.github.io/plclake/it/concepts/security-model/) |
| **HR / Hiring Manager** | Prova concreta di progettazione full-stack, OT/IT, data engineering, hardening di sicurezza e DevOps in un unico prodotto open source. | [Panoramica Visiva](#panoramica-visiva-della-piattaforma) · [Punti di Forza](#punti-di-forza-ingegneristici-e-di-produzione) · [Changelog](CHANGELOG.md) |
| **Business & Solution Architect** | Separazione netta tra raccolta OT, governance del catalogo e consumo BI/analytics con contratti dati e viste SQL documentate. | [Panoramica Dati](https://salvo8519.github.io/plclake/it/data/overview/) · [Archivio Hot e Cold](https://salvo8519.github.io/plclake/it/concepts/hot-cold-storage/) · [Grafana e Power BI](https://salvo8519.github.io/plclake/it/data/bi-grafana-power-bi/) |
| **Data, OT/IT & Platform Engineer** | Driver edge Python solo in uscita, contratto OpenAPI 3.1 da 64 operazioni, kit cold DuckDB/Parquet, `/metrics` Prometheus, Compose & Helm. | [Installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/) · [Edge Gateway](https://salvo8519.github.io/plclake/it/guides/edge-gateway/) · [API Scalar](https://salvo8519.github.io/plclake/it/api/scalar.html?lang=it) |
| **Operatori d'Impianto e Manutenzione** | Console live con stato Salute Pipeline, alert istantanei via e-mail/webhook e registro di audit ricercabile. | [Avvio Rapido](https://salvo8519.github.io/plclake/it/getting-started/quickstart/) · [Gestione Operativa](https://salvo8519.github.io/plclake/it/guides/operations/) |

---

## Architettura, Contratto Dati e Schemi Tecnici

### Flusso Dati End-to-End da OT a IT (Hot Path e Cold Path)

```mermaid
flowchart LR
  subgraph OT["Reparto Produttivo (Rete OT)"]
    M["PLC e Contatori Industriali<br/>OPC UA · Modbus TCP · MQTT · HTTP"]
    G["Edge Gateway Python<br/>Mappatura Tag · Buffer SQLite Store-and-Forward"]
    M --> G
  end

  subgraph CORE["Piattaforma PLCLake (Node.js 22 + React 19)"]
    I["Acquisizione e Validazione Two-Tier<br/>Envelope Telemetrico · Deduplica · Quarantena"]
    W["Aggregazione a Finestre<br/>Feature 1 / 5 / 15 min · Salute Pipeline"]
    A["Motore Alert<br/>E-mail SMTP · Webhook HMAC-SHA256"]
    U["Console Web e OpenAPI 3.1<br/>RBAC Lato Server · Chiavi con Scope · Audit Log"]
    S["Simulazione Integrata<br/>(is_simulated = true)"]
    I --> W
    S --> I
    W --> A
    W --> U
  end

  subgraph DATA["Hot Path (BI Live) e Cold Path Facoltativo (ML/Archivio)"]
    PG[("PostgreSQL 16 (Hot Path)<br/>ml_machine_features · Viste SQL vw_ba_*<br/>control_plane_state · audit_log")]
    BI["Grafana · Power BI · SQL · API CSV"]
    ML["Kit Dataset Cold Facoltativo<br/>DuckDB · Parquet ZSTD (domain/dt) · S3 / Garage"]
    PG --> BI
    W -. "Kit opzionale" .-> ML
  end

  G -- "HTTPS in uscita<br/>Chiave Bearer edge" --> I
  W --> PG
  U --> PG
```

### Confine di Rete OT/IT e Modello di Sicurezza

```mermaid
flowchart TB
  subgraph Z1["Zona OT di Impianto (Zero Porte in Ingresso)"]
    PLC["PLC e Contatori<br/>TCP 4840 / 502 / 1883 / 8883"]
    GW["Edge Gateway<br/>Solo connessioni in uscita · Buffer SQLite locale<br/>Certificati OPC UA fissati e credenziali per dispositivo"]
    PLC <--> GW
  end

  subgraph Z2["Zona Server / DMZ (Baseline Fail-Closed)"]
    RP["Reverse Proxy TLS<br/>Caddy (On-Prem) / Ingress (K8s)"]
    APP["Server PLCLake<br/>RBAC · Token con Scope · Segreti AES-256-GCM<br/>Rate Limit · Protezione SSRF · Registro Audit"]
    DB[("PostgreSQL 16 + PgBouncer<br/>Segreti Cifrati · Ruolo BI Sola Lettura")]
    OBS["Osservabilità<br/>/healthz · /readyz · /metrics (Prometheus)"]
    RP --> APP
    APP --> DB
    APP --> OBS
  end

  subgraph Z3["Utenti e Sistemi Consumatori"]
    OPS["Operatori e Amministratori<br/>Console HTTPS + Disconnessione per Inattività"]
    EXT["Grafana · Power BI · App Esterne<br/>Chiavi API read / Viste SQL"]
    OPS --> RP
    EXT --> RP
  end

  GW -- "HTTPS 443 (Solo in Uscita)<br/>POST /api/v1/ingest/batch<br/>GET /api/v1/edge/config" --> RP
```

### Contratto Dati: Dalla Lettura PLC alla Vista SQL Pronta

Ogni lettura segue un unico Common Telemetry Envelope, viene deduplicata per `event_id` e aggregata in `ml_machine_features` e nelle viste `vw_ba_*` — senza inventare valori mancanti (`NULL` resta `NULL`) e tenendo isolate le simulazioni con `is_simulated = true`:

```json
// Input: POST /api/v1/ingest/batch (dall'Edge Gateway)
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
-- Output: vista KPI giornaliera pronta per Power BI, Grafana o export API CSV (/api/v1/ba/kpi?format=csv)
SELECT dt, line_id, machine_id, monitored_hours, downtime_fault_hours,
       availability_oee_pct, avg_temp_c, primary_metric_avg, anomalous_windows
FROM vw_ba_controllo_gestione_daily
WHERE dt = '2026-12-01';
```

| Livello Storage | Motore e Formato | Scopo |
| --- | --- | --- |
| **Hot Path** | PostgreSQL 16 (`ml_machine_features`, `vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) | Console live, alert a soglia, Grafana, Power BI e query `/api/v1/ba/kpi` in JSON/CSV. |
| **Cold Path (Kit Opzionale)** | DuckDB + Parquet ZSTD (`domain=<d>/dt=<date>`) su S3 / Garage | Archivio storico di lungo periodo e dataset ML con etichetta `will_fail_next_window`. |
| **Buffer Edge** | Spool locale SQLite + tabella dead-letter sull'host gateway | Zero perdita dati durante interruzioni di rete; i lotti malformati vengono isolati senza bloccare la consegna. |

---

## Avvio Rapido

Valuta PLCLake localmente su una sola macchina con Docker. Lo stack avvia la piattaforma, PostgreSQL 16, Prometheus, Grafana e una casella di test Mailpit, con una simulazione multi-dominio integrata per esplorare tutte le schermate prima di collegare un PLC reale.

```bash
git clone https://github.com/salvo8519/plclake.git && cd plclake
cp .env.example .env    # impostare AUTH_ADMIN_PASSWORD (12+ caratteri), SECRETS_ENCRYPTION_KEY, POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Apri **`http://127.0.0.1:3000`** e accedi come `admin@plant.local` con la password impostata in `.env`.

> **Nota:** Il file `docker-compose.yml` nella radice è pensato per la valutazione. Per gli impianti in produzione usa lo stack on-premise (`deploy/onprem/`) o il chart Helm Kubernetes (`deploy/helm/plclake/`). Consulta la [Guida all'Installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/) per requisiti e configurazione di produzione.

---

## Documentazione e Portale API

La documentazione completa bilingue è pubblicata online in **[Italiano](https://salvo8519.github.io/plclake/it/)** e **[Inglese](https://salvo8519.github.io/plclake/)**:

- **Portale API Interattivo (Scalar OpenAPI 3.1):** [Apri Portale Scalar (IT)](https://salvo8519.github.io/plclake/it/api/scalar.html?lang=it) · [Specifica OpenAPI JSON](https://salvo8519.github.io/plclake/it/api/openapi.it.json) · [Riferimento API](https://salvo8519.github.io/plclake/it/reference/api/)
- **Architettura e Governance:** [Architettura](https://salvo8519.github.io/plclake/it/concepts/architecture/) · [Topologia OT/IT](https://salvo8519.github.io/plclake/it/concepts/ot-it-topology/) · [ADR](https://salvo8519.github.io/plclake/project/adr/) · [Modello di Sicurezza](https://salvo8519.github.io/plclake/it/concepts/security-model/) · [Threat Model](https://salvo8519.github.io/plclake/it/concepts/threat-model/) · [Mappatura IEC 62443](https://salvo8519.github.io/plclake/it/concepts/iec-62443/)
- **Per Iniziare e Verifica Release:** [Installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/) · [Avvio Rapido](https://salvo8519.github.io/plclake/it/getting-started/quickstart/) · [Dal Primo PLC a Grafana](https://salvo8519.github.io/plclake/it/getting-started/first-plc-to-grafana/) · [Verifica Immagine Release](https://salvo8519.github.io/plclake/it/guides/verify-release/)
- **Guide Operative:** [Deploy On-Premise](https://salvo8519.github.io/plclake/it/guides/deploy-on-premise/) · [Kubernetes (Helm)](https://salvo8519.github.io/plclake/it/guides/deploy-kubernetes/) · [Edge Gateway](https://salvo8519.github.io/plclake/it/guides/edge-gateway/) · [Connessioni d'Impianto](https://salvo8519.github.io/plclake/it/guides/plant-connections/) · [Utenti e Chiavi API](https://salvo8519.github.io/plclake/it/guides/api-keys-and-users/) · [Gestione Operativa e Backup/Restore](https://salvo8519.github.io/plclake/it/guides/operations/)
- **Dati e BI:** [Panoramica Dati](https://salvo8519.github.io/plclake/it/data/overview/) · [Catalogo PLC](https://salvo8519.github.io/plclake/it/data/catalog/) · [Estrazione](https://salvo8519.github.io/plclake/it/data/extraction/) · [Grafana e Power BI](https://salvo8519.github.io/plclake/it/data/bi-grafana-power-bi/) · [Dataset Parquet](https://salvo8519.github.io/plclake/it/data/datasets/)

---

## Contribuire

Issue e pull request sono benvenute. Il punto di partenza è [CONTRIBUTING.md](CONTRIBUTING.md); le regole del progetto sono in [GOVERNANCE.md](GOVERNANCE.md) e nel [Codice di Condotta](CODE_OF_CONDUCT.md).

## Sicurezza

Segnala le vulnerabilità di sicurezza in privato come descritto in [SECURITY.md](SECURITY.md) — mai in una issue pubblica. Il modo in cui PLCLake protegge credenziali e dati d'impianto è spiegato nel [Modello di Sicurezza](https://salvo8519.github.io/plclake/it/concepts/security-model/); la [mappatura rispetto a IEC 62443](https://salvo8519.github.io/plclake/it/concepts/iec-62443/) è un'autovalutazione della copertura della piattaforma, non una certificazione formale.

## Licenza

Distribuito con licenza [Apache License 2.0](LICENSE). Vedi anche [NOTICE](NOTICE) e le [Avvertenze](DISCLAIMER.it.md).
