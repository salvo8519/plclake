---
source: reference/plc-types.md
source_hash: 3b488357d611
---
# Tipi di PLC

<!-- content: owner TBD -->

<!-- BEGIN GENERATED: plc-types -->

| Tipo | Nome | Famiglia del produttore | Dominio | Protocollo predefinito | Porta predefinita | Canale principale | Canale secondario | Canali aggiuntivi | Formula di business |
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

<!-- BEGIN GENERATED: plc-enums -->

| Campo | Valori ammessi |
| --- | --- |
| Protocollo | `opcua`, `modbus-tcp`, `mqtt-sparkplug`, `http-rest-meter` |
| Topologia di rete | `on-premise-lan`, `site-to-site-vpn`, `edge-gateway-push` |
| Modalità di autenticazione | `anonymous`, `username-password`, `x509-cert`, `bearer-token` |
| Dominio | `manufacturing`, `gas-metering`, `power-generation` |
| Formula di business | `oee_cycle_count`, `gas_nm3_integration`, `energy_kwh_integration`, `custom_throughput` |
| Campo di output | `machine_id`, `line_id`, `machine_type`, `domain`, `window_start`, `sample_count`, `valid_sample_ratio`, `temp_mean`, `temp_max`, `primary_metric_mean`, `primary_metric_p95`, `primary_metric_max`, `secondary_metric_mean`, `vibration_p95`, `cycle_ms_mean`, `fault_count`, `time_in_fault_sec`, `is_anomalous_window`, `will_fail_next_window`, `custom_metrics_avg` |

<!-- END GENERATED -->
