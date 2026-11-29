# PLC types

The built-in profiles of the PLC catalog and the values allowed in catalog profiles and
connections. How to edit profiles and add your own is described in [Catalog](../data/catalog.md).

## Built-in profiles

The eight profiles shipped with PLCLake. Administrators can edit them and reset them to these
values; custom profiles are added next to them.

- **Type** is the id stored as `machine_type` in every reading and feature row.
- **Vendor family** is a description of the devices the profile was modelled on, not a driver.
  PLCLake reads devices only through the protocols listed below: a Siemens or Rockwell PLC, for
  example, is read through its OPC UA server, which must be enabled on the PLC. See the
  [supported protocols](../guides/edge-gateway.md#supported-protocols) of the edge gateway.
- **Default protocol** and **Default port** pre-fill a new connection; each connection can
  change them.
- **Primary channel** and **Secondary channel** give the metric key and unit that fill the
  `primary_metric_*` and `secondary_metric_*` columns of the
  [feature table](dataset-schema.md#feature-table). **Extra channels**, like any other metric
  besides `temp_c` and the two channels above, are averaged into `custom_metrics_json`.
- **Business formula** selects the total computed in the live KPIs: `energy_kwh_integration`
  adds up kWh and `gas_nm3_integration` Nm3 (mean of the primary channel times the window hours);
  `oee_cycle_count` and `custom_throughput` add no total. The SQL views compute energy and gas
  from the domain and the primary channel instead.

<!-- BEGIN GENERATED: plc-types -->

| Type | Label | Vendor family | Domain | Default protocol | Default port | Primary channel | Secondary channel | Extra channels | Business formula |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `plc-controller` | PLC Line Controller (Generic) | IEC 61131-3 Generic PLC | `manufacturing` | `opcua` | 4840 | `cycle_ms` (ms) | `vibration_mm_s` (mm/s) | `parts_per_min` | `oee_cycle_count` |
| `siemens-s7-1500` | Siemens SIMATIC S7-1500 | Siemens TIA / PROFINET OPC-UA | `manufacturing` | `opcua` | 4840 | `cycle_ms` (ms) | `vibration_mm_s` (mm/s) | `cpu_scan_ms`, `servo_torque_pct` | `oee_cycle_count` |
| `rockwell-controllogix` | Rockwell ControlLogix 5580 | Allen-Bradley EtherNet/IP + OPC-UA | `manufacturing` | `opcua` | 4840 | `cycle_ms` (ms) | `vibration_mm_s` (mm/s) | `motor_current_a` | `oee_cycle_count` |
| `cnc-mill` | CNC Precision Mill | Fanuc / Haas High-Speed Spindle | `manufacturing` | `opcua` | 4840 | `vibration_mm_s` (mm/s) | `cycle_ms` (ms) | `spindle_rpm` | `oee_cycle_count` |
| `gas-flow-meter` | Methane Flow Meter | Endress+Hauser / Emerson Modbus | `gas-metering` | `modbus-tcp` | 502 | `flow_nm3_h` (Nm3/h) | `pressure_bar` (bar) | `calorific_mj_m3` | `gas_nm3_integration` |
| `methane-compressor` | Biomethane Compressor | Atlas Copco / Siemens Compressor Skid | `gas-metering` | `modbus-tcp` | 502 | `pressure_bar` (bar) | `flow_nm3_h` (Nm3/h) | `suction_bar` | `gas_nm3_integration` |
| `power-meter` | Substation Power Meter | Schneider PowerLogic / ABB M2M | `power-generation` | `mqtt-sparkplug` | 8883 | `power_kw` (kW) | `frequency_hz` (Hz) | `power_factor` | `energy_kwh_integration` |
| `turbine-generator` | Gas Turbine Generator | GE / Siemens Energy Cogeneration | `power-generation` | `opcua` | 4840 | `power_kw` (kW) | `voltage_v` (V) | `exhaust_temp_c` | `energy_kwh_integration` |

<!-- END GENERATED -->

## Allowed values

The values accepted by the catalog and connection APIs and by the console forms.

<!-- BEGIN GENERATED: plc-enums -->

| Field | Allowed values |
| --- | --- |
| Protocol | `opcua`, `modbus-tcp`, `mqtt-sparkplug`, `http-rest-meter` |
| Network topology | `on-premise-lan`, `site-to-site-vpn`, `edge-gateway-push` |
| Authentication mode | `anonymous`, `username-password`, `x509-cert`, `bearer-token` |
| Domain | `manufacturing`, `gas-metering`, `power-generation` |
| Business formula | `oee_cycle_count`, `gas_nm3_integration`, `energy_kwh_integration`, `custom_throughput` |
| Output field | `machine_id`, `line_id`, `machine_type`, `domain`, `window_start`, `sample_count`, `valid_sample_ratio`, `temp_mean`, `temp_max`, `primary_metric_mean`, `primary_metric_p95`, `primary_metric_max`, `secondary_metric_mean`, `vibration_p95`, `cycle_ms_mean`, `fault_count`, `time_in_fault_sec`, `is_anomalous_window`, `will_fail_next_window`, `custom_metrics_avg` |

<!-- END GENERATED -->
