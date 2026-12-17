---
source: guides/plant-connections.md
source_hash: e7973be32d8f
---
# Connessioni di impianto

La vista **Connessioni Impianto** contiene ciò che serve agli edge gateway: la policy di rete,
una connessione per dispositivo con la sua mappatura dei tag, le chiavi macchina e il kit di
installazione. Questa pagina descrive ogni parte e le regole che il server applica.

![Vista Connessioni Impianto](../assets/screenshots/05-plant-connections-it.png)

La schermata è precedente alla versione 1.1: in produzione l'opzione **LAN Interna Fiducia** è
bloccata e ogni richiesta richiede un token.

## Chi può modificare che cosa

Per leggere la vista serve lo scope `read`. Per salvare la policy, aggiungere, modificare,
sondare o eliminare una connessione, ruotare le chiavi e scaricare il bundle serve il permesso
`canWriteConfig`, che per impostazione predefinita ha solo il ruolo amministratore. Per ruotare
la chiave admin serve anche `canManageUsers`. Vedi [Chiavi API e utenti](api-keys-and-users.md).

## Policy di rete

| Campo | Effetto |
| --- | --- |
| Modalità Installazione e Rete | `on-premise-lan`, `edge-gateway-push` o `site-to-site-vpn`. Viene registrata nella configurazione del gateway e nel bundle; il gateway funziona allo stesso modo in tutti e tre i casi |
| Nome Impianto / Sito | Compare nei file del bundle |
| Subnet CIDR OT PLC | Scritta come commento nello script di installazione |
| Target API Batch Ingest | L'URL a cui i gateway inviano i dati, che termina con `/api/v1/ingest/batch`. Arriva ai gateway a ogni sincronizzazione della configurazione |
| Obbligo Token API Ingest | In produzione l'autenticazione è sempre obbligatoria e l'opzione è bloccata |
| Buffer Spool SQLite Offline | 256, 1024 o 4096 MB: il limite dello spool (buffer locale) del gateway, applicato subito |

La piattaforma non legge mai un PLC da sé. In qualunque modalità i dati le arrivano solo da un
edge gateway che li invia all'URL di acquisizione. La modalità descrive dove si trova quel
gateway.

| Modalità | Disposizione tipica |
| --- | --- |
| LAN Diretta On-Premise | Piattaforma e gateway sulla stessa rete aziendale |
| Edge Gateway + Spool SQLite | Gateway nella rete di stabilimento, piattaforma altrove, raggiunta in HTTPS |
| VPN Site-to-Site | Gateway in un sito remoto, piattaforma raggiunta attraverso un tunnel VPN |

## Aggiungere una connessione

Fai clic su **Aggiungi Endpoint**. Una connessione è un dispositivo letto dal gateway.

| Campo | Regole |
| --- | --- |
| Nome Visualizzato | Fino a 80 caratteri |
| Profilo Catalogo PLC / Macchina | Il tipo di macchina del [catalogo PLC](../data/catalog.md). Determina il dominio e la mappatura dei tag proposta |
| ID Macchina, ID Linea | Fino a 32 caratteri ciascuno. L'ID macchina identifica il dispositivo in tutte le tabelle |
| Protocollo Industriale | `opcua`, `modbus-tcp`, `mqtt-sparkplug` (in console **MQTT, messaggi JSON**: lo Sparkplug B binario non viene decodificato) o `http-rest-meter` |
| Intervallo Polling | 1, 2, 5, 10 o 30 secondi. Viene inviato con ogni lettura come `sample_interval_ms` |
| Host / IP PLC, Porta | L'indirizzo a cui si collega il gateway |
| URL Endpoint / Registri Modbus / Topic MQTT | OPC UA: l'URL `opc.tcp://` dell'endpoint o un percorso. Modbus: lo unit id, per esempio `unit=1`. MQTT: il topic da sottoscrivere. HTTP: il percorso dell'URL |
| Usa HTTPS (TLS) | Solo contatori HTTP. Necessario per inviare un token bearer al contatore |
| Percorso di Trasporto | Descrittivo, come la modalità di rete |
| Modalità Autenticazione Dispositivo | `anonymous`, `username-password`, `x509-cert` o `bearer-token`. Le credenziali vere e proprie si impostano sull'host del gateway, vedi [Edge gateway](edge-gateway.md#autenticazione-e-certificati) |

Ai gateway arrivano solo le connessioni abilitate. Disabilitare una connessione ne ferma la
lettura alla sincronizzazione successiva; eliminarla la toglie dall'elenco.

Una nuova installazione parte senza connessioni. Per una dimostrazione,
`SEED_DEMO_CONNECTIONS=true` sulla piattaforma aggiunge tre connessioni di esempio, con
indirizzi che non esistono in una rete reale, quando la piattaforma si avvia senza un archivio
delle connessioni già salvato. La variabile viene ignorata in produzione e dopo il primo
salvataggio dell'archivio delle connessioni. Le installazioni aggiornate da una versione
precedente possono contenere ancora gli esempi: disabilitali o eliminali prima di installare un
gateway.

## Mappatura dei tag

Una voce della mappatura collega una sorgente del dispositivo a una misura
dell'[envelope di telemetria](../concepts/telemetry-envelope.md): indirizzo della sorgente,
campo di destinazione, fattore di scala e unità. Una connessione ha al massimo 16 voci; il
fattore di scala deve essere maggiore di zero.

Il profilo del catalogo propone le voci. Nel modulo ogni voce ha questi campi:

| Campo | Significato |
| --- | --- |
| Indirizzo sorgente | Registro, node id o percorso JSON, vedi [Edge gateway](edge-gateway.md#indirizzi-dei-tag) |
| Campo di destinazione | La misura in `metrics` (per esempio `temp_c`), oppure `state` o `error_code` |
| Fattore di scala | Il valore grezzo viene moltiplicato per questo fattore. Non si usa per `state` ed `error_code` |
| Unità | Mostrata nella console. Non si usa per `state` ed `error_code` |
| Mappa dei valori | Solo per `state` ed `error_code`: coppie `valore=testo` separate da virgole, intervalli come `min..max`, per esempio `0=IDLE, 1=RUNNING, 2..9=FAULT` |

Mappa lo stato della macchina e, se il PLC lo espone, il numero di allarme: senza una voce
`state` le letture non hanno uno stato e non contano nella disponibilità. Le regole sono in
[Edge gateway](edge-gateway.md#stato-macchina-e-codice-di-errore). Il modulo modifica le voci
proposte dal profilo; per aggiungere o togliere voci invia l'intera connessione attraverso
l'API con un token API personale di un amministratore (scope `admin`):

```bash
curl -fsS -X POST https://plclake.plant.local/api/v1/connections \
  -H "X-API-Key: pat_live_..." -H "Content-Type: application/json" \
  -d '{
    "id": "conn-sim01",
    "name": "Contatore gas virtuale",
    "machineId": "SIM-01",
    "lineId": "line-01",
    "machineType": "gas-flow-meter",
    "protocol": "modbus-tcp",
    "deploymentTopology": "edge-gateway-push",
    "host": "192.168.1.50",
    "port": 1502,
    "endpointOrTopic": "unit=1",
    "pollIntervalSec": 5,
    "authMode": "anonymous",
    "tagBindings": [
      { "sourceTag": "HR:40001", "targetMetric": "flow_nm3_h", "scaleFactor": 0.1, "unit": "Nm3/h" },
      { "sourceTag": "HR:40003:float32", "targetMetric": "pressure_bar", "scaleFactor": 1, "unit": "bar" },
      { "sourceTag": "HR:40005", "targetMetric": "temp_c", "scaleFactor": 0.1, "unit": "C" },
      { "sourceTag": "HR:40010", "targetMetric": "state", "scaleFactor": 1, "unit": "",
        "valueMap": { "0": "IDLE", "1": "RUNNING", "2": "FAULT" } }
    ]
  }'
```

Con un `id` esistente la chiamata aggiorna quella connessione e ne sostituisce la mappatura. La
sintassi degli indirizzi per ogni protocollo è in
[Edge gateway](edge-gateway.md#indirizzi-dei-tag).

Ogni lettura deve contenere la misura principale del suo tipo di macchina (vedi
[Tipi di PLC](../reference/plc-types.md)): il server mette in quarantena le letture che non la
hanno. Per questo una connessione si salva solo se il suo tipo di macchina è nel catalogo PLC e
uno dei suoi tag è collegato alla misura principale di quel tipo; altrimenti la console e
`POST /api/v1/connections` rispondono con il motivo (`422`). Una macchina la cui misura
principale non corrisponde a nessun tipo predefinito riceve prima un tipo personalizzato nel
catalogo PLC. Gli altri canali sono facoltativi; `temp_c`, se associato, deve restare fra -50 e
250 °C.

Ogni connessione ha bisogno del proprio ID macchina. L'ID identifica la macchina in ogni
finestra, dataset e report: due connessioni con lo stesso ID mescolerebbero le letture di due
dispositivi nelle stesse finestre, con il numero di campioni raddoppiato e una qualità dei dati
che sembra perfetta. La console e `POST /api/v1/connections` rifiutano un ID già usato da
un'altra connessione (`409`, l'altra connessione in `conflictingConnectionId`); maiuscole e
minuscole non contano. Una macchina con due dispositivi, per esempio un PLC e un contatore di
energia, riceve un ID per dispositivo, come `PRESS-01` e `PRESS-01-ENERGY`.

## Sondare una connessione

**Sonda Socket** apre una connessione TCP (una GET HTTP per i contatori) dal server della
piattaforma all'indirizzo del dispositivo, con un timeout di 2,5 secondi, e registra esito e
latenza. Risponde a una sola domanda: il server della piattaforma raggiunge quell'indirizzo? Il
gateway non è coinvolto. Quando solo il gateway raggiunge la rete dei PLC, la sonda fallisce e
il gateway funziona comunque; in quel caso controlla il log del gateway.

La sonda segue la policy della piattaforma sugli indirizzi in uscita:

- le reti private (per esempio `192.168.0.0/16`, `10.0.0.0/8`) sono ammesse;
- `localhost` e gli indirizzi di loopback sono rifiutati, a meno che sulla piattaforma sia
  impostato `ALLOW_LOOPBACK_PROBE=true`;
- gli indirizzi dei metadati cloud e i nomi host che terminano con `.internal` sono sempre
  rifiutati;
- un nome host viene risolto una volta e ogni indirizzo ottenuto viene controllato.

Un indirizzo rifiutato mostra il codice di errore `SSRF_BLOCKED`. Ogni client può eseguire 30
sonde al minuto.

**Invia Batch Test** manda una lettura sintetica della connessione direttamente
all'acquisizione della piattaforma. Dimostra che la piattaforma accetta dati per quella
macchina; anche questa prova non usa il gateway.

## Stato della connessione

| Stato | Significato |
| --- | --- |
| `configured` | Salvata; nessuna lettura ricevuta finora |
| `connected` | Le letture arrivano |
| `stale` (**NESSUN DATO RECENTE**) | La connessione ha inviato letture in passato, ma da cinque intervalli di polling, e almeno da due minuti, non arriva nulla. Cause tipiche: il gateway è fermo, il suo token è scaduto o è stato ruotato, la rete è interrotta o il dispositivo è spento. Controlla il log del gateway |
| `unreachable` | L'ultima sonda dal server della piattaforma è fallita |
| `disabled` | Disattivata dalla console |

Sotto lo stato la console mostra l'ora dell'ultima lettura. Stato, ultima lettura e numero di
letture si conservano quando il server si riavvia. La regola di alert predefinita
**No data for more than 10 minutes** segnala la stessa situazione via e-mail e webhook, vedi
[Gestione operativa](operations.md#alert-canali-di-notifica-e-diagnostica-smtp).

## Chiavi macchina

I tre pulsanti **Ruota Chiave Edge (gw)**, **Ruota Chiave Lettura BI (bi)** e **Ruota Chiave
Admin (adm)** emettono una chiave macchina con scope `edge`, `read` o `admin` (prefissi
`gw_live_`, `bi_live_`, `adm_live_`). Per ogni scope esiste una sola chiave macchina alla
volta: la rotazione ne emette una nuova e la precedente smette subito di funzionare, quindi
aggiorna ogni gateway o client che la usava. La chiave viene mostrata una sola volta e salvata
solo come hash.

Le chiavi macchina non sono legate a un utente. Quando vuoi un proprietario, una scadenza e una
chiave per ogni client, l'alternativa sono i token API personali; vedi
[Chiavi API e utenti](api-keys-and-users.md).

## Bundle di installazione

**Bundle Deploy** genera il kit di installazione di un gateway a partire dalla policy attuale e
dalle connessioni abilitate. Salva i quattro file in una sola cartella sull'host del gateway.

| File | Contenuto |
| --- | --- |
| `connections.json` | L'elenco delle connessioni al momento della generazione, usato all'avvio quando la piattaforma non è raggiungibile |
| `edge-gateway.env` | URL di acquisizione, URL della configurazione, impostazioni dello spool, `EDGE_MAX_FLUSH_SEC`, `EDGE_GATEWAY_TOKEN` e le variabili delle credenziali dei dispositivi, commentate, con quelle che servono a ciascuna connessione |
| `docker-compose.onprem.yml` | Il servizio del gateway (rete dell'host, volume persistente per lo spool, `./certs` montata in sola lettura) e un PostgreSQL locale opzionale, avviato solo con `--profile local-db` |
| `install-onprem.sh` | Controlla file e token, crea il `.env` locale e la cartella `certs`, controlla l'immagine, avvia il gateway e chiama l'endpoint di salute della piattaforma |

`EDGE_GATEWAY_TOKEN` contiene il segnaposto `<PASTE_ROTATED_TOKEN>` ogni volta che la
piattaforma impone l'autenticazione (sempre in produzione): incolla la chiave al suo posto,
altrimenti lo script di installazione si ferma. Quando la piattaforma non richiede una chiave,
la variabile viene omessa e un commento lo spiega.

Il bundle fa riferimento all'immagine `plclake-edge-gateway:local`, che costruisci dal
repository o carichi da un archivio: vedi [Edge gateway](edge-gateway.md#installare-il-gateway).

Il bundle imposta `EDGE_INGEST_URL`, che fissa l'URL di acquisizione su quel gateway: una
modifica successiva di **Target API Batch Ingest** nella console viene quindi ignorata e
segnalata nel log del gateway. Per spostare un gateway installato su un altro URL, modifica
`EDGE_INGEST_URL` in `edge-gateway.env` sull'host del gateway ed esegui
`docker compose -f docker-compose.onprem.yml up -d`; togli la riga se il gateway deve seguire
la console. Connessioni e limite dello spool seguono sempre la console; non serve un nuovo
bundle quando aggiungi o modifichi una connessione.
