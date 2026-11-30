# Grafana and Power BI

Starter examples to see plant data in Grafana and Power BI: the dashboards that come
provisioned, how to connect Power BI to the views or to the API, and four basic indicators with
their SQL. KPI design and data modelling are project-specific and are not covered here.

## A read-only role for BI

BI tools should read the database with a role that can only `SELECT` the data objects. The
on-premise observability stack creates one for Grafana (`plclake_grafana_ro`). For Power BI or
other SQL clients, create a separate role in the same way:

```sql
CREATE ROLE plclake_bi_ro LOGIN PASSWORD '<long random password>';
ALTER ROLE plclake_bi_ro SET default_transaction_read_only = on;
ALTER ROLE plclake_bi_ro SET statement_timeout = '60s';
GRANT CONNECT ON DATABASE plclake_telemetry TO plclake_bi_ro;
GRANT USAGE ON SCHEMA public TO plclake_bi_ro;
GRANT SELECT ON ml_machine_features, vw_ba_controllo_gestione_daily, vw_ba_plant_cost_kpi TO plclake_bi_ro;
```

Run it as the database owner, from `deploy/onprem`:

```bash
docker compose exec postgres psql -U plclake -d plclake_telemetry
```

In the quick-start stack the owner is `mlops` and the database `machine_logs`. Do not grant
access to `control_plane_state`: it holds users and encrypted integration secrets.

## Grafana

### Enable it

- **Quick-start stack** (root `docker-compose.yml`): Grafana starts with the stack on
  `http://127.0.0.1:3001`; log in with `GRAFANA_ADMIN_USER` (default `admin`) and
  `GRAFANA_ADMIN_PASSWORD` from `.env`. Its PostgreSQL datasource uses the owner account of the
  demo database: fine for a trial, not for production.
- **On-premise stack**: Grafana and Prometheus are in `docker-compose.observability.yml`. Add
  `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml` to `.env`, set
  `GRAFANA_ADMIN_PASSWORD` and `GRAFANA_DB_PASSWORD`, and put a read-scope key in
  `secrets/metrics_token` for Prometheus. Grafana listens on port `GRAFANA_PORT` (3001) of
  `PLCLAKE_BIND_ADDR` (`127.0.0.1` by default); set `GRAFANA_BIND_ADDR` to open Grafana alone
  to the LAN. Its PostgreSQL datasource uses the read-only role `plclake_grafana_ro`, created at
  every start with `SELECT` on `audit_log`, `ml_machine_features` and the two `vw_ba_*` views.
  Details are in the [on-premise deployment guide](../guides/deploy-on-premise.md).

### Provisioned datasources and dashboards

| Datasource | Type | Reads |
| --- | --- | --- |
| `Prometheus` | Prometheus | Server metrics from `/metrics` |
| `PostgreSQL Telemetry` | PostgreSQL | Feature rows, BI views, audit log |

Both dashboards are in the folder **Industrial Telemetry**:

- **02. Plant & PLC Operations Monitoring**: plant availability and anomalous windows
  (Prometheus); estimated energy and gas volume of the last day; peak temperature and primary
  channel by machine over time; daily availability per machine; fault events and downtime per
  machine; a table of recent anomalous or faulty windows.
- **01. Platform Health, System Metrics & Functional Logs**: database connection, uptime,
  memory, HTTP rates and latency, ingested versus quarantined events, alert deliveries and the
  audit log.

The provisioned dashboards can be edited in Grafana; to keep a change across upgrades, save a
copy under another name.

### A panel of your own

A time series panel on the `PostgreSQL Telemetry` datasource, in code mode:

```sql
SELECT window_start AS time,
       machine_id AS metric,
       vibration_p95 AS value
FROM ml_machine_features
WHERE $__timeFilter(window_start)
  AND NOT is_simulated
  AND line_id = 'line-01'
ORDER BY window_start;
```

`$__timeFilter` applies the time range of the dashboard. `time`, `metric` and `value` are the
column names Grafana expects for one series per machine.

## Power BI

### Option 1: PostgreSQL views

In Power BI Desktop, **Get data, PostgreSQL database**, with the server address and port, the
database (`plclake_telemetry` on-premise) and the read-only role. Import
`vw_ba_controllo_gestione_daily` for daily reports, `ml_machine_features` for detail. Import
mode with a scheduled refresh is enough for daily and shift reports; DirectQuery sends every
visual as a query to the plant database.

Reaching PostgreSQL:

- The quick-start stack publishes it on `127.0.0.1:5432` only. `PLCLAKE_BIND_ADDR` opens it to
  the LAN, together with the other published services of that stack.
- The on-premise stack does not publish PostgreSQL. To connect Power BI directly, publish port
  5432 on a LAN address with a Compose override file of your own, restrict it with a firewall
  to the BI hosts, and use the read-only role. Otherwise use the API (option 2).
- A scheduled refresh in the Power BI service needs an on-premises data gateway that can reach
  the database.

### Option 2: the API

No database access is needed: Power BI calls `GET /api/v1/ba/kpi` with a read-scope key. In
**Get data, Blank query, Advanced editor**:

```text
let
    BaseUrl = "https://plclake.plant.local",
    ReadKey = "<a key with the read scope>",
    Response = Json.Document(
        Web.Contents(BaseUrl, [
            RelativePath = "api/v1/ba/kpi",
            Query = [fromDate = "2026-11-01", toDate = "2026-11-30", source = "postgres"],
            Headers = [#"X-API-Key" = ReadKey]
        ])
    ),
    Rows = Table.FromRecords(Response[rows]),
    Typed = Table.TransformColumnTypes(Rows, {
        {"dt", type date},
        {"availability_oee_pct", type number},
        {"downtime_fault_hours", type number},
        {"total_fault_events", Int64.Type},
        {"avg_temp_c", type number},
        {"estimated_energy_kwh", type number}
    })
in
    Typed
```

When Power BI asks for credentials for the URL, choose **Anonymous**: the key travels in the
header. Keep the key in a Power BI parameter rather than in the query text, and use a key that
only has the read scope. The endpoint returns at most 500 rows per call (see
[Extraction](extraction.md#limits-and-paging)); for longer periods use one query per date range
or option 1. If the server uses a certificate from a private authority, the PC running Power BI
must trust that authority.

## Four basic indicators

Starter SQL on the views and the feature table. They work as Power BI queries or Grafana panels.

!!! warning "Machine state"
    Availability and fault counts depend on the machine state sent with each reading. The edge
    gateway sends it only for connections with a tag bound to `state`; for the others the state
    is unknown, availability is empty (null) and faults stay at zero (see
    [Overview](overview.md#limits-to-know-before-you-start)). Show an empty availability as
    "no data", not as 0 or 100 percent.

**Availability per machine and day.** Share of the monitored time not spent in fault.

```sql
SELECT dt, line_id, machine_id, availability_oee_pct, downtime_fault_hours
FROM vw_ba_controllo_gestione_daily
WHERE dt::date >= CURRENT_DATE - 30
ORDER BY dt, machine_id;
```

**Alarm count per line and day.** Readings in fault, and readings with an error code (error
codes listed as ignored in Job Configuration are not counted).

```sql
SELECT dt, line_id,
       SUM(total_fault_events) AS fault_events,
       SUM(total_errors) AS error_readings
FROM vw_ba_controllo_gestione_daily
GROUP BY dt, line_id
ORDER BY dt, line_id;
```

**Output.** For meters, the views already integrate the primary channel: `estimated_energy_kwh`
(power-generation) and `estimated_gas_volume_nm3` (gas meters measuring `flow_nm3_h`). For a
machine that sends a counting channel, for example `parts_per_min`, estimate the parts per hour:

```sql
SELECT date_trunc('hour', window_start) AS hour, machine_id,
       ROUND(SUM((custom_metrics_json ->> 'parts_per_min')::numeric * window_minutes)) AS estimated_parts
FROM ml_machine_features
WHERE custom_metrics_json ? 'parts_per_min'
  AND NOT is_simulated
GROUP BY 1, 2
ORDER BY 1, 2;
```

**Temperature and vibration trend.** One point per window and machine.

```sql
SELECT window_start, machine_id, temp_mean, temp_max, vibration_p95
FROM ml_machine_features
WHERE window_start >= now() - interval '7 days'
  AND NOT is_simulated
ORDER BY window_start, machine_id;
```

To combine these indicators with shifts, orders or machine master data, see
[Joining with other sources](joining.md).
