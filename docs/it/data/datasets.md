---
source: data/datasets.md
source_hash: 50a1d674aaaf
---
# Dataset

Finestre di feature esportate come file, per analisi e machine learning: un'esportazione CSV o
Parquet della tabella PostgreSQL, oppure le partizioni Parquet scritte dal kit opzionale del
dataset builder. Per data scientist e analisti che lavorano con Python, DuckDB o strumenti
simili.

## Che cos'è una riga del dataset

Una riga per macchina e finestra, con le colonne di `ml_machine_features` descritte nello
[schema del dataset](../reference/dataset-schema.md): statistiche dei canali nella finestra,
conteggi di guasti e stati, `is_anomalous_window` (la finestra stessa) e
`will_fail_next_window` (l'indicatore di anomalia della stessa macchina da una a tre finestre
dopo, impostato da **Orizzonte Preavviso Anti-Leakage** in Configurazione Job). La finestra
futura è cercata nel tempo (quella che inizia quel numero di finestre dopo), non nell'ordine
delle righe: dopo un buco, per esempio una macchina ferma o un gateway offline, l'etichetta resta
vuota invece di puntare a una finestra di ore dopo. L'etichetta è vuota anche per le ultime
finestre, il cui futuro non è ancora noto: scartare quelle righe prima dell'addestramento.

`dataset_version` è un'etichetta, non una versione dello schema: le colonne sono le stesse per
ogni valore. Cambiarla (**Versione Schema Dataset** in Configurazione Job) ogni volta che si
modificano durata della finestra, orizzonte o soglie, così da poter distinguere le righe
calcolate con impostazioni diverse. Queste impostazioni vengono lette quando il server avvia la
run che riceve i dati di impianto, quindi si applicano dal successivo riavvio del server; le
righe già scritte mantengono la loro etichetta.

## Esportazione da PostgreSQL

Il dataset più semplice è una query sulla tabella delle feature. Con `psql` e il ruolo in sola
lettura (vedi [Grafana e Power BI](bi-grafana-power-bi.md#un-ruolo-in-sola-lettura-per-la-bi)):

```bash
psql "host=<host del database> dbname=plclake_telemetry user=plclake_bi_ro" \
  -c "\copy (SELECT * FROM ml_machine_features WHERE dt >= '2026-11-01') TO 'features.csv' WITH (FORMAT csv, HEADER)"
```

Per convertirlo in Parquet con DuckDB:

```sql
COPY (SELECT * FROM read_csv('features.csv')) TO 'features.parquet' (FORMAT parquet);
```

`custom_metrics_json` arriva come testo; se servono i canali aggiuntivi va interpretato nello
strumento usato.

## Il kit del dataset builder

`project_repo/machine-logs-ml-pipeline` contiene un kit opzionale e separato per chi vuole file
Parquet e le letture grezze:

- il suo edge gateway scrive ogni lettura in file JSONL locali (non invia al server PLCLake);
- il dataset builder li legge in modo incrementale ogni 30 secondi, mette in quarantena le righe
  non valide con gli stessi motivi del server (più `json_decode_error` per una riga che non è
  JSON), calcola le stesse finestre (5 minuti, orizzonte dell'etichetta 1) e scrive partizioni
  Parquet. Come sul server, è obbligatorio solo il canale primario del tipo di macchina:
  temperatura, canale secondario, vibrazione e tempo ciclo sono aggregati sulle letture che li
  contengono (`temp_sample_count`, `secondary_sample_count`, `vibration_sample_count`,
  `cycle_sample_count`) e restano vuoti quando nessuna lettura della finestra li ha, senza mai
  essere riempiti con un valore predefinito. Le letture senza stato macchina (nessuna voce
  `state` nella mappatura della connessione) vengono conservate con lo stato vuoto: non contano
  come guasti, letture degradate o cambi di stato, e `availability_pct` è calcolata solo sulle
  letture con uno stato noto (vuota quando nessuna ne ha uno);
- carica le partizioni in un bucket compatibile S3 (Garage, `machine-ml-cold`) e scrive le righe
  in un proprio database PostgreSQL (`machine_logs`).

Si installa con `deploy/on-premise/install-onprem.sh` dalla cartella del kit: lo script genera i
segreti in `deploy/on-premise/.env` e avvia lo stack. La configurazione del suo gateway è
descritta nella [guida all'edge gateway](../guides/edge-gateway.md).

### Layout delle partizioni

Si imposta con `BUILDER_PARTITION_LAYOUT` nel file `.env` del kit:

| Layout | Percorso di un file | Note |
| --- | --- | --- |
| `domain/dt` (predefinito) | `domain=<dominio>/dt=<YYYY-MM-DD>/part-compacted-00000.parquet` | A ogni ciclo il kit compatta i lotti di una partizione in un solo file |
| `dt/machine_id` | `dt=<YYYY-MM-DD>/machine_id=<id>/part-00000.parquet` | Un file per macchina e giorno, aggiornato a ogni ciclo |

In entrambi i layout i valori di partizione (`domain`, `dt`, `machine_id`) stanno solo nei nomi
delle cartelle, non dentro i file: chi legge li ricostruisce dal percorso.

I file sono scritti con compressione ZSTD (`BUILDER_PARQUET_COMPRESSION`: `zstd`, `snappy` o
`gzip`) in `/var/log/machines/ml_dataset` nel container del builder e caricati sotto il prefisso
`lakehouse/<versione del dataset>/` del bucket (`v1` se il builder non viene avviato con
`--dataset-version`). Le colonne Parquet sono quelle di `ml_machine_features` senza
`custom_metrics_json`, `site_id`, `is_simulated` e `updated_at`; un canale mancante è un valore
nullo, che pandas legge come `NaN` e DuckDB come `NULL`. Nella sua tabella PostgreSQL il builder
scrive `is_simulated = false` per i dati di impianto; il kit di sviluppo, che lo alimenta con il
simulatore, lo avvia con `--mark-simulated` perché quelle righe restino fuori dalle viste. Vale la
regola del server: una riga simulata non sostituisce mai una riga reale.

Per copiare i file dal container:

```bash
docker cp plant-dataset-builder:/var/log/machines/ml_dataset ./ml_dataset
```

!!! note "Stato"
    Le impostazioni di layout delle partizioni, compressione Parquet e archivio a freddo in
    **Configurazione Job** nella console non scrivono file: descrivono i percorsi mostrati nella
    vista live. I file Parquet vengono scritti solo dal kit del dataset builder.

## Caricare i dati

DuckDB e pandas leggono entrambi i layout e riportano le cartelle di partizione a colonne. Con
DuckDB:

```python
import duckdb

features = duckdb.sql("""
    SELECT *
    FROM read_parquet('ml_dataset/**/*.parquet', hive_partitioning = true)
    WHERE will_fail_next_window IS NOT NULL
""").df()
```

Con pandas (motore pyarrow), la cartella del dataset o un'esportazione CSV:

```python
import pandas as pd

features = pd.read_parquet("ml_dataset")          # entrambi i layout
features = pd.read_csv("features.csv", parse_dates=["window_start"])
```

Le colonne di partizione tornano come categorie; se serve testo semplice convertile, per esempio
`features["dt"] = features["dt"].astype(str)`.

I file compattati scritti dalle versioni precedenti contengono anche le colonne `domain` e `dt`,
che pandas rifiuta di unire alle cartelle con lo stesso nome. Il builder riscrive un file del
genere al ciclo di compattazione successivo; fino ad allora leggi la cartella con DuckDB.

Dividere i dati di addestramento e di test per tempo (per esempio per `dt`), non a caso: finestre
consecutive della stessa macchina sono fortemente correlate.
