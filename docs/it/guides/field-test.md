---
source: guides/field-test.md
source_hash: b98153ff2e63
---
# Primo collaudo su un PLC reale

Una checklist per la prima volta che PLCLake legge un dispositivo reale: circa 30 minuti, con la
piattaforma e il gateway già installati. Verifica quello che nessun simulatore può verificare:
indirizzi e ordine dei byte del dispositivo vero, le sue impostazioni di sicurezza, la rete
dell'impianto e i valori reali. Chi la esegue ha bisogno dello strumento di engineering o
dell'HMI del dispositivo per leggere gli stessi valori che legge PLCLake, e di nessun altro
permesso: PLCLake legge soltanto, non scrive mai su un registro o un nodo.

Annotate l'esito di ogni passo (OK, oppure che cosa è successo). L'ultima sezione dice che cosa
conservare.

## Prima di cominciare

| Elemento | Verifica |
| --- | --- |
| Piattaforma | Installata come in [Installazione on-premise](deploy-on-premise.md); la console si apre e `/readyz` risponde `ready` |
| Gateway | Installato su un host che raggiunge la rete dei PLC, come in [Edge gateway](edge-gateway.md#installare-il-gateway) |
| Dispositivo | Indirizzo e porta; per OPC UA l'URL dell'endpoint e la modalità di sicurezza; per Modbus l'unit id e la mappa dei registri del costruttore |
| Account sul dispositivo | Per OPC UA, un utente con diritti di sola lettura, oppure un certificato client di cui il PLC si fida |
| Riferimento | L'HMI o lo strumento di engineering che mostra 3 valori della macchina, per esempio una temperatura, un contatore e lo stato macchina |

## 1. Configurare la connessione (10 minuti)

1. In **Connessioni impianto** aggiungete la connessione: protocollo, indirizzo, endpoint, tipo
   di macchina e intervallo di polling (5 secondi è un buon inizio).
2. Collegate da 3 a 5 tag: il canale principale del tipo di macchina (senza, la console rifiuta
   la connessione), la temperatura se c'è, e lo stato macchina con la sua mappa dei valori.
   Indirizzi: [Indirizzi dei tag](edge-gateway.md#indirizzi-dei-tag).
3. Entro 30 secondi il gateway carica la nuova configurazione. Nel suo log
   (`docker compose -f docker-compose.onprem.yml logs -f --tail 50 edge-gateway`) la riga di
   ciclo mostra `active_connections` comprendendo quella nuova.

Atteso: `poll_errors` e `invalid_values` vuoti. Un'eccezione Modbus o uno stato OPC UA come
`BadNodeIdUnknown` indica l'indirizzo sbagliato; correggetelo nella console e attendete la
sincronizzazione successiva.

## 2. Confrontare i valori (5 minuti)

PLCLake conserva finestre di 5 minuti, non singole letture: confrontate quindi valori che
cambiano lentamente (una temperatura, una pressione, un setpoint) e annotateli sull'HMI alcune
volte durante la finestra.

1. Dopo la prima finestra completa di 5 minuti aprite **Valutazione flotta**: la macchina compare
   con la sua finestra. Le stesse righe arrivano da `GET /api/v1/features?machineId=...&limit=5`.
2. Confrontate la media della finestra (`primary_metric_mean`, `temp_mean`) con i valori annotati
   sull'HMI; per un contatore confrontate `primary_metric_max` con l'HMI alla fine della finestra.

Atteso: gli stessi valori, entro la variazione della finestra. Differenze tipiche e loro causa:

| Differenza | Causa |
| --- | --- |
| Un float Modbus è assurdo (per esempio 1.2e-38 o 4.5e+15) | Ordine delle parole sbagliato: provate `float32_le` al posto di `float32` |
| Un valore è 10 o 100 volte troppo grande o piccolo | Fattore di scala del collegamento; il registro contiene decimi o centesimi |
| Un valore appartiene a un'altra macchina | Unit id sbagliato dietro un gateway Modbus, oppure nodo sbagliato |
| Lo stato è sconosciuto | La mappa dei valori del collegamento `state` non copre il valore che manda il PLC |

## 3. Interrompere la rete (5 minuti)

1. Scollegate il gateway dalla piattaforma per 2 minuti (staccate il cavo verso il server o
   bloccate la porta), mentre il gateway raggiunge ancora il PLC.
2. Nel log del gateway `remaining_spool` cresce e compare `failed_batches`: le letture restano
   sul disco del gateway.
3. Ricollegate. Entro un minuto `remaining_spool` torna a 0.

Atteso: in **Valutazione flotta** la finestra di quei minuti non ha buchi per questa macchina.

## 4. Interrompere il dispositivo (5 minuti)

1. Scollegate il PLC dal gateway per 1 minuto (oppure fermate il suo server OPC UA).
2. Il log del gateway mostra una voce `poll_errors` per la connessione; la piattaforma resta
   raggiungibile.
3. Ricollegate: le letture riprendono da sole.

Atteso: la finestra mostra meno campioni per quel minuto, e nessun valore è stato inventato per
riempirla.

## 5. Estrarre i dati (5 minuti)

1. Dopo 10 minuti di raccolta esportate in CSV le finestre della macchina da **Valutazione
   flotta, Export dati e BI** (oppure `GET /api/v1/features?format=csv&machineId=...`).
2. Aprite il file: una riga per finestra, `sample_count` vicino al numero atteso (300 secondi
   divisi per l'intervallo di polling), nessuna riga `is_simulated`.

## Che cosa conservare

Conservate in una cartella, senza password o chiavi:

- l'esito di ogni passo;
- il log del gateway durante il collaudo (`docker compose ... logs edge-gateway > gateway.log`);
- il CSV esportato;
- uno screenshot dell'HMI e uno della console con gli stessi valori;
- modello del dispositivo, versione del firmware e impostazioni del protocollo (modalità di
  sicurezza, unit id).

Anche un passo non riuscito è un risultato: finisce in una issue con questo materiale, così la
correzione arriva con il suo test.

Quando il collaudo è superato, prosegui con la [Checklist di go-live](go-live.md).
