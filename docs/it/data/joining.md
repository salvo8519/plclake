---
source: data/joining.md
source_hash: 892a9ca11c4b
---
# Unione con altre fonti

I dati dei PLC diventano utili quando incontrano il resto dello stabilimento: di quale macchina
si tratta, quale turno era al lavoro, quale ordine era in corso. Questa pagina mostra le chiavi
che PLCLake mette a disposizione e tre unioni SQL di partenza. Le tabelle usate qui sono tabelle
dimostrative generiche, non fanno parte di PLCLake: i propri dati di riferimento vanno modellati
secondo le esigenze del progetto.

## Le chiavi

| Chiave | Da dove arriva | Da unire con |
| --- | --- | --- |
| `machine_id` | La connessione in Connessioni Impianto | Anagrafica macchine o cespiti, sistema di manutenzione |
| `line_id` | La connessione in Connessioni Impianto | Anagrafica linee o reparti, pianificazione della produzione |
| `site_id` | `PLANT_SITE_ID` del server (`plant-01` come impostazione predefinita) | Più stabilimenti caricati in un unico data warehouse |
| `machine_type` | Il profilo di catalogo | Dati per tipo (valori nominali, costruttore) |
| `window_start` | Inizio della finestra di aggregazione, UTC | Calendari dei turni, ordini di produzione, qualsiasi intervallo di tempo |
| `dt` | Data UTC di `window_start` | Dati giornalieri |

`machine_id` e `line_id` sono testo libero scelto alla creazione della connessione. La qualità
delle unioni dipende da loro: concordare gli identificativi con i responsabili degli altri
sistemi prima di collegare le macchine e mantenerli stabili.

## Dove tenere i dati di riferimento

L'unione si può fare nello strumento di BI (Power BI, un notebook) oppure in PostgreSQL. Per
farla in PostgreSQL, tenere le proprie tabelle in uno schema separato, così non si mescolano con
gli oggetti creati da PLCLake, e concedere la lettura al ruolo BI:

```sql
CREATE SCHEMA plant_ref;

-- Esempio: anagrafica macchine
CREATE TABLE plant_ref.machine_master (
  machine_id  TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  department  TEXT NOT NULL
);

-- Esempio: calendario turni, una riga per turno con istante di inizio e di fine
CREATE TABLE plant_ref.shift_calendar (
  shift_date DATE NOT NULL,
  shift_name TEXT NOT NULL,
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL
);

-- Esempio: ordini di produzione, una riga per ordine eseguito su una macchina
CREATE TABLE plant_ref.production_orders (
  order_id   TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  article    TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at   TIMESTAMPTZ NOT NULL
);

GRANT USAGE ON SCHEMA plant_ref TO plclake_bi_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA plant_ref TO plclake_bi_ro;
```

`plclake_bi_ro` è il ruolo in sola lettura descritto in
[Grafana e Power BI](bi-grafana-power-bi.md#un-ruolo-in-sola-lettura-per-la-bi). Come
popolare le tabelle (caricamento manuale, esportazione da un altro sistema) dipende dal
progetto; PLCLake non le gestisce. Il backup dell'installazione on-premise esegue il dump
dell'intero database, quindi le comprende.

## Anagrafica macchine

Un'unione semplice su `machine_id` aggiunge descrizioni e reparti ai KPI giornalieri:

```sql
SELECT d.dt, m.department, d.machine_id, m.description,
       d.availability_oee_pct, d.total_fault_events
FROM vw_ba_controllo_gestione_daily AS d
JOIN plant_ref.machine_master AS m ON m.machine_id = d.machine_id
ORDER BY d.dt, m.department, d.machine_id;
```

Con più stabilimenti nello stesso database, unire su `site_id` e `machine_id` insieme (la colonna
è in `ml_machine_features`; le viste giornaliere non la riportano).

## Calendario turni

Le finestre di feature vengono assegnate a un turno in base all'istante di inizio. Salvare i
limiti dei turni come istanti `TIMESTAMPTZ`, così il cambio dell'ora legale è gestito da
PostgreSQL:

```sql
-- Popolamento del calendario di esempio: tre turni di 8 ore al giorno, ora dello stabilimento Europe/Rome
INSERT INTO plant_ref.shift_calendar
SELECT d::date, s.name,
       (d::date + s.start_time) AT TIME ZONE 'Europe/Rome',
       (d::date + s.start_time + interval '8 hours') AT TIME ZONE 'Europe/Rome'
FROM generate_series('2026-11-01'::date, '2026-11-30'::date, interval '1 day') AS d,
     (VALUES ('A', time '06:00'), ('B', time '14:00'), ('C', time '22:00')) AS s(name, start_time);

-- Disponibilità e guasti per turno e macchina
SELECT s.shift_date, s.shift_name, f.machine_id,
       ROUND(SUM(f.window_minutes) / 60.0, 2) AS monitored_hours,
       ROUND(100 * (1 - SUM(f.time_in_fault_sec) / NULLIF(SUM(f.window_minutes) * 60.0, 0))::numeric, 2) AS availability_pct,
       SUM(f.fault_count) AS fault_events
FROM ml_machine_features AS f
JOIN plant_ref.shift_calendar AS s
  ON f.window_start >= s.starts_at AND f.window_start < s.ends_at
WHERE NOT f.is_simulated
GROUP BY s.shift_date, s.shift_name, f.machine_id
ORDER BY s.shift_date, s.shift_name, f.machine_id;
```

Cambi turno che cadono su un multiplo della durata della finestra (06:00, 14:00, 22:00 con
finestre di 5 minuti) assegnano ogni finestra a un solo turno. Con altri orari, una finestra a
cavallo del cambio viene contata nel turno in cui inizia.

## Ordini di produzione

Una finestra appartiene a un ordine quando inizia dentro l'intervallo dell'ordine sulla stessa
macchina. L'esempio stima anche i pezzi prodotti da un canale aggiuntivo `parts_per_min`, per le
macchine che lo inviano:

```sql
SELECT o.order_id, o.article, o.machine_id,
       COUNT(*) AS windows,
       ROUND(AVG(f.primary_metric_mean)::numeric, 1) AS avg_primary,
       SUM(f.fault_count) AS fault_events,
       ROUND(SUM((f.custom_metrics_json ->> 'parts_per_min')::numeric * f.window_minutes)) AS estimated_parts
FROM plant_ref.production_orders AS o
JOIN ml_machine_features AS f
  ON f.machine_id = o.machine_id
 AND f.window_start >= o.started_at
 AND f.window_start < o.ended_at
 AND NOT f.is_simulated
GROUP BY o.order_id, o.article, o.machine_id
ORDER BY o.order_id;
```

La risoluzione è la durata della finestra: un ordine più breve di una finestra, oppure orari di
inizio e fine che non cadono sui limiti delle finestre, vengono abbinati solo in modo
approssimato. Con ordini brevi usare finestre di 1 minuto (**Finestra di aggregazione** in
Configurazione Job, applicata dal successivo riavvio del server).

## Fusi orari

- `window_start` è un `TIMESTAMPTZ`: l'istante è esatto e PostgreSQL lo mostra nel fuso orario
  della sessione.
- La colonna `dt` di `ml_machine_features` è la data **UTC** della finestra. Le viste
  giornaliere e mensili (`vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) tagliano invece
  il giorno alla mezzanotte dello stabilimento: il loro `dt` è il giorno in `PLANT_TIMEZONE`,
  indicato nella colonna `time_zone`. Con il valore predefinito `UTC` coincidono. Imposta
  `PLANT_TIMEZONE` (per esempio `Europe/Rome`) prima dei primi report: in UTC la prima o le prime
  due ore di un giorno italiano appartengono al giorno precedente.
- Per le tue query per giorno locale su `ml_machine_features`, aggrega sulla data locale:

```sql
SELECT (window_start AT TIME ZONE 'Europe/Rome')::date AS local_day,
       machine_id,
       ROUND(100 * (1 - SUM(time_in_fault_sec) / NULLIF(SUM(window_minutes) * 60.0, 0))::numeric, 2) AS availability_pct,
       SUM(fault_count) AS fault_events
FROM ml_machine_features
WHERE NOT is_simulated
GROUP BY 1, 2
ORDER BY 1, 2;
```

- Funzioni come `date_trunc('hour', window_start)` usano il fuso orario della sessione.
  Impostarlo in modo esplicito nelle query pianificate (`SET TIME ZONE 'Europe/Rome';`), così i
  risultati non dipendono dal client.
- Tenere le colonne temporali delle proprie tabelle come `TIMESTAMPTZ`. Un `TIMESTAMP` senza fuso
  orario viene letto nel fuso della sessione ed è ambiguo al cambio dell'ora legale.

!!! note "Stato"
    Disponibilità, conteggio dei guasti e tempo in guasto dipendono dallo stato macchina inviato
    con ogni lettura. L'edge gateway lo invia solo per le connessioni con un tag associato a
    `state` (vedi [Panoramica](overview.md#limiti-da-conoscere-prima-di-iniziare)); le letture
    senza stato non vengono conteggiate, e `availability_pct` vale null per le finestre che non
    ne hanno.
