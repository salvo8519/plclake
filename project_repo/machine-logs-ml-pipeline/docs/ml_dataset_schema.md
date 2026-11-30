# Schema Dati: Raw Events, Contract, Quarantena e Feature ML

## 1. Telemetry Contract (`telemetry_contract.json`)
Emesso dal producer all'avvio per allineare il calcolo di `valid_sample_ratio` e `missing_heartbeat_count`:
- `machine_count`: numero di asset attivi.
- `rate_hz`: frequenza aggregata di emissione.
- `expected_sample_sec`: intervallo atteso per singola macchina (`(1 / rate_hz) * machine_count`).

## 2. Schema Evento Raw (`telemetry.jsonl` & `segments/telemetry.*.jsonl`)
| Campo | Tipo | Vincoli / Valori | Note |
| :--- | :--- | :--- | :--- |
| `event_id` | `string` | Non vuoto, univoco | Chiave di deduplicazione |
| `timestamp` | `string (ISO-8601 UTC)` | Parseabile in UTC | Puo arrivare out-of-order |
| `machine_id` | `string` | Non vuoto (es. `M-01`) | Solo nel body JSON, mai label Loki |
| `line_id` | `string` | Es. `line-01`, `line-02` | Label Loki a bassa cardinalita |
| `machine_type` | `string` | Es. `plc-controller`, `cnc-mill` | Label Loki a bassa cardinalita |
| `state` | `string \| null` | `IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE` | Facoltativo: assente o `null` = stato sconosciuto |
| `error_code` | `string \| null` | Es. `ERR-104` o `null` | Valorizzato in `FAULT` |
| `metrics.<canale primario>` | `float` | Obbligatorio, `>= 0` | Canale primario del tipo macchina (es. `cycle_ms` per `plc-controller`, `flow_nm3_h` per `gas-flow-meter`) |
| `temp_c` | `float \| assente` | `[-50.0, 250.0]` se presente | Temperatura operativa (C), facoltativa |
| `vibration_mm_s` | `float \| assente` | `>= 0` | Vibrazione RMS (mm/s), facoltativa (primaria per `cnc-mill`) |
| `cycle_ms` | `integer \| assente` | `> 0` | Durata ciclo macchina (ms), facoltativa salvo dove e primaria |
| `payload_valid` | `boolean` | `true` | Flag di conformita sorgente |
| `level` | `string` | `INFO`, `WARN`, `ERROR` | Derivato dallo stato; label Loki |

I canali si leggono da `metrics` oppure, per eventi piatti, dalla radice dell'evento. Le regole
sono quelle del server PLCLake: e obbligatorio solo il canale primario del tipo macchina; un
canale facoltativo assente o non valido (non numerico, vibrazione negativa, ciclo non positivo)
resta vuoto e non viene mai sostituito da un valore di default.

### Motivi di quarantena

| Motivo | Causa |
| :--- | :--- |
| `json_decode_error` | Riga non leggibile come JSON (solo builder: riga troncata o corrotta) |
| `invalid_json_object` | Il JSON non e un oggetto |
| `missing_or_invalid_envelope` | `machine_id` o `timestamp` mancante o non valido, oppure `state` presente ma non tra i cinque valori |
| `invalid_or_out_of_range_temp` | `temp_c` presente ma non numerico o fuori da -50..250 |
| `missing_primary_metric` | Manca il canale primario del tipo macchina |
| `invalid_primary_metric` | Canale primario non numerico o negativo |

## 3. Schema Dataset ML-Ready (`ml_machine_features` / Parquet)
Partizionamento su filesystem e bucket freddo (`s3://machine-ml-cold/lakehouse/<dataset_version>/`):
`domain=<domain>/dt=YYYY-MM-DD/` (default, file compattati) oppure
`dt=YYYY-MM-DD/machine_id=<machine_id>/part-00000.parquet` (merge incrementale su `(window_start, window_minutes)`).

Chiave primaria su PostgreSQL: `(dt, machine_id, window_start, window_minutes)`.

| Colonna | Tipo | Descrizione |
| :--- | :--- | :--- |
| `machine_id` | `string` | Identificativo macchina |
| `window_start` | `timestamp[tz=UTC]` | Inizio finestra temporale troncata a `window_minutes` |
| `window_minutes` | `int32` | Ampiezza finestra di aggregazione |
| `dt` | `string (YYYY-MM-DD)` | Data partizione |
| `line_id` / `machine_type` | `string` | Dimensioni operative prevalenti |
| `sample_count` | `int32` | Eventi validi deduplicati nella finestra |
| `valid_sample_ratio` | `float64` | Rapporto campioni ricevuti / attesi da `telemetry_contract.json` |
| `primary_metric_*` | `float64` | Media, p95 e massimo del canale primario (presente in ogni lettura) |
| `secondary_metric_mean` | `float64 \| null` | Media del canale secondario sulle letture che lo contengono |
| `temp_mean` / `temp_max` | `float64 \| null` | Temperatura media e massima (C); `NULL` se nessuna lettura ha `temp_c` |
| `vibration_mean` / `p95` / `max` | `float64 \| null` | Statistiche vibrazione (mm/s); `NULL` se nessuna lettura la contiene |
| `cycle_ms_mean` / `std` | `float64 \| null` | Durata media e deviazione standard ciclo (ms); `NULL` se nessuna lettura la contiene |
| `temp_sample_count` / `secondary_sample_count` / `vibration_sample_count` / `cycle_sample_count` | `int64` | Letture della finestra che contengono il canale |
| `state_known_count` | `int64` | Letture della finestra con uno stato noto |
| `availability_pct` | `float64 \| null` | `100 x (1 - time_in_fault_sec / secondi monitorati con stato noto)`; `NULL` se nessuna lettura ha uno stato |
| `expected_sample_interval_sec` | `float64` | Intervallo di campionamento atteso usato per i campioni attesi |
| `error_count` / `fault_count` / `degraded_count` | `int32` | Conteggi anomalie nella finestra corrente |
| `state_transitions_count` | `int32` | Transizioni cronologiche di stato |
| `time_in_fault_sec` | `float64` | Durata stimata in stato `FAULT` (s) |
| `missing_heartbeat_count` | `int32` | Campioni mancanti rispetto al contract |
| `is_anomalous_window` | `int32` | Anomaly detection sulla finestra corrente (`0/1`) |
| `will_fail_next_window` | `int32 \| null` | **Target anti-leakage**: indica se la finestra futura `t + horizon` sara anomala (`0/1`, `NULL` sull'ultima finestra aperta) |
| `dataset_version` | `string` | Versione schema/pipeline |

In PostgreSQL le righe del builder hanno anche `is_simulated`: `false` per i dati di impianto,
`true` quando il builder parte con `--mark-simulated` (lo fa il kit di sviluppo, alimentato dal
simulatore). Una riga simulata non sostituisce mai una riga reale, mentre una riga reale
sostituisce una simulata.
