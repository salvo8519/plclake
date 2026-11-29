---
source: reference/dataset-schema.md
source_hash: 66e55ed9644a
---
# Schema dei dataset

La forma dei dati in ogni fase: l'envelope di telemetria che trasporta una lettura, la tabella
`ml_machine_features` delle finestre di feature in PostgreSQL e le viste SQL costruite su di essa
per la BI. Per analisti, tecnici BI e integratori che interrogano o esportano i dati.

## Envelope di telemetria

Una lettura di una macchina, come inviata a `POST /api/v1/ingest/batch` dall'edge gateway o da
un altro mittente. La tabella segue lo schema rigoroso; che cosa accetta in più il livello
permissivo e che cosa succede alle letture non valide è descritto in
[L'envelope di telemetria](../concepts/telemetry-envelope.md).

<!-- BEGIN GENERATED: telemetry-envelope -->

| Campo | Tipo | Obbligatorio | Vincoli | Descrizione |
| --- | --- | --- | --- | --- |
| `event_id` | string | no | `minLength: 1`<br>`maxLength: 128` | Identificativo dell'evento, assegnato da chi invia. |
| `timestamp` | string (date-time) | sì |  | Momento della lettura, ISO 8601 con offset UTC. |
| `machine_id` | string | sì | `minLength: 1`<br>`maxLength: 64` | Identificativo della macchina. |
| `line_id` | string | sì | `minLength: 1`<br>`maxLength: 64` | Identificativo della linea di produzione. |
| `machine_type` | string | sì | `minLength: 2`<br>`maxLength: 48`<br>`pattern: ^[a-zA-Z0-9._-]+$` | Tipo della macchina: un id di tipo del catalogo PLC. |
| `site_id` | string | no | `minLength: 1`<br>`maxLength: 64` | Identificativo del sito dell'impianto. |
| `domain` | string | no | `enum: manufacturing, gas-metering, power-generation` | Dominio industriale della macchina. |
| `state` | string | sì | `enum: IDLE, RUNNING, DEGRADED, FAULT, MAINTENANCE` | Stato della macchina al momento della lettura. |
| `level` | string | no | `enum: INFO, WARN, ERROR` | Gravità dell'evento. |
| `error_code` | string \| null | no | `maxLength: 64` | Codice di errore riportato dalla macchina, se presente. |
| `metrics` | object | sì | `temp_c: number, minimum: -50, maximum: 250`<br>`additionalProperties: number` | Letture numeriche per nome del canale; temp_c (gradi Celsius) è obbligatoria. Al massimo 64 metriche, chiavi fino a 64 caratteri. |

<!-- END GENERATED -->

## Tabella delle feature

`ml_machine_features` contiene una riga per macchina e finestra, con chiave `dt`, `machine_id`,
`window_start` e `window_minutes`. Il server la scrive dalla run live quando `DATABASE_URL` è
impostata, e anche il dataset builder del kit dell'edge gateway può scriverci (`PG_DSN`). Le
righe sono scritte con un upsert su questa chiave, quindi una finestra può essere riscritta, ad
esempio quando `will_fail_next_window` diventa noto; `updated_at` registra l'ultima scrittura.
`p95` nel nome di una colonna è il 95° percentile nella finestra. L'esportazione della tabella
come dataset è descritta in [Dataset](../data/datasets.md).

<!-- BEGIN GENERATED: feature-table -->

| Colonna | Tipo | Chiave primaria | Può essere nullo | Predefinito | Descrizione |
| --- | --- | --- | --- | --- | --- |
| `machine_id` | TEXT | sì | no |  | Identificativo della macchina, come inviato nell'envelope di telemetria (l'id macchina della connessione in Connessioni Impianto). |
| `window_start` | TIMESTAMPTZ | sì | no |  | Inizio della finestra di aggregazione, in UTC, allineato a window_minutes. |
| `window_minutes` | INTEGER | sì | no |  | Durata della finestra in minuti (1, 5 o 15, dalla configurazione del job). |
| `dt` | DATE | sì | no |  | Data di calendario UTC di window_start. |
| `line_id` | TEXT |  | no |  | Linea di produzione della macchina (line-01 quando l'evento non la indica). |
| `machine_type` | TEXT |  | no |  | Id del tipo della macchina nel catalogo PLC. |
| `domain` | TEXT |  | no | `'manufacturing'` | Dominio industriale, preso dal profilo di catalogo di machine_type. |
| `sample_count` | INTEGER |  | no |  | Letture accettate nella finestra, dopo validazione e deduplicazione. |
| `valid_sample_ratio` | DOUBLE PRECISION |  | no |  | sample_count diviso per i campioni attesi nella finestra, al massimo 1. Il numero atteso deriva dall'intervallo di campionamento della run live, non dall'intervallo di polling della connessione. |
| `primary_metric_name` | TEXT |  | no | `'cycle_ms'` | Canale principale del profilo di catalogo (ad esempio cycle_ms, flow_nm3_h, power_kw). |
| `primary_metric_unit` | TEXT |  | no | `'ms'` | Unità di misura del canale principale. |
| `primary_metric_mean` | DOUBLE PRECISION |  | no | `0` | Media del canale principale nella finestra. |
| `primary_metric_p95` | DOUBLE PRECISION |  | no | `0` |  |
| `primary_metric_max` | DOUBLE PRECISION |  | no | `0` | Massimo del canale principale nella finestra. |
| `secondary_metric_name` | TEXT |  | no | `'vibration_mm_s'` | Canale secondario del profilo di catalogo. |
| `secondary_metric_unit` | TEXT |  | no | `'mm/s'` | Unità di misura del canale secondario. |
| `secondary_metric_mean` | DOUBLE PRECISION |  | no | `0` | Media del canale secondario nella finestra (il valore nominale del catalogo quando non è inviato). |
| `temp_mean` | DOUBLE PRECISION |  | no |  | Temperatura media nella finestra, in gradi Celsius (metrica temp_c). |
| `temp_max` | DOUBLE PRECISION |  | no |  | Temperatura massima nella finestra, in gradi Celsius. |
| `vibration_mean` | DOUBLE PRECISION |  | no |  | Media della metrica vibration_mm_s nella finestra, in mm/s (0 quando non è inviata). |
| `vibration_p95` | DOUBLE PRECISION |  | no |  |  |
| `vibration_max` | DOUBLE PRECISION |  | no |  | Massimo di vibration_mm_s nella finestra, in mm/s. |
| `cycle_ms_mean` | DOUBLE PRECISION |  | no |  | Media della metrica cycle_ms nella finestra, in millisecondi (per le letture che non la contengono si usa 1000). |
| `cycle_ms_std` | DOUBLE PRECISION |  | no |  | Deviazione standard di cycle_ms nella finestra, in millisecondi. |
| `error_count` | INTEGER |  | no |  | Letture con un codice di errore, esclusi i codici di errore ignorati della configurazione del job. |
| `fault_count` | INTEGER |  | no |  | Letture nello stato FAULT, escluse quelle con un codice di errore ignorato. |
| `degraded_count` | INTEGER |  | no |  | Letture nello stato DEGRADED. |
| `state_transitions_count` | INTEGER |  | no |  | Cambi di stato tra letture consecutive, in ordine di tempo. |
| `time_in_fault_sec` | DOUBLE PRECISION |  | no |  | Secondi stimati nello stato FAULT: ogni lettura FAULT conta fino alla lettura successiva, al massimo per tre intervalli di campionamento attesi. |
| `missing_heartbeat_count` | INTEGER |  | no |  | Campioni attesi meno campioni ricevuti nella finestra, non inferiore a 0. |
| `is_anomalous_window` | INTEGER |  | no |  | 1 quando la finestra contiene un guasto, due o più letture degradate, oppure il p95 di temperatura, del canale principale o (manufacturing) della vibrazione oltre la propria soglia; altrimenti 0. |
| `will_fail_next_window` | INTEGER |  | sì |  | Valore di is_anomalous_window per la stessa macchina un numero prefissato di finestre dopo (horizonWindows); null finché quella finestra non esiste. |
| `custom_metrics_json` | JSONB |  | no | `'{}'::jsonb` | Media di ogni canale aggiuntivo nella finestra, come oggetto JSON con il nome del canale come chiave. |
| `dataset_version` | TEXT |  | no | `'v1.0.0'` | Etichetta di versione del dataset, dalla configurazione del job. |
| `site_id` | TEXT |  | no | `'plant-01'` | Sito dell'impianto, da PLANT_SITE_ID sul server (plant-01 per impostazione predefinita). |
| `updated_at` | TIMESTAMPTZ |  | no | `NOW()` | Momento dell'ultima scrittura della riga. |

<!-- END GENERATED -->

## Viste BI

Due viste per dashboard e report, lette da Grafana e Power BI (vedi
[Grafana e Power BI](../data/bi-grafana-power-bi.md)); la vista giornaliera è servita anche da
`GET /api/v1/ba/kpi`. Sono ricalcolate a ogni interrogazione da `ml_machine_features`, quindi
riflettono sempre le righe della tabella. `availability_oee_pct` è solo il fattore di
disponibilità dell'OEE: prestazioni e qualità non vengono calcolate.

<!-- BEGIN GENERATED: bi-views -->

| Vista | Basata su | Descrizione | Colonne |
| --- | --- | --- | --- |
| `vw_ba_controllo_gestione_daily` | `ml_machine_features` | Una riga per macchina e giorno UTC (dt), costruita da ml_machine_features. Colonne: dt (data UTC, testo); domain, line_id, machine_id, machine_type (chiavi); observed_windows (finestre di feature nel giorno); total_samples (somma di sample_count); monitored_hours (somma di window_minutes / 60); downtime_fault_hours (somma di time_in_fault_sec / 3600); availability_oee_pct (100 x (1 - tempo in guasto / tempo monitorato), solo il fattore di disponibilità); total_errors, total_fault_events, anomalous_windows (somme di error_count, fault_count, is_anomalous_window); avg_temp_c, peak_temp_c (media di temp_mean, massimo di temp_max); primary_metric_name, primary_metric_unit; primary_metric_avg, primary_metric_peak (media di primary_metric_mean, massimo di primary_metric_max); estimated_energy_kwh (power-generation: media del canale principale x ore della finestra, altrimenti 0); estimated_gas_volume_nm3 (gas-metering con flow_nm3_h: media del canale principale x ore della finestra, altrimenti 0); dataset_version (etichetta più alta del giorno). | `dt`, `domain`, `line_id`, `machine_id`, `machine_type`, `observed_windows`, `total_samples`, `monitored_hours`, `downtime_fault_hours`, `availability_oee_pct`, `total_errors`, `total_fault_events`, `anomalous_windows`, `avg_temp_c`, `peak_temp_c`, `primary_metric_name`, `primary_metric_unit`, `primary_metric_avg`, `primary_metric_peak`, `estimated_energy_kwh`, `estimated_gas_volume_nm3`, `dataset_version` |
| `vw_ba_plant_cost_kpi` | `vw_ba_controllo_gestione_daily` | Una riga per mese di calendario, dominio e linea, costruita da vw_ba_controllo_gestione_daily. Colonne: period_month (primo giorno del mese); domain, line_id (chiavi); active_assets (macchine distinte); total_monitored_hours, total_downtime_hours (somme); avg_availability_pct (media dei valori giornalieri delle macchine); total_energy_kwh, total_gas_nm3, total_faults (somme). | `period_month`, `domain`, `line_id`, `active_assets`, `total_monitored_hours`, `total_downtime_hours`, `avg_availability_pct`, `total_energy_kwh`, `total_gas_nm3`, `total_faults` |

<!-- END GENERATED -->
