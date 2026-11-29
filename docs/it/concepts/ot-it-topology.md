---
source: concepts/ot-it-topology.md
source_hash: b2f7b9e6eceb
---
# Topologia OT/IT

Dove gira l'edge gateway, quali flussi di rete servono a PLCLake e quali protocolli parla.
Da leggere prima di concordare il progetto di rete con i team OT e IT dello stabilimento.

## Chi comunica con chi

PLCLake tiene separate le macchine e la piattaforma. Solo l'edge gateway apre connessioni
verso PLC e contatori; la piattaforma non interroga mai una macchina. Il gateway invia poi le
letture alla piattaforma con un'unica connessione HTTP(S) in uscita, quindi la piattaforma non
ha mai bisogno di una connessione verso la rete delle macchine.

| Flusso | Da | A | Porta | Serve per |
| --- | --- | --- | --- | --- |
| Polling | Edge gateway | PLC e contatori | OPC UA `4840`, Modbus TCP `502`, broker MQTT `1883` o `8883`, contatori HTTP sulla loro porta | Leggere le macchine |
| Letture e configurazione | Edge gateway | Piattaforma | `443` dietro il proxy TLS on-premise (`80` senza TLS; `3000` sullo stack di valutazione) | `POST /api/v1/ingest/batch`, `GET /api/v1/edge/config` |
| Console, API, BI | Utenti e strumenti di BI | Piattaforma | `443` (o `80`) | Console, API REST, export CSV |
| Verifica (facoltativa) | Piattaforma | PLC e contatori | la porta della connessione | Il pulsante **Probe** di una connessione |

La verifica è l'unico flusso dalla piattaforma verso una macchina: una connessione TCP (una
richiesta HTTP per i contatori HTTP) che controlla se l'endpoint è raggiungibile dal server.
Dove il server non raggiunge la rete delle macchine, che è proprio lo scopo della topologia
con edge gateway, una verifica fallita è prevista e non dice nulla sul gateway.

## Topologie di installazione

La console registra, per sito e per connessione, una di tre topologie. La scelta documenta
dove gira il gateway; il gateway si comporta allo stesso modo in tutte e tre.

| Topologia | Dove gira il gateway | Rete tra gateway e piattaforma | Uso tipico |
| --- | --- | --- | --- |
| LAN on-premise (`on-premise-lan`) | Sulla rete di stabilimento, spesso sullo stesso server della piattaforma | Rete locale | Stabilimento singolo, piattaforma installata in stabilimento |
| VPN site-to-site (`site-to-site-vpn`) | Accanto alla piattaforma, raggiunge le sottoreti PLC remote attraverso una VPN | Tunnel VPN, con liste di accesso limitate agli indirizzi e alle porte dei PLC | Server centrale, stabilimenti già collegati in VPN |
| Push da edge gateway (`edge-gateway-push`) | Su un host interno alla rete di stabilimento | Solo HTTPS in uscita dallo stabilimento | Piattaforma in un data center o in cloud, nessun accesso in ingresso allo stabilimento |

In ogni topologia il gateway conserva le letture nel proprio spool locale finché la
piattaforma non è raggiungibile. Lo spool contiene 1024 MB per impostazione predefinita (256 MB
o 4096 MB selezionabili dalla console). Quando è pieno vengono eliminate le letture più
vecchie per fare spazio, e ogni eliminazione viene registrata nel log; dimensionate lo spool
sull'interruzione più lunga da coprire. Il numero di letture che vi entrano dipende dal numero
di canali per lettura.

## Dove collocare il gateway

- Collocate il gateway dove raggiunge i PLC e nient'altro: nelle reti industriali di solito è
  la zona operativa, oppure una DMZ tra la rete di controllo e la rete aziendale.
- Consentite solo i flussi della tabella precedente. Il gateway non ha bisogno di accedere al
  database né di connessioni in ingresso; il kit di installazione generato dalla console lo
  esegue con la rete dell'host, quindi il confine è il firewall dell'host.
- Il gateway si autentica sulla piattaforma con una chiave API con scope `edge`, che può solo
  inviare letture e leggere l'elenco delle connessioni. Vedi
  [chiavi API e utenti](../guides/api-keys-and-users.md).

PLCLake non è certificato secondo la IEC 62443 né secondo altre norme di sicurezza
industriale; la segmentazione della rete e la sua approvazione restano allo stabilimento (vedi
le [avvertenze](../disclaimer.md)).

## Protocolli

Cosa parla oggi il gateway, come implementato nei suoi driver:

| Protocollo | Tipo di connessione | Trasporto | Autenticazione | Indirizzamento |
| --- | --- | --- | --- | --- |
| OPC UA | `opcua` | TCP, di solito `4840` | anonima, nome utente e password, certificato X.509 (`Basic256Sha256`, firma e cifratura) con certificato del server vincolato | Node id come `ns=3;s=Temperature`, in polling |
| Modbus TCP | `modbus-tcp` | TCP `502` | nessuna (il protocollo non la prevede) | Coil, ingressi discreti, holding register e input register; indirizzamento Modicon `40001` e `30001`; `uint16`, `int16`, `uint32`, `int32`, `float32`, `float32_le`; unit id da 0 a 255 |
| MQTT | `mqtt-sparkplug` | TCP `1883`, o `8883` con TLS | nome utente e password, certificato della CA | Sottoscrizione a topic; payload JSON letti per percorso puntato, compresi array di metriche JSON in stile Sparkplug |
| Contatori HTTP | `http-rest-meter` | HTTP o HTTPS, qualsiasi porta | token bearer, mai inviato in HTTP senza TLS salvo autorizzazione esplicita | Campi JSON letti per percorso puntato, in polling con GET |

Limiti da conoscere prima della messa in servizio:

- I controllori Siemens e Rockwell si raggiungono tramite il loro server OPC UA. Il protocollo
  S7 (ISO-on-TCP) ed EtherNet/IP non sono supportati nativamente: un controllore senza server
  OPC UA ne richiede uno, oppure un gateway di protocollo.
- I payload MQTT devono essere JSON. I messaggi Sparkplug B binari (protobuf) non vengono
  decodificati; vengono conteggiati e registrati nel log come scartati.
- Modbus RTU (seriale), PROFINET, BACnet e i protocolli proprietari dei CNC non sono
  supportati.

Come configurare ogni protocollo, compresa la mappatura dei tag, è spiegato in
[connessioni di impianto](../guides/plant-connections.md); i tipi del catalogo e le
enumerazioni sono in [tipi di PLC](../reference/plc-types.md).
