---
source: data/overview.md
source_hash: 010e1b37ac41
---
# Come scorrono i dati in PLCLake

Questa pagina segue una lettura dal PLC al report: dove viene raccolta, controllata, aggregata e
archiviata, e che cosa ottiene ciascun utilizzatore (operatore, analista BI, data scientist).

## Il percorso in sintesi

```mermaid
flowchart LR
  subgraph plant["Rete di stabilimento"]
    PLC["PLC e contatori<br/>OPC UA, Modbus TCP,<br/>MQTT (JSON), HTTP"]
    GW["Edge gateway<br/>polling, mappatura tag,<br/>spool locale"]
  end
  subgraph server["Server PLCLake"]
    ING["API di ingestione<br/>validazione, quarantena,<br/>deduplica"]
    WIN["Finestre di aggregazione<br/>1, 5 o 15 minuti"]
    PG[("PostgreSQL<br/>ml_machine_features<br/>viste vw_ba_*")]
    CON["Console<br/>vista live, alert"]
  end
  PLC --> GW --> ING --> WIN --> PG
  WIN --> CON
  PG --> BI["Grafana, Power BI,<br/>client SQL"]
  PG --> API["API REST<br/>JSON e CSV"]
  PG --> DS["Dataset<br/>CSV, Parquet"]
```

1. **Dispositivi di impianto.** PLC e contatori espongono i valori tramite OPC UA, Modbus TCP,
   MQTT con payload JSON o un endpoint HTTP. PLCLake non installa nulla sul PLC.
2. **Edge gateway.** Un piccolo collettore sulla rete di stabilimento interroga ogni
   connessione con il proprio intervallo (da 1 a 30 secondi), associa i tag del PLC a canali
   con un nome, salva ogni lettura in uno spool (buffer locale) SQLite e invia lotti al server
   su una connessione HTTPS in uscita. Se il server non è raggiungibile, le letture restano
   nello spool. Vedi [Raccolta](collection.md) e la
   [guida all'edge gateway](../guides/edge-gateway.md).
3. **Ingestione e validazione.** L'API di ingestione controlla ogni evento. Gli eventi che
   violano il contratto finiscono in quarantena con un motivo; gli eventi ripetuti vengono
   scartati in base all'identificativo.
4. **Finestre di aggregazione.** Le letture accettate vengono raggruppate per macchina in
   finestre temporali fisse (5 minuti come impostazione predefinita). Ogni finestra diventa una
   riga di feature: numero di campioni, media, 95° percentile e massimo dei canali principali,
   temperatura, guasti, tempo in guasto e un indicatore di anomalia.
5. **Archiviazione.** Le righe di feature vengono scritte nella tabella PostgreSQL
   `ml_machine_features`. Da questa sono calcolate due viste, `vw_ba_controllo_gestione_daily`
   (per macchina e giorno) e `vw_ba_plant_cost_kpi` (per linea e mese). Ogni colonna è descritta
   nello [schema del dataset](../reference/dataset-schema.md).
6. **Utilizzatori.** Console, Grafana, Power BI, API REST ed esportazioni di dataset leggono
   tutti le stesse righe.

![Vista Configurazione Job](../assets/screenshots/06-job-config-it.png)

!!! note "Stato"
    Le letture grezze non vengono salvate in PostgreSQL: il server tiene in memoria le più
    recenti per la vista live e archivia le finestre aggregate. Se servono tutte le letture
    grezze per l'analisi, il kit opzionale del dataset builder le conserva come file JSONL (vedi
    [Dataset](datasets.md)).

## Che cosa ottiene ciascun utilizzatore

| Utilizzatore | Dove | Che cosa vede | Aggiornamento |
| --- | --- | --- | --- |
| Operatore | Console, vista **Simulazione Live** | Le ultime letture, i record in quarantena e le finestre di feature più recenti della run attiva | In tempo reale (server-sent events) |
| Operatore, manutenzione | Console, **Notifiche & Alert** | Gli alert generati dalle regole sulle finestre di feature, inviati per e-mail o webhook | A ogni lotto ricevuto |
| Analista BI | Grafana, Power BI, qualsiasi client SQL | `ml_machine_features` e le viste `vw_ba_*` | Ogni riga di feature viene riscritta finché la sua finestra è aperta |
| Integratore, script | API REST (`/api/v1/ba/kpi`, `/api/v1/pipeline/runs/latest`) | KPI giornalieri in JSON o CSV, snapshot live | Come sopra |
| Data scientist | Esportazione SQL o kit del dataset builder | Righe di feature in CSV o Parquet, con una colonna etichetta per la finestra successiva | Su richiesta o a ogni ciclo del builder |

## Dove è descritto ogni passaggio

| Passaggio | Pagina |
| --- | --- |
| Che cosa si raccoglie, qualità del dato, interruzioni di rete | [Raccolta](collection.md) |
| Tipi di macchina, canali, unità, contratto di output | [Catalogo](catalog.md) |
| Endpoint API, esportazione CSV, viste SQL | [Estrazione](extraction.md) |
| Chiavi e finestre temporali per unire altri dati | [Unione con altre fonti](joining.md) |
| Esempi di partenza per Grafana e Power BI | [Grafana e Power BI](bi-grafana-power-bi.md) |
| Dataset Parquet e CSV per analisi e machine learning | [Dataset](datasets.md) |

## Limiti da conoscere prima di iniziare

- **Stato macchina.** Lo stato è facoltativo. L'edge gateway lo invia solo per le connessioni
  con un tag associato alla destinazione `state` (attraverso una tabella di valori); altrimenti
  lo stato è sconosciuto. Le letture con stato sconosciuto vengono aggregate ma non contano mai
  come macchina in marcia o disponibile: la disponibilità è calcolata sulle letture con stato
  noto e vale null (non 100 per cento) per le finestre e i giorni che non ne hanno (vedi
  [l'envelope di telemetria](../concepts/telemetry-envelope.md#stato-sconosciuto)).
- **Dati di impianto e simulazioni restano separati.** I dati di impianto vengono aggregati da
  un'unica run di ingestione di lunga durata; una simulazione avviata dalla vista **Simulazione
  Live** è una run separata e non la tocca. Le finestre simulate vengono scritte in
  `ml_machine_features` con `is_simulated = true` e non sostituiscono mai una finestra di
  impianto; le viste e `GET /api/v1/ba/kpi` le escludono. La console mostra la simulazione mentre
  è in corso, altrimenti i dati di impianto.
- **Modifiche alla Configurazione Job.** Una modifica della durata della finestra,
  dell'orizzonte di previsione, delle soglie, dei codici di errore ignorati, della chiave di
  deduplicazione o della versione del dataset arriva ai dati di impianto senza riavvio, al
  primo confine di finestra comune alla vecchia e alla nuova durata (al massimo 15 minuti dopo,
  misurati sui timestamp delle letture, dopo il primo lotto ricevuto con le nuove impostazioni).
  Le letture precedenti a quel confine mantengono le impostazioni della loro finestra.
- **Un solo sito per server.** Ogni riga di feature riporta il `site_id` del server
  (`PLANT_SITE_ID`, `plant-01` come impostazione predefinita); un `site_id` inviato negli eventi
  non viene conservato.
- **I giorni sono giorni UTC.** `dt` e le viste giornaliere usano la data UTC della finestra.
  Per i report in ora locale vedi [Unione con altre fonti](joining.md#fusi-orari).
