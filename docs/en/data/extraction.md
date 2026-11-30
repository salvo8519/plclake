# Extraction

How to get PLC data out of PLCLake: through the REST API (JSON or CSV) or with SQL on the
PostgreSQL views. For analysts, BI technicians and anyone writing a script against the plant
data.

## Choose the access path

| Need | Use |
| --- | --- |
| Daily KPIs per machine for a report, a spreadsheet or Power BI, without database access | `GET /api/v1/ba/kpi` (JSON or CSV) |
| What is happening now: last readings, quarantine, newest feature windows | `GET /api/v1/pipeline/runs/latest` or the live stream |
| Long history, window-level detail, joins with other tables | SQL on `ml_machine_features` and the `vw_ba_*` views |
| Files for analytics or machine learning | [Datasets](datasets.md) |

## Credentials

Every data endpoint needs a key with the **read** scope. Create a personal API token in
**Administration, API Tokens**, or use the read key of the server; the kinds of keys and their
scopes are described in [credentials and scopes](../reference/credentials-and-scopes.md). Send
the key in the `X-API-Key` header or as `Authorization: Bearer <key>`.

The examples below use two shell variables:

```bash
export PLCLAKE_URL="https://plclake.plant.local"   # quick-start stack: http://127.0.0.1:3000
export PLCLAKE_READ_KEY="<a key with the read scope>"
```

## Daily KPIs

`GET /api/v1/ba/kpi` returns one row per machine and day from `vw_ba_controllo_gestione_daily`:
plant data only, never simulation runs.

| Query parameter | Effect |
| --- | --- |
| `fromDate`, `toDate` | Date range, `YYYY-MM-DD` (UTC days, inclusive) |
| `domain` | `manufacturing`, `gas-metering` or `power-generation` |
| `machineType` | A catalog type id |
| `lineId`, `machineId` | One production line, one machine |
| `limit`, `offset` | Paging: rows per call (1 to 5000, default 500) and rows to skip (default 0) |
| `fields` | Comma-separated list of columns to return |
| `format` | `json` (default) or `csv` |
| `source` | `auto` (default), `postgres` or `live` |
| `includeSimulated` | `true` adds the rows of simulation runs, marked `is_simulated`; for tests only |

```bash
# JSON, one month, three columns
curl -sS "$PLCLAKE_URL/api/v1/ba/kpi?fromDate=2026-11-01&toDate=2026-11-30&fields=dt,machine_id,availability_oee_pct" \
  -H "X-API-Key: $PLCLAKE_READ_KEY"

# CSV file for a spreadsheet
curl -sS "$PLCLAKE_URL/api/v1/ba/kpi?format=csv&fromDate=2026-11-01&toDate=2026-11-30" \
  -H "X-API-Key: $PLCLAKE_READ_KEY" -o ba_kpi_export.csv
```

The JSON response carries `dataSource` (`postgres` or `live-snapshot`), `datasetVersion`, the
applied `filters`, `pagination` (`limit`, `offset`, `hasMore`, `nextOffset`), `rowCount` and
`rows`. `availability_oee_pct` is null for a day without readings with a known machine state
(see [the telemetry envelope](../concepts/telemetry-envelope.md#unknown-state)). The columns are described in the
[dataset schema](../reference/dataset-schema.md).

### Limits and paging

- 500 rows per call by default, at most 5000 with `limit`; rows come newest day first, then by
  machine. Read the next page with `offset=<nextOffset>` until `hasMore` is `false` (in CSV the
  `X-Has-More` response header carries the same information).
- With PostgreSQL configured, `source=auto` answers from PostgreSQL only: a period without data
  gives an empty answer, and a failed query answers `503`. The in-memory data of the server
  (`dataSource: live-snapshot`) is used only when no database is configured, or with
  `source=live`; it covers the windows still in memory, not the full history.

### CSV export

The CSV has a header row, comma separators and every value in double quotes. To protect anyone
who opens the file in Excel, a text value that starts with `=`, `+`, `-`, `@`, a tab or a
carriage return is prefixed with an apostrophe, so it is shown as text and never run as a
formula. Numbers, including negative ones, are written as numbers.

## Live data

```bash
# Snapshot of the run shown in the console
curl -sS "$PLCLAKE_URL/api/v1/pipeline/runs/latest" -H "X-API-Key: $PLCLAKE_READ_KEY"

# Stream of snapshots (server-sent events), one per update
curl -N "$PLCLAKE_URL/api/v1/pipeline/runs/<runId>/stream" -H "X-API-Key: $PLCLAKE_READ_KEY"
```

Plant data is aggregated by one long-lived ingest run (`runKind: ingest`); simulations run
separately (`runKind: simulation`) and never receive plant data. `runs/latest` returns the
simulation while one is running or paused, otherwise the ingest run. The snapshot holds the
counters of the run and, in memory only, the last 180 readings
(`recentLogs`), the last 200 quarantined records (`quarantineRecords`) and the newest 360
feature windows (`features`). It is meant for monitoring, not for history. The server accepts
at most 50 open streams; beyond that it answers 503 with `Retry-After`.

Other read endpoints useful for data work: `GET /api/v1/catalog/machines` (catalog profiles,
see [Catalog](catalog.md)) and `GET /api/v1/connections` (connections with the readings ingested
so far). The full list is in the [API reference](../reference/api.md).

## SQL views for BI

PLCLake creates its tables and views in PostgreSQL at startup:

| Object | Grain | Typical use |
| --- | --- | --- |
| `ml_machine_features` | One row per machine and window (5 minutes by default) | Trends, shift and order reports, datasets |
| `vw_ba_controllo_gestione_daily` | One row per machine and UTC day | Daily availability, faults, temperature, energy and gas |
| `vw_ba_plant_cost_kpi` | One row per month, domain and line | Monthly summaries |

Columns and their meaning are in the [dataset schema](../reference/dataset-schema.md).
`availability_oee_pct` is the availability factor only (time not in fault over the monitored time
with a known machine state), not a full OEE. Rows of simulation runs stay in
`ml_machine_features` with `is_simulated = true`; the views leave them out, and filter them out
yourself when you query the table (`WHERE NOT is_simulated`).

```sql
-- Last 30 days, per machine
SELECT dt, line_id, machine_id, availability_oee_pct, total_fault_events, avg_temp_c
FROM vw_ba_controllo_gestione_daily
WHERE dt::date >= CURRENT_DATE - 30
ORDER BY dt, machine_id;
```

Connect BI tools with a read-only database role, never with the owner account of the
application. How to create one, and how to reach PostgreSQL in each deployment, is described in
[Grafana and Power BI](bi-grafana-power-bi.md#a-read-only-role-for-bi).

!!! note "Status"
    The views are recreated at every start of the server. Do not change them in place: build
    your own views on top of them, in a separate schema.
