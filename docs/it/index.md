---
hide:
  - navigation
  - toc
source: index.md
source_hash: 85e9a9791a0b
---
<div class="pl-hero" markdown>

![PLCLake](assets/brand/mark.svg){ width="96" }

# PLCLake

<p class="pl-tagline">Raccogliere e catalogare i dati dei PLC.</p>

<p class="pl-promise">Dalle macchine del reparto alla console, a SQL, Grafana, Power BI e ai dataset.</p>

PLCLake è un connettore open source per gli stabilimenti industriali. Un edge gateway legge
PLC e contatori via OPC UA, Modbus TCP, MQTT e HTTP; la piattaforma valida ogni lettura, la
cataloga per tipo di macchina, la aggrega in finestre temporali e la rende disponibile alle
persone e agli strumenti che ne hanno bisogno.

[Installare PLCLake](getting-started/installation.md){ .md-button .md-button--primary }
[Come funziona](concepts/architecture.md){ .md-button }

</div>

!!! note "Stato"
    Versione <!-- BEGIN GENERATED: version -->1.2.0<!-- END GENERATED -->, per uno
    stabilimento su un server. La piattaforma gira in una sola replica; il supporto a più
    repliche è il punto aperto della
    [roadmap](https://salvo8519.github.io/plclake/project/roadmap/). PLCLake legge i dati e
    non comanda mai una macchina: vedi le [avvertenze](disclaimer.md).

## Anteprima live della piattaforma

![Console streaming telemetrico live PLCLake](assets/screenshots/00-live-stream-demo-it.gif)

<div class="grid cards pl-features" markdown>

-   __Un solo gateway per la rete di stabilimento__

    ---

    L'edge gateway interroga dispositivi OPC UA, Modbus TCP, MQTT (JSON) e HTTP, conserva le
    letture in un buffer locale quando la rete non è disponibile e le invia con un'unica
    connessione in uscita. Nessuna porta in ingresso viene aperta verso le macchine.

    [Topologia OT/IT](concepts/ot-it-topology.md)

-   __Ogni lettura controllata__

    ---

    Le letture seguono un unico envelope. Quelle non valide vanno in quarantena con una
    motivazione, e ogni invio riporta quante letture sono state accettate, deduplicate, messe
    in quarantena o arrivate troppo tardi.

    [L'envelope di telemetria](concepts/telemetry-envelope.md)

-   __Un catalogo delle vostre macchine__

    ---

    Ogni tipo di macchina dichiara canali, unità di misura e soglie. Otto tipi sono
    predefiniti; gli altri si aggiungono dalla console, senza codice.

    [Catalogo PLC](data/catalog.md)

-   __Dati pronti all'uso__

    ---

    Le letture diventano finestre di feature per macchina in PostgreSQL, con viste SQL
    giornaliere e mensili, API REST con export CSV, dashboard Grafana di partenza e un
    collegamento Power BI.

    [Panoramica dei dati](data/overview.md)

-   __Alert e console live__

    ---

    Gli operatori seguono le macchine in tempo reale e ricevono alert a soglia via e-mail o
    webhook firmato. Accessi e modifiche di configurazione finiscono nel registro di audit.

    [Esercizio](guides/operations.md)

-   __Sicuro per impostazione in produzione__

    ---

    Ruoli applicati dal server, chiavi API con scope, segreti cifrati e una modalità di
    produzione che non si avvia con impostazioni non sicure.

    [Modello di sicurezza](concepts/security-model.md)

</div>

## Moduli del prodotto in sintesi

PLCLake organizza la console web in quattro aree funzionali, così che team tecnici e di business
lavorino sulla stessa fonte dati:

| Area | Moduli della console | Ruolo funzionale | Guida |
| --- | --- | --- | --- |
| Operazioni | **Simulazione Live**, **Valutazione Flotta**, **Connessioni Impianto** | Monitoraggio live e Salute Pipeline, KPI OEE ed energia per macchina, configurazione endpoint OT | [Avvio rapido](getting-started/quickstart.md), [Connessioni di impianto](guides/plant-connections.md) |
| Configurazione | **Catalogo PLC**, **Configurazione Job**, **Notifiche & Alert** | Contratti dati delle macchine, finestre temporali e soglie, canali SMTP/webhook e diagnostica Mailpit | [Catalogo PLC](data/catalog.md), [Panoramica dei dati](data/overview.md), [Gestione operativa](guides/operations.md) |
| Amministrazione | **Utenti**, **Ruoli e Permessi**, **Token API**, **Registro Audit** | Ciclo di vita account e sessioni, matrice RBAC applicata dal server, rotazione chiavi e tracciabilità | [Chiavi API e utenti](guides/api-keys-and-users.md), [Modello di sicurezza](concepts/security-model.md) |
| API e BI | **Documentazione API (Scalar)**, viste PostgreSQL, Grafana e Power BI | Contratto OpenAPI 3.1 da 64 operazioni, estrazione CSV/JSON, dashboard pronte e cold storage Parquet | [Riferimento API](reference/api.md), [Grafana e Power BI](data/bi-grafana-power-bi.md) |

## A chi si rivolge

| Chi siete | Cosa ottenete | Da dove partire |
| --- | --- | --- |
| CTO o direttore tecnico | Compromessi architetturali espliciti, sicurezza fail-closed, supply chain firmata e zero lock-in proprietario | [Architettura](concepts/architecture.md), [ADR](https://salvo8519.github.io/plclake/project/adr/), [modello di sicurezza](concepts/security-model.md), [verifica release](guides/verify-release.md) |
| Business o solution architect | Confini chiari tra raccolta OT, governance del catalogo, viste SQL/BI e archivio storico Parquet | [Panoramica dei dati](data/overview.md), [archivio hot e cold](concepts/hot-cold-storage.md), [Grafana e Power BI](data/bi-grafana-power-bi.md) |
| Installatore o system integrator | Requisiti, installazione on-premise o su Kubernetes, configurazione dell'edge gateway, backup, aggiornamento e risoluzione dei problemi | [Installazione](getting-started/installation.md), [installazione on-premise](guides/deploy-on-premise.md), [edge gateway](guides/edge-gateway.md) |
| Amministratore o operatore | Utenti e ruoli, connessioni di impianto, alert, catalogo e console live | [Avvio rapido](getting-started/quickstart.md), [chiavi API e utenti](guides/api-keys-and-users.md), [connessioni di impianto](guides/plant-connections.md) |
| Analista o tecnico BI | Dove sono i dati, come estrarli, incrociarli con altre fonti e usarli in Grafana, Power BI o nei dataset | [Panoramica dei dati](data/overview.md), [estrazione](data/extraction.md), [dataset](data/datasets.md) |

## Cosa si ottiene dal primo giorno

- Una piattaforma funzionante con una simulazione integrata, per esplorare console, alert,
  viste SQL e dashboard prima di collegare qualsiasi PLC.
- Un percorso verso la prima macchina reale: registrare una connessione nella console,
  scaricare il kit di installazione dell'edge gateway, avviarlo su un host della rete di
  stabilimento (l'immagine del gateway si costruisce da questo repository) e vedere arrivare
  le letture.
- Dati leggibili dagli strumenti di BI: una tabella PostgreSQL, due viste SQL e un'API con
  export CSV.

PLCLake non fornisce il lavoro di progetto: la scelta degli indicatori, il modello dati dei
report e le integrazioni con sistemi ERP o MES dipendono da ogni stabilimento e restano a chi
lo conosce.
