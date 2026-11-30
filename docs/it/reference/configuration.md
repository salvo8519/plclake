---
source: reference/configuration.md
source_hash: 50f522895134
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

Da `.env.example` nella radice del repository, letto dal server all'avvio. Una modifica ha
effetto dopo un riavvio.

<!-- BEGIN GENERATED: env-server -->

**Server**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PORT` | `3000` |  |
| `NODE_ENV` | `development` |  |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `DATABASE_URL` |  | In sviluppo locale lasciare vuoto per usare il fallback automatico e atomico su .state/*.json. On-premise e in produzione, indicare l'istanza PostgreSQL 16+. Esempio: `postgres://mlops:<strong-password>@localhost:5432/machine_logs` |
| `DATABASE_SSL` | `false` |  |
| `DATABASE_POOL_MAX` | `10` |  |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | `true` (commentata) | Verifica del certificato del server quando TLS è attivo (predefinito: true). Lasciarla attiva; montare invece la CA. |
| `DATABASE_SSL_CA_FILE` | (commentata) | Bundle della CA usato per verificare il certificato del server PostgreSQL (CA privata, ad esempio CloudNativePG). |
| `DATABASE_CONNECT_RETRIES` | `10` (commentata) | Tentativi di connessione all'avvio prima di rinunciare (predefinito: 10). |

**Autenticazione API**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `API_ENFORCE_AUTH` | `false` | Con NODE_ENV=production l'autenticazione è SEMPRE obbligatoria (questa variabile non può disattivarla). Fuori produzione, impostare API_ENFORCE_AUTH=true per richiedere Bearer / X-API-Key / X-Gateway-Token su tutte le route. |
| `API_ADMIN_TOKEN` |  |  |
| `API_READ_TOKEN` |  |  |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `SECRETS_ENCRYPTION_KEY` |  | Chiave master AES-256-GCM per i segreti salvati (password SMTP, segreto di firma del webhook). In produzione generarla con: openssl rand -hex 32. Obbligatoria in produzione (senza, l'avvio fallisce). In sviluppo locale, se vuota, viene generata una chiave con permessi 0600 in .state/.master.key |

**Rete e verifiche di raggiungibilità**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `CORS_ORIGIN` |  | Allowlist CORS facoltativa, separata da virgole (vuota = solo stessa origine) |
| `ALLOW_LOOPBACK_PROBE` | `false` | Impostare a true solo per sondare un simulatore PLC locale su 127.0.0.1 / localhost |
| `SEED_DEMO_CONNECTIONS` | `false` | Solo per dimostrazioni: true aggiunge tre connessioni di impianto di esempio (con indirizzi inesistenti) a un archivio delle connessioni nuovo. Ignorata in produzione e quando le connessioni sono già state salvate. |

**Credenziali di campo dell'edge collector**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `EDGE_OPCUA_USERNAME` |  | Usate dal collector Python dell'edge gateway (edge_gateway.collector). |
| `EDGE_OPCUA_PASSWORD` |  |  |
| `EDGE_OPCUA_CERT_PATH` |  |  |
| `EDGE_OPCUA_KEY_PATH` |  |  |
| `EDGE_MQTT_USERNAME` |  |  |
| `EDGE_MQTT_PASSWORD` |  |  |
| `EDGE_MQTT_TLS` | `false` |  |
| `EDGE_MQTT_CA_CERT` |  |  |
| `EDGE_HTTP_METER_TOKEN` |  |  |

**Canali di notifica**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SMTP_HOST` | `127.0.0.1` | Con `npm run dev` in locale: 127.0.0.1 (Mailpit sull'host). Lo stack Docker rapido usa per impostazione predefinita il servizio `mailpit`: lì non impostare SMTP_HOST. |
| `SMTP_PORT` | `1025` |  |
| `SMTP_SECURE` | `false` |  |
| `SMTP_USER` |  |  |
| `SMTP_PASS` |  |  |
| `SMTP_FROM` | `alerts@telemetry.plant.local` |  |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (commentata) | Verifica del certificato TLS per i relay con TLS implicito e STARTTLS (predefinito: true). Impostare a false solo per un relay interno con certificato autofirmato. |
| `ALERT_EMAIL_TO` | `maintenance@plant.local` |  |
| `MAILPIT_UI_URL` | `http://localhost:8025` | Stack Docker rapido: non impostarla (il valore predefinito è http://mailpit:8025 all'interno della rete). |
| `ALERT_WEBHOOK_URL` |  |  |
| `ALERT_WEBHOOK_SECRET` |  |  |

**Utenti e proxy di identità**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `AUTH_ADMIN_EMAIL` | `admin@plant.local` |  |
| `AUTH_ADMIN_PASSWORD` |  | Obbligatoria in produzione (almeno 12 caratteri). Fuori produzione, se vuota, al primo avvio viene generata una password casuale, stampata una sola volta. |
| `AUTH_SEED_DEMO_USERS` | `false` | Gli account demo operator e viewer vengono creati solo fuori produzione e solo se impostata a true. |
| `AUTH_DEMO_OPERATOR_PASSWORD` | (commentata) | Password dell'account demo operator; se non impostata viene generata al primo avvio. |
| `AUTH_DEMO_VIEWER_PASSWORD` | (commentata) | Password dell'account demo viewer; se non impostata viene generata al primo avvio. |
| `TRUST_PROXY_AUTH_HEADERS` | `false` | Considera affidabili gli header di identità (X-Auth-Request-Email / X-Forwarded-Email) impostati da un proxy di autenticazione come oauth2-proxy. Richiede TRUST_PROXY_AUTH_SECRET (32 o più caratteri): il proxy deve inviarlo nell'header X-PLCLake-Proxy-Secret, così i client diretti non possono falsificare un'identità. |
| `TRUST_PROXY_AUTH_SECRET` | (commentata) | Segreto condiviso (32 o più caratteri) che il proxy di autenticazione invia come X-PLCLake-Proxy-Secret. |
| `TRUST_PROXY` | `false` | Impostazione trust proxy di Express: numero di hop, true/false o sottoreti fidate (ad esempio loopback,10.0.0.0/8). Impostarla quando il servizio è dietro un ingress o un reverse proxy, così limiti di frequenza e IP del registro di audit vedono i client reali. |

**Osservabilità e log**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `PLANT_SITE_ID` | `plant-01` |  |
| `LOG_LEVEL` | `info` |  |
| `METRICS_AUTH_REQUIRED` | (commentata) | /metrics richiede una credenziale quando vale true, oppure quando non è impostata e NODE_ENV=production: qualsiasi credenziale valida read, edge o admin (chiave macchina o d'ambiente, sessione della console, token API personale nei limiti del ruolo del proprietario), inviata come Authorization: Bearer o X-API-Key. Impostare false solo se l'endpoint è raggiungibile soltanto dallo scraper. |

**Reti di impianto offline**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SCALAR_CDN_URL` |  | URL interno facoltativo che ospita il bundle JS standalone di @scalar/api-reference per /api/docs. Lasciarlo vuoto per usare la CDN Scalar predefinita. |

**Stack Docker Compose**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_PASSWORD` |  | docker-compose.yml nella radice, modalità produzione: obbligatoria prima di `docker compose up`. |
| `GRAFANA_ADMIN_PASSWORD` |  |  |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | I servizi interni (PostgreSQL, Mailpit, Prometheus, Grafana) ascoltano per impostazione predefinita su 127.0.0.1. Impostare un indirizzo specifico (ad esempio l'IP LAN del server) solo se devono essere raggiungibili da altri host. |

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
| `ENV` | `local` |  |
| `SERVICE_NAME` | `machine-simulator` |  |

**Buffer di oggetti sull'edge (RustFS, compatibile S3)**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `RUSTFS_ACCESS_KEY` |  |  |
| `RUSTFS_SECRET_KEY` |  |  |
| `S3_RAW_BUCKET` | `machine-raw` |  |
| `S3_QUARANTINE_BUCKET` | `machine-quarantine` |  |
| `S3_ML_BUCKET` | `machine-ml` |  |
| `S3_ENDPOINT` | (commentata) | Endpoint S3 del buffer hot; docker-compose.yml lo imposta a http://rustfs:9000. |
| `S3_ACCESS_KEY` | (commentata) | Access key del buffer hot; docker-compose.yml la imposta da RUSTFS_ACCESS_KEY. |
| `S3_SECRET_KEY` | (commentata) | Secret key del buffer hot; docker-compose.yml la imposta da RUSTFS_SECRET_KEY. |

**Archivio storico a oggetti (Garage, compatibile S3)**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `S3_COLD_ENDPOINT` | `http://garage-cold:3900` |  |
| `GARAGE_ACCESS_KEY` |  | Formato delle chiavi Garage: access key GK + 24 caratteri esadecimali, secret key di 64 caratteri esadecimali |
| `GARAGE_SECRET_KEY` |  |  |
| `GARAGE_RPC_SECRET` |  | Obbligatoria per Garage (senza non si avvia): 64 caratteri esadecimali, openssl rand -hex 32 |
| `S3_COLD_BUCKET` | `machine-ml-cold` |  |
| `S3_COLD_ACCESS_KEY` | (commentata) | Access key del cold tier usata dal dataset builder; se S3_COLD_ENDPOINT non è impostata si usa S3_ACCESS_KEY. |
| `S3_COLD_SECRET_KEY` | (commentata) | Secret key del cold tier usata dal dataset builder. |

**PostgreSQL**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `POSTGRES_USER` | `mlops` |  |
| `POSTGRES_PASSWORD` |  |  |
| `POSTGRES_DB` | `machine_logs` |  |
| `PG_DSN` | (commentata) | Stringa di connessione usata dal dataset builder per scrivere (upsert) le finestre di feature; docker-compose.yml la costruisce dai valori POSTGRES_*. Se non impostata, il builder non scrive righe in PostgreSQL. |

**Grafana**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `GF_SECURITY_ADMIN_USER` | `admin` | Amministratore di provisioning (vuoto = valore predefinito per lo sviluppo locale) |
| `GF_SECURITY_ADMIN_PASSWORD` |  |  |

**Simulatore**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `SIM_RATE_HZ` | `2.0` |  |
| `SIM_ROTATE_MAX_LINES` | `2000` |  |
| `SIM_MACHINES` | `M-01:line-01:plc-controller,M-02:line-01:cnc-mill,M-03:line-02:gas-flow-meter,M-04:line-03:power-meter` |  |

**Dataset builder**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `BUILDER_WINDOW_MINUTES` | `5` |  |
| `BUILDER_WATERMARK_LOOKBACK_MIN` | `15` |  |
| `BUILDER_HORIZON_WINDOWS` | `1` |  |
| `BUILDER_WATCH_INTERVAL_SEC` | `30` |  |
| `BUILDER_PARTITION_LAYOUT` | `domain/dt` |  |
| `BUILDER_PARQUET_COMPRESSION` | `zstd` |  |
| `BUILDER_SEGMENT_RETENTION_HOURS` | `48` |  |

**Collector dell'edge gateway**

| Variabile | Valore nell'esempio | Descrizione |
| --- | --- | --- |
| `EDGE_CONFIG_URL` |  | Nello stack on-premise queste variabili vanno in deploy/on-premise/.env; i file indicati più sotto stanno in deploy/on-premise/certs/ (montata in sola lettura su /etc/edge-gateway/certs). |
| `EDGE_GATEWAY_TOKEN` |  |  |
| `EDGE_CONFIG_SYNC_SEC` | `30` (commentata) | Secondi tra due sincronizzazioni della configurazione da EDGE_CONFIG_URL (predefinito 30). Se impostata, il valore resta fisso: un intervallo inviato dalla console viene ignorato (segnalato come avviso delle impostazioni). |
| `EDGE_INGEST_URL` | (commentata) | URL dell'endpoint di acquisizione a cui il collector invia i batch. Se impostata, il valore resta fisso: un URL di acquisizione cambiato nella console viene ignorato (segnalato come avviso delle impostazioni). |
| `EDGE_SPOOL_DB` | `/var/spool/edge-gateway/spool.db` (commentata) | Percorso dello spool SQLite locale (buffer store-and-forward). |
| `EDGE_SPOOL_MAX_MB` | `1024` (commentata) | Dimensione massima dello spool locale in MB (predefinito 1024). |
| `EDGE_MAX_FLUSH_SEC` | `2` | Secondi massimi dedicati a svuotare lo spool locale in ogni ciclo di raccolta (predefinito 2). |
| `EDGE_OPCUA_USERNAME` |  | Le credenziali dei dispositivi qui sotto valgono per tutte le connessioni del gateway. Per dare a una connessione un valore proprio, imposta la stessa variabile con __<ID_CONNESSIONE> in coda (maiuscolo, altri caratteri come _), per esempio EDGE_OPCUA_USERNAME__CONN_PLC_LINE01 (stack on-premise: in deploy/on-premise/edge-credentials.env, letto dal servizio edge-gateway). OPC UA con auth_mode "username-password" |
| `EDGE_OPCUA_PASSWORD` |  |  |
| `EDGE_OPCUA_CERT_PATH` |  | OPC UA con auth_mode "x509-cert": entrambe obbligatorie, senza di esse la connessione fallisce in modo sicuro; ad esempio /etc/edge-gateway/certs/opcua-client.pem e /etc/edge-gateway/certs/opcua-client.key |
| `EDGE_OPCUA_KEY_PATH` |  |  |
| `EDGE_OPCUA_SERVER_CERT_PATH` |  | Modalità x509-cert: il certificato del server OPC UA (.der o .pem) è obbligatorio e viene usato per il pinning. |
| `EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT` | `false` | Deroga esplicita e sconsigliata: accetta qualsiasi certificato del server (possibile attacco man-in-the-middle). |
| `EDGE_MQTT_USERNAME` |  | Credenziali del broker MQTT; TLS si usa sulla porta 8883 o quando EDGE_MQTT_TLS=true |
| `EDGE_MQTT_PASSWORD` |  |  |
| `EDGE_MQTT_TLS` | `false` |  |
| `EDGE_MQTT_CA_CERT` |  | Bundle della CA per un broker con CA privata, ad esempio /etc/edge-gateway/certs/mqtt-ca.pem |
| `EDGE_HTTP_METER_TOKEN` |  | Bearer token del contatore HTTP REST (inviato solo su HTTPS, salvo che la variabile successiva sia true) |
| `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` | `false` |  |

<!-- END GENERATED -->
