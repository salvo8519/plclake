---
source: data/bi-grafana-power-bi.md
source_hash: 37d09168e107
---
# Grafana e Power BI

Esempi di partenza per vedere i dati di stabilimento in Grafana e Power BI: le dashboard già
predisposte, come collegare Power BI alle viste o all'API e quattro indicatori di base con il
relativo SQL. La progettazione dei KPI e la modellazione dei dati dipendono dal progetto e non
sono trattate qui.

## Un ruolo in sola lettura per la BI

Gli strumenti di BI dovrebbero leggere il database con un ruolo che può solo eseguire `SELECT`
sugli oggetti dei dati. Lo stack di osservabilità on-premise ne crea uno per Grafana
(`plclake_grafana_ro`). Per Power BI o altri client SQL crearne uno separato nello stesso modo:

```sql
CREATE ROLE plclake_bi_ro LOGIN PASSWORD '<password lunga e casuale>';
ALTER ROLE plclake_bi_ro SET default_transaction_read_only = on;
ALTER ROLE plclake_bi_ro SET statement_timeout = '60s';
GRANT CONNECT ON DATABASE plclake_telemetry TO plclake_bi_ro;
GRANT USAGE ON SCHEMA public TO plclake_bi_ro;
GRANT SELECT ON ml_machine_features, vw_ba_controllo_gestione_daily, vw_ba_plant_cost_kpi TO plclake_bi_ro;
```

Eseguirlo come proprietario del database, dalla cartella `deploy/onprem`:

```bash
docker compose exec postgres psql -U plclake -d plclake_telemetry
```

Nello stack di prova rapida il proprietario è `mlops` e il database `machine_logs`. Non
concedere l'accesso a `control_plane_state`: contiene gli utenti e i segreti cifrati delle
integrazioni.

## Grafana

### Attivarlo

- **Stack di prova rapida** (`docker-compose.yml` nella radice): Grafana parte con lo stack su
  `http://127.0.0.1:3001`; si accede con `GRAFANA_ADMIN_USER` (predefinito `admin`) e
  `GRAFANA_ADMIN_PASSWORD` del file `.env`. Il suo datasource PostgreSQL usa l'account
  proprietario del database dimostrativo: va bene per una prova, non per la produzione.
- **Stack on-premise**: Grafana e Prometheus sono in `docker-compose.observability.yml`.
  Aggiungere `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml` al file `.env`,
  impostare `GRAFANA_ADMIN_PASSWORD` e `GRAFANA_DB_PASSWORD` e mettere una chiave con scope read
  in `secrets/metrics_token` per Prometheus. Grafana ascolta sulla porta `GRAFANA_PORT` (3001)
  di `PLCLAKE_BIND_ADDR` (`127.0.0.1` come impostazione predefinita); impostare
  `GRAFANA_BIND_ADDR` per aprire alla LAN solo Grafana. Il suo datasource PostgreSQL usa il
  ruolo in sola lettura `plclake_grafana_ro`, creato a ogni avvio con `SELECT` su `audit_log`,
  `ml_machine_features` e le due viste `vw_ba_*`. I dettagli sono nella
  [guida all'installazione on-premise](../guides/deploy-on-premise.md).

### Datasource e dashboard predisposti

| Datasource | Tipo | Legge |
| --- | --- | --- |
| `Prometheus` | Prometheus | Metriche del server da `/metrics` |
| `PostgreSQL Telemetry` | PostgreSQL | Righe di feature, viste BI, registro di audit |

Le due dashboard sono nella cartella **Industrial Telemetry**:

- **02. Plant & PLC Operations Monitoring**: disponibilità dello stabilimento e finestre anomale
  (Prometheus); energia e volume di gas stimati dell'ultimo giorno; temperatura di picco e
  canale primario per macchina nel tempo; disponibilità giornaliera per macchina; eventi di
  guasto e fermo per macchina; una tabella delle finestre anomale o in guasto più recenti.
- **01. Platform Health, System Metrics & Functional Logs**: connessione al database, uptime,
  memoria, frequenza e latenza delle richieste HTTP, eventi acquisiti e in quarantena, invii
  degli alert e registro di audit.

Le dashboard predisposte si possono modificare in Grafana; per conservare una modifica tra un
aggiornamento e l'altro, salvarne una copia con un altro nome.

### Un pannello personalizzato

Un pannello time series sul datasource `PostgreSQL Telemetry`, in modalità codice:

```sql
SELECT window_start AS time,
       machine_id AS metric,
       vibration_p95 AS value
FROM ml_machine_features
WHERE $__timeFilter(window_start)
  AND NOT is_simulated
  AND line_id = 'line-01'
ORDER BY window_start;
```

`$__timeFilter` applica l'intervallo di tempo della dashboard. `time`, `metric` e `value` sono i
nomi di colonna che Grafana si aspetta per avere una serie per macchina.

## Power BI

### Opzione 1: viste PostgreSQL

In Power BI Desktop, **Recupera dati, Database PostgreSQL**, con indirizzo e porta del server, il
database (`plclake_telemetry` on-premise) e il ruolo in sola lettura. Importare
`vw_ba_controllo_gestione_daily` per i report giornalieri, `ml_machine_features` per il
dettaglio. La modalità Importazione con aggiornamento pianificato basta per report giornalieri e
per turno; DirectQuery invia ogni visualizzazione come query al database di stabilimento.

Raggiungere PostgreSQL:

- Lo stack di prova rapida lo pubblica solo su `127.0.0.1:5432`. `PLCLAKE_BIND_ADDR` lo apre
  alla LAN, insieme agli altri servizi pubblicati da quello stack.
- Lo stack on-premise non pubblica PostgreSQL. Per collegare direttamente Power BI, pubblicare la
  porta 5432 su un indirizzo della LAN con un proprio file di override di Compose, limitarla con
  un firewall ai soli host BI e usare il ruolo in sola lettura. Altrimenti usare l'API
  (opzione 2).
- Un aggiornamento pianificato nel servizio Power BI richiede un gateway dati locale in grado di
  raggiungere il database.

### Opzione 2: l'API

Non serve accesso al database: Power BI chiama `GET /api/v1/ba/kpi` con una chiave con scope
read. In **Recupera dati, Query vuota, Editor avanzato**:

```text
let
    BaseUrl = "https://plclake.plant.local",
    ReadKey = "<una chiave con scope read>",
    Response = Json.Document(
        Web.Contents(BaseUrl, [
            RelativePath = "api/v1/ba/kpi",
            Query = [fromDate = "2026-11-01", toDate = "2026-11-30", source = "postgres"],
            Headers = [#"X-API-Key" = ReadKey]
        ])
    ),
    Rows = Table.FromRecords(Response[rows]),
    Typed = Table.TransformColumnTypes(Rows, {
        {"dt", type date},
        {"availability_oee_pct", type number},
        {"downtime_fault_hours", type number},
        {"total_fault_events", Int64.Type},
        {"avg_temp_c", type number},
        {"estimated_energy_kwh", type number}
    })
in
    Typed
```

Quando Power BI chiede le credenziali per l'URL, scegliere **Anonimo**: la chiave viaggia
nell'header. Tenere la chiave in un parametro di Power BI invece che nel testo della query e
usare una chiave che abbia solo lo scope read. L'endpoint restituisce al massimo 500 righe per
chiamata (vedi [Estrazione](extraction.md#limiti-e-paginazione)); per periodi più lunghi usare
una query per intervallo di date oppure l'opzione 1. Se il server usa un certificato emesso da
un'autorità privata, il PC su cui gira Power BI deve considerarla attendibile.

## Quattro indicatori di base

SQL di partenza sulle viste e sulla tabella delle feature. Funzionano come query di Power BI o
come pannelli di Grafana.

!!! warning "Stato macchina"
    Disponibilità e conteggio dei guasti dipendono dallo stato macchina inviato con ogni lettura.
    L'edge gateway lo invia solo per le connessioni con un tag associato a `state`; per le altre
    lo stato è sconosciuto, la disponibilità è vuota (null) e i guasti restano a zero (vedi
    [Panoramica](overview.md#limiti-da-conoscere-prima-di-iniziare)). Mostrare una
    disponibilità vuota come "nessun dato", non come 0 o 100 per cento.

**Disponibilità per macchina e giorno.** Quota del tempo monitorato non passata in guasto.

```sql
SELECT dt, line_id, machine_id, availability_oee_pct, downtime_fault_hours
FROM vw_ba_controllo_gestione_daily
WHERE dt::date >= CURRENT_DATE - 30
ORDER BY dt, machine_id;
```

**Conteggio allarmi per linea e giorno.** Letture in guasto e letture con un codice di errore (i
codici elencati come ignorati in Configurazione Job non vengono contati).

```sql
SELECT dt, line_id,
       SUM(total_fault_events) AS fault_events,
       SUM(total_errors) AS error_readings
FROM vw_ba_controllo_gestione_daily
GROUP BY dt, line_id
ORDER BY dt, line_id;
```

**Produzione.** Per i contatori le viste integrano già il canale primario:
`estimated_energy_kwh` (power-generation) e `estimated_gas_volume_nm3` (misuratori di gas che
misurano `flow_nm3_h`). Per una macchina che invia un canale di conteggio, per esempio
`parts_per_min`, stimare i pezzi l'ora:

```sql
SELECT date_trunc('hour', window_start) AS hour, machine_id,
       ROUND(SUM((custom_metrics_json ->> 'parts_per_min')::numeric * window_minutes)) AS estimated_parts
FROM ml_machine_features
WHERE custom_metrics_json ? 'parts_per_min'
  AND NOT is_simulated
GROUP BY 1, 2
ORDER BY 1, 2;
```

**Andamento di temperatura e vibrazione.** Un punto per finestra e macchina.

```sql
SELECT window_start, machine_id, temp_mean, temp_max, vibration_p95
FROM ml_machine_features
WHERE window_start >= now() - interval '7 days'
  AND NOT is_simulated
ORDER BY window_start, machine_id;
```

Per combinare questi indicatori con turni, ordini o anagrafica macchine vedi
[Unione con altre fonti](joining.md).
