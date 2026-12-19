---
source: reference/configuration.md
source_hash: 818ec90109ce
---
# Configurazione

Le variabili d'ambiente del server PLCLake e del kit dell'edge gateway, come elencate nei loro
file `.env.example`. Per chi installa: quali valori impostare, quali sono obbligatori in
produzione e che cosa fa ciascuno.

## Come leggere le tabelle

- Le variabili sono raggruppate come nel file di esempio; ogni titolo in grassetto è una sezione
  del file.
- **Valore nell'esempio** è il valore con cui il file viene distribuito; una cella vuota indica
  una variabile impostata a vuoto. Nei file di esempio i segreti sono vuoti.
- "(commentata)" indica una variabile facoltativa, non impostata per impostazione predefinita; il
  valore mostrato è un esempio e la descrizione indica il valore predefinito, quando esiste.

Lo stack on-premise e il chart Helm prendono le stesse variabili del server dai propri file,
`deploy/onprem/.env.onprem.example` e i values del chart; vedi
[Installazione on-premise](../guides/deploy-on-premise.md) e
[Installazione su Kubernetes](../guides/deploy-kubernetes.md).

## Obbligatorie in produzione

Con `NODE_ENV=production` il server rifiuta di avviarsi, indicando la variabile, quando una di
queste verifiche non è soddisfatta:

| Variabile | Requisito |
| --- | --- |
| `AUTH_ADMIN_PASSWORD` | Almeno 12 caratteri |
| `SECRETS_ENCRYPTION_KEY` | Impostata (generala con `openssl rand -hex 32`) e mantenuta tra riavvii e aggiornamenti: token e segreti cifrati con un'altra chiave non sono più leggibili |
| `TRUST_PROXY_AUTH_SECRET` | Almeno 32 caratteri, quando `TRUST_PROXY_AUTH_HEADERS=true` |

In produzione alcune variabili non possono ridurre la sicurezza: `API_ENFORCE_AUTH=false` viene
ignorata (con un avviso nel log), gli utenti dimostrativi non vengono mai creati e `/metrics`
richiede una credenziale salvo `METRICS_AUTH_REQUIRED=false` (vedi
[Osservabilità](observability.md#endpoint-delle-metriche)). Anche i file Compose si fermano con
un messaggio esplicito quando manca una password necessaria, come `POSTGRES_PASSWORD`.

## Server

Da `.env.example` nella radice del repository. Il server legge le variabili del suo processo
all'avvio: Docker Compose le prende da `.env`, e anche `npm run dev` carica `.env` quando il file
esiste, senza sovrascrivere le variabili già esportate. Una modifica ha effetto dopo un riavvio.

<!-- BEGIN GENERATED: env-server -->

**Server**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP su cui il server è in ascolto, su tutte le interfacce di rete (predefinita 3000). |
| `NODE_ENV` | `development` | Modalità di esecuzione: `production` rende obbligatoria l'autenticazione API, attiva i controlli di avvio previsti per la produzione e serve la console compilata da dist/; qualsiasi altro valore, o nessun valore, avvia la modalità di sviluppo con il dev server di Vite. |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `DATABASE_URL` |  | Stringa di connessione a PostgreSQL (versione 16 o successiva); vuota: il server conserva il proprio stato nei file locali .state/*.json (sviluppo); se impostata, il server si arresta all'avvio quando il database resta irraggiungibile. Esempio: `postgres://mlops:<strong-password>@localhost:5432/machine_logs` |
| `DATABASE_SSL` | `false` | true: connessione a PostgreSQL su TLS, usato anche quando DATABASE_URL contiene un sslmode diverso da disable, allow o prefer (predefinito false). |
| `DATABASE_POOL_MAX` | `10` | Numero massimo di connessioni nel pool PostgreSQL del server (predefinito 10). |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `true` (commentata) | Con TLS attivo, false disattiva la verifica del certificato del server PostgreSQL (predefinito true); lasciarla attiva e impostare DATABASE_SSL_CA_FILE per una CA privata. |
| `DATABASE_SSL_CA_FILE` | (commentata) | Percorso del bundle CA in formato PEM che verifica il certificato del server PostgreSQL quando TLS è attivo, per una CA privata come CloudNativePG (non impostata: le CA predefinite di Node.js). |
| `DATABASE_CONNECT_RETRIES` | `10` (commentata) | Tentativi di connessione all'avvio, con un'attesa crescente fino a 5 secondi tra l'uno e l'altro, prima che il server si arresti con un errore (predefinito 10). |

**Autenticazione API**

In produzione ogni route API che richiede uno scope esige una credenziale. Fuori produzione questo avviene solo con API_ENFORCE_AUTH=true o con l'impostazione strict dei token nella console. I tre token sono chiavi d'ambiente, accettate come "Authorization: Bearer" o X-API-Key insieme alle chiavi API gestite nella console, da preferire.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `API_ENFORCE_AUTH` | `false` | true: richiede una credenziale (Bearer, X-API-Key o X-Gateway-Token) su ogni route API che richiede uno scope e blocca su strict l'impostazione dei token nella console; ignorata in produzione, dove questo avviene sempre (predefinito false). |
| `API_ADMIN_TOKEN` |  | Chiave d'ambiente con scope admin (vuota: nessuna). |
| `API_READ_TOKEN` |  | Chiave d'ambiente con scope read (vuota: nessuna); il Prometheus incluso nello stack la invia a /metrics. |
| `EDGE_GATEWAY_TOKEN` |  | Chiave d'ambiente con scope edge, usata dagli edge gateway per l'acquisizione e la sincronizzazione della configurazione (vuota: nessuna). |
| `SECRETS_ENCRYPTION_KEY` |  | Chiave master che cifra i segreti salvati (password SMTP, segreto di firma del webhook, digest dei token API): 64 caratteri esadecimali (openssl rand -hex 32) o una passphrase; obbligatoria in produzione e da conservare tra un riavvio e l'altro; vuota fuori produzione: viene generata una chiave in .state/.master.key. |

**Rete e verifiche di raggiungibilità**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `CORS_ORIGIN` |  | Origini ammesse per le richieste cross-origin, separate da virgole (vuota: solo la stessa origine); `*` vale solo per i percorsi non API. |
| `ALLOW_LOOPBACK_PROBE` | `false` | true: consente alle sonde delle connessioni e ai webhook di notifica di raggiungere indirizzi di loopback (localhost, 127.0.0.0/8, ::1), ad esempio un simulatore PLC locale (predefinito false). |
| `SEED_DEMO_CONNECTIONS` | `false` | true: aggiunge tre connessioni di impianto di esempio, con indirizzi inesistenti, a un archivio delle connessioni nuovo; ignorata in produzione e quando l'archivio delle connessioni esiste già (predefinito false). |

**Canali di notifica**

Impostazioni iniziali dei canali email e webhook. Valgono solo finché lo stato delle notifiche non viene salvato per la prima volta (una modifica di canali, regole o eventi nella console, oppure la prima notifica generata): da quel momento si usano le impostazioni salvate e le modifiche qui non hanno effetto. Fa eccezione SMTP_TLS_REJECT_UNAUTHORIZED, letta a ogni connessione.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SMTP_HOST` |  | Host del relay SMTP; un valore non vuoto attiva il canale email (vuota: canale disattivato). Stack Docker rapido: lasciarla vuota per usare il servizio `mailpit`; con npm e un Mailpit locale, usare 127.0.0.1. |
| `SMTP_PORT` | `1025` | Porta del relay SMTP (predefinita 1025, la porta di Mailpit). |
| `SMTP_SECURE` | `false` | true: TLS implicito fin dal primo byte (di solito porta 465); false: connessione in chiaro, portata su TLS con STARTTLS quando il relay lo offre (predefinito false). |
| `SMTP_USER` |  | Nome utente per l'autenticazione SMTP (vuota: nessuna autenticazione). |
| `SMTP_PASS` |  | Password per l'autenticazione SMTP, salvata cifrata con SECRETS_ENCRYPTION_KEY. |
| `SMTP_FROM` | `alerts@telemetry.plant.local` | Indirizzo mittente delle email di notifica (predefinito alerts@telemetry.plant.local). |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (commentata) | false: accetta un certificato del relay non verificabile, sia con TLS implicito sia con STARTTLS (predefinito true); solo per un relay interno con certificato autofirmato. |
| `ALERT_EMAIL_TO` | `maintenance@plant.local` | Destinatari delle email di notifica, separati da virgole (predefinito maintenance@plant.local). |
| `MAILPIT_UI_URL` |  | URL di base di Mailpit (interfaccia web e API), interrogato dal server per la casella di posta di test della console (predefinito http://localhost:8025); stack Docker rapido: lasciarla vuota per usare http://mailpit:8025. |
| `ALERT_WEBHOOK_URL` |  | URL che riceve ogni evento di notifica come POST JSON; un valore non vuoto attiva il canale webhook (vuota: canale disattivato). |
| `ALERT_WEBHOOK_SECRET` |  | Segreto che firma il corpo di ogni webhook con HMAC-SHA256 nell'header X-Telemetry-Signature (vuota: nessuna firma); salvato cifrato. |

**Utenti e proxy di identità**

Gli account predefiniti vengono creati una sola volta, quando l'archivio degli utenti è vuoto (primo avvio): le modifiche successive ad AUTH_ADMIN_EMAIL o alle password non cambiano gli account esistenti. Le password generate fuori produzione vengono scritte una sola volta in .state/initial-credentials.txt (leggibile solo dal proprietario), mai nel log.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `AUTH_ADMIN_EMAIL` | `admin@plant.local` | Indirizzo email, usato per l'accesso, dell'account amministratore predefinito (predefinito admin@plant.local). |
| `AUTH_ADMIN_PASSWORD` |  | Password dell'account amministratore predefinito, usata solo per crearlo su un'installazione vuota: lì è obbligatoria in produzione; se impostata, almeno AUTH_PASSWORD_MIN_LENGTH caratteri (predefinito 12, controllati a ogni avvio in produzione); vuota fuori produzione: viene generata una password casuale. |
| `AUTH_SEED_DEMO_USERS` | `false` | true: crea anche gli account demo operator@plant.local (ruolo operator) e controller@plant.local (ruolo viewer); ignorata in produzione (predefinito false). |
| `AUTH_DEMO_OPERATOR_PASSWORD` | (commentata) | Password dell'account demo operator (non impostata: viene generata una password casuale). |
| `AUTH_DEMO_VIEWER_PASSWORD` | (commentata) | Password dell'account demo viewer (non impostata: viene generata una password casuale). |
| `TRUST_PROXY_AUTH_HEADERS` | `false` | true: accetta l'identità indicata nell'header X-Auth-Request-Email o X-Forwarded-Email da un proxy di autenticazione (ad esempio oauth2-proxy) sulle richieste che portano TRUST_PROXY_AUTH_SECRET; le email sconosciute ricevono il ruolo viewer (predefinito false). |
| `TRUST_PROXY_AUTH_SECRET` | (commentata) | Segreto di almeno 32 caratteri che il proxy di autenticazione invia nell'header X-PLCLake-Proxy-Secret; obbligatorio in produzione quando TRUST_PROXY_AUTH_HEADERS=true. |
| `TRUST_PROXY` | `false` | Impostazione trust proxy di Express: numero di hop, true/false o sottoreti fidate (ad esempio loopback,10.0.0.0/8); impostarla dietro un ingress o un reverse proxy, così limiti di frequenza, IP del registro di audit e riconoscimento di HTTPS vedono il client reale (predefinito false). |

**Accesso, sessioni e password**

Ogni impianto può allineare queste regole alla propria politica di sicurezza. Un valore fuori dall'intervallo ammesso ferma il server all'avvio invece di essere sostituito da un valore predefinito.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `AUTH_LOGIN_NOTICE` | `Authorized personnel only. Activity is recorded.` (commentata) | Testo mostrato nella pagina di accesso prima del login, per esempio un'informativa d'uso; \n per andare a capo, al massimo 2000 caratteri (vuoto: nessuno). |
| `AUTH_SESSION_IDLE_MINUTES` | `30` (commentata) | Minuti senza attività di tastiera o mouse dopo i quali la console disconnette l'utente, 0 per disattivare, al massimo 1440 (predefinito 30). |
| `AUTH_SESSION_TTL_HOURS` | `12` (commentata) | Durata massima di una sessione della console in ore, qualunque sia l'attività, da 1 a 168 (predefinito 12). |
| `AUTH_PASSWORD_MIN_LENGTH` | `12` (commentata) | Lunghezza minima delle password degli utenti, compresa AUTH_ADMIN_PASSWORD, da 12 a 128 (predefinito 12). |
| `AUTH_LOGIN_FREE_ATTEMPTS` | `5` (commentata) | Accessi falliti su un account dopo i quali ogni tentativo successivo deve attendere, da 1 a 50 (predefinito 5). |
| `AUTH_LOGIN_MAX_DELAY_SEC` | `900` (commentata) | Attesa massima tra due tentativi di accesso su un account, in secondi, da 1 a 86400 (predefinito 900); l'attesa raddoppia a ogni errore fino a questo valore. |
| `PLCLAKE_DISABLED_FEATURES` | `simulation,mail-inbox,api-docs,sandbox-keys` (commentata) | Funzioni facoltative da spegnere, separate da virgole: simulation (simulazione dal vivo del banco di lavoro), mail-inbox (lettura della casella di prova Mailpit; i controlli SMTP restano), api-docs (riferimento interattivo dell'API, caricato da una CDN), sandbox-keys (chiavi di un'ora per provare l'API); un nome sconosciuto ferma il server (predefinito: nessuna, tutte attive). |

**Osservabilità e log**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PLANT_SITE_ID` | `plant-01` | Identificativo del sito scritto nei log, nelle metriche, nelle sonde di salute e nelle righe di feature simulate (predefinito plant-01, al massimo 64 caratteri). |
| `PLANT_TIMEZONE` | `Europe/Rome` (commentata) | Fuso orario dello stabilimento, un nome IANA come Europe/Rome (predefinito UTC). I dati restano salvati in UTC; la console mostra gli orari in questo fuso, le viste BI giornaliere tagliano il giorno alla sua mezzanotte e le e-mail di alert ne riportano l'ora. Un nome sconosciuto blocca l'avvio del server. Si cambia con un riavvio. |
| `LOG_LEVEL` | `info` | Livello minimo dei log JSON: debug, info, warn o error (predefinito info, usato anche per qualsiasi altro valore). |
| `METRICS_AUTH_REQUIRED` | (commentata) | true: /metrics richiede una credenziale read, edge o admin (Bearer o X-API-Key); false: /metrics è aperto; non impostata: la credenziale è richiesta solo con NODE_ENV=production. |
| `AUDIT_RETENTION_DAYS` | `0` (commentata) | Giorni di conservazione di una voce di audit, da 0 a 3650; le voci più vecchie vengono cancellate all'avvio e poi ogni ora, e ogni cancellazione viene a sua volta registrata; 0 conserva tutte le voci (predefinito 0). Allinearlo alla politica di conservazione dei registri dell'impianto prima di impostarlo. |

**Reti di impianto offline**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SCALAR_CDN_URL` |  | URL di un bundle standalone di @scalar/api-reference ospitato internamente, per il riferimento API su /api/v1/docs (vuota: la CDN Scalar predefinita). |

**Contropressione di ingestione**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `INGEST_MAX_PENDING_WRITES` | `64` (commentata) | Numero massimo di scritture concorrenti in coda su PostgreSQL per le finestre di feature prima che POST /api/v1/ingest/batch risponda con 503 e Retry-After (predefinito 64, intervallo da 1 a 10000). |
| `INGEST_MAX_EVENT_AGE_DAYS` | `30` (commentata) | Età massima di una lettura accettata, in giorni (predefinito 30, 0 disattiva il controllo per le importazioni storiche). Le letture più vecchie finiscono in quarantena come timestamp_too_old: un gateway con l'orologio ripartito dal 1970 o dal 2000 dopo un blackout riempirebbe altrimenti finestre di quell'anno. |

**Catalogo dataset cold tier**

Connessione opzionale a Garage S3 o storage compatibile S3 per l'archivio storico, usata da GET /api/v1/datasets e GET /api/v1/datasets/:id/download. Se non impostata, il server espone e genera gli snapshot nella directory confinata dell'archivio cold locale.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | (commentata) | URL di base dell'endpoint Garage S3 o compatibile S3 che ospita le partizioni Parquet compattate (vuota: catalogo cold S3 disattivato). |
| `S3_COLD_BUCKET` | (commentata) | Nome del bucket su S3_COLD_ENDPOINT che conserva i dataset Parquet cold (vuota: catalogo cold S3 disattivato). |
| `S3_COLD_REGION` | `garage` (commentata) | Regione AWS SigV4 per S3_COLD_ENDPOINT (predefinita garage). |
| `S3_COLD_ACCESS_KEY` | (commentata) | Access key ID usata per firmare con AWS SigV4 le richieste verso S3_COLD_ENDPOINT (vuota: catalogo cold S3 disattivato). |
| `S3_COLD_SECRET_KEY` | (commentata) | Secret access key usata per firmare con AWS SigV4 le richieste verso S3_COLD_ENDPOINT (vuota: catalogo cold S3 disattivato). |
| `S3_COLD_PREFIX` | (commentata) | Prefisso opzionale delle chiavi applicato durante l'elenco dei dataset cold in S3_COLD_BUCKET (vuota: radice del bucket). |
| `COLD_ARCHIVE_DIR` | `.state/cold-archive` (commentata) | Directory locale confinata usata per gli snapshot cold NDJSON/CSV creati tramite POST /api/v1/datasets/snapshot (predefinita .state/cold-archive). |

**Stack Docker Compose**

Lette da docker-compose.yml nella radice del repository, non dal server. Lo stack gira in modalità produzione: Compose si ferma con un messaggio quando manca POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD, AUTH_ADMIN_PASSWORD o SECRETS_ENCRYPTION_KEY.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_PASSWORD` |  | Password dell'utente PostgreSQL mlops, usata anche nella stringa di connessione del server e da Grafana; obbligatoria; applicata solo quando viene creato il volume del database. |
| `GRAFANA_ADMIN_PASSWORD` |  | Password dell'account amministratore di Grafana; obbligatoria. |
| `GRAFANA_ADMIN_USER` | `admin` (commentata) | Nome utente dell'account amministratore di Grafana (predefinito admin). |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Indirizzo su cui ogni servizio dello stack pubblica le proprie porte (predefinito 127.0.0.1); impostare l'indirizzo LAN del server solo se PostgreSQL, Mailpit, Prometheus e Grafana devono essere raggiungibili da altri host. |
| `PLCLAKE_APP_BIND_ADDR` | (commentata) | Indirizzo su cui viene pubblicata la sola console (porta 3000), ad esempio 0.0.0.0 o l'indirizzo LAN del server (predefinito: PLCLAKE_BIND_ADDR). |

<!-- END GENERATED -->

## Kit dell'edge gateway

Da `project_repo/machine-logs-ml-pipeline/.env.example`, usato dallo stack locale del kit
(collector dell'edge gateway, simulatore, dataset builder, archiviazione a oggetti). L'installer
on-premise del kit, `project_repo/machine-logs-ml-pipeline/deploy/on-premise/install-onprem.sh`,
scrive un proprio `deploy/on-premise/.env` (nella stessa cartella) con segreti generati; vedi
[Edge gateway](../guides/edge-gateway.md).

<!-- BEGIN GENERATED: env-edge -->

**Stack**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` (commentata) | Indirizzo su cui ogni servizio di docker-compose.yml pubblica le proprie porte (predefinito 127.0.0.1); lo stack usa credenziali di sviluppo locale, quindi lasciarlo sul loopback. |

**Buffer di oggetti sull'edge (RustFS, compatibile S3)**

Riceve i segmenti di telemetria grezza e i record in quarantena caricati dal simulatore. docker-compose.yml passa direttamente endpoint e chiavi al simulatore e al dataset builder: S3_ENDPOINT, S3_ACCESS_KEY e S3_SECRET_KEY valgono solo per i moduli Python eseguiti fuori da Compose.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `RUSTFS_ACCESS_KEY` |  | Access key root di RustFS, usata anche dal simulatore e dal dataset builder (predefinita in docker-compose.yml: rustfsadmin). |
| `RUSTFS_SECRET_KEY` |  | Secret key root di RustFS, usata anche dal simulatore e dal dataset builder (predefinita in docker-compose.yml: rustfsadmin). |
| `S3_RAW_BUCKET` | `machine-raw` | Bucket in cui il simulatore carica i segmenti di telemetria grezza (predefinito machine-raw). |
| `S3_QUARANTINE_BUCKET` | `machine-quarantine` | Bucket dei record in quarantena: il simulatore lo scrive sul buffer hot, il dataset builder sul cold tier (predefinito machine-quarantine). |
| `S3_ENDPOINT` | (commentata) | Endpoint S3 del buffer hot (non impostata: nessun caricamento); docker-compose.yml lo imposta a http://rustfs:9000. |
| `S3_ACCESS_KEY` | (commentata) | Access key del buffer hot; docker-compose.yml la imposta da RUSTFS_ACCESS_KEY. |
| `S3_SECRET_KEY` | (commentata) | Secret key del buffer hot; docker-compose.yml la imposta da RUSTFS_SECRET_KEY. |

**Archivio storico a oggetti (Garage, compatibile S3)**

Riceve il dataset Parquet e il file di quarantena caricati dal dataset builder. docker-compose.yml avvia Garage ma non ne crea layout, chiave e bucket: nello stack on-premise lo fa deploy/on-premise/install-onprem.sh.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | `http://garage-cold:3900` | Endpoint S3 del cold tier (archivio storico) per il dataset builder (predefinito in docker-compose.yml: http://garage-cold:3900); non impostata: il builder carica sul buffer hot con le sue chiavi. |
| `GARAGE_ACCESS_KEY` |  | Access key del dataset builder su Garage, passata come S3_COLD_ACCESS_KEY; formato Garage: GK seguito da 24 caratteri esadecimali; scripts/dev-up.sh la genera se vuota. |
| `GARAGE_SECRET_KEY` |  | Secret key del dataset builder su Garage, passata come S3_COLD_SECRET_KEY; formato Garage: 64 caratteri esadecimali; scripts/dev-up.sh la genera se vuota. |
| `GARAGE_RPC_SECRET` |  | Segreto RPC del cluster Garage, 64 caratteri esadecimali (openssl rand -hex 32); obbligatorio: senza, Garage non si avvia. |
| `S3_COLD_BUCKET` | `machine-ml-cold` | Bucket del dataset Parquet sul cold tier (predefinito machine-ml-cold). |
| `S3_COLD_ACCESS_KEY` | (commentata) | Access key del cold tier per il dataset builder eseguito fuori da Compose (docker-compose.yml la imposta da GARAGE_ACCESS_KEY); ignorata quando S3_COLD_ENDPOINT non è impostata. |
| `S3_COLD_SECRET_KEY` | (commentata) | Secret key del cold tier per il dataset builder eseguito fuori da Compose (docker-compose.yml la imposta da GARAGE_SECRET_KEY); ignorata quando S3_COLD_ENDPOINT non è impostata. |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_USER` | `mlops` | Utente PostgreSQL dello stack, usato anche da Grafana e dal dataset builder (predefinito mlops). |
| `POSTGRES_PASSWORD` |  | Password di POSTGRES_USER (predefinita in docker-compose.yml: mlops, solo per lo sviluppo locale); applicata solo quando viene creato il volume del database. |
| `POSTGRES_DB` | `machine_logs` | Database delle tabelle di feature (predefinito machine_logs). |
| `PG_DSN` | (commentata) | Stringa di connessione con cui il dataset builder scrive (upsert) le finestre di feature; docker-compose.yml la costruisce dai valori POSTGRES_*; non impostata: il builder non scrive righe in PostgreSQL. |

**Grafana**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `GF_SECURITY_ADMIN_USER` | `admin` | Nome utente dell'account amministratore di Grafana (predefinito admin). |
| `GF_SECURITY_ADMIN_PASSWORD` |  | Password dell'account amministratore di Grafana; obbligatoria: senza, docker-compose.yml si ferma. |

**Simulatore**

Il servizio simulatore scrive telemetria sintetica di quattro macchine dimostrative, per lo sviluppo.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SIM_RATE_HZ` | `2.0` | Eventi al secondo scritti dal simulatore sull'insieme delle macchine (predefinito 2.0). |
| `SIM_ROTATE_MAX_LINES` | `2000` | Numero di righe dopo cui il simulatore ruota telemetry.jsonl in un segmento (predefinito 2000). |
| `SIM_MACHINES` | `M-01:line-01:plc-controller,M-02:line-01:cnc-mill,M-03:line-02:gas-flow-meter,M-04:line-03:power-meter` | Macchine simulate nel formato macchina:linea:tipo, separate da virgole, passate al simulatore con --machines (predefinito: le quattro macchine del valore di esempio, una per tipo di macchina). |

**Dataset builder**

Opzioni del servizio dataset-builder, passate da docker-compose.yml come opzioni della riga di comando. deploy/on-premise/docker-compose.onprem.yml passa solo BUILDER_PARTITION_LAYOUT, BUILDER_PARQUET_COMPRESSION e BUILDER_WATCH_INTERVAL_SEC.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `BUILDER_WINDOW_MINUTES` | `5` | Durata di una finestra di feature in minuti (predefinita 5). |
| `BUILDER_WATERMARK_LOOKBACK_MIN` | `15` | Minuti prima dell'ultimo evento elaborato che ogni esecuzione ricalcola, così gli eventi in ritardo aggiornano le loro finestre (predefinito 15). |
| `BUILDER_HORIZON_WINDOWS` | `1` | Numero di finestre in avanti considerate dall'etichetta will_fail_next_window (predefinito 1). |
| `BUILDER_TEMP_ANOMALY_C` | `82` | Limite di temperatura in °C delle finestre manifatturiere: un massimo superiore rende la finestra anomala, come Soglia Anomalia Termica nella Configurazione Job del server (predefinito 82); gli altri domini usano il limite del catalogo per il tipo di macchina. |
| `BUILDER_VIB_P95_THRESHOLD` | `3.5` | Limite di vibrazione p95 in mm/s delle finestre manifatturiere: un valore superiore rende la finestra anomala, come Soglia Vibrazioni p95 nella Configurazione Job del server (predefinito 3.5). |
| `BUILDER_WATCH_INTERVAL_SEC` | `30` | Secondi tra due esecuzioni del builder (predefinito in docker-compose.yml: 30); 0 esegue una sola volta e termina. |
| `BUILDER_PARTITION_LAYOUT` | `domain/dt` | Struttura delle cartelle dell'output Parquet: `domain/dt` produce `domain=<domain>/dt=<date>` (predefinita); qualsiasi altro valore produce `dt=<date>/machine_id=<machine>`. |
| `BUILDER_PARQUET_COMPRESSION` | `zstd` | Codec di compressione Parquet, ad esempio zstd (predefinito) o snappy. |
| `BUILDER_SEGMENT_RETENTION_HOURS` | `48` | Ore dopo cui i segmenti ruotati già elaborati vengono cancellati dal disco locale (predefinito 48). |

**Collector dell'edge gateway**

Lette dal collector dell'edge gateway, che docker-compose.yml non avvia. Nello stack on-premise vanno in deploy/on-premise/.env; i file a cui fanno riferimento vanno nella cartella deploy/on-premise/certs/, montata in sola lettura su /etc/edge-gateway/certs. Le credenziali dei dispositivi valgono per tutte le connessioni del gateway; lo stesso nome con `__<CONNECTION_ID>` in coda (maiuscolo, altri caratteri come _) ne imposta una per una sola connessione, ad esempio `EDGE_OPCUA_USERNAME__CONN_PLC_LINE01`, che lo stack on-premise legge da deploy/on-premise/edge-credentials.env.

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `EDGE_CONFIG_URL` |  | URL della configurazione edge della console, `https://<server>/api/v1/edge/config` (vuota: nessuna sincronizzazione, il gateway interroga le connessioni del proprio connections.json locale). |
| `EDGE_GATEWAY_TOKEN` |  | Chiave API con scope edge, inviata come Bearer token nelle richieste di sincronizzazione della configurazione e di acquisizione. |
| `EDGE_CONFIG_SYNC_SEC` | `30` (commentata) | Secondi tra due sincronizzazioni della configurazione da EDGE_CONFIG_URL (predefinito 30); la console non ha un'impostazione per questo valore. |
| `EDGE_INGEST_URL` | (commentata) | Endpoint di acquisizione dei batch, `https://<server>/api/v1/ingest/batch`; se impostata, il valore resta fisso e un URL di acquisizione inviato dalla console viene ignorato con un avviso delle impostazioni (non impostata: l'URL della console, altrimenti `http://localhost:3000/api/v1/ingest/batch`). |
| `EDGE_SPOOL_DB` | `/var/spool/edge-gateway/spool.db` (commentata) | Percorso dello spool (buffer locale) SQLite, il buffer store-and-forward (predefinito /var/spool/edge-gateway/spool.db). |
| `EDGE_GATEWAY_ID` | (commentata) | Identificativo di questo gateway, inviato con ogni lotto (da 8 a 64 lettere, cifre, `_`, `.`, `:`, `-`); la piattaforma accetta le letture di una macchina da un solo gateway alla volta e mette in quarantena come `duplicate_gateway` le copie di un secondo (non impostato: un identificativo casuale creato al primo avvio e conservato nel file `gateway-id` accanto allo spool). |
| `EDGE_SPOOL_MAX_MB` | `1024` (commentata) | Dimensione massima dello spool locale in MB; quando è pieno si eliminano prima le righe più vecchie (predefinito 1024, minimo 16); se impostata è bloccata in locale: una dimensione diversa inviata dalla console viene ignorata e segnalata come avviso di impostazione. |
| `EDGE_MAX_FLUSH_SEC` | `2` | Secondi massimi dedicati a svuotare lo spool locale in ogni ciclo di raccolta; almeno un batch viene sempre inviato (predefinito 2). |
| `EDGE_OPCUA_USERNAME` |  | Nome utente OPC UA per le connessioni con modalità di autenticazione username-password (obbligatorio in quella modalità). |
| `EDGE_OPCUA_PASSWORD` |  | Password OPC UA per le connessioni con modalità di autenticazione username-password. |
| `EDGE_OPCUA_CERT_PATH` |  | Percorso del certificato client OPC UA per la modalità di autenticazione x509-cert, ad esempio /etc/edge-gateway/certs/opcua-client.pem (obbligatorio in quella modalità: senza, la connessione fallisce in modo sicuro). |
| `EDGE_OPCUA_KEY_PATH` |  | Percorso della chiave privata del certificato client OPC UA per la modalità di autenticazione x509-cert, ad esempio /etc/edge-gateway/certs/opcua-client.key (obbligatorio in quella modalità). |
| `EDGE_OPCUA_SERVER_CERT_PATH` |  | Percorso del certificato fidato del server OPC UA (.der o .pem), usato per il pinning del certificato nella modalità di autenticazione x509-cert; obbligatorio in quella modalità, salvo che EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true. |
| `EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT` | `false` | true: nella modalità di autenticazione x509-cert senza pinning del certificato del server, accetta qualsiasi certificato del server; sconsigliato, rende possibile un attacco man-in-the-middle (predefinito false). |
| `EDGE_MQTT_USERNAME` |  | Nome utente del broker MQTT per le connessioni con modalità di autenticazione username-password (obbligatorio in quella modalità). |
| `EDGE_MQTT_PASSWORD` |  | Password del broker MQTT per le connessioni con modalità di autenticazione username-password. |
| `EDGE_MQTT_TLS` | `false` | true: connessione al broker MQTT su TLS; sulla porta 8883 TLS si usa sempre (predefinito false). |
| `EDGE_MQTT_CA_CERT` |  | Percorso del bundle CA che verifica il certificato del broker MQTT, per una CA privata, ad esempio /etc/edge-gateway/certs/mqtt-ca.pem (vuota: le CA di sistema). |
| `EDGE_HTTP_METER_TOKEN` |  | Bearer token inviato ai contatori HTTP REST con modalità di autenticazione bearer-token; su HTTP in chiaro la lettura viene rifiutata, salvo che EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true. |
| `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` | `false` | true: invia EDGE_HTTP_METER_TOKEN anche su HTTP in chiaro, ad esempio a un contatore senza TLS su un segmento OT isolato (predefinito false). |

<!-- END GENERATED -->
