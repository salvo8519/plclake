---
source: guides/edge-gateway.md
source_hash: fdf1105c47cd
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
5. ogni 30 secondi (`EDGE_CONFIG_SYNC_SEC`) chiede a `GET /api/v1/edge/config` l'elenco delle
   connessioni e le impostazioni gestite in [Connessioni di impianto](plant-connections.md).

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
| `mqtt-sparkplug` (in console: **MQTT, messaggi JSON**) | `paho-mqtt` | TCP 1883, oppure TLS su 8883 o con `EDGE_MQTT_TLS=true` | Nome utente e password, certificato della CA | Solo messaggi JSON: i messaggi Sparkplug B binari (protobuf) vengono scartati e contati. Il valore del protocollo conserva il nome storico |
| `http-rest-meter` | Libreria standard di Python | HTTP o HTTPS, qualsiasi porta | Token bearer | Lettura periodica in GET di un documento JSON |

Non supportati: S7comm (S7-300, S7-400, S7-1200 senza OPC UA), EtherNet/IP CIP, PROFINET,
BACnet, Modbus RTU, FOCAS, MTConnect. I controllori Siemens S7-1500 e Rockwell ControlLogix si
leggono attraverso il loro server OPC UA, che va abilitato (e, dove il costruttore lo richiede,
licenziato). I dispositivi che parlano solo un protocollo nativo hanno bisogno di un server OPC
UA o di un gateway di protocollo davanti.

## Indirizzi dei tag

| Protocollo | Indirizzo sorgente | Note |
| --- | --- | --- |
| Modbus TCP | `AREA:INDIRIZZO` oppure `AREA:INDIRIZZO:TIPO` | Aree `HR` (holding register), `IR` (input register), `COIL`, `DI` (ingressi digitali). Tipi `uint16` (predefinito per i registri), `int16`, `uint32`, `int32`, `float32` (big-endian, ABCD), `float32_le` (parole invertite, CDAB), `bool` (predefinito per coil e ingressi). Gli indirizzi Modicon `40001`, `30001`, `10001`, `1` e le forme a 6 cifre `400001`, `300001`, `100001` diventano l'offset 0; gli altri numeri sono usati come offset a partire da 0 (al massimo 65535). Se il dispositivo rifiuta un tag (eccezione Modbus), gli altri tag vengono comunque raccolti e quello rifiutato compare in `invalid_values` |
| Modbus TCP, unit id | Nel campo endpoint: `unit=3`, `slave=2`, `unit_id: 4` | Da 0 a 255, predefinito 1. Un valore non valido viene rifiutato, mai sostituito con 1 |
| OPC UA | Node id, per esempio `ns=3;s="DB_Telemetry"."TempC"` | Il campo endpoint contiene l'URL completo `opc.tcp://host:porta/percorso` o un percorso. Il gateway tiene aperta una sessione per connessione fra una lettura e l'altra, e ne apre una nuova solo dopo un errore, una modifica delle impostazioni della connessione o un riavvio; tutti i nodi di una connessione si leggono con una sola richiesta. Si tengono solo i valori con stato Good: un nodo con un altro stato (un sensore scollegato risponde `BadSensorFailure`), un nodo che il server non conosce o un node id che non si interpreta finisce in `invalid_values`, e gli altri nodi vengono raccolti comunque |
| MQTT | Percorso JSON nel messaggio, per esempio `metrics.pressure_bar` | Il campo endpoint contiene il topic. Viene cercata per nome anche una lista `metrics` di oggetti `{"name": ..., "value": ...}` |
| Contatore HTTP | Percorso JSON nella risposta, per esempio `metrics.active_power_kw` | Il campo endpoint contiene il percorso dell'URL |

Un valore che non è un numero finito (testo, NaN, infinito, una lista) resta fuori
dall'envelope e compare nel log del ciclo come `invalid_values`; gli altri valori della lettura
vengono conservati. Ogni envelope deve contenere la misura principale del suo tipo di macchina,
altrimenti la piattaforma lo mette in quarantena; `temp_c` è facoltativo e, se presente, deve
restare fra -50 e 250 °C.

## Stato macchina e codice di errore

Il gateway non sa se una macchina è in marcia finché un tag non lo dice. Due destinazioni della
mappatura riempiono campi dell'envelope invece di una misura:

| Destinazione | Campo dell'envelope | Senza mappatura |
| --- | --- | --- |
| `state` | `state`: `IDLE`, `RUNNING`, `DEGRADED`, `FAULT` o `MAINTENANCE` | Il campo viene omesso: lo stato è sconosciuto e la lettura non conta nella disponibilità |
| `error_code` | `error_code`, testo fino a 64 caratteri | `null` |

Il valore grezzo del tag viene tradotto con la mappa dei valori della mappatura. Le chiavi sono
valori esatti (`"1"`, `"M"`) o intervalli numerici inclusivi (`"10..19"`); le chiavi esatte
vengono provate per prime. `1`, `1.0`, `"1"` e `true` corrispondono tutti alla chiave `"1"`.

| Destinazione | Mappa dei valori | Valore assente dalla mappa |
| --- | --- | --- |
| `state` | I valori devono essere stati macchina. Senza mappa: `0` IDLE, `1` RUNNING, `2` FAULT, `3` DEGRADED, `4` MAINTENANCE | Un testo che è già il nome di uno stato (`running`, `FAULT`) viene usato così com'è; qualsiasi altro valore lascia lo stato sconosciuto e compare in `invalid_values` |
| `error_code` | Facoltativa, per esempio `{"17": "E_DOOR_OPEN", "20..29": "E_DRIVE"}`. Un valore tradotto in testo vuoto significa nessun errore | Il valore grezzo viene inviato come testo; `0`, `false` e il testo vuoto significano nessun errore |

Fattore di scala e unità non si usano per queste due destinazioni. Con lo stato `FAULT` il
livello dell'envelope è `ERROR`; con `DEGRADED`, oppure con un codice di errore senza guasto, è
`WARN`.

Per esempio, una parola di stato del PLC nell'holding register 40010 e un numero di allarme nel
40011:

```json
{ "sourceTag": "HR:40010", "targetMetric": "state", "scaleFactor": 1, "unit": "",
  "valueMap": { "0": "IDLE", "1": "RUNNING", "2..9": "FAULT", "10": "MAINTENANCE" } },
{ "sourceTag": "HR:40011", "targetMetric": "error_code", "scaleFactor": 1, "unit": "" }
```

Ogni envelope contiene anche `sample_interval_ms`, l'intervallo di lettura della connessione,
che la piattaforma usa per valutare quanto sono completi i dati di una finestra temporale.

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
quattro file in una cartella, la chiave incollata in `EDGE_GATEWAY_TOKEN` quando il file la
richiede, poi `./install-onprem.sh`. Lo script crea la cartella `certs` per i certificati dei
dispositivi e non avvia nulla finché `EDGE_GATEWAY_TOKEN` contiene ancora il segnaposto
`<PASTE_ROTATED_TOKEN>`. Per aggiornare, ricostruisci o carica la nuova immagine ed esegui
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

Il bundle scrive `EDGE_GATEWAY_TOKEN='<PASTE_ROTATED_TOKEN>'` ogni volta che la piattaforma
impone l'autenticazione: sempre in produzione, con `API_ENFORCE_AUTH=true` o con l'opzione della
console. Altrimenti omette la variabile e lo spiega in un commento; se in seguito attivi
l'autenticazione, aggiungi la riga con una chiave e riavvia il gateway.

Il bundle imposta sempre `EDGE_INGEST_URL`, quindi l'URL di acquisizione di un gateway
installato non segue la console. Per indirizzare il gateway altrove, modifica la riga in
`edge-gateway.env` sull'host del gateway, per esempio
`EDGE_INGEST_URL='https://nuovo-host/api/v1/ingest/batch'`, poi applicala dalla cartella del
bundle:

```bash
docker compose -f docker-compose.onprem.yml up -d
```

Se si sposta anche l'endpoint della configurazione, cambia allo stesso modo `EDGE_CONFIG_URL`.
Togliendo la riga `EDGE_INGEST_URL` il gateway segue **Target API Batch Ingest** della console.

L'elenco completo delle variabili del gateway è in [Configurazione](../reference/configuration.md).
Il gateway non invia la propria chiave seguendo un redirect verso un altro host e rifiuta un
redirect da HTTPS a HTTP.

Se il certificato della piattaforma è emesso da una CA interna (per esempio Caddy
`tls internal`), fornisci al gateway il file della CA: montalo nel container e imposta
`SSL_CERT_FILE` sul suo percorso in `edge-gateway.env`. Il file sostituisce l'archivio di
fiducia predefinito, quindi deve contenere tutte le CA di cui il gateway deve fidarsi.

## Autenticazione e certificati

Le credenziali dei dispositivi si impostano sull'host del gateway, come variabili d'ambiente in
`edge-gateway.env` (il bundle le elenca commentate e indica quelle che servono a ciascuna delle
sue connessioni). Una variabile vale per tutte le connessioni di quel gateway con lo stesso
protocollo. Una connessione che dichiara una modalità senza le relative credenziali fallisce a
ogni lettura con un errore esplicito; il gateway non ripiega mai sull'accesso anonimo.

| Modalità | Variabili |
| --- | --- |
| OPC UA, nome utente e password | `EDGE_OPCUA_USERNAME`, `EDGE_OPCUA_PASSWORD` |
| OPC UA, X.509 | `EDGE_OPCUA_CERT_PATH`, `EDGE_OPCUA_KEY_PATH` (certificato e chiave del client), `EDGE_OPCUA_SERVER_CERT_PATH` (certificato del server) |
| MQTT | `EDGE_MQTT_USERNAME`, `EDGE_MQTT_PASSWORD`, `EDGE_MQTT_TLS`, `EDGE_MQTT_CA_CERT` |
| Contatore HTTP | `EDGE_HTTP_METER_TOKEN`, `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN` |

Le modalità che un protocollo non supporta non vengono applicate: OPC UA in modalità
`bearer-token` fallisce a ogni lettura; MQTT in modalità `x509-cert` o `bearer-token` si collega
senza credenziali; un contatore HTTP invia credenziali solo in modalità `bearer-token`; Modbus
TCP non ha autenticazione.

OPC UA nelle modalità anonima e con nome utente usa la security policy None: il canale non è
cifrato e l'identità del server non viene verificata. Usa X.509 quando la rete fra gateway e
PLC non è fidata.

### Credenziali per una sola connessione

Quando dispositivi dello stesso gateway richiedono credenziali diverse, imposta la variabile per
una sola connessione aggiungendo `__` e l'id della connessione in maiuscolo, con ogni carattere
diverso da lettere e cifre sostituito da `_`. Per la connessione `conn-plc-line01`:

```bash
EDGE_OPCUA_USERNAME__CONN_PLC_LINE01='press01'
EDGE_OPCUA_PASSWORD__CONN_PLC_LINE01='...'
EDGE_OPCUA_SERVER_CERT_PATH__CONN_PLC_LINE01='/etc/edge-gateway/certs/press01-server.der'
```

Ogni variabile della tabella precedente si può sovrascrivere così. Per quella connessione vince
il valore specifico; un valore specifico vuoto conta come non impostato e si applica la
variabile generale del gateway. Due id che differiscono solo per questi caratteri (`conn-a` e
`conn_a`) hanno lo stesso suffisso: dai alle connessioni id distinti. Dopo una modifica
riavvia il gateway.

Nel kit dei dataset (`project_repo/machine-logs-ml-pipeline/deploy/on-premise`) il gateway legge
le variabili per connessione da `edge-credentials.env`, accanto al file compose.

### OPC UA con X.509 e pinning del certificato del server

In modalità `x509-cert` il gateway apre un canale `Basic256Sha256` con `SignAndEncrypt` e fissa
(pinning) il certificato del server OPC UA del PLC: il canale è cifrato verso quella chiave,
quindi un dispositivo con un'altra chiave non può spacciarsi per il PLC.

1. Crea un certificato client con la sua chiave per il gateway e aggiungi il certificato ai
   client fidati del server OPC UA del PLC (in TIA Portal di Siemens o nello strumento del
   costruttore).
2. Esporta il certificato del server del PLC.
3. Metti i tre file nella cartella `certs` accanto al bundle, leggibili dall'utente 10001. Il
   bundle la monta in sola lettura in `/etc/edge-gateway/certs`.
4. Imposta i percorsi in `edge-gateway.env`, per esempio:

    ```bash
    EDGE_OPCUA_CERT_PATH='/etc/edge-gateway/certs/opcua-client.pem'
    EDGE_OPCUA_KEY_PATH='/etc/edge-gateway/certs/opcua-client.key'
    EDGE_OPCUA_SERVER_CERT_PATH='/etc/edge-gateway/certs/opcua-server.der'
    ```

5. Riavvia: `docker compose -f docker-compose.onprem.yml up -d`.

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

Con `EDGE_CONFIG_URL` impostata, il gateway scarica la configurazione dalla piattaforma ogni
`EDGE_CONFIG_SYNC_SEC` secondi (predefinito 30, minimo 5) e la applica solo quando il suo hash è
cambiato.

| Impostazione | Origine | Quando si applica |
| --- | --- | --- |
| Connessioni e mappatura dei tag | Console | Alla sincronizzazione successiva, senza riavvio |
| Limite dello spool | Console (**Buffer Spool SQLite Offline**) | Alla sincronizzazione successiva, se non è fissato da `EDGE_SPOOL_MAX_MB`; un limite più basso elimina le righe più vecchie alla scrittura successiva |
| Intervallo di sincronizzazione | `EDGE_CONFIG_SYNC_SEC` sull'host (predefinito 30 secondi) | Dopo un riavvio del gateway. La console non ha questa impostazione |
| URL di acquisizione | Console (**Target API Batch Ingest**) | Alla sincronizzazione successiva, se non è fissato da `EDGE_INGEST_URL` |
| Credenziali, chiave del gateway, file delle CA, `EDGE_MAX_FLUSH_SEC` | `edge-gateway.env` sull'host | Dopo un riavvio del gateway |

Un valore impostato sull'host vince sulla console: `EDGE_INGEST_URL` (impostata dal bundle) e
`EDGE_CONFIG_SYNC_SEC` (quando impostata) sono fisse. Un documento di configurazione che porta
un altro valore per queste impostazioni, per esempio da una versione precedente della
piattaforma, viene ignorato per quell'impostazione.

Una modifica della console che il gateway non può applicare viene registrata una volta e
compare in `settings_warnings` in ogni riga di log del ciclo finché non viene risolta. Succede
quando l'URL di acquisizione o l'intervallo di sincronizzazione sono fissati, quando il nuovo
URL ha uno schema non supportato o quando porterebbe la chiave da HTTPS a HTTP in chiaro.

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
| Limite | 1024 MB per impostazione predefinita; vale la scelta della console fra 256, 1024 e 4096 MB, a meno che `EDGE_SPOOL_MAX_MB` non fissi un altro valore (minimo 16 MB) |
| Spool pieno | Le righe vengono eliminate a partire dalle più vecchie, prima le letture rifiutate (dead letter) e poi quelle in coda, e solo quante ne servono per le nuove letture. Ogni eliminazione viene registrata e contata in `spool_evicted_total` |
| Piattaforma irraggiungibile, o HTTP 401, 403, 408, 429, 5xx | Le letture restano nello spool. La lettura dei dispositivi continua; l'invio viene ritentato con un'attesa crescente da 2 a 60 secondi con una componente casuale, più lunga se la piattaforma invia `Retry-After` |
| HTTP 413 | Il lotto viene diviso a metà finché non entra |
| Conferma persa (la piattaforma si è fermata dopo aver salvato il lotto, o la risposta è scaduta) | Il gateway rimanda lo stesso lotto con lo stesso identificativo (`X-PLCLake-Batch-Id`), anche dopo un proprio riavvio: il lotto in consegna è registrato nello spool. Con PostgreSQL la piattaforma salva l'identificativo insieme alle letture e conta una sola volta un lotto che ha già, anche dopo un riavvio; gli identificativi si conservano 7 giorni |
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

### Un gateway per macchina

Ogni gateway ha un identificativo, creato al primo avvio e conservato nel file `gateway-id`
accanto allo spool (imposta `EDGE_GATEWAY_ID` per sceglierlo). Il gateway lo invia con ogni lotto
nell'intestazione `X-PLCLake-Gateway-Id`.

Due gateway con la stessa configurazione leggerebbero entrambi ogni dispositivo, e ogni lettura
verrebbe salvata due volte. La piattaforma accetta quindi le letture di una macchina da un solo
gateway alla volta:

| Situazione | Che cosa succede |
| --- | --- |
| Un secondo gateway invia letture di una macchina che un altro gateway sta già inviando | Le sue letture vanno in quarantena come `duplicate_gateway`, la connessione mostra **Due gateway stanno inviando** nella console e il secondo gateway scrive un errore nel log |
| Il primo gateway si ferma | Dopo 20 secondi senza sue letture (cinque intervalli di campionamento, se più lunghi) subentra il secondo gateway. Un gateway di riserva non richiede altri interventi |
| Un gateway sostituito torna attivo e svuota il suo spool | Le letture più vecchie di quelle inviate dall'altro gateway vengono accettate; le altre sono copie e vanno in quarantena |
| Due gateway per macchine diverse | Normale: l'assegnazione è per macchina |

Tieni lo spool su un volume persistente: con una cartella dello spool nuova e vuota il gateway
riceve un nuovo identificativo, e le sue letture vengono rifiutate fino a 20 secondi dopo l'ultima
lettura inviata con il vecchio identificativo. I client che non inviano un identificativo
(script, gateway precedenti a questa versione) non vengono controllati.

## Timestamp

Ogni envelope porta l'istante in cui i valori sono stati misurati, quando il dispositivo lo
fornisce.

| Protocollo | Istante usato |
| --- | --- |
| OPC UA | L'ora del polling. Il server conserva il source timestamp dell'ultima variazione, quindi un valore stabile ripeterebbe un orario vecchio |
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
| `poll_errors`, `invalid_values` | Errori per connessione e valori esclusi. Una connessione la cui lettura fallisce viene riprovata dopo il doppio del suo intervallo di polling, poi 4, 8 volte e così via fino a un minuto (`consecutive_failures`, `retry_in_sec`), così un dispositivo che non risponde non rallenta le altre macchine; la prima lettura riuscita o una nuova configurazione azzera l'attesa |
| `clock_offset_sec` | Orologio del gateway meno orologio del server, dall'ultima risposta del server. Le letture portano l'ora del gateway: oltre 2 minuti il gateway scrive un avviso (al massimo ogni 10 minuti), perché il server mette in quarantena le letture avanti di oltre 5 minuti o più vecchie di `INGEST_MAX_EVENT_AGE_DAYS`. Attiva l'NTP sull'host del gateway |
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
| `--config-sync-sec` | `EDGE_CONFIG_SYNC_SEC`, 30 | Intervallo di sincronizzazione; se impostato qui o nella variabile resta fisso |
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
