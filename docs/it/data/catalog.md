---
source: data/catalog.md
source_hash: f26ebd13cbae
---
# Catalogo

Il catalogo PLC descrive ogni tipo di macchina o contatore: canali, unità, soglie e colonne
predefinite del suo output. Un catalogo ordinato è ciò che trasforma i valori grezzi dei registri
in dati che un analista può leggere senza chiedere allo stabilimento che cosa significhi ogni
numero.

![Catalogo PLC nella console](../assets/screenshots/02-plc-catalog-it.png)

## Che cosa descrive il catalogo

Un profilo di catalogo, identificato dal suo type id (per esempio `siemens-s7-1500`), definisce:

| Parte | Campi | Usata per |
| --- | --- | --- |
| Identità | type id, etichetta, famiglia del costruttore, dominio (`manufacturing`, `gas-metering`, `power-generation`) | `machine_type` e `domain` di ogni riga di feature |
| Valori predefiniti di connessione | protocollo e porta | Valori proposti quando si aggiunge una connessione |
| Canale primario | nome, unità, valore nominale, soglia di guasto | Colonne `primary_metric_*` e indicatore di anomalia |
| Canale secondario | nome, unità, valore nominale, soglia di guasto | Colonne `secondary_metric_*` |
| Temperatura | valore nominale e soglia di guasto in gradi Celsius | Indicatore di anomalia (domini diversi da manufacturing; per manufacturing vale la soglia della configurazione job) |
| Canali aggiuntivi | fino a 8 nomi con unità | Documentazione di ulteriori canali; il simulatore li genera |
| Contratto di output | elenco predefinito dei campi di output | Anteprima e colonne predefinite delle tabelle della console |
| Formula di business | `oee_cycle_count`, `gas_nm3_integration`, `energy_kwh_integration`, `custom_throughput` | Totali di energia o gas nei KPI live |

Gli otto profili predefiniti, con canali e formule, sono elencati nel
[riferimento dei tipi di PLC](../reference/plc-types.md). I profili predefiniti si possono
modificare e riportare ai valori di fabbrica; i profili personalizzati si possono aggiungere ed
eliminare. Le modifiche sono salvate in PostgreSQL (e in un file locale quando il database non è
configurato). Per scrivere nel catalogo serve un account o una chiave con scope admin e il
permesso di configurazione del suo ruolo.

## Macchine, linee e tag

Il catalogo descrive i tipi; l'impianto vero e proprio è descritto in **Connessioni Impianto**.
Ogni connessione corrisponde a una macchina:

- `machine_id` e `line_id` si scrivono nella connessione. Non esiste un elenco separato delle
  linee: una linea esiste non appena una connessione ne usa l'identificativo. Usare
  identificativi stabili e uguali ai nomi usati altrove nello stabilimento (sistema di
  manutenzione, pianificazione della produzione), perché sono le chiavi per
  l'[unione con altre fonti](joining.md).
- `machine_type` rimanda a un profilo di catalogo.
- Le associazioni dei tag collegano ogni indirizzo del PLC a un nome di canale, con fattore di
  scala e unità (per esempio il nodo `ns=3;s=Temp_Motor` su `temp_c`, il registro Modbus
  `40001` su `cycle_ms` con scala 0,1).

Come i canali arrivano nei dati:

| Canale nell'evento | Colonna della riga di feature |
| --- | --- |
| `temp_c` | `temp_mean`, `temp_max` (facoltativo; null nelle finestre che non lo contengono) |
| Canale primario del profilo | `primary_metric_mean`, `primary_metric_p95`, `primary_metric_max` (obbligatorio in ogni evento) |
| Canale secondario del profilo | `secondary_metric_mean` |
| `vibration_mm_s`, `cycle_ms` | `vibration_*`, `cycle_ms_*` (anche quando non sono il canale primario) |
| Qualsiasi altro canale | Media per finestra in `custom_metrics_json` |

Ogni canale diverso da quelli elencati viene conservato come media in `custom_metrics_json`, che
sia dichiarato o no come canale aggiuntivo del profilo. Dichiararlo resta utile: documenta
l'unità, e console e simulatore lo usano.

!!! warning "Registrare il tipo prima di collegare"
    Un evento il cui `machine_type` non è nel catalogo viene abbinato per nome (un tipo che
    contiene `s7` usa il profilo Siemens, uno che contiene `flow` quello del misuratore di gas, e
    così via), altrimenti ricade sul profilo generico `plc-controller`. Il dato viene accettato,
    ma con canali e soglie del profilo sbagliato. Creare prima il profilo.

## Contratto di output e anteprima

Il contratto di output è l'elenco dei campi che chi usa un tipo di macchina dovrebbe vedere (per
esempio `machine_id`, `window_start`, `temp_mean`, `primary_metric_p95`). I campi disponibili
sono elencati nel [riferimento dei tipi di PLC](../reference/plc-types.md). Il contratto
seleziona le colonne dell'anteprima e delle tabelle della console; la tabella
`ml_machine_features` contiene sempre tutte le colonne.

**Anteprima Contratto** nella console, o l'endpoint di anteprima dell'API, mostra per un profilo
e uno stato macchina scelto:

1. un envelope di telemetria di esempio, come lo invierebbe l'edge gateway;
2. la finestra di feature proiettata sui campi del contratto;
3. la riga di KPI giornaliera.

```bash
curl -sS -X POST "$PLCLAKE_URL/api/v1/catalog/machines/siemens-s7-1500/preview-output" \
  -H "X-API-Key: $PLCLAKE_READ_KEY" \
  -H "Content-Type: application/json" \
  -d '{"machineId": "M-01", "lineId": "line-01", "state": "DEGRADED"}'
```

I valori sono generati dai valori nominali e dalle soglie del profilo; non viene salvato nulla.
Usare l'anteprima per concordare nomi e unità dei canali con chi costruisce i report, prima di
collegare le macchine.

## Perché conta un catalogo ordinato

- **Colonne leggibili.** `primary_metric_name` e `primary_metric_unit` accompagnano ogni riga,
  quindi un report può mostrare "tempo ciclo (ms)" o "portata (Nm3/h)" senza tabelle di
  decodifica.
- **Macchine confrontabili.** Le macchine dello stesso tipo hanno gli stessi canali: una query o
  una dashboard scritta per una funziona per tutte.
- **Indicatori di anomalia affidabili.** `is_anomalous_window` usa le soglie del profilo. Soglie
  sbagliate producono segnalazioni di cui nessuno si fida.
- **Storico coerente.** Cambiare il canale primario di un tipo cambia il significato di
  `primary_metric_*` solo per le nuove righe; quelle precedenti mantengono il canale di prima.
  Decidere i nomi dei canali prima della produzione e creare un nuovo tipo invece di riusarne uno.

!!! note "Stato"
    La formula di business si applica ai KPI live della console e di `/api/v1/ba/kpi` quando
    sono calcolati dai dati in memoria (nessun database, oppure `source=live`). Le viste PostgreSQL calcolano l'energia per il dominio
    `power-generation` e il volume di gas per le macchine `gas-metering` il cui canale primario è
    `flow_nm3_h`, qualunque sia la formula del profilo.
