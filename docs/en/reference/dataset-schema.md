# Dataset schema

The shape of the data at each stage: the telemetry envelope that carries one reading, the
`ml_machine_features` table of feature windows in PostgreSQL, and the SQL views built on it for
BI. For analysts, BI technicians and integrators who query or export the data.

## Telemetry envelope

One reading of one machine, as sent to `POST /api/v1/ingest/batch` by the edge gateway or another
sender. The table follows the strict schema; what the permissive tier also accepts and what
happens to invalid readings is described in [The telemetry envelope](../concepts/telemetry-envelope.md).

<!-- BEGIN GENERATED: telemetry-envelope -->

| Field | Type | Required | Constraints | Description |
| --- | --- | --- | --- | --- |
| `event_id` | string | no | `minLength: 1`<br>`maxLength: 128` | Identifier of the event, set by the sender. |
| `timestamp` | string (date-time) | yes |  | Time of the reading, ISO 8601 with a UTC offset. |
| `machine_id` | string | yes | `minLength: 1`<br>`maxLength: 64` | Identifier of the machine. |
| `line_id` | string | yes | `minLength: 1`<br>`maxLength: 64` | Identifier of the production line. |
| `machine_type` | string | yes | `minLength: 2`<br>`maxLength: 48`<br>`pattern: ^[a-zA-Z0-9._-]+$` | Type of the machine: a type id of the PLC catalog. |
| `site_id` | string | no | `minLength: 1`<br>`maxLength: 64` | Identifier of the plant site. |
| `domain` | string | no | `enum: manufacturing, gas-metering, power-generation` | Industrial domain of the machine. |
| `state` | string \| null | no | `enum: IDLE, RUNNING, DEGRADED, FAULT, MAINTENANCE, ` | State of the machine at the time of the reading. Absent or null means unknown: the reading is aggregated, but not counted in availability, faults or time in fault. |
| `level` | string | no | `enum: INFO, WARN, ERROR` | Severity of the event. |
| `error_code` | string \| null | no | `maxLength: 64` | Error code reported by the machine, if any. |
| `metrics` | object | yes | `temp_c: number, minimum: -50, maximum: 250`<br>`additionalProperties: number` | Numeric readings by channel name. The primary channel of the catalog type of machine_type is required; temp_c (degrees Celsius, -50 to 250) is optional. At most 64 metrics, keys up to 64 characters. |
| `sample_interval_ms` | integer | no | `minimum: 1`<br>`maximum: 86400000` | Sampling interval of the source in milliseconds (the poll interval of the connection). Used to compute the expected samples of each window; without it the median interval between the readings of the window is used. |
| `source_protocol` | string | no | `minLength: 1`<br>`maxLength: 32` | Protocol the reading was collected with (set by the edge gateway). Not stored. |
| `source_host` | string | no | `minLength: 1`<br>`maxLength: 255` | Address and port of the device the reading came from (set by the edge gateway). Not stored. |

<!-- END GENERATED -->

## Feature table

`ml_machine_features` holds one row per machine and window, keyed by `dt`, `machine_id`,
`window_start` and `window_minutes`. The server writes it from the live run when `DATABASE_URL`
is set, and the dataset builder of the edge gateway kit can write to it as well (`PG_DSN`).
Rows are written with an upsert on this key, so a window can be written again, for example when
`will_fail_next_window` becomes known; `updated_at` records the last write. `p95` in a column
name is the 95th percentile in the window. Exporting the table as a dataset is described in
[Datasets](../data/datasets.md).

<!-- BEGIN GENERATED: feature-table -->

| Column | Type | Primary key | Nullable | Default | Description |
| --- | --- | --- | --- | --- | --- |
| `machine_id` | TEXT | yes | no |  | Machine identifier, as sent in the telemetry envelope (the machine id of the connection in Plant Connections). |
| `window_start` | TIMESTAMPTZ | yes | no |  | Start of the aggregation window, in UTC, aligned to window_minutes. |
| `window_minutes` | INTEGER | yes | no |  | Length of the window in minutes (1, 5 or 15, from the job configuration). |
| `dt` | DATE | yes | no |  | UTC calendar date of window_start. |
| `line_id` | TEXT |  | no |  | Production line of the machine (line-01 when the event has none). |
| `machine_type` | TEXT |  | no |  | PLC catalog type id of the machine. |
| `domain` | TEXT |  | no | `'manufacturing'` | Industrial domain, taken from the catalog profile of machine_type. |
| `sample_count` | INTEGER |  | no |  | Readings accepted in the window, after validation and deduplication. |
| `valid_sample_ratio` | DOUBLE PRECISION |  | no |  | sample_count divided by the samples expected in the window, at most 1. The expected count is the window length divided by expected_sample_interval_sec. |
| `primary_metric_name` | TEXT |  | no | `'cycle_ms'` | Primary channel of the catalog profile (for example cycle_ms, flow_nm3_h, power_kw). Every accepted reading carries it. |
| `primary_metric_unit` | TEXT |  | no | `'ms'` | Unit of the primary channel. |
| `primary_metric_mean` | DOUBLE PRECISION |  | no | `0` | Mean of the primary channel in the window. |
| `primary_metric_p95` | DOUBLE PRECISION |  | no | `0` | 95th percentile of the primary channel in the window. |
| `primary_metric_max` | DOUBLE PRECISION |  | no | `0` | Maximum of the primary channel in the window. |
| `secondary_metric_name` | TEXT |  | no | `'vibration_mm_s'` | Secondary channel of the catalog profile. |
| `secondary_metric_unit` | TEXT |  | no | `'mm/s'` | Unit of the secondary channel. |
| `secondary_metric_mean` | DOUBLE PRECISION |  | yes |  | Mean of the secondary channel in the window, over the readings that carry it (secondary_sample_count); null when none does. |
| `temp_mean` | DOUBLE PRECISION |  | yes |  | Mean temperature in the window, degrees Celsius (metric temp_c), over the readings that carry it; null when none does. |
| `temp_max` | DOUBLE PRECISION |  | yes |  | Maximum temperature in the window, degrees Celsius; null when no reading carries temp_c. |
| `vibration_mean` | DOUBLE PRECISION |  | yes |  | Mean of metric vibration_mm_s in the window, mm/s, over the readings that carry it (vibration_sample_count); null when none does. |
| `vibration_p95` | DOUBLE PRECISION |  | yes |  | 95th percentile of vibration_mm_s in the window, mm/s; null when no reading carries it. |
| `vibration_max` | DOUBLE PRECISION |  | yes |  | Maximum of vibration_mm_s in the window, mm/s; null when no reading carries it. |
| `cycle_ms_mean` | DOUBLE PRECISION |  | yes |  | Mean of metric cycle_ms in the window, milliseconds, over the readings that carry it (cycle_sample_count); null when none does. |
| `cycle_ms_std` | DOUBLE PRECISION |  | yes |  | Standard deviation of cycle_ms in the window, milliseconds; null when no reading carries it. |
| `error_count` | INTEGER |  | no |  | Readings with an error code, excluding the ignored error codes of the job configuration. |
| `fault_count` | INTEGER |  | no |  | Readings in state FAULT, excluding those with an ignored error code. |
| `degraded_count` | INTEGER |  | no |  | Readings in state DEGRADED. |
| `state_transitions_count` | INTEGER |  | no |  | Changes of state between consecutive readings with a known state, in time order. |
| `time_in_fault_sec` | DOUBLE PRECISION |  | no |  | Estimated seconds in state FAULT: each FAULT reading counts until the next reading, at most three expected sample intervals. |
| `missing_heartbeat_count` | INTEGER |  | no |  | Expected samples minus received samples in the window, not below 0. |
| `is_anomalous_window` | INTEGER |  | no |  | 1 when the window has a fault, two or more degraded readings, or temperature, primary channel or (manufacturing) vibration p95 above its threshold; otherwise 0. |
| `will_fail_next_window` | INTEGER |  | yes |  | Value of is_anomalous_window for the same machine a set number of windows later (horizonWindows); null while that window does not exist yet. |
| `custom_metrics_json` | JSONB |  | no | `'{}'::jsonb` | Mean of each extra channel in the window, as a JSON object keyed by channel name. |
| `dataset_version` | TEXT |  | no | `'v1.0.0'` | Dataset version label from the job configuration. |
| `site_id` | TEXT |  | no | `'plant-01'` | Plant site, from PLANT_SITE_ID on the server (plant-01 by default). |
| `state_known_count` | INTEGER |  | yes |  | Readings of the window with a machine state (the state is optional). Null on rows written by earlier versions, where every reading had one. |
| `availability_pct` | DOUBLE PRECISION |  | yes |  | 100 x (1 - time_in_fault_sec / monitored seconds with a known state), where the monitored seconds are the window length scaled by state_known_count / sample_count; null when no reading had a state. |
| `expected_sample_interval_sec` | DOUBLE PRECISION |  | yes |  | Sampling interval used for the expected samples: sample_interval_ms sent with the readings, otherwise the median interval between the readings of the window (simulation runs: the simulated interval). |
| `is_simulated` | BOOLEAN |  | no | `FALSE` | True for rows of a simulation run. The views exclude them, and they never replace a real row. |
| `temp_sample_count` | INTEGER |  | yes |  | Readings of the window that carry temp_c. Null on rows written by earlier versions. |
| `secondary_sample_count` | INTEGER |  | yes |  | Readings of the window that carry the secondary channel. Null on rows written by earlier versions, where every reading had a value (the catalog nominal value when not sent). |
| `vibration_sample_count` | INTEGER |  | yes |  | Readings of the window that carry vibration_mm_s. Null on rows written by earlier versions, where readings without it counted as 0 mm/s. |
| `cycle_sample_count` | INTEGER |  | yes |  | Readings of the window that carry cycle_ms. Null on rows written by earlier versions, where readings without it counted as 1000 ms. |
| `updated_at` | TIMESTAMPTZ |  | no | `NOW()` | Time the row was last written. |

<!-- END GENERATED -->

## BI views

Two views for dashboards and reports, read by Grafana and Power BI (see
[Grafana and Power BI](../data/bi-grafana-power-bi.md)); the daily view is also served by
`GET /api/v1/ba/kpi`. They are
recomputed at every query from `ml_machine_features`, so they always reflect the rows of the
table. `availability_oee_pct` is only the availability factor of OEE: performance and quality
are not computed.

<!-- BEGIN GENERATED: bi-views -->

| View | Built from | Description | Columns |
| --- | --- | --- | --- |
| `vw_ba_controllo_gestione_daily` | `ml_machine_features` | One row per machine and plant day (dt), built from the real (not simulated) rows of ml_machine_features. Columns: dt (day in the plant time zone PLANT_TIMEZONE, UTC by default, text; the dt of ml_machine_features stays the UTC day); domain, line_id, machine_id, machine_type (keys); observed_windows (feature windows in the day); total_samples (sum of sample_count); monitored_hours (sum of window_minutes / 60); downtime_fault_hours (sum of time_in_fault_sec / 3600); availability_oee_pct (100 x (1 - fault time / monitored time with a known machine state), the availability factor only; null when no reading of the day had a state); total_errors, total_fault_events, anomalous_windows (sums of error_count, fault_count, is_anomalous_window); avg_temp_c, peak_temp_c (mean of temp_mean, max of temp_max; null without temperature readings); primary_metric_name, primary_metric_unit; primary_metric_avg, primary_metric_peak (mean of primary_metric_mean, max of primary_metric_max); estimated_energy_kwh (power-generation: primary mean x window hours, else 0); estimated_gas_volume_nm3 (gas-metering with flow_nm3_h: primary mean x window hours, else 0); dataset_version (highest label in the day); state_known_samples (readings with a known machine state); site_id; time_zone (the plant time zone that cuts the days). | `dt`, `domain`, `line_id`, `machine_id`, `machine_type`, `observed_windows`, `total_samples`, `monitored_hours`, `downtime_fault_hours`, `availability_oee_pct`, `total_errors`, `total_fault_events`, `anomalous_windows`, `avg_temp_c`, `peak_temp_c`, `primary_metric_name`, `primary_metric_unit`, `primary_metric_avg`, `primary_metric_peak`, `estimated_energy_kwh`, `estimated_gas_volume_nm3`, `dataset_version`, `state_known_samples`, `site_id`, `time_zone` |
| `vw_ba_plant_cost_kpi` | `vw_ba_controllo_gestione_daily` | One row per calendar month, domain and line, built from vw_ba_controllo_gestione_daily. Columns: period_month (first day of the month); domain, line_id (keys); active_assets (distinct machines); total_monitored_hours, total_downtime_hours (sums); avg_availability_pct (mean of the daily machine values that are not null); total_energy_kwh, total_gas_nm3, total_faults (sums). | `period_month`, `domain`, `line_id`, `active_assets`, `total_monitored_hours`, `total_downtime_hours`, `avg_availability_pct`, `total_energy_kwh`, `total_gas_nm3`, `total_faults` |

<!-- END GENERATED -->
