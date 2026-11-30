# Catalog

The PLC catalog describes each type of machine or meter: its channels, units, thresholds and the
default columns of its output. A clean catalog is what turns raw register values into data an
analyst can read without asking the plant what each number means.

![PLC catalog in the console](../assets/screenshots/02-plc-catalog-en.png)

## What the catalog describes

A catalog profile, identified by its type id (for example `siemens-s7-1500`), defines:

| Part | Fields | Used for |
| --- | --- | --- |
| Identity | type id, label, vendor family, domain (`manufacturing`, `gas-metering`, `power-generation`) | `machine_type` and `domain` of every feature row |
| Connection defaults | protocol and port | Pre-filled values when you add a connection |
| Primary channel | name, unit, nominal value, fault threshold | `primary_metric_*` columns and the anomaly flag |
| Secondary channel | name, unit, nominal value, fault threshold | `secondary_metric_*` columns |
| Temperature | nominal and fault threshold in degrees Celsius | Anomaly flag (non-manufacturing domains; manufacturing uses the threshold of the job configuration) |
| Extra channels | up to 8 names with unit | Documentation of further channels; the simulator generates them |
| Output contract | default list of output fields | Preview and default columns of the console tables |
| Business formula | `oee_cycle_count`, `gas_nm3_integration`, `energy_kwh_integration`, `custom_throughput` | Energy or gas totals in the live KPIs |

The eight built-in profiles, with their channels and formulas, are listed in the
[PLC types reference](../reference/plc-types.md). Built-in profiles can be edited and reset to
the factory values; custom profiles can be added and deleted. Changes are stored in PostgreSQL
(and in a local file when the database is not configured). Writing the catalog needs an account
or key with the admin scope and the configuration permission of its role.

## Machines, lines and tags

The catalog describes types; the plant itself is described in **Plant Connections**. Each
connection is one machine:

- `machine_id` and `line_id` are typed in the connection. There is no separate list of lines:
  a line exists as soon as a connection uses its id. Use stable ids that match the names used
  elsewhere in the plant (maintenance system, production planning), because they are the keys
  for [joining](joining.md).
- `machine_type` points to a catalog profile.
- The tag bindings map each PLC address to a channel name, with a scale factor and a unit (for
  example node `ns=3;s=Temp_Motor` to `temp_c`, Modbus register `40001` to `cycle_ms` with
  scale 0.1).

How channels end up in the data:

| Channel in the event | Feature row column |
| --- | --- |
| `temp_c` | `temp_mean`, `temp_max` (optional; null in windows without it) |
| Primary channel of the profile | `primary_metric_mean`, `primary_metric_p95`, `primary_metric_max` (required in every event) |
| Secondary channel of the profile | `secondary_metric_mean` |
| `vibration_mm_s`, `cycle_ms` | `vibration_*`, `cycle_ms_*` (also when they are not the primary channel) |
| Any other channel | Mean per window in `custom_metrics_json` |

Every channel that is not one of the above is kept as a mean in `custom_metrics_json`, whether
or not it is declared as an extra channel of the profile. Declaring it still matters: it
documents the unit, and the console and the simulator use it.

!!! warning "Register the type before connecting"
    An event whose `machine_type` is not in the catalog is matched by name (a type containing
    `s7` uses the Siemens profile, one containing `flow` the gas meter profile, and so on), and
    otherwise falls back to the generic `plc-controller` profile. The data is accepted but gets
    the channels and thresholds of the wrong profile. Create the profile first.

## Output contract and preview

The output contract is the list of fields that a consumer of a machine type should see (for
example `machine_id`, `window_start`, `temp_mean`, `primary_metric_p95`). The available fields
are listed in the [PLC types reference](../reference/plc-types.md). The contract selects
columns for the preview and for the console tables; the table `ml_machine_features` always
stores every column.

**Preview Contract** in the console, or the preview endpoint of the API, shows for a profile
and a chosen machine state:

1. a sample telemetry envelope, as the edge gateway would send it;
2. the feature window projected on the contract fields;
3. the daily KPI row.

```bash
curl -sS -X POST "$PLCLAKE_URL/api/v1/catalog/machines/siemens-s7-1500/preview-output" \
  -H "X-API-Key: $PLCLAKE_READ_KEY" \
  -H "Content-Type: application/json" \
  -d '{"machineId": "M-01", "lineId": "line-01", "state": "DEGRADED"}'
```

The values are generated from the nominal values and thresholds of the profile; nothing is
stored. Use the preview to agree the channel names and units with whoever builds reports before
connecting the machines.

## Why a clean catalog matters

- **Readable columns.** `primary_metric_name` and `primary_metric_unit` travel with every row,
  so a report can show "cycle time (ms)" or "flow (Nm3/h)" without a lookup table.
- **Comparable machines.** Machines of the same type have the same channels, so a query or a
  dashboard written for one works for all of them.
- **Meaningful anomaly flags.** `is_anomalous_window` uses the thresholds of the profile. Wrong
  thresholds mean flags that nobody trusts.
- **Stable history.** Changing the primary channel of a type changes the meaning of
  `primary_metric_*` for new rows only; older rows keep the previous channel. Decide channel
  names before production and create a new type rather than repurposing one.

!!! note "Status"
    The business formula is applied in the live KPIs of the console and of
    `/api/v1/ba/kpi` when they are computed from the data in memory (no database, or `source=live`). The PostgreSQL views compute
    energy for the `power-generation` domain and gas volume for `gas-metering` machines whose
    primary channel is `flow_nm3_h`, whatever the formula of the profile.
