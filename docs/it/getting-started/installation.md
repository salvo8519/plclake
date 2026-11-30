---
source: getting-started/installation.md
source_hash: 711ec3770891
---
# Installazione

Questa pagina elenca che cosa serve a PLCLake, aiuta a scegliere il tipo di installazione e a
preparare i segreti che ogni installazione richiede prima del primo avvio.

## Che cosa si installa

PLCLake è fatto di due parti che girano in posti diversi.

| Parte | Dove gira | Come viene fornita |
| --- | --- | --- |
| Piattaforma: console, API, acquisizione, allarmi | Un server di stabilimento o del data center | Immagine container `ghcr.io/salvo8519/plclake:<versione>` (lo stack di valutazione la costruisce in locale) |
| PostgreSQL 16 | Lo stesso server (stack Compose) o un database esterno (Kubernetes) | Immagine `postgres:16-alpine`, oppure il tuo PostgreSQL |
| Edge gateway | Un PC o IPC della rete di stabilimento che raggiunge i PLC e la piattaforma | Costruito da `project_repo/machine-logs-ml-pipeline/src` (nessuna immagine pubblicata) |
| Prometheus e Grafana (opzionali) | Lo stesso server | Immagini pubbliche, avviate dai file Compose |

La piattaforma non si collega mai a un PLC per leggere i dati: ogni lettura arriva da un edge
gateway, che apre da sé tutte le connessioni. Vedi [Edge gateway](../guides/edge-gateway.md).

## Requisiti

| Voce | Requisito |
| --- | --- |
| Sistema operativo del server | Linux con Docker Engine e Docker Compose v2 (stack Compose), oppure un cluster Kubernetes con Helm 3 |
| Accesso a internet | Lo stack di valutazione costruisce l'immagine e ha bisogno del registro npm e di Docker Hub. Lo stack on-premise scarica solo immagini e si può installare offline da un archivio di immagini |
| Database | PostgreSQL 16, incluso negli stack Compose; a tuo carico su Kubernetes |
| Host dell'edge gateway | Linux con Docker, instradamento verso le porte dei PLC (502, 4840, 1883 o 8883, HTTP o HTTPS) e una via in uscita verso la piattaforma |
| Browser | Un browser aggiornato per la console e Grafana |

Il progetto non pubblica una tabella di dimensionamento. I valori predefiniti dei file di
installazione sono un punto di partenza: lo stack on-premise limita il container dell'app a
1 GiB di memoria (`PLCLAKE_MEM_LIMIT`) e assegna a PostgreSQL 256 MB di shared buffers; il chart
Helm richiede 200m di CPU e 256 MiB e limita il pod a 1 CPU e 1 GiB (`values-prod.yaml`: 2 CPU,
2 GiB). Lo spazio su disco cresce con il numero di macchine, l'intervallo di lettura e la
conservazione dei dati.

## Scegliere il tipo di installazione

| Installazione | Per | Che cosa offre | Che cosa non include |
| --- | --- | --- | --- |
| Stack di valutazione (`docker-compose.yml` nella radice) | Provare PLCLake su una macchina | Console, PostgreSQL, Prometheus, Grafana e Mailpit; porte legate a `127.0.0.1` | TLS, e-mail di allarme reali (finiscono in Mailpit), backup, un percorso di aggiornamento |
| Stack on-premise (`deploy/onprem`) | Un'installazione di produzione su un server di stabilimento | Reverse proxy Caddy con TLS, PgBouncer, dump giornalieri del database verificati, script di backup, ripristino e aggiornamento, Prometheus e Grafana opzionali | Alta affidabilità (un solo container dell'app) |
| Kubernetes (`deploy/helm/plclake`) | Cluster che hanno già PostgreSQL e un ingress controller | Pod con hardening, probe di avvio e di prontezza, ServiceMonitor e NetworkPolicy opzionali | PostgreSQL stesso, più di una replica |

!!! warning "Lo stack di valutazione non è un'installazione di produzione"
    Serve HTTP in chiaro, manda le e-mail di allarme a Mailpit (un raccoglitore di posta), non
    fa backup e costruisce sulla macchina un'immagine con tag `plclake:latest`. Per uno
    stabilimento usa lo stack on-premise o Kubernetes.

## Preparare i segreti prima del primo comando

Ogni installazione gira in modalità produzione e non si avvia finché questi valori non sono
impostati. Preparali prima e conservali in un gestore di password.

| Valore | Stack di valutazione | Stack on-premise | Secret Kubernetes |
| --- | --- | --- | --- |
| `AUTH_ADMIN_PASSWORD`, almeno 12 caratteri | Obbligatorio | Obbligatorio | Obbligatorio alla prima installazione |
| `SECRETS_ENCRYPTION_KEY` | Obbligatorio | Obbligatorio | Obbligatorio |
| `POSTGRES_PASSWORD` | Obbligatorio | Obbligatorio | Parte di `DATABASE_URL` |
| `GRAFANA_ADMIN_PASSWORD` | Obbligatorio | Solo con il file di osservabilità | Non usato |
| `GRAFANA_DB_PASSWORD` e un file con il token delle metriche | Non usati | Solo con il file di osservabilità | `API_READ_TOKEN` con il ServiceMonitor attivo |
| `AUTH_ADMIN_EMAIL` (nome di accesso) | Facoltativo, predefinito `admin@plant.local` | Facoltativo, stesso valore | Facoltativo, stesso valore |

### Generare i valori

```bash
openssl rand -hex 32       # SECRETS_ENCRYPTION_KEY: 64 caratteri esadecimali
openssl rand -base64 18    # AUTH_ADMIN_PASSWORD, GRAFANA_ADMIN_PASSWORD: 24 caratteri
openssl rand -hex 24       # POSTGRES_PASSWORD, GRAFANA_DB_PASSWORD: 48 caratteri esadecimali
```

Usa valori esadecimali per `POSTGRES_PASSWORD`: i file Compose la inseriscono in un URL di
database, dove caratteri come `/`, `@` o `:` romperebbero l'indirizzo. Il server accetta
qualsiasi `SECRETS_ENCRYPTION_KEY` non vuota e ricava una chiave da un valore che non sia di 64
caratteri esadecimali, ma la forma prevista è una chiave esadecimale casuale di 64 caratteri.

### Valori da conservare

- `SECRETS_ENCRYPTION_KEY` cifra le chiavi API salvate, la password SMTP e il segreto del
  webhook. Con una chiave diversa diventano illeggibili. Non generarne mai una nuova per
  un'installazione esistente; tienine una copia offline, separata dai backup.
- `POSTGRES_PASSWORD` viene applicata da PostgreSQL solo quando si crea il volume dei dati.
  Cambiarla dopo in `.env` impedisce all'app di accedere al proprio database: ruotala con la procedura di
  [Gestione operativa](../guides/operations.md#ruotare-la-password-del-database).
- `AUTH_ADMIN_EMAIL` e `AUTH_ADMIN_PASSWORD` creano il primo amministratore solo su
  un'installazione vuota. Le modifiche successive in `.env` non hanno effetto (la password si
  cambia nella console), ma la password viene comunque controllata a ogni avvio: lascia un
  valore valido.

## Installare

| Installazione | Pagina successiva |
| --- | --- |
| Stack di valutazione | [Avvio rapido](quickstart.md) |
| Stack on-premise | [Installazione on-premise](../guides/deploy-on-premise.md) |
| Kubernetes | [Installazione su Kubernetes](../guides/deploy-kubernetes.md) |
| Edge gateway, dopo la piattaforma | [Il primo PLC in Grafana](first-plc-to-grafana.md) e [Edge gateway](../guides/edge-gateway.md) |

Aggiornare un'installazione 1.0 esistente non è una nuova installazione: segui
[Aggiornamento dalla 1.0 alla 1.1](../guides/operations.md#aggiornamento-dalla-10-alla-11)
prima di impostare i nuovi valori.

## Verificare l'installazione

Sostituisci l'indirizzo con quello della tua installazione (`http://127.0.0.1:3000` per lo
stack di valutazione, `http://localhost` o il nome dell'host per lo stack on-premise).

```bash
curl -fsS http://localhost/healthz          # il processo è attivo
curl -fsS http://localhost/readyz           # "status":"ready" e "storageMode":"postgres"
curl -fsS http://localhost/api/v1/version   # versione e informazioni di build
docker compose ps                           # tutti i servizi attivi, l'app "healthy"
```

`/readyz` risponde 503 finché il database non è raggiungibile. Se un container si riavvia di
continuo o Compose rifiuta di partire, vedi
[Risoluzione dei problemi](../guides/troubleshooting.md).
