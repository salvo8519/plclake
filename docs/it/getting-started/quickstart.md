---
source: getting-started/quickstart.md
source_hash: d69349151b54
---
# Avvio rapido

Avvia lo stack di valutazione su una macchina, entra nella console, genera dati di impianto
simulati e guardali in Grafana e attraverso l'API. Non serve alcun PLC. Prevedi 10-15 minuti,
in gran parte per la prima costruzione dell'immagine.

!!! warning "Solo per valutazione"
    Questo stack serve HTTP in chiaro, manda le e-mail di allarme a Mailpit, non fa backup e
    costruisce l'immagine sulla macchina. Non tenerci dati di produzione; per uno stabilimento
    usa lo [stack on-premise](../guides/deploy-on-premise.md).

## Prima di cominciare

- Docker Engine con Docker Compose v2, e Git.
- Accesso a internet: il primo avvio costruisce l'immagine dai sorgenti.
- Porte locali libere 3000 (console), 3001 (Grafana), 5432 (PostgreSQL), 8025 (Mailpit) e 9090
  (Prometheus). Sono tutte legate a `127.0.0.1`.

## Avviare lo stack

```bash
git clone https://github.com/salvo8519/plclake
cd plclake
cat > .env <<EOF
AUTH_ADMIN_PASSWORD=$(openssl rand -base64 18)
SECRETS_ENCRYPTION_KEY=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 18)
EOF
chmod 600 .env
docker compose up -d --build
```

Questi quattro valori sono quelli che lo stack richiede; [Installazione](installation.md)
spiega che cosa protegge ciascuno. Tutte le altre impostazioni hanno un valore predefinito
adatto alla valutazione.

!!! note "Partire da .env.example"
    `.env.example` è scritto per lo sviluppo locale. Se lo copi in `.env` per questo stack,
    cancella le righe `SMTP_HOST` e `MAILPIT_UI_URL`: i loro valori di sviluppo fanno puntare
    il container a se stesso, e le e-mail di allarme non arriverebbero mai a Mailpit.

Attendi che l'app sia pronta, poi controlla:

```bash
docker compose ps                         # plclake-platform: "healthy"
curl -fsS http://127.0.0.1:3000/readyz    # "status":"ready","storageMode":"postgres"
```

Se l'app continua a riavviarsi, leggi il motivo con `docker compose logs app` e consulta
[Risoluzione dei problemi](../guides/troubleshooting.md).

## Accedere

Apri `http://127.0.0.1:3000`.

- Utente: `admin@plant.local` (il valore di `AUTH_ADMIN_EMAIL`, se l'hai impostato).
- Password: il valore di `AUTH_ADMIN_PASSWORD`, che vedi con `grep AUTH_ADMIN_PASSWORD .env`.

La sessione dura 12 ore. Per cambiare la password apri **Utenti** nella console: modificare
`.env` dopo il primo avvio non ha effetto sugli account esistenti.

Per aprire la console da altri computer aggiungi `PLCLAKE_APP_BIND_ADDR=0.0.0.0` (o l'indirizzo
del server) a `.env` ed esegui di nuovo `docker compose up -d`. Il traffico resta in HTTP in
chiaro.

## Generare dati simulati

La piattaforma include un simulatore di impianto che produce letture per i tipi di macchina
del catalogo PLC, così puoi vedere ogni schermata senza hardware.

1. Apri **Simulazione Live**.
2. Scegli un profilo (per esempio **Flotta Industriale Mista**), una durata e una velocità.
3. Fai clic su **Avvia Flusso**.

La scheda **Buffer Log Completo** mostra ogni lettura appena arriva, **Finestre di feature** le
finestre temporali aggregate (5 minuti per impostazione predefinita, si cambiano in
**Configurazione Job**) e **Coda Quarantena** le letture che non hanno superato la
validazione.

![Console Simulazione Live](../assets/screenshots/01-live-console-it.png)

**Valutazione Flotta** riassume disponibilità, guasti, picchi termici e consumi per macchina su
tutte le linee e i domini, con esportazione CSV in un clic per la reportistica operativa.

![Vista Valutazione Flotta](../assets/screenshots/09-fleet-evaluation-it.png)

Le macchine simulate finiscono nelle stesse tabelle di quelle reali (contrassegnate con
`is_simulated = true` così le viste SQL di produzione le escludono). Usa il simulatore solo su
un'installazione di valutazione.

## Vedere i dati in Grafana

Apri `http://127.0.0.1:3001` ed entra come `admin` con `GRAFANA_ADMIN_PASSWORD`. Sono già
configurate due dashboard:

- **01. Platform Health, System Metrics & Functional Logs**: metriche di processo, HTTP,
  acquisizione e allarmi da Prometheus, più il registro di audit.
- **02. Plant & PLC Operations Monitoring**: disponibilità, guasti, temperature e misura
  principale di ogni macchina da PostgreSQL (datasource **PostgreSQL Telemetry**).

Se i pannelli sembrano vuoti, imposta l'intervallo di tempo sull'ultima ora.

## Leggere i dati attraverso l'API

1. Apri **Token API** e crea una chiave con lo scope `read`. Copiala: viene mostrata una sola
   volta.
2. Interroga gli indicatori giornalieri:

```bash
curl -fsS -H "X-API-Key: pat_live_..." "http://127.0.0.1:3000/api/v1/ba/kpi?format=csv"
```

Il riferimento interattivo dell'API è su `http://127.0.0.1:3000/api/v1/docs?lang=it`. Vedi
[Estrazione](../data/extraction.md) per gli endpoint e i loro filtri.

## Dove si trova ogni servizio

| Servizio | Indirizzo | Credenziali |
| --- | --- | --- |
| Console e API | `http://127.0.0.1:3000` | `AUTH_ADMIN_EMAIL` e `AUTH_ADMIN_PASSWORD` |
| Riferimento API | `http://127.0.0.1:3000/api/v1/docs` | Una chiave di prova a breve scadenza, dalla pagina |
| Grafana | `http://127.0.0.1:3001` | `admin` e `GRAFANA_ADMIN_PASSWORD` |
| Prometheus | `http://127.0.0.1:9090` | Nessuna |
| Mailpit (e-mail di allarme) | `http://127.0.0.1:8025` | Nessuna |
| PostgreSQL | `127.0.0.1:5432`, database `machine_logs` | Utente `mlops` e `POSTGRES_PASSWORD` |

## Fermare e ripulire

```bash
docker compose down        # ferma lo stack, conserva i volumi dei dati
docker compose down -v     # cancella anche tutti i volumi: database, stato, Grafana
```

`down -v` non si può annullare.

## Passi successivi

- Collegare un dispositivo attraverso un edge gateway:
  [Il primo PLC in Grafana](first-plc-to-grafana.md).
- Installare per la produzione: [Installazione on-premise](../guides/deploy-on-premise.md).
