---
source: reference/observability.md
source_hash: 60d73bd21bc4
---
# Osservabilità

Gli endpoint di stato e le metriche Prometheus del server PLCLake. Come usarli nel lavoro di tutti
i giorni, con condizioni di allarme e log, è descritto in [Gestione operativa](../guides/operations.md).

## Endpoint di stato

Nessuno richiede una credenziale.

| Endpoint | Uso | Risposta |
| --- | --- | --- |
| `/healthz` | Liveness probe | 200 con `status: alive` finché il processo è in funzione; il database non viene verificato |
| `/readyz` | Readiness probe | 200 con `status: ready`, `storageMode` e `dbConnected`; 503 con `status: database_unavailable` quando un database configurato non risponde, oppure `status: shutting_down` durante l'arresto |
| `/api/v1/health` | Pagine di stato, script | Versione, ambiente, stato dell'archiviazione, id e stato dell'ultima run |
| `/api/v1/version` (anche `/version`) | Inventario | Versione, contratto API, commit e data della build, id del sito |

`/readyz` si limita a un ping al database, quindi si può chiamare ogni pochi secondi. Senza
`DATABASE_URL` il server lavora su file locali e `/readyz` risponde 200 con
`storageMode: file-fallback`.

## Endpoint delle metriche

`/metrics` e `/api/v1/metrics` servono la stessa esposizione testuale Prometheus. Se richiedano
una credenziale dipende da `METRICS_AUTH_REQUIRED`, ed è per questo che la tabella delle
operazioni non mostra uno scope:

| `METRICS_AUTH_REQUIRED` | `NODE_ENV=production` | Altri ambienti |
| --- | --- | --- |
| non impostata | Credenziale richiesta | Aperto |
| `true` | Credenziale richiesta | Credenziale richiesta |
| `false` | Aperto | Aperto |

Quando è richiesta, l'endpoint accetta le stesse credenziali delle operazioni API con scope
`read` o `edge`, inviate come `Authorization: Bearer` (l'impostazione abituale di Prometheus)
oppure come `X-API-Key`:

- una chiave macchina o una chiave d'ambiente di qualsiasi scope (`edge`, `read` o `admin`);
- una sessione della console di qualsiasi ruolo, o un utente autenticato tramite il proxy di
  identità;
- un token API personale con scope `read`, `edge` o `admin`. Come sull'API, il token non ha più
  di quanto abbia il ruolo attuale del proprietario: un token con il solo scope `admin` smette di
  funzionare su `/metrics` quando il proprietario perde il ruolo `admin` o `operator`.

Una credenziale mancante, sconosciuta, scaduta o revocata riceve 401; un token valido senza uno
scope utilizzabile riceve 403. Con `METRICS_AUTH_REQUIRED=true` la credenziale è richiesta anche
dove l'autenticazione dell'API è disattivata (fuori produzione).

In produzione imposta `METRICS_AUTH_REQUIRED=false` solo quando l'endpoint è raggiungibile
soltanto dallo scraper.

## Metriche

Ogni metrica ha l'etichetta `site_id`, presa da `PLANT_SITE_ID`. Note per la lettura:

- `telemetry_plant_oee_availability_pct` e `telemetry_plant_fault_windows_total` sono calcolate a
  ogni lettura dalle finestre di feature dell'ultimo snapshot della run, non dal database. La
  disponibilità è la quota del tempo delle finestre non trascorsa in `FAULT`, come nella
  [vista dei KPI giornalieri](dataset-schema.md#viste-bi).
- L'etichetta `route` di `telemetry_http_requests_total` è il percorso della richiesta con gli id
  sostituiti da `:id`; il numero di serie per route è limitato e i percorsi oltre il limite sono
  contati sotto `/other`. `status_class` vale `2xx`, `4xx`, `5xx` e così via.
- `telemetry_http_request_duration_ms` è un unico istogramma per tutte le route (i bucket
  nell'etichetta `le`).
- I contatori ripartono da zero a ogni riavvio del server; usa `rate()` o `increase()`.

<!-- BEGIN GENERATED: metrics -->

| Metrica | Tipo | Etichette | Descrizione |
| --- | --- | --- | --- |
| `telemetry_process_uptime_seconds` | gauge | `site_id` | Tempo di attività del processo della piattaforma, in secondi |
| `telemetry_process_memory_rss_bytes` | gauge | `site_id` | Memoria residente (RSS), in byte |
| `telemetry_process_heap_used_bytes` | gauge | `site_id` | Heap V8 in uso, in byte |
| `telemetry_db_connected` | gauge | `site_id` | Stato della connessione a PostgreSQL (1 = connesso, 0 = fallback su file) |
| `telemetry_active_connections_total` | gauge | `site_id` | Connessioni OT/PLC configurate |
| `telemetry_feature_rows_stored` | gauge | `site_id` | Finestre di feature attualmente memorizzate |
| `telemetry_plant_oee_availability_pct` | gauge | `site_id` | Disponibilità sulle ultime finestre, calcolata dalle letture con uno stato macchina noto (assente quando nessuno stato è noto) |
| `telemetry_plant_fault_windows_total` | gauge | `site_id` | Ultime finestre di feature anomale o in guasto osservate |
| `telemetry_events_ingested_total` | counter | `site_id` | Totale degli eventi di telemetria validi acquisiti tramite API |
| `telemetry_events_quarantined_total` | counter | `site_id` | Totale degli eventi di telemetria malformati messi in quarantena |
| `telemetry_audit_log_entries` | gauge | `site_id` | Voci di audit conservate (tabella PostgreSQL, o il file locale senza database), aggiornate al massimo ogni ora |
| `telemetry_persistence_failures_total` | counter | `site_id`, `store` | Scritture durevoli fallite, per archivio (audit_log, audit_retention, auth_users, role_permissions, api_tokens; con il suffisso _file per i file locali che sono l'unico archivio senza PostgreSQL); i dati possono andare persi |
| `telemetry_alerts_dispatched_total` | counter | `site_id`, `channel`, `status` | Totale degli invii di notifica tentati, per canale e stato |
| `telemetry_http_requests_total` | counter | `site_id`, `method`, `route`, `status_class` | Totale delle richieste HTTP gestite, per metodo, route e classe di stato |
| `telemetry_http_request_duration_ms` | histogram | `site_id`, `le` | Istogramma della latenza delle richieste HTTP, in millisecondi |

<!-- END GENERATED -->
