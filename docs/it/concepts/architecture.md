---
source: concepts/architecture.md
source_hash: e0b424420bb5
---
# Architettura

PLCLake è formato da due parti che girano in luoghi diversi: un edge gateway sulla rete di
stabilimento e una piattaforma su un server. Questa pagina mostra cosa fa ciascuna parte,
dove vengono conservati i dati e quali parti del repository sono facoltative.

## Le parti in sintesi

```mermaid
flowchart LR
  M["PLC e contatori<br/>OPC UA, Modbus TCP, MQTT, HTTP"] --> G["Edge gateway<br/>polling, spool locale"]
  G -- "HTTPS, chiave edge" --> P["Piattaforma<br/>validazione, finestre, alert"]
  S["Simulazione integrata"] --> P
  P --> D[("PostgreSQL<br/>finestre di feature, viste,<br/>configurazione, audit")]
  P --> C["Console e API REST"]
  D --> B["Grafana, Power BI, SQL"]
  P --> A["E-mail e webhook di alert"]
```

| Parte | Dove gira | Scritta in | Dove si trova |
| --- | --- | --- | --- |
| Edge gateway | Un host della rete di stabilimento (PC industriale, VM) | Python 3.11 | `project_repo/machine-logs-ml-pipeline/src/edge_gateway/` |
| Piattaforma | Un server o un cluster Kubernetes | Node.js 22, console React | `server.ts`, `src/` |
| Database | Accanto alla piattaforma | PostgreSQL 16 | creato dalla piattaforma all'avvio |
| Kit dataset (facoltativo) | Un host separato o lo stesso server | Python 3.11 | `project_repo/machine-logs-ml-pipeline/` |

## Edge gateway

L'edge gateway è l'unica parte che dialoga con le macchine. In particolare:

- interroga ogni connessione configurata via OPC UA, Modbus TCP, MQTT (payload JSON) o HTTP,
  ciascuna con il proprio intervallo di polling;
- associa i valori letti ai nomi dei canali del tipo di macchina e costruisce una lettura per
  macchina nell'[envelope di telemetria](telemetry-envelope.md);
- scrive ogni lettura in uno spool SQLite locale prima di inviarla, così un'interruzione di
  rete non fa perdere dati finché lo spool ha spazio (1024 MB per impostazione predefinita,
  256 MB o 4096 MB selezionabili dalla console); quando lo spool è pieno vengono eliminate le
  letture più vecchie, e ogni eliminazione viene registrata nel log e conteggiata;
- invia le letture a blocchi a `POST /api/v1/ingest/batch` e scarica l'elenco delle
  connessioni da `GET /api/v1/edge/config`, entrambi con un'unica connessione HTTP(S) in
  uscita e una chiave API con scope `edge`;
- sposta in una tabella di dead-letter i blocchi che la piattaforma rifiuta in modo definitivo
  (contenuto malformato), invece di ritentarli all'infinito.

La console genera un kit di installazione per il gateway (file Docker Compose, file di
ambiente, elenco delle connessioni e script di installazione). L'immagine del gateway si
costruisce da questo repository; non esiste ancora un'immagine pubblicata. I dettagli sono
nella [guida all'edge gateway](../guides/edge-gateway.md) e nella
[topologia OT/IT](ot-it-topology.md).

## Piattaforma

La piattaforma è un unico processo Node.js che serve la console, le API REST e il
riferimento delle API. Le funzioni principali sono:

| Funzione | Cosa fa |
| --- | --- |
| Acquisizione | Accetta blocchi fino a 5.000 letture, valida ciascuna lettura, mette in quarantena quelle non valide con una motivazione ed elimina i duplicati in base all'event id |
| Aggregazione | Raggruppa le letture valide per macchina in finestre temporali di 1, 5 o 15 minuti e calcola la riga di feature di ogni finestra |
| Console live | Mostra in tempo reale le letture recenti, i record in quarantena, le finestre e i contatori della pipeline; esegue la simulazione integrata |
| Catalogo | Conserva i tipi di macchina con canali, unità di misura e soglie |
| Connessioni di impianto | Conserva l'elenco delle connessioni interrogate dai gateway, verifica la raggiungibilità degli endpoint e genera il kit di installazione del gateway |
| Alert | Valuta le regole sulle finestre di feature e notifica via e-mail e webhook firmato |
| Controllo degli accessi | Utenti, ruoli, sessioni, chiavi API e registro di audit; vedi il [modello di sicurezza](security-model.md) |
| Osservabilità | `/healthz`, `/readyz`, `/api/v1/version` e metriche Prometheus; vedi [osservabilità](../reference/observability.md) |

Le letture dell'edge gateway e quelle della simulazione integrata seguono la stessa
validazione e la stessa aggregazione. Un'installazione appena avviata mostra dati simulati
finché un gateway non invia letture reali.

Le API sono descritte da un documento OpenAPI 3.1 generato dagli stessi schemi che validano le
richieste; vedi il [riferimento delle API](../reference/api.md).

## Dove vengono conservati i dati

La piattaforma conserva finestre aggregate, non ogni singola lettura.

| Dati | Dove | Per quanto tempo |
| --- | --- | --- |
| Finestre di feature | Tabella PostgreSQL `ml_machine_features` | Fino alla cancellazione: la piattaforma non la sfoltisce |
| Indicatori giornalieri e mensili | Viste SQL `vw_ba_controllo_gestione_daily` e `vw_ba_plant_cost_kpi` sulle finestre | Calcolati in lettura |
| Configurazione, utenti, chiavi API, connessioni, regole di alert | Tabella PostgreSQL `control_plane_state` (JSON, segreti cifrati) | Fino alla modifica |
| Registro di audit | Tabella PostgreSQL `audit_log` | Fino alla cancellazione |
| Letture recenti e record in quarantena | Memoria della piattaforma, per la console | Le ultime 180 letture e 200 record in quarantena |
| Letture non ancora consegnate | Spool SQLite dell'edge gateway | Fino alla consegna, o all'eliminazione quando lo spool è pieno |

Senza `DATABASE_URL` (sviluppo locale) la piattaforma conserva configurazione, utenti e
registro di audit in file JSON sotto `.state/`. Con `DATABASE_URL` impostata e il database
irraggiungibile, ritenta e poi si arresta invece di ripiegare sui file. Le colonne della
tabella e le viste sono elencate nello [schema dei dataset](../reference/dataset-schema.md);
per quanto tempo conservare i dati e cosa sia oggi il cold tier è spiegato in
[archivio hot e cold](hot-cold-storage.md).

## Installazioni

| Installazione | File | Uso |
| --- | --- | --- |
| Stack di valutazione | `docker-compose.yml` nella radice del repository | Una sola macchina, HTTP senza TLS, casella di posta di test, nessun backup |
| Stack on-premise | `deploy/onprem/` | Server di stabilimento: proxy TLS (Caddy), PgBouncer, PostgreSQL, script di backup, ripristino e aggiornamento, Prometheus e Grafana facoltativi |
| Kubernetes | `deploy/helm/plclake/` | Chart Helm, una replica |

La piattaforma gira in una sola replica perché sessioni e contatori dei limiti di frequenza
sono tenuti in memoria
([ADR 0007](https://salvo8519.github.io/plclake/project/adr/0007-single-replica-in-memory-sessions/)).
Per scegliere l'installazione vedi la [guida all'installazione](../getting-started/installation.md).

## Il kit dataset facoltativo

`project_repo/machine-logs-ml-pipeline/` contiene anche strumenti che non fanno parte della
piattaforma: un dataset builder che legge le letture scritte come righe JSON, calcola lo
stesso tipo di finestre di feature, le scrive come file Parquet partizionati (DuckDB,
compressione ZSTD) e le carica su uno storage compatibile S3; un kit on-premise che lo esegue
con PostgreSQL, object store Garage e Grafana propri; un simulatore di log. In questo kit
l'edge gateway scrive le letture su file locali per il builder invece di inviarle alla
piattaforma. Serve ai team che vogliono uno storico lungo delle finestre come file su object
storage, per analisi o machine learning; vedi [archivio hot e cold](hot-cold-storage.md) e
[dataset](../data/datasets.md).
