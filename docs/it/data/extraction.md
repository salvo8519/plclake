---
source: data/extraction.md
source_hash: c5aa20ffd511
---
# Estrazione

Come estrarre i dati dei PLC da PLCLake: tramite l'API REST (JSON o CSV) o con SQL sulle viste
PostgreSQL. Per analisti, tecnici BI e chiunque scriva uno script sui dati di stabilimento.

## Scegliere la via di accesso

| Esigenza | Usare |
| --- | --- |
| KPI giornalieri per macchina per un report, un foglio di calcolo o Power BI, senza accesso al database | `GET /api/v1/ba/kpi` (JSON o CSV) |
| Che cosa succede ora: ultime letture, quarantena, finestre di feature più recenti | `GET /api/v1/pipeline/runs/latest` o lo stream live |
| Storico lungo, dettaglio per finestra, unioni con altre tabelle | SQL su `ml_machine_features` e sulle viste `vw_ba_*` |
| File per analisi o machine learning | [Dataset](datasets.md) |

## Credenziali

Ogni endpoint dei dati richiede una chiave con scope **read**. Creare un token API personale in
**Amministrazione, Token API**, oppure usare la chiave di lettura del server; i tipi di chiave e
i relativi scope sono descritti in [credenziali e scope](../reference/credentials-and-scopes.md).
Inviare la chiave nell'header `X-API-Key` oppure come `Authorization: Bearer <chiave>`.

Gli esempi che seguono usano due variabili di shell:

```bash
export PLCLAKE_URL="https://plclake.plant.local"   # stack di prova rapida: http://127.0.0.1:3000
export PLCLAKE_READ_KEY="<una chiave con scope read>"
```

## KPI giornalieri

`GET /api/v1/ba/kpi` restituisce una riga per macchina e giorno da
`vw_ba_controllo_gestione_daily`.

| Parametro | Effetto |
| --- | --- |
| `fromDate`, `toDate` | Intervallo di date, `YYYY-MM-DD` (giorni UTC, estremi inclusi) |
| `domain` | `manufacturing`, `gas-metering` o `power-generation` |
| `machineType` | Un type id del catalogo |
| `fields` | Elenco di colonne da restituire, separate da virgola |
| `format` | `json` (predefinito) o `csv` |
| `source` | `auto` (predefinito), `postgres` o `live` |

```bash
# JSON, un mese, tre colonne
curl -sS "$PLCLAKE_URL/api/v1/ba/kpi?fromDate=2026-11-01&toDate=2026-11-30&fields=dt,machine_id,availability_oee_pct" \
  -H "X-API-Key: $PLCLAKE_READ_KEY"

# File CSV per un foglio di calcolo
curl -sS "$PLCLAKE_URL/api/v1/ba/kpi?format=csv&fromDate=2026-11-01&toDate=2026-11-30" \
  -H "X-API-Key: $PLCLAKE_READ_KEY" -o ba_kpi_export.csv
```

La risposta JSON contiene `dataSource` (`postgres` o `live-snapshot`), `datasetVersion`, i
`filters` applicati, `rowCount` e `rows`. Le colonne sono descritte nello
[schema del dataset](../reference/dataset-schema.md).

### Limiti e paginazione

- Al massimo **500 righe** per chiamata da PostgreSQL, a partire dal giorno più recente. Non
  esiste un parametro di offset: per leggere un periodo più lungo chiamare l'endpoint una volta
  per intervallo di date (per esempio una chiamata a settimana) oppure usare SQL.
- Questo endpoint non filtra per linea o per macchina; filtrare per `domain` o `machineType`,
  oppure usare SQL.
- Con `source=auto`, se PostgreSQL non restituisce righe per i filtri dati, l'endpoint risponde
  invece dalla run live in memoria (`dataSource: live-snapshot`). Nelle estrazioni pianificate
  usare `source=postgres`, così un periodo vuoto resta vuoto.

### Esportazione CSV

Il CSV ha una riga di intestazione, la virgola come separatore e ogni valore tra virgolette
doppie. Per proteggere chi apre il file in Excel, un valore di testo che inizia con `=`, `+`,
`-`, `@`, una tabulazione o un ritorno a capo viene preceduto da un apostrofo, così viene
mostrato come testo e mai eseguito come formula. I numeri, compresi quelli negativi, restano
numeri.

## Dati live

```bash
# Snapshot della run corrente
curl -sS "$PLCLAKE_URL/api/v1/pipeline/runs/latest" -H "X-API-Key: $PLCLAKE_READ_KEY"

# Stream di snapshot (server-sent events), uno a ogni aggiornamento
curl -N "$PLCLAKE_URL/api/v1/pipeline/runs/<runId>/stream" -H "X-API-Key: $PLCLAKE_READ_KEY"
```

Lo snapshot contiene i contatori della run e, solo in memoria, le ultime 180 letture
(`recentLogs`), gli ultimi 200 record in quarantena (`quarantineRecords`) e le 360 finestre di
feature più recenti (`features`). Serve al monitoraggio, non allo storico. Il server accetta al
massimo 50 stream aperti; oltre risponde 503 con `Retry-After`.

Altri endpoint di lettura utili per lavorare sui dati: `GET /api/v1/catalog/machines` (profili
di catalogo, vedi [Catalogo](catalog.md)) e `GET /api/v1/connections` (connessioni con le letture
acquisite finora). L'elenco completo è nel [riferimento API](../reference/api.md).

## Viste SQL per la BI

PLCLake crea tabelle e viste in PostgreSQL all'avvio:

| Oggetto | Granularità | Uso tipico |
| --- | --- | --- |
| `ml_machine_features` | Una riga per macchina e finestra (5 minuti come impostazione predefinita) | Andamenti, report per turno e per ordine, dataset |
| `vw_ba_controllo_gestione_daily` | Una riga per macchina e giorno UTC | Disponibilità, guasti, temperatura, energia e gas giornalieri |
| `vw_ba_plant_cost_kpi` | Una riga per mese, dominio e linea | Riepiloghi mensili |

Colonne e significato sono nello [schema del dataset](../reference/dataset-schema.md).
`availability_oee_pct` è solo il fattore di disponibilità (tempo non in guasto sul tempo
monitorato), non un OEE completo.

```sql
-- Ultimi 30 giorni, per macchina
SELECT dt, line_id, machine_id, availability_oee_pct, total_fault_events, avg_temp_c
FROM vw_ba_controllo_gestione_daily
WHERE dt::date >= CURRENT_DATE - 30
ORDER BY dt, machine_id;
```

Collegare gli strumenti di BI con un ruolo di database in sola lettura, mai con l'account
proprietario dell'applicazione. Come crearlo, e come raggiungere PostgreSQL in ogni tipo di
installazione, è descritto in
[Grafana e Power BI](bi-grafana-power-bi.md#un-ruolo-in-sola-lettura-per-la-bi).

!!! note "Stato"
    Le viste vengono ricreate a ogni avvio del server. Non modificarle direttamente: costruire
    viste proprie basate su di esse, in uno schema separato.
