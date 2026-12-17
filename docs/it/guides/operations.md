---
source: guides/operations.md
source_hash: 30c34420558e
---
# Gestione operativa

La conduzione quotidiana di un'installazione PLCLake: controlli di salute, log, monitoraggio,
backup e ripristino, reimpostazione e rotazione delle password e aggiornamenti. I comandi presuppongono lo
[stack on-premise](deploy-on-premise.md) e si eseguono in `deploy/onprem`; le differenze per
le altre installazioni sono indicate.

## Controlli di salute

| Endpoint | Autenticazione | Risposta |
| --- | --- | --- |
| `/healthz` | Nessuna | 200 finché il processo è attivo; non controlla il database. Usato per la liveness |
| `/readyz` | Nessuna | 200 con `storageMode` (`postgres`) quando è pronto; 503 con `database_unavailable` quando il database non risponde, oppure `shutting_down` durante l'arresto |
| `/api/v1/health` | Nessuna | Versione, ambiente, modalità di archiviazione, connessione al database e stato dell'ultima run |
| `/api/v1/version` | Nessuna | Versione, commit e ora della build, identificativo del sito |

Gli healthcheck di Compose e la probe di readiness di Kubernetes usano `/readyz`; Caddy smette
di inoltrare richieste all'app finché fallisce.

## Log

La piattaforma scrive un oggetto JSON per riga sullo standard output, con `timestamp`,
`level`, `category`, `msg` e campi di contesto; segreti e token vengono oscurati. Le richieste
delle probe di salute non vengono registrate. `LOG_LEVEL` sceglie il livello minimo: `debug`,
`info` (predefinito), `warn`, `error`.

```bash
docker compose logs -f --tail 200 plclake        # l'app
docker compose logs pg-backup                    # esecuzioni dei backup
docker compose logs proxy                        # Caddy, certificati
```

I log dei container vengono ruotati (5 file da 20 MB per container). Gli eventi di sicurezza
hanno un campo `event`, per esempio `token.auth_denied`, `token.scope_denied`,
`auth.login_throttled`, `token.issued`, `token.rotated`, `token.revoked`. La vista **Registro
Audit** e `GET /api/v1/audit/logs` conservano le azioni di utenti e chiavi.

![Vista Registro Audit ricercabile](../assets/screenshots/08-audit-log-it.png)

Su Kubernetes usa `kubectl logs deployment/plclake`. I log dell'edge gateway sono descritti in
[Edge gateway](edge-gateway.md#log).

## Monitoraggio

`/metrics` (anche `/api/v1/metrics`) espone le metriche Prometheus. In produzione richiede una
credenziale inviata come `Authorization: Bearer`: qualsiasi credenziale valida `read`, `edge` o
`admin`, cioè una chiave macchina o d'ambiente, una sessione della console, o un token API
personale nei limiti del ruolo attuale del proprietario. Altrimenti risponde 401 (403 per un
token senza uno scope utilizzabile). `METRICS_AUTH_REQUIRED=false` disattiva il controllo; fallo
solo quando nessuno tranne il sistema di raccolta può raggiungere l'endpoint.

I nomi delle metriche sono generati in [Osservabilità](../reference/observability.md). Alcune
condizioni utili per gli allarmi:

| Condizione | PromQL |
| --- | --- |
| Database scollegato | `telemetry_db_connected == 0` |
| Nessun dato dall'impianto da 15 minuti | `increase(telemetry_events_ingested_total[15m]) == 0` |
| Letture finite in quarantena | `increase(telemetry_events_quarantined_total[15m]) > 0` |
| Errori del server | `sum(rate(telemetry_http_requests_total{status_class="5xx"}[5m])) > 0` |
| Invii di allarmi falliti | `increase(telemetry_alerts_dispatched_total{status="failed"}[1h]) > 0` |

Tieni d'occhio anche lo stato di salute del container `pg-backup` (più sotto) e i log degli
edge gateway: un gateway che non raggiunge la piattaforma conserva le letture nel suo spool. Dal
lato piattaforma le sue connessioni diventano **NESSUN DATO RECENTE** e la regola di alert
sull'assenza di dati lo segnala (vedi sotto).

Sullo stack on-premise Prometheus e Grafana inclusi sono opzionali, vedi
[Installazione on-premise](deploy-on-premise.md#osservabilita). Su Kubernetes usa il
[ServiceMonitor](deploy-kubernetes.md#metriche-e-servicemonitor).

## Alert, canali di notifica e diagnostica SMTP

Operatori e manutenzione configurano i canali di notifica (e-mail SMTP/Mailpit e webhook HTTP
firmati HMAC-SHA256), le regole di soglia e le prese in carico (Ack) nella sezione **Notifiche &
Alert**. Le regole vengono valutate automaticamente a ogni finestra di feature chiusa.

Una macchina che smette di inviare non produce finestre, quindi le regole sui valori delle
finestre non scattano mai per lei. La metrica **Minuti senza dati** (`minutes_without_data`)
copre questo caso: viene valutata ogni minuto per ogni connessione attiva che ha già inviato
letture. La regola predefinita **No data for more than 10 minutes** (warning, e-mail e webhook, al
massimo una notifica per macchina all'ora) viene creata nelle nuove installazioni e aggiunta una
sola volta quando un'installazione viene aggiornata; una regola cancellata dall'operatore non
viene aggiunta di nuovo. Le connessioni configurate ma non ancora installate non generano avvisi.

![Vista Notifiche, Regole di Allerta e Webhook](../assets/screenshots/10-notifications-alerts-it.png)

Prima di collegare un relay di posta di produzione, usa la scheda **Diagnostica SMTP** per
verificare in tempo reale l'handshake TCP/STARTTLS/AUTH, inviare un'e-mail di test e ispezionare
coda e messaggi catturati da Mailpit direttamente nella console.

![Vista Diagnostica SMTP e Mailpit](../assets/screenshots/12-smtp-diagnostics-it.png)

## Backup

Il servizio `pg-backup` esegue il dump del database ogni `BACKUP_INTERVAL_SEC` (un giorno per
impostazione predefinita) nel volume `plclake_backups`, come `plclake_<ora UTC>.dump`. Ogni
dump viene scritto in un file temporaneo, controllato con `pg_restore --list` e solo allora
rinominato. I dump più vecchi di `BACKUP_RETENTION_DAYS` vengono cancellati solo dopo
un'esecuzione riuscita, e i `BACKUP_KEEP_MIN` più recenti restano sempre. Quando l'ultimo dump
riuscito è più vecchio di due intervalli più un'ora, il container diventa `unhealthy` in
`docker compose ps`.

Il database da solo non basta a ripartire: i segreti cifrati che contiene hanno bisogno della
chiave in `.env`. `backup.sh` scrive tutto in una sola cartella:

```bash
./backup.sh                 # in ./backups/plclake-<ora UTC>
./backup.sh /mnt/nas/plclake
```

| File | Contenuto |
| --- | --- |
| `plclake.dump` | Un dump del database nuovo e verificato |
| `state.tgz` | Il volume di stato dell'app (`/app/.state`) |
| `caddy-data.tgz` | I dati di Caddy: certificati, chiavi, la CA interna |
| `env` | Una copia di `.env`, con `SECRETS_ENCRYPTION_KEY` e tutte le password |
| `SHA256SUMS` | Checksum, verificati da `restore.sh` |

Copia la cartella fuori dal server: il volume dei dump sta sullo stesso disco del database.
Tieni una copia di `SECRETS_ENCRYPTION_KEY` offline, separata dai backup. Le dashboard di
Grafana derivano da file in `deploy/onprem`; lo storico di Prometheus non viene salvato.

Su Kubernetes fai il backup del database con gli strumenti del tuo servizio PostgreSQL e
conserva il Secret, compresa `SECRETS_ENCRYPTION_KEY`. Sullo stack di valutazione non viene
salvato nulla.

## Ripristino

`restore.sh` ripristina una cartella di backup, o un singolo dump, nello stack in funzione. Il
database viene ripristinato in un'unica transazione, con l'app ferma nel frattempo.

```bash
./restore.sh backups/plclake-<ora>                              # solo il database
./restore.sh backups/plclake-<ora> --with-state --with-caddy    # anche stato e dati di Caddy
docker cp plclake-pg-backup:/backups/plclake_<ora>.dump . && ./restore.sh plclake_<ora>.dump
```

Lo script chiede di digitare `restore`; nelle automazioni aggiungi `--yes`. Controlla checksum
e formato del dump prima di modificare qualsiasi cosa.

Per ripristinare su un nuovo host: copia `deploy/onprem` e la cartella di backup, esegui
`cp <backup>/env .env`, `docker compose up -d`, poi
`./restore.sh <backup> --with-state --with-caddy`. Ogni tanto ripristina un backup su un host di
prova: un backup mai ripristinato non è verificato.

## Reimpostare una password dal server

Se nessun amministratore riesce ad accedere, reimposta una password con il comando
`admin-reset-password`. Il comando lavora sullo stesso archivio del server (PostgreSQL quando
`DATABASE_URL` è impostata, altrimenti la cartella `.state`), imposta una nuova password per
l'account con l'email indicata, riattiva l'account se era disabilitato e registra nel registro
audit una voce `user.password_reset` con l'attore `cli:admin-reset`. I token API personali
revocati quando l'account è stato disabilitato restano revocati.

Per impostazione predefinita il comando genera una password di 24 caratteri e la stampa una sola
volta: conservala, poi cambiala dalla console se ne preferisci una tua. Con `--stdin` legge la
password dalla prima riga dello standard input (almeno 12 caratteri) e non stampa nulla di
segreto.

Il comando può girare con il server acceso, senza riavvio. Ogni salvataggio degli account porta
un contatore di scrittura, quindi né il server né il comando possono sovrascrivere una modifica
fatta dall'altro nel frattempo. Il server in funzione applica la nuova password al successivo
accesso, ed entro 10 secondi chiude le sessioni aperte dell'account. Con Compose eseguilo nel
container dell'app:

```bash
docker compose exec plclake node dist-server/admin-reset-password.mjs --email admin@plant.local
```

Per scegliere la password, passala sullo standard input (`-T` evita di assegnare un terminale):

```bash
printf '%s\n' "$NEW_PASSWORD" | docker compose exec -T plclake \
  node dist-server/admin-reset-password.mjs --email admin@plant.local --stdin
```

Nello stack di valutazione il servizio si chiama `app` invece di `plclake`.

Su Kubernetes esegui il comando nel pod in funzione:

```bash
kubectl -n plclake-prod exec deployment/plclake -- \
  node dist-server/admin-reset-password.mjs --email admin@plant.local
```

Un server della versione 1.2 o precedente non ricarica gli account: riavvialo dopo il comando e
prima che qualcuno acceda, altrimenti il suo salvataggio successivo cancella la reimpostazione.

Da una copia dei sorgenti (sviluppo), `npm run admin:reset-password -- --email <email>` esegue lo
stesso comando. Codici di uscita: 0 eseguito, 1 nessun account con quell'email, 2 argomenti
errati o password troppo corta, 3 archivio non raggiungibile o altro errore. Il comando richiede
l'accesso alla shell dell'host o del container: chi lo ha può prendere il controllo di qualsiasi
account, come con l'accesso a `.env`.

## Ruotare la password del database

PostgreSQL mantiene la password con cui è stato creato: cambia prima il ruolo, poi `.env`.

```bash
NEW=$(openssl rand -hex 24)
docker compose exec -T postgres psql -U "${POSTGRES_USER:-plclake}" -d postgres \
  -v pw="$NEW" -v u="${POSTGRES_USER:-plclake}" <<'SQL'
ALTER ROLE :"u" WITH PASSWORD :'pw';
SQL
# Inserisci $NEW in POSTGRES_PASSWORD in .env, poi ricrea i servizi che la usano:
docker compose up -d
```

Se hai cambiato `POSTGRES_USER` in `.env`, esportalo nella shell prima di eseguire il comando.

## Aggiornamento

Leggi prima le [note di rilascio](https://salvo8519.github.io/plclake/project/release-notes/)
(in inglese) della versione di destinazione. L'app migra lo schema del database all'avvio;
tornare a un'immagine precedente dopo un cambio di schema richiede il backup fatto prima
dell'aggiornamento.

### Stack on-premise

```bash
./backup.sh
# in .env imposta PLCLAKE_IMAGE sulla nuova versione, poi:
docker compose pull
docker compose up -d
curl -fsS http://localhost/api/v1/version
```

L'app gira in un solo container, quindi l'aggiornamento comporta un breve fermo (un riavvio più
l'healthcheck). Aggiorna tutto lo stack, non solo l'app: Compose ricrea soltanto i servizi con
immagine o impostazioni cambiate, e una release può cambiare anche `pg-backup`, `pgbouncer` o il
proxy. Per tornare indietro rimetti il `PLCLAKE_IMAGE` precedente ed esegui
`docker compose up -d plclake`; dopo un cambio di schema ripristina anche il backup. Quando la
nuova versione cambia i file Compose, sostituisci `deploy/onprem` con la nuova versione e
conserva il tuo `.env` e `secrets/`.

### Altre installazioni

- Kubernetes: vedi
  [Installazione su Kubernetes](deploy-kubernetes.md#aggiornare-tornare-indietro-ruotare-i-segreti).
- Stack di valutazione: `git pull` e `docker compose up -d --build`. Conserva i volumi ma non ha
  backup né un percorso di aggiornamento supportato.
- Edge gateway: ricostruisci o carica la nuova immagine ed esegui
  `docker compose -f docker-compose.onprem.yml up -d` su ogni host di gateway. Lo spool viene
  conservato.

### Aggiornamento dalla 1.0 alla 1.1

La versione 1.1 richiede `SECRETS_ENCRYPTION_KEY` e `POSTGRES_PASSWORD`, e su un'installazione
esistente entrambe nascondono una trappola:

- una nuova chiave di cifratura rende illeggibili tutte le chiavi API salvate, la password SMTP
  e il segreto del webhook. Se la 1.0 girava senza la variabile, ha generato
  `/app/.state/.master.key`, e quel valore deve diventare `SECRETS_ENCRYPTION_KEY`;
- PostgreSQL applica `POSTGRES_PASSWORD` solo quando crea il volume, quindi un valore nuovo in
  `.env` impedisce all'app di accedere al proprio database (lo stack di valutazione 1.0 usava
  `mlops_local_dev` senza dirlo). Non eseguire mai `docker compose down -v` per rimediare:
  cancella i dati.

`upgrade-1.0-to-1.1.sh` gestisce entrambi i casi. Eseguilo con i container della 1.0 ancora
presenti, dopo aver compilato `.env` e prima di avviare la 1.1:

```bash
./upgrade-1.0-to-1.1.sh              # solo controllo: stampa che cosa ha trovato e che cosa farebbe
./upgrade-1.0-to-1.1.sh --apply      # se serve porta .master.key in .env, esegue il dump del
                                     # database (pre-1.1-<ora>.dump), imposta la password del
                                     # ruolo a POSTGRES_PASSWORD di .env, avvia lo stack
```

Per lo stack di valutazione eseguilo dalla radice del repository passando la cartella dello
stack: `deploy/onprem/upgrade-1.0-to-1.1.sh . --apply`.

### Aggiornamento di PostgreSQL da 16 a 18

PostgreSQL 18 introduce un nuovo formato dati su disco e cambia il punto di mount ufficiale del
volume nel container da `/var/lib/postgresql/data` a `/var/lib/postgresql` (con
`PGDATA=/var/lib/postgresql/18/docker`). Tutti gli stack Compose adottano quindi un nuovo volume
dedicato a PostgreSQL 18 (`plclake_pgdata_18` on-premise, `telemetry_pgdata_18` nello stack di
valutazione, `postgres_data_18` nel kit ML e nel profilo opzionale edge), lasciando intatto
l'eventuale volume PostgreSQL 16 esistente come rete di sicurezza per il rollback.

Migra un'installazione on-premise esistente tramite backup e ripristino:

1. Con lo stack PostgreSQL 16 ancora attivo, esegui un backup completo verificato:

    ```bash
    ./backup.sh
    ```

2. Aggiorna i file Compose in `deploy/onprem/` (conservando `.env` e `secrets/`), scarica le
   nuove immagini e avvia lo stack sul nuovo volume `plclake_pgdata_18`:

    ```bash
    docker compose pull
    docker compose up -d
    ```

3. Ripristina il dump in formato custom dentro PostgreSQL 18 (lo script verifica i checksum,
   ferma l'app durante il ripristino in un'unica transazione e la riavvia automaticamente):

    ```bash
    ./restore.sh backups/plclake-<ora>
    ```

4. Verifica la prontezza (`curl -fsS http://localhost/readyz`). Se è attivo il profilo di
   osservabilità, esegui ancora una volta `docker compose up -d` così `grafana-db-role` riapplica
   i permessi in sola lettura su tabelle e viste ripristinate.
5. Solo dopo aver confermato l'accesso alla console, i KPI storici e le dashboard Grafana,
   rimuovi il vecchio volume PostgreSQL 16 (`docker volume ls` per verificare il nome esatto, poi
   `docker volume rm <progetto>_plclake_pgdata`).

Lo spool SQLite dell'edge gateway e i metadati del tier freddo Garage non sono interessati da
questo aggiornamento.

### Modifiche successive alla 1.1.0 che richiedono attenzione

La versione corrente cambia comportamenti che un aggiornamento può notare:

- I permessi dei ruoli sono applicati dal server. Con la matrice predefinita un operatore non
  può più modificare connessioni, catalogo o configurazione dei job, né gestire utenti e token
  attraverso l'API. Rivedi prima **Ruoli e Permessi**.
- I token API personali seguono il ruolo attuale del loro proprietario.
- Il registro audit richiede la vista **Registro Audit** del ruolo (per i token personali, del
  ruolo del proprietario); le chiavi macchina `read` ed `edge`, strumenti BI compresi, non
  possono più leggerlo.
- `canManageUsers` non può più essere concesso a operator o viewer; un permesso salvato viene
  rimosso all'avvio, con l'evento di log `auth.role_matrix_sanitized`.
- `/metrics` accetta qualsiasi credenziale valida `read`, `edge` o `admin`, compresi i token
  personali con il solo scope `edge`.
- `/metrics` richiede una credenziale in produzione. On-premise: metti un token di lettura in
  `secrets/metrics_token`; Helm: aggiungi `API_READ_TOKEN` al Secret.
- SMTP con STARTTLS verifica il certificato del server di posta; per un server interno con
  certificato autofirmato imposta `SMTP_TLS_REJECT_UNAUTHORIZED=false`.
- `TRUST_PROXY_AUTH_HEADERS=true` richiede `TRUST_PROXY_AUTH_SECRET`.
- Le password nuove o modificate devono avere almeno 12 caratteri; quelle esistenti continuano
  a funzionare.
- On-premise: Prometheus e Grafana si sono spostati in `docker-compose.observability.yml`,
  attivato con `COMPOSE_FILE` in `.env` (il profilo `observability` non esiste più) e
  `GRAFANA_DB_PASSWORD`.
- Helm: `serviceMonitor.*` si è spostato in `metrics.serviceMonitor.*`, i valori sconosciuti
  vengono rifiutati e una CA privata del database si monta con `db.caSecret`.
- Stack di valutazione: la console è legata a `127.0.0.1` (`PLCLAKE_APP_BIND_ADDR` la apre) e
  ogni impostazione di `.env` ora arriva all'app.
- Edge gateway: le connessioni OPC UA `x509-cert` richiedono `EDGE_OPCUA_SERVER_CERT_PATH`; le
  credenziali OPC UA o MQTT mancanti producono un errore invece di ripiegare sull'accesso
  anonimo; gli unit id Modbus devono essere fra 0 e 255.
- Immagini: il tag `latest` non viene più pubblicato; usa il tag di versione.
- Gli utenti creati da un amministratore, o la cui password è stata impostata da un amministratore
  o da `admin-reset-password`, devono scegliere una nuova password all'accesso successivo; fino ad
  allora l'API rifiuta le loro altre richieste con codice `password_change_required`.
- La console disconnette dopo 30 minuti senza attività (`AUTH_SESSION_IDLE_MINUTES`, 0 la
  disattiva): conta per una console lasciata su uno schermo a parete, per cui Grafana è più adatto.
- Accesso, sessioni, password, conservazione dell'audit e funzioni facoltative hanno nuove
  impostazioni, descritte nel [riferimento di configurazione](../reference/configuration.md); un
  valore fuori dall'intervallo ammesso ferma il server all'avvio.

## Controlli periodici

| Controllo | Come |
| --- | --- |
| I backup vengono eseguiti | `docker compose ps pg-backup` mostra `healthy`; `docker compose logs pg-backup` mostra `pg-backup: OK` |
| I backup lasciano il server | La cartella scritta da `backup.sh` arriva all'archivio esterno |
| I token non stanno per scadere | **Token API** elenca le chiavi in scadenza; rinnova quelle usate da gateway, Prometheus e strumenti di BI |
| I gateway consegnano | Il contatore **Acquisiti** di ogni connessione cresce; il log del gateway mostra `remaining_spool` vicino a 0 |
| Certificati | Caddy rinnova da solo i suoi certificati; controlla `docker compose logs proxy` dopo un cambiamento di rete |
| Spazio su disco | La crescita del volume del database e lo spazio libero della destinazione dei backup |

## Dismettere un'installazione

Togliere PLCLake da un impianto non lascia dati o credenziali utilizzabili solo se ogni copia
viene gestita. Seguite prima la politica di conservazione dei registri dell'impianto: alcuni
dati o il registro audit potrebbero dover essere conservati.

1. **Conservate ciò che va conservato.** Esportate i dati e il registro audit (CSV dalla console
   o `GET /api/v1/audit/logs?format=csv`) richiesti dalla politica e custoditeli sotto il
   controllo dell'impianto.
2. **Revocate le credenziali.** In **Token API** revocate le chiavi personali e ruotate le chiavi
   macchina (edge, read, admin), così le copie rimaste su gateway, strumenti BI o script smettono
   di funzionare anche se una macchina non viene ripulita.
3. **Fermate gli edge gateway.** Su ogni gateway fermate il servizio e cancellate lo spool
   (`EDGE_SPOOL_DB`, per impostazione predefinita `/var/spool/edge-gateway/spool.db`) e il suo
   file di ambiente, che contiene la chiave edge ed eventuali credenziali dei PLC.
4. **Cancellate i dati della piattaforma.** On-premise, in `deploy/onprem`, eseguite
   `docker compose down --volumes`: rimuove il database, il volume dei backup, lo stato
   dell'applicazione e i certificati del proxy. Su Kubernetes disinstallate la release, poi
   cancellate i persistent volume claim e il database che usava.
5. **Cancellate le copie.** Eliminate i backup usciti dal server e i file esportati, come
   consente la politica.
6. **Distruggete i segreti.** Cancellate `.env` e la cartella `secrets/`, e togliete le voci dal
   password manager. Senza `SECRETS_ENCRYPTION_KEY` i segreti cifrati di un'eventuale copia
   rimasta non sono leggibili.
7. **Rilasciate i dischi in sicurezza.** Cancellare un volume non sovrascrive il disco. Un disco
   che lascia l'impianto va cancellato in modo sicuro con gli strumenti del produttore o
   distrutto, a meno che non fosse interamente cifrato e la sua chiave venga distrutta.

