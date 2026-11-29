# How data flows through PLCLake

This page follows a reading from the PLC to the report: where it is collected, checked,
aggregated and stored, and what each consumer (operator, BI analyst, data scientist) gets.

## The path at a glance

```mermaid
flowchart LR
  subgraph plant["Plant network"]
    PLC["PLCs and meters<br/>OPC UA, Modbus TCP,<br/>MQTT (JSON), HTTP"]
    GW["Edge gateway<br/>polling, tag mapping,<br/>local spool"]
  end
  subgraph server["PLCLake server"]
    ING["Ingest API<br/>validation, quarantine,<br/>deduplication"]
    WIN["Aggregation windows<br/>1, 5 or 15 minutes"]
    PG[("PostgreSQL<br/>ml_machine_features<br/>vw_ba_* views")]
    CON["Console<br/>live view, alerts"]
  end
  PLC --> GW --> ING --> WIN --> PG
  WIN --> CON
  PG --> BI["Grafana, Power BI,<br/>SQL clients"]
  PG --> API["REST API<br/>JSON and CSV"]
  PG --> DS["Datasets<br/>CSV, Parquet"]
```

1. **Plant devices.** PLCs and meters expose values through OPC UA, Modbus TCP, MQTT with JSON
   payloads or an HTTP endpoint. PLCLake does not install anything on the PLC.
2. **Edge gateway.** A small collector on the plant network polls each connection at its own
   interval (1 to 30 seconds), maps the PLC tags to named channels, stores every reading in a
   local SQLite spool and pushes batches to the server over an outbound HTTPS connection. If
   the server cannot be reached, readings wait in the spool. See
   [Collection](collection.md) and the [edge gateway guide](../guides/edge-gateway.md).
3. **Ingestion and validation.** The ingest API checks every event. Events that break the
   contract are put in quarantine with a reason; repeated events are discarded by event id.
4. **Aggregation windows.** Accepted readings are grouped per machine into fixed time windows
   (5 minutes by default). Each window becomes one feature row: sample count, mean, 95th
   percentile and maximum of the main channels, temperature, faults, time in fault and an
   anomaly flag.
5. **Storage.** Feature rows are written to the PostgreSQL table `ml_machine_features`. Two
   views, `vw_ba_controllo_gestione_daily` (per machine and day) and `vw_ba_plant_cost_kpi`
   (per line and month), are computed from it. Every column is described in the
   [dataset schema](../reference/dataset-schema.md).
6. **Consumers.** The console, Grafana, Power BI, the REST API and dataset exports all read the
   same rows.

!!! note "Status"
    Raw readings are not stored in PostgreSQL: the server keeps the most recent ones in memory
    for the live view, and stores the aggregated windows. If you need every raw reading for
    analysis, the optional dataset builder kit keeps them as JSONL files (see
    [Datasets](datasets.md)).

## What each consumer gets

| Consumer | Where | What it sees | Freshness |
| --- | --- | --- | --- |
| Operator | Console, **Live Simulation** view | The last readings, quarantined records and the most recent feature windows of the active run | Live (server-sent events) |
| Operator, maintenance | Console, **Notifications & Alerts** | Alert events raised by rules on feature windows, delivered by e-mail or webhook | At each ingested batch |
| BI analyst | Grafana, Power BI, any SQL client | `ml_machine_features` and the `vw_ba_*` views | Each feature row is rewritten while its window is open |
| Integrator, script | REST API (`/api/v1/ba/kpi`, `/api/v1/pipeline/runs/latest`) | Daily KPIs as JSON or CSV, live snapshot | As above |
| Data scientist | SQL export or the dataset builder kit | Feature rows as CSV or Parquet, with a label column for the next window | On demand or every builder cycle |

## Where each step is described

| Step | Page |
| --- | --- |
| What is collected, data quality, outages | [Collection](collection.md) |
| Machine types, channels, units, output contract | [Catalog](catalog.md) |
| API endpoints, CSV export, SQL views | [Extraction](extraction.md) |
| Keys and time windows for joining other data | [Joining with other sources](joining.md) |
| Grafana and Power BI starter examples | [Grafana and Power BI](bi-grafana-power-bi.md) |
| Parquet and CSV datasets for analytics and machine learning | [Datasets](datasets.md) |

## Limits to know before you start

- **Machine state from the edge gateway.** The edge gateway sends every reading with state
  `RUNNING` and no error code: it reads numeric tags, not machine states. Fault counts, time in
  fault and availability are therefore meaningful only for senders that set `state` and
  `error_code` themselves (a custom integration posting to the ingest API, or the demo
  simulator). With edge gateway data, availability stays at 100 percent.
- **One live run.** Edge data is aggregated into the most recent run of the server. Starting a
  simulation from the **Live Simulation** view creates a new run, and from then on real and
  simulated readings share the same windows and the same table. Do not start simulations on a
  server that receives plant data.
- **One site per server.** Every feature row carries the `site_id` of the server
  (`PLANT_SITE_ID`, `plant-01` by default); a `site_id` sent in the events is not kept.
- **Days are UTC days.** `dt` and the daily views use the UTC date of the window. See
  [Joining with other sources](joining.md#time-zones) for local-time reports.
