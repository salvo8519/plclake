---
source: getting-started/first-plc-to-grafana.md
source_hash: f31e08c192f7
---
# Il primo PLC in Grafana

Questo tutorial porta un dispositivo dalla rete di stabilimento a un pannello di Grafana:
registri la connessione nella console, installi l'edge gateway con il suo token e controlli le
letture nella console e in Grafana. Si parte dal PLC virtuale incluso nel repository, quindi
funziona senza hardware; l'ultima sezione elenca che cosa cambia con un PLC reale.

## Prima di cominciare

- Una piattaforma in funzione: lo [stack di valutazione](quickstart.md) oppure lo
  [stack on-premise](../guides/deploy-on-premise.md) con l'osservabilità attiva.
- Un account amministratore.
- Un host Linux con Docker per l'edge gateway. Per questo tutorial può essere la stessa
  macchina dello stack di valutazione.
- Una copia del repository su quell'host (l'immagine del gateway si costruisce dai sorgenti) e
  l'accesso a internet per la costruzione.

I passi usano questi valori di esempio: indirizzo LAN dell'host del gateway `192.168.1.50`,
piattaforma raggiungibile dal gateway su `http://127.0.0.1:3000` (stack di valutazione sulla
stessa macchina). Sostituiscili con i tuoi.

## Costruire l'immagine del gateway

```bash
cd plclake
docker build -t plclake-edge-gateway:local project_repo/machine-logs-ml-pipeline/src
```

L'immagine contiene l'edge gateway, i driver dei protocolli e il PLC virtuale. Gira con
l'utente non privilegiato 10001.

## Avviare il PLC virtuale

```bash
docker run -d --name plc-bench --network host plclake-edge-gateway:local \
  python -m edge_gateway.plc_simulator --host 0.0.0.0 --modbus-port 1502 --http-port 18080
```

Il banco risponde in Modbus TCP sulla porta 1502 (qualsiasi unit id) e serve un contatore JSON
sulla porta 18080. I valori variano ogni secondo:

| Indirizzo | Tipo | Contenuto | Valore iniziale |
| --- | --- | --- | --- |
| `HR:40001` | uint16 | Portata gas x 10 | 4250, cioè 425,0 Nm3/h |
| `HR:40003` | float32 (due registri) | Pressione in bar | 14,85 |
| `HR:40005` | uint16 | Temperatura x 10 | 236, cioè 23,6 °C |
| `IR:30001` | int16 | Differenza di temperatura x 10 | -12 |

## Indicare alla piattaforma la via del gateway

Apri **Connessioni Impianto** e imposta la policy di rete:

- **Modalità Installazione e Rete**: **Edge Gateway + Spool SQLite (Push HTTPS)**.
- **Target API Batch Ingest**: l'indirizzo con cui il gateway raggiunge la piattaforma, che
  termina con `/api/v1/ingest/batch`. Qui: `http://127.0.0.1:3000/api/v1/ingest/batch`. Con
  lo stack on-premise è per esempio `https://plclake.plant.local/api/v1/ingest/batch`.

Fai clic su **Salva Policy di Rete**.

Una nuova installazione parte senza connessioni. Se hai aggiornato da una versione precedente,
l'archivio può contenere ancora tre connessioni di esempio (Siemens S7-1500 Line 01, Endress+Hauser
Methane Skid e un contatore di energia) con indirizzi che non esistono nella tua rete: eliminale dal
menu della riga, altrimenti il gateway prova a interrogarle e registra un errore a ogni ciclo.

## Registrare la connessione

Fai clic su **Aggiungi Endpoint** e compila:

| Campo | Valore |
| --- | --- |
| Nome Visualizzato | `Contatore gas virtuale` |
| Profilo Catalogo PLC / Macchina | **Methane Flow Meter** (`gas-flow-meter`) |
| ID Macchina, ID Linea | `SIM-01`, `line-01` |
| Protocollo Industriale | **Modbus TCP** |
| Intervallo Polling | 5 sec |
| Host / IP PLC | `192.168.1.50` |
| Porta | `1502` |
| URL Endpoint / Registri Modbus / Topic MQTT | `unit=1` |
| Percorso di Trasporto | **Push Edge Gateway** |
| Modalità Autenticazione Dispositivo | **Anonimo** |

Il profilo compila la mappatura dei tag: `HR:40001` x 0,1 verso `flow_nm3_h`, `HR:40003` x
0,01 verso `pressure_bar`, `HR:40005` x 0,1 verso `temp_c` e `HR:40007` verso
`calorific_mj_m3`. Portata e temperatura corrispondono al banco. Il banco memorizza la
pressione come float32, quindi cambia quell'indirizzo in `HR:40003:float32`; resta applicata la
scala 0,01 del profilo, e il pannello mostrerà 0,15 invece di 14,85. Fattori di scala, misure di
destinazione e unità si cambiano solo attraverso l'API: vedi
[Connessioni di impianto](../guides/plant-connections.md#mappatura-dei-tag).

!!! warning "Ogni lettura deve avere una temperatura"
    La piattaforma accetta un evento solo se contiene un valore `temp_c` compreso fra -50 e
    250 °C; gli eventi senza vanno in quarantena. Associa sempre a `temp_c` una sorgente di
    temperatura del dispositivo.

Salva, poi scegli **Sonda Socket** nel menu della riga. La sonda apre una connessione TCP dal
server della piattaforma a `192.168.1.50:1502` e dovrebbe rispondere `CONNESSO`. Verifica la
via della piattaforma, non quella del gateway: in molti stabilimenti solo il gateway raggiunge
la rete dei PLC, e allora la sonda fallisce mentre il gateway funziona.

## Creare la chiave del gateway

Sempre in **Connessioni Impianto**, fai clic su **Ruota Chiave Edge (gw)** e copia la chiave
`gw_live_...`. Viene mostrata una sola volta. Una nuova rotazione la sostituisce, e ogni
gateway che usa la chiave precedente smette di inviare. Va bene anche un token API personale
con lo scope `edge`; vedi [Chiavi API e utenti](../guides/api-keys-and-users.md).

## Installare il gateway

Fai clic su **Bundle Deploy** e salva i quattro file in una cartella vuota sull'host del
gateway: `connections.json`, `edge-gateway.env`, `docker-compose.onprem.yml` e
`install-onprem.sh`.

1. Inserisci la chiave in `edge-gateway.env`, mantenendo gli apici singoli:

    ```bash
    EDGE_GATEWAY_TOKEN='gw_live_...'
    ```

2. Esegui l'installatore da quella cartella:

    ```bash
    chmod 600 edge-gateway.env
    chmod +x install-onprem.sh
    ./install-onprem.sh
    ```

L'installatore crea un `.env` locale, controlla che esista l'immagine
`plclake-edge-gateway:local`, avvia il gateway e chiama l'endpoint di salute della
piattaforma. Da quel momento il gateway scarica l'elenco delle connessioni dalla piattaforma
ogni 30 secondi, quindi le modifiche fatte in seguito nella console gli arrivano senza
reinstallare.

## Controllare il gateway

```bash
docker compose -f docker-compose.onprem.yml logs -f edge-gateway
```

Entro un minuto dovresti vedere una riga `Hot-reloaded 1 PLC/meter connections from console`,
poi una riga JSON per ciclo. In un ciclo sano `collected` e `flushed` sono maggiori di zero,
`poll_errors` è vuoto e `remaining_spool` vale 0. Un messaggio come `Ingest returned HTTP 401`
significa che la chiave è sbagliata; vedi
[Risoluzione dei problemi](../guides/troubleshooting.md#ledge-gateway-riceve-401-o-403).

## Vedere le letture nella console

- **Connessioni Impianto**: il contatore **Acquisiti** di `SIM-01` cresce.
- **Simulazione Live**, scheda **Buffer Log Completo**: una riga per ogni lettura di `SIM-01`,
  con l'envelope (busta dati) JSON inviato dal gateway.
- Scheda **Finestre di feature** e **Valutazione Flotta**: la finestra aggregata di `SIM-01`
  con portata media e temperatura massima.

## Vedere le letture in Grafana

Apri Grafana (`http://127.0.0.1:3001` sullo stack di valutazione), dashboard
**02. Plant & PLC Operations Monitoring**, intervallo **Last 1 hour**. I pannelli
**Peak Temperature by Machine** e **Primary Metric Mean by Machine** ora includono `SIM-01`.
Ogni punto è una finestra temporale, quindi un nuovo punto compare al massimo ogni 5 minuti.

## Sostituire il PLC virtuale con uno reale

Ferma il banco con `docker rm -f plc-bench`, poi modifica la connessione:

1. Verifica che il protocollo sia supportato così come lo parla il dispositivo. I PLC Siemens e
   Rockwell si leggono attraverso il loro server OPC UA, che va abilitato sul controllore; i
   messaggi Sparkplug B devono essere in JSON. Vedi
   [Protocolli supportati](../guides/edge-gateway.md#protocolli-supportati).
2. Verifica la rete: dall'host del gateway `nc -zv <indirizzo-plc> <porta>` deve riuscire.
3. Prendi indirizzi, tipi di dato e scale dalla documentazione del dispositivo e inseriscili
   nella mappatura dei tag, compresa una temperatura per `temp_c`.
4. Per OPC UA con certificati, gli unit id Modbus e le altre credenziali segui
   [Edge gateway](../guides/edge-gateway.md#autenticazione-e-certificati).
5. Salva la connessione. Il gateway riceve la modifica alla successiva sincronizzazione della
   configurazione, entro 30 secondi.

Poi verifica il risultato passo per passo con [Primo collaudo su un PLC reale](../guides/field-test.md).
