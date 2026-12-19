---
source: guides/troubleshooting.md
source_hash: 22d72a59de80
---
# Risoluzione dei problemi

Problemi noti, raggruppati per dove si manifestano. Ogni voce riporta il sintomo, la causa e il
rimedio. I comandi presuppongono lo [stack on-premise](deploy-on-premise.md); sullo stack di
valutazione il servizio dell'app si chiama `app` invece di `plclake`.

## Installazione e avvio

### Compose si ferma con "required variable ... is missing a value"

**Causa.** Un valore obbligatorio è vuoto in `.env`. Il messaggio lo nomina, per esempio
`AUTH_ADMIN_PASSWORD`, `SECRETS_ENCRYPTION_KEY` o `POSTGRES_PASSWORD`. Con il file di
osservabilità attivo sono obbligatori anche `GRAFANA_ADMIN_PASSWORD` e `GRAFANA_DB_PASSWORD`.

**Rimedio.** Imposta il valore nel `.env` accanto al file Compose ed esegui di nuovo il comando.
Vedi [Installazione](../getting-started/installation.md#preparare-i-segreti-prima-del-primo-comando)
per generarlo.

### L'avvio con l'osservabilità fallisce sul file del segreto

**Causa.** `docker-compose.observability.yml` monta `secrets/metrics_token` (o il file indicato
in `PLCLAKE_METRICS_TOKEN_FILE`), e il file non esiste.

**Rimedio.** Crea il file con un token che abbia lo scope `read`, come descritto in
[Installazione on-premise](deploy-on-premise.md#osservabilita).

### Il container dell'app si riavvia di continuo

**Causa.** In produzione l'app rifiuta di partire con una configurazione non sicura. Il log
mostra `Refusing to start with insecure production configuration:` seguito dai motivi:
`AUTH_ADMIN_PASSWORD` più corta di 12 caratteri, `SECRETS_ENCRYPTION_KEY` vuota, oppure
`TRUST_PROXY_AUTH_HEADERS=true` senza un `TRUST_PROXY_AUTH_SECRET` di almeno 32 caratteri.

**Rimedio.** Leggi il motivo con `docker compose logs plclake`, correggi `.env` ed esegui
`docker compose up -d`.

### `/readyz` risponde 503 `database_unavailable`

**Causa.** L'app non raggiunge PostgreSQL: il database è fermo o ancora in avvio, oppure la
password in `.env` non è quella del ruolo del database. Il secondo caso segue un aggiornamento
dalla 1.0, o una modifica di `POSTGRES_PASSWORD` in `.env`: PostgreSQL applica quel valore solo
quando crea il volume. All'avvio l'app ritenta 10 volte (`DATABASE_CONNECT_RETRIES`) e poi
termina. Se PostgreSQL si ferma mentre l'app è in esecuzione, l'app resta attiva: l'ingestione
risponde 503 e i gateway tengono le letture nello spool, le pagine della console che leggono
i dati salvati mostrano un errore, e tutto riprende da solo quando il database torna.

**Rimedio.** Controlla `docker compose ps postgres` e `docker compose logs plclake`. Se la
password non corrisponde, rimetti in `.env` quella vecchia, avvia, poi ruotala con la procedura
di [Gestione operativa](operations.md#ruotare-la-password-del-database); dopo un aggiornamento
dalla 1.0 esegui `upgrade-1.0-to-1.1.sh`. Non usare mai `docker compose down -v`: cancella il
database.

### Chiavi API e segreti degli allarmi smettono di funzionare dopo un aggiornamento

**Sintomo.** Gateway e strumenti di BI ricevono 401, e-mail di allarme e webhook falliscono,
anche se le chiavi non sono state cambiate. All'avvio il log della piattaforma ha una riga di
errore che dice che chiavi API salvate, password SMTP o segreto del webhook non si possono
decifrare con la `SECRETS_ENCRYPTION_KEY` attuale.

**Causa.** `SECRETS_ENCRYPTION_KEY` è diversa dalla chiave con cui sono stati cifrati i segreti,
per esempio una chiave nuova generata durante un aggiornamento dalla 1.0, che usava
`/app/.state/.master.key`.

**Rimedio.** Rimetti la chiave originale: le chiavi e i segreti illeggibili restano conservati
così come sono, quindi tornano a funzionare all'avvio successivo. Per un'installazione 1.0, `upgrade-1.0-to-1.1.sh`
adotta la vecchia chiave; vedi
[Aggiornamento dalla 1.0 alla 1.1](operations.md#aggiornamento-dalla-10-alla-11). Se la chiave
originale è persa, emetti nuove chiavi e inserisci di nuovo i segreti SMTP e del webhook.

## Accesso e permessi

### L'accesso fallisce dopo aver cambiato `AUTH_ADMIN_PASSWORD` in `.env`

**Causa.** `AUTH_ADMIN_PASSWORD` crea il primo amministratore solo su un'installazione vuota; le
modifiche successive non toccano l'account esistente.

**Rimedio.** Accedi con la password con cui l'account è stato creato e cambiala in **Utenti**.
Se la password è persa, un altro amministratore può impostarne una nuova; il prodotto non ha
altre procedure di reimpostazione.

### L'accesso risponde 429

**Causa.** Sono arrivate più di 20 richieste di accesso al minuto dallo stesso indirizzo
client, oppure un account ha avuto più di 5 accessi falliti in un'ora e ora deve attendere prima
del tentativo successivo (2 secondi, poi il doppio fino a 15 minuti). La risposta contiene
`Retry-After`.

**Rimedio.** Attendi il tempo indicato e usa la password giusta; un accesso riuscito azzera il
conteggio. Se tutti gli utenti condividono lo stesso limite, l'app vede l'indirizzo del proxy e
non quello dei client: imposta `TRUST_PROXY` (vedi
[Indirizzi dei client](#tutti-i-client-compaiono-con-lindirizzo-del-proxy)).

### Una chiamata risponde 403

**Causa.** Alla credenziale manca lo scope o il permesso di ruolo richiesto dall'operazione. Il
messaggio dice quale:

- `Role 'operator' lacks the 'canWriteConfig' permission required by this operation.`: la
  matrice dei ruoli non concede quel permesso;
- `Role 'viewer' lacks required 'admin' scope.` oppure
  `Insufficient scope: credential has 'read' but endpoint requires 'admin'.`: la credenziale è
  di sola lettura;
- `Only administrators can ...`: utenti, token e matrice dei ruoli sono gestiti solo dal ruolo
  `admin`;
- `API key '...' lacks required 'edge' scope`: un token personale senza quello scope.

**Rimedio.** Usa una credenziale con lo scope richiesto, oppure chiedi a un amministratore di
cambiare il ruolo o la matrice in **Ruoli e Permessi**. I permessi di ogni operazione sono
elencati in [Credenziali e scope](../reference/credentials-and-scopes.md).

### Gli utenti del single sign-on hanno solo i diritti di viewer

**Causa.** Un'e-mail inviata dal proxy di autenticazione che non corrisponde a nessun account
attivo riceve il ruolo `viewer`.

**Rimedio.** Crea in **Utenti** l'account con la stessa e-mail e il ruolo giusto.

## Edge gateway e dati

### L'edge gateway riceve 401 o 403

**Sintomo.** Il log del gateway mostra `Ingest returned HTTP 401` (o 403) e `Config auto-sync
skipped`; `remaining_spool` cresce. Le letture restano nello spool.

**Causa.** 401: `EDGE_GATEWAY_TOKEN` manca, è scritta male, scaduta o revocata, oppure una
chiave macchina è stata ruotata dopo l'installazione del gateway. La variabile manca quando il
bundle è stato generato mentre la piattaforma non richiedeva una chiave e l'autenticazione è
stata attivata dopo (per esempio passando la piattaforma in produzione). 403: la chiave non ha
lo scope `edge`.

**Rimedio.** Inserisci in `edge-gateway.env` una chiave valida con lo scope `edge`
(`EDGE_GATEWAY_TOKEN='...'`) e riavvia il gateway con
`docker compose -f docker-compose.onprem.yml up -d`. Le letture accumulate vengono poi
consegnate.

### L'edge gateway non raggiunge la piattaforma

**Sintomo.** `Ingest unreachable; retained ... events in SQLite spool`, oppure HTTP 404.

**Causa.** L'URL di acquisizione è sbagliato, il nome della piattaforma non si risolve
sull'host del gateway, un firewall blocca la porta, oppure il certificato della piattaforma non
è fidato (`CERTIFICATE_VERIFY_FAILED`). Un 404 indica un percorso sbagliato: deve terminare con
`/api/v1/ingest/batch`.

**Rimedio.** Dall'host del gateway deve funzionare `curl -fsS <piattaforma>/api/v1/health`.
Un gateway installato dal bundle ha l'URL fissato: correggi `EDGE_INGEST_URL` (ed
`EDGE_CONFIG_URL`) in `edge-gateway.env` sull'host del gateway, poi esegui
`docker compose -f docker-compose.onprem.yml up -d`. Senza URL fissato, correggi **Target API
Batch Ingest** nella console. Per una CA interna imposta `SSL_CERT_FILE` (vedi
[Edge gateway](edge-gateway.md#indirizzo-della-piattaforma-e-chiave-del-gateway)). Il percorso
senza versione `/api/ingest/batch` funziona ancora ma è deprecato, con data di fine al 31
dicembre 2026.

### Il log del ciclo mostra `settings_warnings`

**Causa.** Il gateway non ha applicato un'impostazione della console. Il caso più frequente:
`ingest_api_url ... ignored: the ingest URL is pinned locally by --ingest-url/EDGE_INGEST_URL`.
Il bundle imposta `EDGE_INGEST_URL`, quindi il gateway mantiene quell'URL. `sync_interval_sec ...
ignored: the sync interval is pinned locally` compare quando `EDGE_CONFIG_SYNC_SEC` è impostata
e il documento di configurazione porta un altro intervallo. Altri avvisi segnalano uno schema di
URL non supportato, un passaggio da HTTPS a HTTP in chiaro (rifiutato per proteggere la chiave)
o un valore non valido.

**Rimedio.** Per spostare il gateway sul nuovo URL, scrivilo in `EDGE_INGEST_URL` in
`edge-gateway.env` ed esegui `docker compose -f docker-compose.onprem.yml up -d`. Per seguire
invece la console, togli la riga ed esegui lo stesso comando.

### Le letture finiscono in quarantena

**Sintomo.** `server_quarantined_total` cresce nel log del gateway; la scheda **Coda
Quarantena** di **Simulazione Live** mostra le letture con un motivo.

**Causa e rimedio per motivo:**

| Motivo | Causa | Rimedio |
| --- | --- | --- |
| `invalid_or_out_of_range_temp` | La lettura contiene `temp_c` fuori dall'intervallo da -50 a 250 °C, oppure non numerico (`temp_c` è facoltativo) | Controlla il fattore di scala della mappatura della temperatura, oppure togli la mappatura se il dispositivo non ha temperatura |
| `missing_primary_metric` | Alla lettura manca la misura principale del suo tipo di macchina | Associa la misura principale del tipo di macchina (vedi [Tipi di PLC](../reference/plc-types.md)) e controlla il tipo di macchina della connessione |
| `timestamp_in_future` | L'ora dell'evento è avanti di oltre 5 minuti rispetto all'orologio del server | Sincronizza gli orologi di gateway, dispositivi e server (NTP) |
| `timestamp_too_old` | L'ora dell'evento è più vecchia di `INGEST_MAX_EVENT_AGE_DAYS` (30 giorni se non impostato); una data come 1970 o 2000 indica un gateway ripartito senza orologio | Imposta l'orologio del gateway e l'NTP; per un'importazione di dati vecchi alza o disattiva il limite |
| `timestamp_without_offset` | Un client ha inviato un orario senza `Z` né offset, per esempio `2026-12-17T10:00:00`; il server lo avrebbe letto nel proprio fuso orario | Invia l'orario con il suo offset (`2026-12-17T10:00:00+01:00`) o in UTC (`2026-12-17T09:00:00Z`). L'edge gateway invia sempre l'UTC |
| `duplicate_gateway` | Sono in esecuzione due edge gateway con la stessa configurazione, per esempio un gateway di prova rimasto acceso accanto a quello di produzione. Il server tiene le letture del primo e mette in quarantena le copie del secondo. La connessione mostra **Due gateway stanno inviando**, e il secondo gateway scrive un errore nel log | Ferma uno dei due gateway. Un gateway di riserva che sostituisce uno guasto subentra da solo 20 secondi dopo che l'altro si è fermato |
| `missing_or_invalid_envelope` | ID macchina o timestamp mancanti, oppure uno stato che non è uno stato macchina | Controlla la connessione; con il gateway non dovrebbe succedere |
| `invalid_primary_metric` | La misura principale del tipo di macchina è negativa o non numerica | Controlla mappatura e scala della misura principale |

### La disponibilità non ha dati, o lo stato è sconosciuto

**Sintomo.** Le letture arrivano, ma disponibilità e guasti della macchina restano vuoti; oppure
`invalid_values` nel log del gateway mostra `no state mapped to value ...; state left unknown`.

**Causa.** Il gateway invia uno stato macchina solo quando un tag lo fornisce. La connessione
non ha una voce con destinazione `state`, oppure il valore letto non è nella sua mappa dei
valori.

**Rimedio.** Aggiungi o correggi la voce `state` della connessione e la sua mappa dei valori,
vedi [Stato macchina e codice di errore](edge-gateway.md#stato-macchina-e-codice-di-errore).

### Le letture finiscono fra le dead letter

**Causa.** La piattaforma ha rifiutato una lettura con HTTP 400 o 422 (o 413 per una singola
lettura troppo grande). Il gateway la isola, consegna le altre e la sposta nella tabella
`dead_letter_events` del suo spool.

**Rimedio.** Leggi il motivo con il comando riportato in
[Edge gateway](edge-gateway.md#spool-e-consegna). Le dead letter non vengono reinviate.

### Lo spool è pieno

**Sintomo.** `Spool full: evicted oldest rows to make room for new telemetry`, e
`spool_evicted_total` cresce.

**Causa.** La piattaforma è irraggiungibile da più tempo di quanto il limite dello spool possa
contenere.

**Rimedio.** Ripristina la connessione verso la piattaforma. Le letture eliminate sono perse. Se
interruzioni simili sono previste, alza **Buffer Spool SQLite Offline** nella console (256, 1024
o 4096 MB) o `EDGE_SPOOL_MAX_MB`, e controlla lo spazio su disco dell'host del gateway.

### Una connessione Modbus fallisce

| Messaggio | Causa e rimedio |
| --- | --- |
| `Modbus TCP connect failed` oppure `Connection refused` | Indirizzo o porta sbagliati, oppure il dispositivo non accetta connessioni TCP dall'host del gateway |
| `Invalid Modbus unit id` | Il campo endpoint ha un valore `unit=` non valido; usa un numero da 0 a 255 |
| `Unsupported Modbus tag format` | L'indirizzo sorgente non segue `AREA:INDIRIZZO[:TIPO]`; vedi [Indirizzi dei tag](edge-gateway.md#indirizzi-dei-tag) |
| `Modbus exception ... code=2` o un errore di lettura | Il dispositivo non ha un registro a quell'indirizzo: controlla la mappa dei registri e la numerazione da 1 o da 0 |
| Valori senza senso | Tipo di dato o ordine delle parole sbagliati: prova `float32_le` invece di `float32`, o `int16` invece di `uint16` |

### Una connessione OPC UA fallisce

| Messaggio | Causa e rimedio |
| --- | --- |
| `auth_mode x509-cert requires EDGE_OPCUA_CERT_PATH and EDGE_OPCUA_KEY_PATH` | Metti certificato e chiave del client nella cartella `certs` del bundle e imposta entrambi i percorsi, per tutto il gateway o solo per questa connessione ([credenziali per connessione](edge-gateway.md#credenziali-per-una-sola-connessione)) |
| `auth_mode x509-cert requires EDGE_OPCUA_SERVER_CERT_PATH ...` | Esporta il certificato del server del PLC e imposta il suo percorso, perché il gateway possa fissarlo |
| `secure connect failed with the pinned server certificate ...` | Il PLC presenta un altro certificato (rinnovato, o risponde un altro dispositivo), oppure non è raggiungibile. Esporta il certificato attuale e sostituisci il file |
| `auth_mode username-password requires EDGE_OPCUA_USERNAME` | Imposta nome utente e password in `edge-gateway.env` |
| `BadUserAccessDenied`, `BadSecurityChecksFailed` | Il PLC non accetta l'utente o non si fida del certificato client del gateway: aggiungilo ai client fidati del PLC |

Vedi [OPC UA con X.509](edge-gateway.md#opc-ua-con-x509-e-pinning-del-certificato-del-server).

### Una connessione MQTT non riceve nulla

| Messaggio o sintomo | Causa e rimedio |
| --- | --- |
| `MQTT payload dropped: payload is not UTF-8 JSON (Sparkplug B protobuf payloads are not decoded ...)` | Il broker pubblica Sparkplug B binario. Sono supportati solo messaggi JSON: pubblica JSON sul topic |
| `retained message without timestamp (age unknown)` | Il broker ha inviato un messaggio memorizzato senza campo `timestamp`; viene scartato di proposito |
| `auth_mode username-password requires EDGE_MQTT_USERNAME` | Imposta le credenziali del broker in `edge-gateway.env` |
| Nessun messaggio e nessun errore | Topic sbagliato nel campo endpoint, oppure nessuno pubblica su quel topic. Sulla porta 8883 si usa TLS: imposta `EDGE_MQTT_CA_CERT` per una CA privata |

### Un contatore HTTP rifiuta di inviare il token

**Sintomo.** `Refusing to send bearer token over plain HTTP to ...`.

**Causa.** La connessione usa `bearer-token` su HTTP in chiaro.

**Rimedio.** Abilita **Usa HTTPS (TLS)** sulla connessione. Solo su un segmento isolato dove il
contatore non ha TLS, imposta `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` sul gateway.

### La sonda della console fallisce

| Errore | Causa e rimedio |
| --- | --- |
| `SSRF_BLOCKED: Loopback probing is blocked by default ...` | L'host è `localhost` o un indirizzo di loopback. Usa l'indirizzo LAN del dispositivo, oppure imposta `ALLOW_LOOPBACK_PROBE=true` sulla piattaforma per un banco di prova locale |
| `SSRF_BLOCKED: Cloud metadata endpoints are blocked ...` | Gli indirizzi dei metadati e i nomi che terminano con `.internal` sono sempre rifiutati; usa l'indirizzo IP del dispositivo |
| `ETIMEDOUT`, `ECONNREFUSED` | Il server della piattaforma non raggiunge il dispositivo. La sonda parte dalla piattaforma, non dal gateway: se solo il gateway raggiunge la rete dei PLC, controlla invece il log del gateway |

## Monitoraggio e Grafana

### `/metrics` risponde 401

**Causa.** In produzione `/metrics` richiede una credenziale. I token personali devono avere lo
scope `read` o `admin`; un token personale con il solo scope `edge` viene rifiutato. Anche il
token usato da Prometheus può essere scaduto.

**Rimedio.** On-premise: scrivi un token di lettura valido in `secrets/metrics_token` ed esegui
`docker compose up -d`. Helm: metti il token in `API_READ_TOKEN` del Secret. Stack di
valutazione con `METRICS_AUTH_REQUIRED=true`: imposta `API_READ_TOKEN` in `.env`, che il
Prometheus incluso invia.

### Le dashboard di Grafana sono vuote

Controlla in quest'ordine:

1. Intervallo di tempo: imposta **Last 1 hour** o più. Un punto della dashboard di impianto è
   una finestra temporale, di 5 minuti per impostazione predefinita.
2. Dati: c'è un gateway che invia (il contatore **Acquisiti** cresce) o una simulazione in
   corso? Un'installazione nuova non ha dati di impianto.
3. Prometheus: su `http://127.0.0.1:9090/targets` il target deve essere `UP`. Se mostra 401,
   vedi la voce precedente.
4. Accesso al database on-premise: il job `grafana-db-role` deve essere terminato
   (`docker compose ps -a grafana-db-role`); crea il ruolo di sola lettura usato dal datasource.

### `pg-backup` non è healthy

**Causa.** Nessun dump riuscito da più di due intervalli più un'ora. I dump esistenti restano e
nulla viene eliminato finché i dump falliscono.

**Rimedio.** Leggi `docker compose logs pg-backup`. Le cause più comuni sono un disco pieno e
una password del database che non corrisponde più a `.env`.

## Rete, proxy e allarmi

### Tutti i client compaiono con l'indirizzo del proxy

**Sintomo.** Il registro di audit riporta l'indirizzo del reverse proxy, e tutti gli utenti
condividono lo stesso limite di frequenza.

**Causa.** `TRUST_PROXY` non corrisponde al numero di proxy davanti all'app.

**Rimedio.** Imposta `TRUST_PROXY` sul numero di proxy (on-premise: `1` per Caddy, `2` con un
bilanciatore davanti a Caddy) o sull'elenco delle subnet dei proxy. Non fidarti mai di più proxy
di quanti ne esistano: i client potrebbero falsificare il proprio indirizzo.

### Il browser segnala un problema di certificato

**Causa.** Caddy usa la sua CA interna (`tls internal`) e il computer non se ne fida.

**Rimedio.** Installa il certificato radice di Caddy come radice fidata, vedi
[Installazione on-premise](deploy-on-premise.md#tls).

### La pagina di riferimento dell'API è vuota

**Causa.** La pagina carica il suo script da una CDN pubblica, che la rete di stabilimento non
raggiunge.

**Rimedio.** Imposta `SCALAR_CDN_URL` su una copia interna dello script standalone di
`@scalar/api-reference`.

### Le e-mail di allarme non arrivano

| Causa | Rimedio |
| --- | --- |
| Stack di valutazione: le e-mail di allarme vanno a Mailpit | Leggile su `http://127.0.0.1:8025`, oppure imposta in `.env` i valori `SMTP_*` di un server di posta reale |
| Stack di valutazione avviato da una copia di `.env.example` | Cancella le righe `SMTP_HOST` e `MAILPIT_UI_URL`, poi `docker compose up -d` |
| On-premise: `SMTP_HOST` vuoto | Imposta il server di posta in `.env` |
| Il server di posta usa un certificato autofirmato con STARTTLS (porta 587) | Il certificato viene verificato: imposta `SMTP_TLS_REJECT_UNAUTHORIZED=false` solo per un server interno di questo tipo |
| Molti allarmi insieme | Ogni regola invia al massimo 20 notifiche al minuto |

La diagnostica SMTP in **Notifiche & Alert** verifica la connessione e invia un messaggio di
prova.
