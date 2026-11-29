# Dataset schema

<!-- content: owner TBD -->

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
| `state` | string | yes | `enum: IDLE, RUNNING, DEGRADED, FAULT, MAINTENANCE` | State of the machine at the time of the reading. |
| `level` | string | no | `enum: INFO, WARN, ERROR` | Severity of the event. |
| `error_code` | string \| null | no | `maxLength: 64` | Error code reported by the machine, if any. |
| `metrics` | object | yes | `temp_c: number, minimum: -50, maximum: 250`<br>`additionalProperties: number` | Numeric readings by channel name; temp_c (degrees Celsius) is required. At most 64 metrics, keys up to 64 characters. |

<!-- END GENERATED -->

<!-- BEGIN GENERATED: feature-table -->

| Column | Type | Primary key | Nullable | Default | Description |
| --- | --- | --- | --- | --- | --- |
| `machine_id` | TEXT | yes | no |  |  |
| `window_start` | TIMESTAMPTZ | yes | no |  |  |
| `window_minutes` | INTEGER | yes | no |  |  |
| `dt` | DATE | yes | no |  |  |
| `line_id` | TEXT |  | no |  |  |
| `machine_type` | TEXT |  | no |  |  |
| `domain` | TEXT |  | no | `'manufacturing'` |  |
| `sample_count` | INTEGER |  | no |  |  |
| `valid_sample_ratio` | DOUBLE PRECISION |  | no |  |  |
| `primary_metric_name` | TEXT |  | no | `'cycle_ms'` |  |
| `primary_metric_unit` | TEXT |  | no | `'ms'` |  |
| `primary_metric_mean` | DOUBLE PRECISION |  | no | `0` |  |
| `primary_metric_p95` | DOUBLE PRECISION |  | no | `0` |  |
| `primary_metric_max` | DOUBLE PRECISION |  | no | `0` |  |
| `secondary_metric_name` | TEXT |  | no | `'vibration_mm_s'` |  |
| `secondary_metric_unit` | TEXT |  | no | `'mm/s'` |  |
| `secondary_metric_mean` | DOUBLE PRECISION |  | no | `0` |  |
| `temp_mean` | DOUBLE PRECISION |  | no |  |  |
| `temp_max` | DOUBLE PRECISION |  | no |  |  |
| `vibration_mean` | DOUBLE PRECISION |  | no |  |  |
| `vibration_p95` | DOUBLE PRECISION |  | no |  |  |
| `vibration_max` | DOUBLE PRECISION |  | no |  |  |
| `cycle_ms_mean` | DOUBLE PRECISION |  | no |  |  |
| `cycle_ms_std` | DOUBLE PRECISION |  | no |  |  |
| `error_count` | INTEGER |  | no |  |  |
| `fault_count` | INTEGER |  | no |  |  |
| `degraded_count` | INTEGER |  | no |  |  |
| `state_transitions_count` | INTEGER |  | no |  |  |
| `time_in_fault_sec` | DOUBLE PRECISION |  | no |  |  |
| `missing_heartbeat_count` | INTEGER |  | no |  |  |
| `is_anomalous_window` | INTEGER |  | no |  |  |
| `will_fail_next_window` | INTEGER |  | yes |  |  |
| `custom_metrics_json` | JSONB |  | no | `'{}'::jsonb` |  |
| `dataset_version` | TEXT |  | no | `'v1.0.0'` |  |
| `site_id` | TEXT |  | no | `'plant-01'` |  |
| `updated_at` | TIMESTAMPTZ |  | no | `NOW()` |  |

<!-- END GENERATED -->

<!-- BEGIN GENERATED: bi-views -->

| View | Built from | Columns |
| --- | --- | --- |
| `vw_ba_controllo_gestione_daily` | `ml_machine_features` | `dt`, `domain`, `line_id`, `machine_id`, `machine_type`, `observed_windows`, `total_samples`, `monitored_hours`, `downtime_fault_hours`, `availability_oee_pct`, `total_errors`, `total_fault_events`, `anomalous_windows`, `avg_temp_c`, `peak_temp_c`, `primary_metric_name`, `primary_metric_unit`, `primary_metric_avg`, `primary_metric_peak`, `estimated_energy_kwh`, `estimated_gas_volume_nm3`, `dataset_version` |
| `vw_ba_plant_cost_kpi` | `vw_ba_controllo_gestione_daily` | `period_month`, `domain`, `line_id`, `active_assets`, `total_monitored_hours`, `total_downtime_hours`, `avg_availability_pct`, `total_energy_kwh`, `total_gas_nm3`, `total_faults` |

<!-- END GENERATED -->
