---
source: concepts/hot-cold-storage.md
source_hash: de556bd4950f
---
# Archivio hot e cold

Per quanto tempo PLCLake conserva i dati, dove, e cosa avviene in automatico. In breve: la
piattaforma conserva le finestre di feature in PostgreSQL (l'hot tier) e lascia a voi la loro
conservazione; un cold tier su object storage esiste solo nel kit dataset separato.

## Cosa viene salvato

La piattaforma non conserva ogni singola lettura. Aggrega le letture per macchina in finestre
temporali di 1, 5 o 15 minuti (5 per impostazione predefinita, nella configurazione del job) e
salva una riga per macchina e finestra nella tabella `ml_machine_features`: conteggi, medie,
percentili e massimi dei canali, guasti, tempo in guasto, un indicatore di anomalia e i canali
aggiuntivi. Le colonne sono elencate nello [schema dei dataset](../reference/dataset-schema.md).

Il numero di righe dipende solo dal numero di macchine e dalla durata della finestra, non
dalla frequenza di polling:

| Macchine | Finestra | Righe al giorno | Righe all'anno |
| --- | --- | --- | --- |
| 10 | 5 minuti | 2.880 | circa 1,05 milioni |
| 50 | 5 minuti | 14.400 | circa 5,3 milioni |
| 200 | 1 minuto | 288.000 | circa 105 milioni |

Le letture grezze esistono solo in transito: nello spool dell'edge gateway finché non vengono
consegnate, e nella memoria della piattaforma per la console (le ultime 180).

## Hot tier: PostgreSQL

L'hot tier è il database PostgreSQL della piattaforma. La tabella `ml_machine_features` è
indicizzata per data e macchina e per dominio, data e linea, il che copre le interrogazioni
delle viste SQL, delle API e delle dashboard filtrate per periodo. Sopra la tabella ci sono due
viste: `vw_ba_controllo_gestione_daily` (una riga per macchina e giorno) e
`vw_ba_plant_cost_kpi` (una riga per linea e mese). I report partono di solito da queste
viste, e l'endpoint `GET /api/v1/ba/kpi` legge quella giornaliera; vedi
[estrazione](../data/extraction.md).

!!! warning "La conservazione non è automatica"
    La configurazione del job ha un'impostazione di conservazione dell'hot tier (7, 30, 90 o
    180 giorni), mostrata nella console. La piattaforma la registra ma non cancella righe: la
    tabella cresce finché non rimuovete i dati vecchi. Pianificate una pulizia periodica
    adatta alle vostre esigenze di reportistica, dopo un backup, per esempio:

    ```sql
    DELETE FROM ml_machine_features WHERE dt < CURRENT_DATE - 90;
    ```

Configurazione, utenti, chiavi API, connessioni e regole di alert sono nella tabella
`control_plane_state`, che resta piccola, e il registro di audit in `audit_log`, che cresce con
l'attività e viene conservato finché non cancellate le voci vecchie. Tutte e tre le tabelle
sono comprese nei backup dello stack on-premise; vedi [esercizio](../guides/operations.md).

## Cold tier: cosa fa oggi la piattaforma

La configurazione del job ha anche impostazioni per il cold tier: destinazione di
archiviazione, conservazione, formato dei file, compressione, layout delle partizioni e
pianificazione della compattazione. Nella piattaforma queste impostazioni sono **solo
descrittive**: la console le mostra, con una stima del volume Parquet che l'esecuzione
corrente produrrebbe, ma la piattaforma non scrive file Parquet, non ha un client S3 e non
cancella nulla. Descrivono come si intende configurare il kit dataset separato.

Se oggi vi serve uno storico fuori da PostgreSQL, avete due possibilità:

- esportare periodicamente gli indicatori giornalieri con le API
  (`GET /api/v1/ba/kpi?format=csv`), oppure le finestre con SQL dalla tabella, e conservare i
  file dove la vostra organizzazione conserva i dati;
- usare il kit dataset descritto di seguito.

## Cold tier con il kit dataset

Il kit dataset in `project_repo/machine-logs-ml-pipeline/` è un insieme separato di servizi,
installato con un proprio script (`deploy/on-premise/install-onprem.sh`). Ha un proprio
PostgreSQL, un object store Garage e un Grafana. Il suo edge gateway scrive le letture su file
locali per il builder invece di inviarle alla piattaforma; può comunque scaricare l'elenco
delle connessioni dalla piattaforma (`EDGE_CONFIG_URL` con una chiave `edge`).

| Passo | Cosa fa il kit |
| --- | --- |
| Raccolta | L'edge gateway scrive le letture come righe JSON su un volume condiviso |
| Elaborazione | Il dataset builder legge le nuove righe in modo incrementale, mette in quarantena quelle non valide e calcola le finestre di feature, con DuckDB |
| Scrittura | Le finestre vengono scritte come file Parquet con compressione ZSTD, partizionati per dominio e data per impostazione predefinita, e compattati in un file per partizione |
| Archiviazione | I file vengono caricati sullo storage compatibile S3 (bucket `machine-ml-cold`, prefisso `lakehouse/<versione del dataset>/`); i record in quarantena vanno in un bucket separato |
| Consultazione | Le finestre vengono scritte anche nel PostgreSQL del kit, la cui tabella `ml_machine_features` è partizionata per data, con una funzione `prune_hot_feature_partitions` che elimina le partizioni vecchie quando la invocate |

I file Parquet su storage compatibile S3 sono leggibili dalla maggior parte degli strumenti di
analisi. Usate il kit quando vi serve uno storico lungo delle finestre come file, per analisi
o per dataset di addestramento; vedi [dataset](../data/datasets.md).

## Scegliere la configurazione

| Esigenza | Configurazione |
| --- | --- |
| Console live, alert, dashboard e report su alcuni mesi | Solo piattaforma, con una pulizia periodica di `ml_machine_features` |
| Alcuni anni di storico per i report | Solo piattaforma, un disco più grande e un periodo di pulizia più lungo; oppure export CSV periodici |
| Storico come file Parquet per analisi o machine learning | Il kit dataset, che raccoglie i dati con un proprio gateway; oppure un vostro export Parquet dal database della piattaforma |
