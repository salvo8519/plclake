---
source: guides/deploy-on-premise.md
source_hash: c345c40d8881
---
# Installazione on-premise

Lo stack on-premise in `deploy/onprem` è l'installazione di produzione per un server di
stabilimento: esegue un'immagine rilasciata dietro un reverse proxy TLS, con un pool di
connessioni e backup del database verificati. Tutto ciò che monta si trova in quella cartella,
che si può quindi copiare da sola sul server, anche senza accesso a internet.

## Che cosa esegue lo stack

| Servizio | Ruolo |
| --- | --- |
| `proxy` | Caddy 2: l'unico punto di ingresso pubblicato (porte 80 e 443), TLS, compressione, flussi live senza buffer |
| `plclake` | La piattaforma (console, API, acquisizione), non root, limite di memoria `PLCLAKE_MEM_LIMIT` |
| `pgbouncer` | Pool di connessioni in modalità transaction fra l'app e PostgreSQL |
| `postgres` | PostgreSQL 18 con autenticazione `scram-sha-256` e volume `/var/lib/postgresql`; non pubblicato sulla rete |
| `pg-backup` | Un dump verificato del database ogni `BACKUP_INTERVAL_SEC` (un giorno per impostazione predefinita) |
| `prometheus`, `grafana` | Opzionali, in `docker-compose.observability.yml` |

Ogni servizio gira con `no-new-privileges` e ruota i log del proprio container (5 file da
20 MB).

## Prima di cominciare

- Un server Linux con Docker Engine e Docker Compose v2.
- Accesso a `ghcr.io` e a Docker Hub, oppure l'archivio di immagini offline descritto più sotto.
- Il nome o l'indirizzo che gli utenti digiteranno per raggiungere la console, e una decisione
  sul TLS.
- I segreti obbligatori: vedi
  [Installazione](../getting-started/installation.md#preparare-i-segreti-prima-del-primo-comando).

## Installare

```bash
cd deploy/onprem
cp .env.onprem.example .env
chmod 600 .env
```

Modifica `.env`:

1. Imposta `AUTH_ADMIN_PASSWORD`, `SECRETS_ENCRYPTION_KEY` e `POSTGRES_PASSWORD`.
2. Imposta `PLCLAKE_SITE_ADDRESS` (vedi [TLS](#tls)) e, se serve, `PLANT_SITE_ID` e
   `AUTH_ADMIN_EMAIL`.
3. Imposta `SMTP_HOST` e gli altri valori `SMTP_*` del tuo server di posta per ricevere le
   e-mail di allarme.

Avvia e controlla:

```bash
docker compose up -d
docker compose ps                              # plclake-app "healthy"
curl -fsS http://localhost/readyz
curl -fsS http://localhost/api/v1/version
```

Compose si ferma con un messaggio esplicito finché manca un valore obbligatorio. Se il
container dell'app si riavvia di continuo, `docker compose logs plclake` mostra il motivo (per
esempio una password più corta di 12 caratteri).

Accedi all'indirizzo del sito con `AUTH_ADMIN_EMAIL` (predefinito `admin@plant.local`) e
`AUTH_ADMIN_PASSWORD`. Poi crea un secondo amministratore in **Utenti**, così una password persa non blocca mai
l'accesso all'impianto; una password dimenticata si può anche reimpostare dal server, vedi
[Reimpostare una password dal server](operations.md#reimpostare-una-password-dal-server).

## Impostazioni principali

L'elenco completo delle variabili è in [Configurazione](../reference/configuration.md); il
modello `.env.onprem.example` commenta ciascuna.

| Variabile | Predefinito | Significato |
| --- | --- | --- |
| `PLCLAKE_IMAGE` | La versione corrente | Immagine della piattaforma; si cambia per aggiornare |
| `PLCLAKE_SITE_ADDRESS` | `:80` | Indirizzo servito da Caddy; sceglie la modalità TLS |
| `HTTP_PORT`, `HTTPS_PORT` | 80, 443 | Porte pubblicate da Caddy |
| `PLCLAKE_MEM_LIMIT` | `1024M` | Limite di memoria del container dell'app |
| `PLCLAKE_BIND_ADDR` | `127.0.0.1` | Indirizzo su cui vengono pubblicati Prometheus e Grafana |
| `TRUST_PROXY` | `1` | Numero di proxy davanti all'app. Caddy è uno; imposta `2` (o le subnet dei proxy) quando davanti a Caddy c'è un bilanciatore, così limiti di frequenza e registro di audit vedono gli indirizzi reali dei client |
| `METRICS_AUTH_REQUIRED` | `true` | `/metrics` richiede una credenziale |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` | Verifica il certificato del server di posta, anche con STARTTLS. Imposta `false` solo per un server interno con certificato autofirmato |
| `BACKUP_INTERVAL_SEC`, `BACKUP_RETENTION_DAYS`, `BACKUP_KEEP_MIN` | 86400, 14, 3 | Frequenza dei dump, conservazione e numero di dump più recenti sempre mantenuti |

La console si raggiunge solo attraverso Caddy. PostgreSQL non ha porte pubblicate: gli
strumenti di BI che hanno bisogno di accesso SQL richiedono una modifica del file Compose, vedi
[Grafana e Power BI](../data/bi-grafana-power-bi.md).

## TLS

`PLCLAKE_SITE_ADDRESS` sceglie come Caddy serve la console. Caddy invia
`Strict-Transport-Security` solo sulle risposte servite in TLS.

| Caso | Impostazione | Che cos'altro serve |
| --- | --- | --- |
| Nome DNS pubblico, certificato da Let's Encrypt | `PLCLAKE_SITE_ADDRESS=plclake.example.com` | Il nome punta al server e le porte 80 e 443 sono raggiungibili da internet per la verifica del certificato |
| Rete di stabilimento senza internet, CA interna | `PLCLAKE_SITE_ADDRESS=https://plclake.plant.local` e `tls internal` nel `Caddyfile` | Distribuire il certificato radice di Caddy ai client |
| Il TLS termina su un bilanciatore o un firewall esistente | `PLCLAKE_SITE_ADDRESS=:80` (predefinito) | `TRUST_PROXY` impostato sul numero di proxy; Caddy non ascolta sulla 443 |

Per la CA interna:

1. Nel `Caddyfile` togli il `#` davanti a `tls internal`.
2. Imposta `PLCLAKE_SITE_ADDRESS=https://plclake.plant.local` (il tuo nome) ed esegui
   `docker compose up -d`.
3. Esporta il certificato radice:

    ```bash
    docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./plclake-root.crt
    ```

4. Installa `plclake-root.crt` come radice fidata sui computer che usano il browser, sul
   gateway di Power BI e su ogni edge gateway (`SSL_CERT_FILE`, vedi
   [Edge gateway](edge-gateway.md#indirizzo-della-piattaforma-e-chiave-del-gateway)).

La CA si trova nel volume `plclake_caddy_data`, che `backup.sh` salva: ripristinandolo i client
continuano a fidarsi.

Per usare un certificato emesso dalla CA aziendale, inserisci la direttiva
`tls <file-certificato> <file-chiave>` nel `Caddyfile` e monta i due file nel servizio `proxy`.
I file forniti non coprono questo caso.

## Osservabilità

Prometheus e Grafana sono opzionali. Si trovano in `docker-compose.observability.yml` e non
vengono letti finché non li abiliti.

1. Crea una credenziale con lo scope `read`: un token API personale da **Token API**, oppure
   `API_READ_TOKEN` in `.env`. Scegli una scadenza che terrai d'occhio, oppure **Nessuna
   scadenza**: quando il token scade, la raccolta delle metriche fallisce con 401.
2. Salvala per Prometheus, che gira con l'utente `nobody`:

    ```bash
    install -d -m 700 secrets
    printf '%s' 'pat_live_...' > secrets/metrics_token
    chmod 644 secrets/metrics_token
    ```

3. In `.env` togli il commento a `COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml`,
   imposta `GRAFANA_ADMIN_PASSWORD` e `GRAFANA_DB_PASSWORD` (`openssl rand -hex 24`).
4. Esegui `docker compose up -d`.

Con `COMPOSE_FILE` in `.env`, ogni comando `docker compose` eseguito in questa cartella include
entrambi i file.

| Voce | Dettaglio |
| --- | --- |
| Grafana | `http://127.0.0.1:3001` (`GRAFANA_PORT`), accesso `GRAFANA_ADMIN_USER` (predefinito `admin`) |
| Prometheus | `http://127.0.0.1:9090` (`PROMETHEUS_PORT`), conservazione `PROMETHEUS_RETENTION` (30 giorni) |
| Accesso di Grafana al database | Ruolo `plclake_grafana_ro`, creato dal job `grafana-db-role` a ogni `up`: sola lettura, limitato alle tabelle e viste delle dashboard, nessun accesso agli utenti o ai segreti salvati |
| Aprire Grafana alla LAN | `GRAFANA_BIND_ADDR=0.0.0.0` (o l'indirizzo del server). Grafana ha il suo login; Prometheus non ne ha, lascialo su `127.0.0.1` |

`PLCLAKE_BIND_ADDR` sposta sia Prometheus sia Grafana su un altro indirizzo; preferisci
`GRAFANA_BIND_ADDR`, che sposta solo Grafana. Nomi delle metriche e dashboard sono descritti in
[Osservabilità](../reference/observability.md) e in
[Gestione operativa](operations.md#monitoraggio).

## Installazione senza internet

Su una macchina con accesso a internet scarica tutte le immagini usate dallo stack e salvale in
un file. La versione viene letta dal modello, così l'elenco corrisponde ai file che copi.

```bash
cd deploy/onprem
VERSION=$(sed -n 's|^PLCLAKE_IMAGE=.*:||p' .env.onprem.example)
IMAGES="ghcr.io/salvo8519/plclake:$VERSION postgres:18-alpine edoburu/pgbouncer:v1.26.1-p0 caddy:2.11.9-alpine prom/prometheus:v3.13.7 grafana/grafana:12.4.17"
for i in $IMAGES; do docker pull "$i"; done
docker save $IMAGES | gzip > plclake-$VERSION-offline-images.tar.gz
```

Confronta l'elenco con i file Compose, con un `.env` compilato:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.observability.yml docker compose config --images
```

Copia l'archivio e l'intera cartella `deploy/onprem` sul server di stabilimento, poi:

```bash
gunzip -c plclake-<versione>-offline-images.tar.gz | docker load
cd onprem
cp .env.onprem.example .env && chmod 600 .env    # compilalo come in Installare
docker compose up -d --pull never
```

Porta anche l'immagine dell'edge gateway (vedi
[Edge gateway](edge-gateway.md#installare-il-gateway)). Il riferimento interattivo dell'API
carica il suo script da una CDN pubblica; su una rete offline imposta `SCALAR_CDN_URL` su una
copia interna dello script standalone di `@scalar/api-reference`.

## Passi successivi

- Backup, ripristino, aggiornamento e monitoraggio: [Gestione operativa](operations.md).
- Utenti, ruoli e chiavi: [Chiavi API e utenti](api-keys-and-users.md).
- Collegare il primo dispositivo: [Il primo PLC in Grafana](../getting-started/first-plc-to-grafana.md).
