# Joining with other sources

PLC data becomes useful when it meets the rest of the plant: which machine it is, which shift was
working, which order was running. This page shows the keys PLCLake provides and three starter
joins in SQL. The tables used here are generic demo tables, not part of PLCLake: model your own
reference data as your project requires.

## The keys

| Key | Where it comes from | Join it with |
| --- | --- | --- |
| `machine_id` | The connection in Plant Connections | Machine or asset master data, maintenance system |
| `line_id` | The connection in Plant Connections | Line or department master data, production planning |
| `site_id` | `PLANT_SITE_ID` of the server (`plant-01` by default) | Several plants loaded into one warehouse |
| `machine_type` | The catalog profile | Type-level data (nominal values, vendor) |
| `window_start` | Start of the aggregation window, UTC | Shift calendars, production orders, any time interval |
| `dt` | UTC date of `window_start` | Daily facts |

`machine_id` and `line_id` are free text chosen when the connection is created. Join quality
depends on them: agree the ids with the owners of the other systems before connecting the
machines, and keep them stable.

## Where the reference data lives

You can join in the BI tool (Power BI, a notebook) or in PostgreSQL. To join in PostgreSQL, keep
your tables in a separate schema, so they never mix with the objects PLCLake creates, and grant
read access to the BI role:

```sql
CREATE SCHEMA plant_ref;

-- Example: machine master data
CREATE TABLE plant_ref.machine_master (
  machine_id  TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  department  TEXT NOT NULL
);

-- Example: shift calendar, one row per shift with its start and end instant
CREATE TABLE plant_ref.shift_calendar (
  shift_date DATE NOT NULL,
  shift_name TEXT NOT NULL,
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL
);

-- Example: production orders, one row per order run on a machine
CREATE TABLE plant_ref.production_orders (
  order_id   TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  article    TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at   TIMESTAMPTZ NOT NULL
);

GRANT USAGE ON SCHEMA plant_ref TO plclake_bi_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA plant_ref TO plclake_bi_ro;
```

`plclake_bi_ro` is the read-only role described in
[Grafana and Power BI](bi-grafana-power-bi.md#a-read-only-role-for-bi). How the tables are
filled (manual load, export from another system) is up to your project; PLCLake does not manage
them. The on-premise backup dumps the whole database, so it includes them.

## Machine master data

A plain join on `machine_id` adds descriptions and departments to the daily KPIs:

```sql
SELECT d.dt, m.department, d.machine_id, m.description,
       d.availability_oee_pct, d.total_fault_events
FROM vw_ba_controllo_gestione_daily AS d
JOIN plant_ref.machine_master AS m ON m.machine_id = d.machine_id
ORDER BY d.dt, m.department, d.machine_id;
```

With several plants in one database, join on `site_id` and `machine_id` together (the column is
in `ml_machine_features`; the daily views do not carry it).

## Shift calendar

Feature windows are assigned to a shift by their start time. Store the shift limits as
`TIMESTAMPTZ` instants, so daylight saving time is handled by PostgreSQL:

```sql
-- Filling the example calendar: three 8-hour shifts per day, plant time Europe/Rome
INSERT INTO plant_ref.shift_calendar
SELECT d::date, s.name,
       (d::date + s.start_time) AT TIME ZONE 'Europe/Rome',
       (d::date + s.start_time + interval '8 hours') AT TIME ZONE 'Europe/Rome'
FROM generate_series('2026-11-01'::date, '2026-11-30'::date, interval '1 day') AS d,
     (VALUES ('A', time '06:00'), ('B', time '14:00'), ('C', time '22:00')) AS s(name, start_time);

-- Availability and faults per shift and machine
SELECT s.shift_date, s.shift_name, f.machine_id,
       ROUND(SUM(f.window_minutes) / 60.0, 2) AS monitored_hours,
       ROUND(100 * (1 - SUM(f.time_in_fault_sec) / NULLIF(SUM(f.window_minutes) * 60.0, 0))::numeric, 2) AS availability_pct,
       SUM(f.fault_count) AS fault_events
FROM ml_machine_features AS f
JOIN plant_ref.shift_calendar AS s
  ON f.window_start >= s.starts_at AND f.window_start < s.ends_at
WHERE NOT f.is_simulated
GROUP BY s.shift_date, s.shift_name, f.machine_id
ORDER BY s.shift_date, s.shift_name, f.machine_id;
```

Shift changes that fall on a multiple of the window length (06:00, 14:00, 22:00 with 5-minute
windows) put every window in exactly one shift. With other shift times, a window that spans the
change is counted in the shift where it starts.

## Production orders

A window belongs to an order when it starts inside the order interval on the same machine. This
example also estimates the parts produced from an extra channel `parts_per_min`, for machines
that send it:

```sql
SELECT o.order_id, o.article, o.machine_id,
       COUNT(*) AS windows,
       ROUND(AVG(f.primary_metric_mean)::numeric, 1) AS avg_primary,
       SUM(f.fault_count) AS fault_events,
       ROUND(SUM((f.custom_metrics_json ->> 'parts_per_min')::numeric * f.window_minutes)) AS estimated_parts
FROM plant_ref.production_orders AS o
JOIN ml_machine_features AS f
  ON f.machine_id = o.machine_id
 AND f.window_start >= o.started_at
 AND f.window_start < o.ended_at
 AND NOT f.is_simulated
GROUP BY o.order_id, o.article, o.machine_id
ORDER BY o.order_id;
```

The resolution is the window length: an order shorter than one window, or start and end times
that do not fall on window boundaries, is matched only approximately. Use 1-minute windows (**Aggregation
Window** in Job Configuration, applied after the next restart of the server) when orders are
short.

## Time zones

- `window_start` is a `TIMESTAMPTZ`: the instant is exact, and PostgreSQL displays it in the time
  zone of the session.
- The `dt` column of `ml_machine_features` is the **UTC** date of the window. The daily and
  monthly views (`vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) cut the day at
  midnight of the plant instead: their `dt` is the day in `PLANT_TIMEZONE`, shown in their
  `time_zone` column. With the default `UTC` the two are the same. Set `PLANT_TIMEZONE` (for
  example `Europe/Rome`) before the first reports: with UTC the first one or two hours of an
  Italian day belong to the day before.
- For your own queries by local day on `ml_machine_features`, aggregate on the local date:

```sql
SELECT (window_start AT TIME ZONE 'Europe/Rome')::date AS local_day,
       machine_id,
       ROUND(100 * (1 - SUM(time_in_fault_sec) / NULLIF(SUM(window_minutes) * 60.0, 0))::numeric, 2) AS availability_pct,
       SUM(fault_count) AS fault_events
FROM ml_machine_features
WHERE NOT is_simulated
GROUP BY 1, 2
ORDER BY 1, 2;
```

- Functions such as `date_trunc('hour', window_start)` use the session time zone. Set it
  explicitly in scheduled queries (`SET TIME ZONE 'Europe/Rome';`) so results do not depend on
  the client.
- Keep the time columns of your own tables as `TIMESTAMPTZ`. A `TIMESTAMP` without time zone is
  read in the session time zone and is ambiguous at the daylight saving change.

!!! note "Status"
    Availability, fault counts and time in fault depend on the machine state sent with each
    reading. The edge gateway sends it only for connections with a tag bound to `state` (see
    [Overview](overview.md#limits-to-know-before-you-start)); readings without a state are not
    counted, and `availability_pct` is null for windows without any.
