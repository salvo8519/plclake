---
source: guides/edge-gateway.md
source_hash: 69875b55bed4
---
# Edge gateway

L'edge gateway è il componente di PLCLake che parla con le macchine. Gira su un host della rete
di stabilimento, legge PLC e contatori, conserva ogni lettura in un buffer locale e la invia
alla piattaforma. Questa pagina tratta installazione, protocolli, credenziali, buffer e
configurazione.

## Che cosa fa il gateway

A ogni ciclo il gateway:

1. legge ogni connessione che è in scadenza, con il suo intervallo (da 1 a 30 secondi);
2. trasforma i valori in un [envelope di telemetria](../concepts/telemetry-envelope.md) per
   dispositivo, applicando la mappatura dei tag e i fattori di scala;
3. scrive gli envelope in uno spool (buffer locale) SQLite;
4. invia gli envelope dello spool a `POST /api/v1/ingest/batch` in lotti fino a 200 e li
   cancella dallo spool appena la piattaforma li ha accettati;
5. ogni 30 secondi chiede a `GET /api/v1/edge/config` l'elenco delle connessioni e le
   impostazioni gestite in [Connessioni di impianto](plant-connections.md).

Legge soltanto: non scrive mai in un registro o in un nodo di un PLC.

## Flussi di rete

Tutte le connessioni le apre il gateway. Nessuno si collega a lui, quindi l'host del gateway
non ha bisogno di porte in ingresso.

| Da | A | Porta | Scopo |
| --- | --- | --- | --- |
| Gateway | PLC o contatore | 502 (Modbus TCP), 4840 (OPC UA), 1883 o 8883 (broker MQTT), la porta HTTP o HTTPS del contatore | Lettura periodica, o sottoscrizione al broker |
| Gateway | Piattaforma | La porta dell'URL di acquisizione, di solito 443 | Invio delle letture, sincronizzazione della configurazione |
| Piattaforma | Indirizzo del dispositivo | La porta della connessione | Solo la prova **Sonda Socket** della console |

Il container del gateway usa la rete dell'host, quindi raggiunge le reti dei PLC attraverso
gli instradamenti dell'host.

## Protocolli supportati

| Protocollo | Libreria | Trasporto | Autenticazione | Limiti |
| --- | --- | --- | --- | --- |
| `modbus-tcp` | `pymodbus`, o un client integrato | TCP, predefinita 502 | Nessuna | Function code da 01 a 04. Niente Modbus RTU né linee seriali |
| `opcua` | `asyncua` | `opc.tcp`, predefinita 4840 | Anonima, nome utente e password, certificato client X.509 (`Basic256Sha256`, `SignAndEncrypt`) | Letture periodiche dei nodi mappati, nessuna sottoscrizione |
| `mqtt-sparkplug` | `paho-mqtt` | TCP 1883, oppure TLS su 8883 o con `EDGE_MQTT_TLS=true` | Nome utente e password, certificato della CA | Solo messaggi JSON: i messaggi Sparkplug B binari (protobuf) vengono scartati e contati |
| `http-rest-meter` | Libreria standard di Python | HTTP o HTTPS, qualsiasi porta | Token bearer | Lettura periodica in GET di un documento JSON |

Non supportati: S7comm (S7-300, S7-400, S7-1200 senza OPC UA), EtherNet/IP CIP, PROFINET,
BACnet, Modbus RTU, FOCAS, MTConnect. I controllori Siemens S7-1500 e Rockwell ControlLogix si
leggono attraverso il loro server OPC UA, che va abilitato (e, dove il costruttore lo richiede,
licenziato). I dispositivi che parlano solo un protocollo nativo hanno bisogno di un server OPC
UA o di un gateway di protocollo davanti.

## Indirizzi dei tag

| Protocollo | Indirizzo sorgente | Note |
| --- | --- | --- |
| Modbus TCP | `AREA:INDIRIZZO` oppure `AREA:INDIRIZZO:TIPO` | Aree `HR` (holding register), `IR` (input register), `COIL`, `DI` (ingressi digitali). Tipi `uint16` (predefinito per i registri), `int16`, `uint32`, `int32`, `float32` (big-endian, ABCD), `float32_le` (parole invertite, CDAB), `bool` (predefinito per coil e ingressi). Gli indirizzi Modicon `40001`, `30001`, `10001`, `1` diventano l'offset 0; gli altri numeri sono usati come offset a partire da 0 |
| Modbus TCP, unit id | Nel campo endpoint: `unit=3`, `slave=2`, `unit_id: 4` | Da 0 a 255, predefinito 1. Un valore non valido viene rifiutato, mai sostituito con 1 |
| OPC UA | Node id, per esempio `ns=3;s="DB_Telemetry"."TempC"` | Il campo endpoint contiene l'URL completo `opc.tcp://host:porta/percorso` o un percorso |
| MQTT | Percorso JSON nel messaggio, per esempio `metrics.pressure_bar` | Il campo endpoint contiene il topic. Viene cercata per nome anche una lista `metrics` di oggetti `{"name": ..., "value": ...}` |
| Contatore HTTP | Percorso JSON nella risposta, per esempio `metrics.active_power_kw` | Il campo endpoint contiene il percorso dell'URL |

Un valore che non è un numero finito (testo, NaN, infinito, una lista) resta fuori
dall'envelope e compare nel log del ciclo come `invalid_values`; gli altri valori della lettura
vengono conservati. Ogni envelope deve contenere `temp_c`, fra -50 e 250 °C, altrimenti la
piattaforma lo mette in quarantena.

## Installare il gateway

Non esiste un'immagine pubblicata del gateway: costruiscila dal repository su una macchina con
accesso a internet.

```bash
docker build -t plclake-edge-gateway:local project_repo/machine-logs-ml-pipeline/src
```

Per un host senza internet, trasferisci l'immagine come file:

```bash
docker save plclake-edge-gateway:local | gzip > edge-gateway.tar.gz     # macchina di build
gunzip -c edge-gateway.tar.gz | docker load                              # host del gateway
```

Poi installa il bundle generato dalla console, come descritto in
[Il primo PLC in Grafana](../getting-started/first-plc-to-grafana.md#installare-il-gateway):
quattro file in una cartella, la chiave incollata in `EDGE_GATEWAY_TOKEN`, poi
`./install-onprem.sh`. Per aggiornare, ricostruisci o carica la nuova immagine ed esegui
`docker compose -f docker-compose.onprem.yml up -d`; il volume dello spool viene conservato.

Anche il kit di machine learning in `project_repo/machine-logs-ml-pipeline/deploy/on-premise`
avvia un gateway, ma quello scrive righe JSON in un volume locale per il costruttore di dataset
e non invia nulla alla piattaforma. Vedi [Dataset](../data/datasets.md).

## Indirizzo della piattaforma e chiave del gateway

| Variabile | Significato |
| --- | --- |
| `EDGE_INGEST_URL` | URL di acquisizione. Se impostata, resta fissa: il valore della console viene ignorato |
| `EDGE_CONFIG_URL` | URL della configurazione, `.../api/v1/edge/config`. Vuota disattiva la sincronizzazione |
| `EDGE_GATEWAY_TOKEN` | Chiave con lo scope `edge`, inviata come `Authorization: Bearer` in entrambe le chiamate |

L'elenco completo delle variabili del gateway è in [Configurazione](../reference/configuration.md).
Il gateway non invia la propria chiave seguendo un redirect verso un altro host e rifiuta un
redirect da HTTPS a HTTP.

Se il certificato della piattaforma è emesso da una CA interna (per esempio Caddy
`tls internal`), fornisci al gateway il file della CA: montalo nel container e imposta
`SSL_CERT_FILE` sul suo percorso in `edge-gateway.env`. Il file sostituisce l'archivio di
fiducia predefinito, quindi deve contenere tutte le CA di cui il gateway deve fidarsi.

## Autenticazione e certificati

Le credenziali dei dispositivi si impostano sull'host del gateway, come variabili d'ambiente in
`edge-gateway.env`, e valgono per tutte le connessioni di quel gateway con lo stesso protocollo.
Una connessione che dichiara una modalità senza le relative credenziali fallisce a ogni lettura
con un errore esplicito; il gateway non ripiega mai sull'accesso anonimo.

| Modalità | Variabili |
| --- | --- |
| OPC UA, nome utente e password | `EDGE_OPCUA_USERNAME`, `EDGE_OPCUA_PASSWORD` |
| OPC UA, X.509 | `EDGE_OPCUA_CERT_PATH`, `EDGE_OPCUA_KEY_PATH` (certificato e chiave del client), `EDGE_OPCUA_SERVER_CERT_PATH` (certificato del server) |
| MQTT | `EDGE_MQTT_USERNAME`, `EDGE_MQTT_PASSWORD`, `EDGE_MQTT_TLS`, `EDGE_MQTT_CA_CERT` |
| Contatore HTTP | `EDGE_HTTP_METER_TOKEN`, `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` |

OPC UA nelle modalità anonima e con nome utente usa la security policy None: il canale non è
cifrato e l'identità del server non viene verificata. Usa X.509 quando la rete fra gateway e
PLC non è fidata.

### OPC UA con X.509 e pinning del certificato del server

In modalità `x509-cert` il gateway apre un canale `Basic256Sha256` con `SignAndEncrypt` e fissa
(pinning) il certificato del server OPC UA del PLC: il canale è cifrato verso quella chiave,
quindi un dispositivo con un'altra chiave non può spacciarsi per il PLC.

1. Crea un certificato client con la sua chiave per il gateway e aggiungi il certificato ai
   client fidati del server OPC UA del PLC (in TIA Portal di Siemens o nello strumento del
   costruttore).
2. Esporta il certificato del server del PLC.
3. Metti i tre file in una cartella `certs` accanto al bundle, leggibili dall'utente 10001.
4. Monta la cartella: in `docker-compose.onprem.yml` aggiungi fra i volumi di `edge-gateway`
   la riga `- ./certs:/etc/edge-gateway/certs:ro`.
5. Imposta i percorsi in `edge-gateway.env`, per esempio:

    ```bash
    EDGE_OPCUA_CERT_PATH='/etc/edge-gateway/certs/opcua-client.pem'
    EDGE_OPCUA_KEY_PATH='/etc/edge-gateway/certs/opcua-client.key'
    EDGE_OPCUA_SERVER_CERT_PATH='/etc/edge-gateway/certs/opcua-server.der'
    ```

6. Riavvia: `docker compose -f docker-compose.onprem.yml up -d`.

Senza `EDGE_OPCUA_SERVER_CERT_PATH` la connessione fallisce, a meno che sia impostato
`EDGE_OPCUA_ALLOW_UNPINNED_SERVER_CERT=true`: allora il gateway si fida di qualsiasi
certificato presentato dal server e registra un avviso. Quando il certificato del PLC cambia,
il gateway segnala `secure connect failed with the pinned server certificate`: esporta il nuovo
certificato e sostituisci il file.

### MQTT e contatori HTTP

MQTT usa TLS quando la porta è 8883 o `EDGE_MQTT_TLS=true`; `EDGE_MQTT_CA_CERT` indica il file
della CA di un broker privato. I messaggi retained senza campo `timestamp` vengono scartati,
perché la loro età è sconosciuta.

Un contatore HTTP in modalità `bearer-token` riceve `EDGE_HTTP_METER_TOKEN` solo in HTTPS:
abilita **Usa HTTPS (TLS)** sulla connessione. Su un segmento isolato dove il contatore non ha
TLS, `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` permette l'HTTP in chiaro.

## Sincronizzazione della configurazione

Con `EDGE_CONFIG_URL` impostata, il gateway scarica la configurazione dalla piattaforma ogni 30
secondi e la applica solo quando il suo hash è cambiato.

| Impostazione | Origine | Quando si applica |
| --- | --- | --- |
| Connessioni e mappatura dei tag | Console | Alla sincronizzazione successiva, senza riavvio |
| Limite dello spool | Console (**Buffer Spool SQLite Offline**) | Alla sincronizzazione successiva; un limite più basso elimina le righe più vecchie alla scrittura successiva |
| Intervallo di sincronizzazione | Documento della console (30 secondi) | Alla sincronizzazione successiva; sostituisce `EDGE_CONFIG_SYNC_SEC` |
| URL di acquisizione | Console (**Target API Batch Ingest**) | Alla sincronizzazione successiva, se non è fissato da `EDGE_INGEST_URL` |
| Credenziali, chiave del gateway, file delle CA, `EDGE_MAX_FLUSH_SEC` | `edge-gateway.env` sull'host | Dopo un riavvio del gateway |

Una modifica della console che il gateway non può applicare viene registrata una volta e
compare in `settings_warnings` in ogni riga di log del ciclo finché non viene risolta. Succede
quando l'URL di acquisizione è fissato, quando il nuovo URL ha uno schema non supportato o
quando porterebbe la chiave da HTTPS a HTTP in chiaro.

L'ultima configurazione valida viene salvata nel volume dello spool. All'avvio il gateway usa
quella copia, quindi continua a leggere anche quando la piattaforma non è raggiungibile. Una
configurazione non valida non sostituisce mai la copia salvata; una singola connessione non
valida viene saltata con un avviso e le altre vengono applicate.

## Spool e consegna

Lo spool è un database SQLite in modalità WAL sul volume `/var/spool/edge-gateway`. Ogni
scrittura viene sincronizzata su disco, quindi le letture sopravvivono a un'interruzione di
corrente.

| Comportamento | Dettaglio |
| --- | --- |
| Limite | 1024 MB per impostazione predefinita (`EDGE_SPOOL_MAX_MB`, oppure la scelta della console fra 256, 1024 e 4096 MB; minimo 16 MB) |
| Spool pieno | Le righe vengono eliminate a partire dalle più vecchie, prima le letture rifiutate (dead letter) e poi quelle in coda, e solo quante ne servono per le nuove letture. Ogni eliminazione viene registrata e contata in `spool_evicted_total` |
| Piattaforma irraggiungibile, o HTTP 401, 403, 408, 429, 5xx | Le letture restano nello spool. La lettura dei dispositivi continua; l'invio viene ritentato con un'attesa crescente da 2 a 60 secondi con una componente casuale, più lunga se la piattaforma invia `Retry-After` |
| HTTP 413 | Il lotto viene diviso a metà finché non entra |
| HTTP 400 o 422 | Il lotto viene diviso finché la lettura rifiutata resta isolata; quella lettura passa nella tabella `dead_letter_events` e le altre vengono consegnate |
| Recupero dopo un'interruzione | Ogni ciclo svuota lo spool per al massimo `EDGE_MAX_FLUSH_SEC` secondi (predefinito 2), poi torna a leggere i dispositivi. A ogni ciclo parte almeno un lotto |

Lo spool non garantisce una conservazione illimitata: quando un'interruzione dura più di quanto
il limite possa contenere, le letture più vecchie vanno perse. Dimensiona il limite sulle
interruzioni che ti aspetti.

Le dead letter non vengono reinviate in automatico. Per leggere i conteggi e gli ultimi rifiuti:

```bash
docker compose -f docker-compose.onprem.yml exec edge-gateway python -c "
import sqlite3
c = sqlite3.connect('/var/spool/edge-gateway/spool.db')
print('queued', c.execute('select count(*) from spooled_events').fetchone()[0])
print('dead letters', c.execute('select count(*) from dead_letter_events').fetchone()[0])
for row in c.execute('select event_id, reason, rejected_at from dead_letter_events order by seq desc limit 20'):
    print(row)
"
```

## Timestamp

Ogni envelope porta l'istante in cui i valori sono stati misurati, quando il dispositivo lo
fornisce.

| Protocollo | Istante usato |
| --- | --- |
| OPC UA | Il source timestamp più recente dei nodi mappati (il server timestamp quando manca quello della sorgente) |
| MQTT | Il campo `timestamp` del messaggio, altrimenti l'istante di arrivo del messaggio |
| Contatore HTTP | Il campo `timestamp` della risposta, altrimenti l'istante della lettura |
| Modbus TCP | L'istante della lettura |

Un campo `timestamp` può essere in secondi epoch, millisecondi epoch o ISO 8601 con
l'indicazione del fuso orario. Un ISO 8601 senza fuso viene ignorato, perché non si sa a quale
ora locale si riferisca. Un orologio del dispositivo avanti di oltre 60 secondi rispetto al
gateway non è affidabile: il gateway usa la propria ora e lo segnala in `invalid_values`. Tieni
sincronizzato l'orologio del gateway (NTP): la piattaforma mette in quarantena gli eventi con
un'ora futura di oltre 5 minuti.

## Log

Il gateway scrive righe JSON sullo standard output: messaggi con un campo `level` e un oggetto
di statistiche per ogni ciclo.

```bash
docker compose -f docker-compose.onprem.yml logs -f --tail 50 edge-gateway
```

| Campo della riga di ciclo | Significato |
| --- | --- |
| `collected`, `active_connections` | Letture prese in questo ciclo, connessioni configurate |
| `poll_errors`, `invalid_values` | Errori per connessione e valori esclusi |
| `flushed`, `remaining_spool`, `failed_batches`, `flush_retry_in_sec` | Invio in questo ciclo e arretrato |
| `dead_lettered`, `server_quarantined_total`, `server_deduplicated_total` | Letture rifiutate dalla piattaforma, messe in quarantena o riconosciute come duplicate |
| `spool_evicted_total`, `mqtt_dropped_total` | Dati persi per spool pieno, messaggi MQTT non decodificabili |
| `settings_warnings`, `config_reloaded` | Impostazioni della console non applicate, cambio di configurazione in questo ciclo |

## Opzioni da riga di comando

Il bundle avvia `python -m edge_gateway.collector --config /etc/edge-gateway/connections.json`.

| Opzione | Predefinito | Significato |
| --- | --- | --- |
| `--config` | `/etc/edge-gateway/connections.json` | File locale delle connessioni, usato quando non c'è una configurazione salvata |
| `--config-url` | `EDGE_CONFIG_URL` | URL della configurazione |
| `--config-sync-sec` | `EDGE_CONFIG_SYNC_SEC`, 30 | Intervallo di sincronizzazione finché la console non ne imposta uno |
| `--config-cache` | `/var/spool/edge-gateway/connections.cache.json` | Copia dell'ultima configurazione valida |
| `--spool-db` | `EDGE_SPOOL_DB`, `/var/spool/edge-gateway/spool.db` | File dello spool |
| `--ingest-url` | `EDGE_INGEST_URL` | URL di acquisizione; impostarlo lo rende fisso |
| `--local-out-dir` | Non impostata | Scrive file di righe JSON in questa cartella invece di inviare |
| `--interval-sec` | 5 | Attesa massima fra due cicli |
| `--max-flush-sec` | `EDGE_MAX_FLUSH_SEC`, 2 | Tempo massimo per svuotare lo spool a ogni ciclo |
| `--once` | Disattiva | Esegue un ciclo ed esce, utile per le prove |

## Sicurezza dell'host del gateway

- Il container gira con l'utente 10001, con `no-new-privileges`, e scrive solo nel volume dello
  spool.
- `edge-gateway.env` contiene la chiave del gateway e le credenziali dei dispositivi: rendilo
  leggibile solo da root (`chmod 600`).
- Ogni gateway dovrebbe avere la propria chiave (un token API personale con lo scope `edge`),
  così da poterne revocare uno senza fermare gli altri.
- Alla ricezione di `SIGTERM` il gateway termina il ciclo in corso e si ferma; lo spool resta su
  disco e viene inviato dopo il riavvio.
