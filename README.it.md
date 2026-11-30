<!-- i18n source: README.md source_hash: 2c725305fc1d -->
<div align="center">

<a href="https://salvo8519.github.io/plclake/it/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/_shared/assets/brand/banner-dark.svg">
    <img alt="PLCLake. Collect and catalog PLC data." src="docs/_shared/assets/brand/banner-light.svg" width="100%">
  </picture>
</a>

[English](README.md) · **Italiano**

<h3>Il connettore open source che raccoglie e cataloga i dati dei PLC industriali.</h3>

PLCLake legge PLC e contatori, controlla ogni lettura e la conserva in un unico catalogo,<br/>
pronta per la console live, gli alert, SQL, le API, Grafana, Power BI e i dataset.

<!-- BADGES:START -->
<p align="center">
  <a href="https://github.com/salvo8519/plclake/actions/workflows/ci.yml"><img src="https://github.com/salvo8519/plclake/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/"><img src="https://github.com/salvo8519/plclake/actions/workflows/docs.yml/badge.svg" alt="Docs" /></a>
  <a href="https://salvo8519.github.io/plclake/project/release-notes/"><img src="https://img.shields.io/badge/versione-v1.2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licenza-Apache--2.0-C88A1E?style=flat-square&labelColor=0B1622" alt="License" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/it/getting-started/installation/"><img src="https://img.shields.io/badge/Node.js-22-16324F?style=flat-square&labelColor=0B1622" alt="Node.js" /></a>
  <a href="https://salvo8519.github.io/plclake/it/guides/edge-gateway/"><img src="https://img.shields.io/badge/edge%20gateway-Python%203.11-16324F?style=flat-square&labelColor=0B1622" alt="Python" /></a>
  <a href="https://salvo8519.github.io/plclake/it/concepts/hot-cold-storage/"><img src="https://img.shields.io/badge/PostgreSQL-16-16324F?style=flat-square&labelColor=0B1622" alt="PostgreSQL" /></a>
  <a href="https://salvo8519.github.io/plclake/it/reference/api/"><img src="https://img.shields.io/badge/OpenAPI-3.1.0%20%C2%B7%2064%20operazioni-16324F?style=flat-square&labelColor=0B1622" alt="OpenAPI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/guides/deploy-on-premise/"><img src="https://img.shields.io/badge/deploy-Docker%20Compose%20%C2%B7%20Helm-16324F?style=flat-square&labelColor=0B1622" alt="Deploy" /></a>
  <br />
  <a href="https://salvo8519.github.io/plclake/it/reference/plc-types/"><img src="https://img.shields.io/badge/protocolli-OPC%20UA%20%C2%B7%20Modbus%20TCP%20%C2%B7%20MQTT%20%C2%B7%20HTTP-16324F?style=flat-square&labelColor=0B1622" alt="Protocols" /></a>
  <a href="https://salvo8519.github.io/plclake/it/data/bi-grafana-power-bi/"><img src="https://img.shields.io/badge/BI-Grafana%20%C2%B7%20Power%20BI-16324F?style=flat-square&labelColor=0B1622" alt="BI" /></a>
  <a href="https://salvo8519.github.io/plclake/it/"><img src="https://img.shields.io/badge/docs-English%20%C2%B7%20Italiano-16324F?style=flat-square&labelColor=0B1622" alt="Docs EN IT" /></a>
</p>
<!-- BADGES:END -->

**[Documentazione](https://salvo8519.github.io/plclake/it/)** ·
**[Installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/)** ·
**[Architettura](https://salvo8519.github.io/plclake/it/concepts/architecture/)** ·
**[API](https://salvo8519.github.io/plclake/it/reference/api/)** ·
**[Roadmap](https://salvo8519.github.io/plclake/project/roadmap/)** ·
**[Contribuire](CONTRIBUTING.md)**

</div>

> Stato: in uso per un singolo stabilimento su un singolo server. La piattaforma gira in una
> sola replica (sessioni e limiti di frequenza sono tenuti in memoria); uno store condiviso per
> più repliche è il punto aperto della
> [roadmap](https://salvo8519.github.io/plclake/project/roadmap/). Ogni modifica è registrata
> nel [changelog](CHANGELOG.md).

## Perché PLCLake

Nella maggior parte degli stabilimenti i dati esistono già: ogni PLC, CNC e contatore conosce
il proprio stato, le temperature, i contatori. Raramente però escono dalla macchina in una
forma utilizzabile. Ogni linea parla il proprio protocollo, le letture non hanno nomi comuni,
un'interruzione di rete lascia dei buchi e ogni report comincia con qualcuno che esporta i
valori a mano.

PLCLake è lo strato tra le macchine e le persone che ne usano i dati:

- un **edge gateway** sulla rete di stabilimento interroga dispositivi OPC UA, Modbus TCP,
  MQTT e HTTP, conserva le letture in un buffer locale mentre la rete non è disponibile e le
  invia con un'unica connessione HTTPS in uscita;
- la **piattaforma** valida ogni lettura rispetto a un unico envelope, mette in quarantena ciò
  che non è corretto invece di perderlo in silenzio, aggrega le letture in finestre temporali
  per macchina e le salva in PostgreSQL;
- **persone e strumenti** usano il risultato: gli operatori nella console live e negli alert
  via e-mail, gli analisti con le viste SQL, le API, Grafana e Power BI, i team dati con i
  dataset.

PLCLake legge i dati: non comanda mai una macchina e non è un sistema di sicurezza. Vedi le
[avvertenze](DISCLAIMER.it.md).

## Cosa fa

| Area | Cosa si ottiene |
| --- | --- |
| Raccolta | Edge gateway per OPC UA, Modbus TCP, MQTT (payload JSON) e contatori HTTP, con buffer locale store-and-forward e configurazione scaricata dalla console |
| Catalogo | Tipi di macchina con canali, unità di misura e soglie; otto tipi predefiniti più quelli definiti da voi |
| Esercizio | Console live, alert a soglia su temperatura, guasti e finestre anomale via e-mail e webhook firmato, registro di audit di accessi e modifiche |
| Accesso ai dati | Tabella PostgreSQL delle finestre di feature, viste SQL giornaliere e mensili, API REST con export CSV, dashboard Grafana di partenza, collegamento Power BI |
| Sicurezza | Utenti con ruoli applicati dal server, chiavi API con scope, segreti cifrati, rifiuto delle impostazioni non sicure in produzione |
| Installazione | Stack Docker Compose on-premise con proxy TLS e script di backup, chart Helm per Kubernetes |

## Avvio rapido

Per valutare PLCLake su una sola macchina con Docker. Lo stack avvia la piattaforma,
PostgreSQL, Prometheus, Grafana e una casella di posta di test, con una simulazione integrata
come sorgente dati.

```bash
git clone https://github.com/salvo8519/plclake.git && cd plclake
cp .env.example .env    # impostare AUTH_ADMIN_PASSWORD, SECRETS_ENCRYPTION_KEY, POSTGRES_PASSWORD, GRAFANA_ADMIN_PASSWORD
docker compose up -d --build
```

Aprire `http://127.0.0.1:3000` e accedere come `admin@plant.local` con la password impostata.
Questo stack serve solo per la valutazione: le installazioni in stabilimento usano lo stack
on-premise. La [guida all'installazione](https://salvo8519.github.io/plclake/it/getting-started/installation/)
elenca i requisiti, i valori da impostare e le opzioni di produzione.

## Documentazione

- [Per iniziare](https://salvo8519.github.io/plclake/it/getting-started/installation/):
  installazione, avvio rapido, dal primo PLC a Grafana.
- [Guide](https://salvo8519.github.io/plclake/it/guides/deploy-on-premise/): installazione
  on-premise e su Kubernetes, edge gateway, connessioni di impianto, utenti e chiavi API,
  esercizio, risoluzione dei problemi.
- [Dati](https://salvo8519.github.io/plclake/it/data/overview/): raccolta, catalogo,
  estrazione, BI, dataset.
- [Concetti](https://salvo8519.github.io/plclake/it/concepts/architecture/) e
  [riferimenti](https://salvo8519.github.io/plclake/it/reference/api/): architettura, modello
  di sicurezza, configurazione, API.

La documentazione è pubblicata in [inglese](https://salvo8519.github.io/plclake/) e in
[italiano](https://salvo8519.github.io/plclake/it/).

## Contribuire

Issue e pull request sono benvenute. Il punto di partenza è [CONTRIBUTING.md](CONTRIBUTING.md);
le regole del progetto sono in [GOVERNANCE.md](GOVERNANCE.md) e nel
[codice di condotta](CODE_OF_CONDUCT.md).

## Sicurezza

Le vulnerabilità vanno segnalate in privato, come descritto in [SECURITY.md](SECURITY.md), mai
in una issue pubblica. Il modo in cui PLCLake protegge accessi e dati è spiegato nel
[modello di sicurezza](https://salvo8519.github.io/plclake/it/concepts/security-model/); la
[mappatura rispetto a IEC 62443](https://salvo8519.github.io/plclake/it/concepts/iec-62443/) è
un'autovalutazione di che cosa copre la piattaforma, non una certificazione.

## Licenza

[Apache License 2.0](LICENSE). Vedi anche [NOTICE](NOTICE) e le [avvertenze](DISCLAIMER.it.md).
