---
source: data/collection.md
source_hash: ea1cb73a5ba3
---
# Raccolta

Che cosa PLCLake raccoglie da ogni macchina e con quale frequenza, come i dati errati vengono
tenuti fuori dal dataset e che cosa succede quando la rete di stabilimento o il server non sono
disponibili. Per chi usa i dati e deve potersi fidare dei numeri, e per i tecnici che verificano
che una linea sia raccolta per intero.

## Che cosa si raccoglie

L'edge gateway interroga ogni connessione configurata in **Connessioni Impianto** e trasforma i
valori in un evento nell'envelope (busta dati) di telemetria. I campi dell'envelope, i tipi e i
limiti sono elencati nello [schema del dataset](../reference/dataset-schema.md); i principali
sono:

| Campo | Da dove arriva |
| --- | --- |
| `event_id` | Generato dal gateway (`gw-<macchina>-<id casuale>`), usato per la deduplica |
| `timestamp` | Istante della lettura (vedi [Timestamp di origine](#timestamp-di-origine)) |
| `machine_id`, `line_id`, `machine_type` | La connessione in Connessioni Impianto |
| `domain` | Il profilo di catalogo del tipo di macchina |
| `state`, `error_code` | Dai tag associati alle destinazioni `state` ed `error_code`, attraverso la loro tabella di valori. Senza un tag associato a `state` il campo non viene inviato: lo stato è sconosciuto e il server non conta la lettura come macchina in marcia o disponibile |
| `level` | Ricavato dallo stato e dal codice di errore |
| `metrics` | Un numero per ogni tag mappato, con il nome del canale di destinazione (`temp_c`, `cycle_ms`, `power_kw`, ...) |
| `sample_interval_ms` | L'intervallo di polling della connessione, usato dal server per le colonne di qualità del dato |
| `source_protocol`, `source_host` | Protocollo e indirizzo del dispositivo (non salvati dal server) |

Ogni connessione associa gli indirizzi del PLC (node id OPC UA, registri Modbus, percorsi JSON)
a nomi di canale, con un fattore di scala facoltativo. Nomi e unità dei canali vengono dal
[catalogo](catalog.md).

!!! warning "Mappare il canale primario"
    Il server richiede in ogni evento il canale primario del tipo di catalogo (ad esempio
    `cycle_ms` per un PLC, `power_kw` per un contatore elettrico) e mette in quarantena con
    `missing_primary_metric` gli eventi che ne sono privi. Associare un tag di ogni connessione a
    quel canale. `temp_c` è facoltativo: associarlo quando la macchina ha una temperatura (gradi
    Celsius, tra -50 e 250).

Gli altri canali sono facoltativi e il server non li completa mai con valori propri. Quando un
evento non contiene `temp_c`, il canale secondario del tipo di catalogo, `vibration_mm_s` o
`cycle_ms`, gli aggregati di quel canale nella finestra (ad esempio `temp_mean`,
`secondary_metric_mean`, `vibration_p95`, `cycle_ms_mean`) sono calcolati sugli eventi che lo
contengono e restano vuoti (null) quando nessuno lo contiene; la console li mostra come `--`. Un
`vibration_mm_s` negativo o un `cycle_ms` non maggiore di zero vale come assente.

### Con quale frequenza

- Ogni connessione viene interrogata con il proprio intervallo, scelto in Connessioni Impianto:
  1, 2, 5, 10 o 30 secondi (5 come impostazione predefinita).
- Il gateway invia al server lotti fino a 200 eventi. Ogni ciclo dedica al massimo
  `EDGE_MAX_FLUSH_SEC` secondi (2 come impostazione predefinita) allo svuotamento dello spool,
  così il polling continua mentre, dopo un'interruzione, viene inviato l'arretrato.
- Un tag il cui valore non è un numero finito (`NaN`, `Infinity`, una stringa come `N/A`, un
  array) viene escluso dall'evento e segnalato nel log del gateway; gli altri tag della stessa
  lettura vengono mantenuti.

I protocolli supportati e le regole di indirizzamento sono nel
[riferimento dei tipi di PLC](../reference/plc-types.md) e nella
[guida all'edge gateway](../guides/edge-gateway.md).

## Qualità del dato sul server

Ogni evento passa per gli stessi controlli, qualunque sia il livello di validazione della
richiesta (permissivo come impostazione predefinita; con `X-Validation-Mode: strict` l'intero
lotto viene rifiutato con HTTP 400 se un evento viola lo schema). Un evento che non supera un
controllo non viene aggregato: viene registrato in quarantena con un motivo e un hash SHA-256 che
identifica il payload.

### Motivi di quarantena

| Motivo | Significato |
| --- | --- |
| `invalid_json_object` | L'evento non è un oggetto JSON |
| `missing_or_invalid_envelope` | Manca `machine_id` o un `timestamp` interpretabile, oppure `state` è presente ma non è un valore ammesso |
| `timestamp_in_future` | Il timestamp è avanti di oltre 5 minuti rispetto all'orologio del server |
| `timestamp_too_old` | Il timestamp è più vecchio di `INGEST_MAX_EVENT_AGE_DAYS` (30 giorni se non impostato) |
| `timestamp_without_offset` | Il timestamp non ha l'offset UTC (`Z` o `+01:00`): il suo fuso orario è sconosciuto |
| `duplicate_gateway` | Un altro edge gateway sta inviando la stessa macchina nello stesso momento: questa lettura è la sua seconda copia |
| `oversized_machine_id`, `oversized_line_id`, `oversized_site_id` | Identificativo più lungo di 64 caratteri |
| `oversized_event_id` | Identificativo dell'evento più lungo di 128 caratteri |
| `oversized_error_code` | Codice di errore più lungo di 64 caratteri |
| `too_many_metrics` | Più di 64 metriche in un evento |
| `oversized_metric_key` | Un nome di metrica più lungo di 64 caratteri |
| `invalid_sample_interval` | `sample_interval_ms` non è un numero da 1 a 86.400.000 |
| `invalid_or_out_of_range_temp` | `temp_c` presente ma non numerico, o fuori dall'intervallo da -50 a 250 |
| `missing_primary_metric` | Manca il canale primario del tipo di catalogo |
| `invalid_primary_metric` | Il canale primario non è un numero o è negativo |

La quarantena è visibile nella console (**Simulazione Live**, scheda **Coda Quarantena**) e
nello snapshot live dell'API (`quarantineRecords`, gli ultimi 200 record). La risposta
dell'ingestione comunica al mittente quanti eventi sono finiti in quarantena, e l'edge gateway
riporta il conteggio nel proprio log. Con PostgreSQL, gli eventi in quarantena ricevuti
dall'API di ingestione vengono salvati anche nella tabella `ingest_quarantine` (motivo, ora, i
primi 4.096 caratteri del contenuto e il suo hash) per 30 giorni, al massimo 100.000 record;
senza PostgreSQL restano solo in memoria.

Per leggere la quarantena da uno script, chiamare `GET /api/v1/ingest/quarantine` con un token
che abbia lo scope `read`. Restituisce i record dal più recente e accetta `limit` (da 1 a 1000,
100 come impostazione predefinita), `offset`, `reason` (uno dei motivi elencati sopra) e `since`
(un'ora in formato ISO 8601). Con PostgreSQL la risposta viene da `ingest_quarantine`; senza,
dagli ultimi 200 record tenuti in memoria, che un riavvio azzera. La descrizione completa è nel
[riferimento API](../reference/api.md).

```bash
curl -sS "$PLCLAKE_URL/api/v1/ingest/quarantine?reason=missing_primary_metric&limit=20" \
  -H "X-API-Key: $PLCLAKE_READ_KEY"
```

`timestamp_in_future` indica di solito un orologio errato sul PLC o sul gateway: sincronizzarli
entrambi con NTP. Il gateway sostituisce già con la propria ora un timestamp del dispositivo che
sia avanti di oltre 60 secondi.

### Deduplica

Un evento la cui chiave è già stata vista viene contato come `deduplicated` e scartato. La
chiave si imposta in **Configurazione Job**: il solo identificativo dell'evento
(`event_id_strict`, predefinito) oppure identificativo più timestamp (`event_id_plus_timestamp`).
Il server ricorda le 50.000 chiavi più recenti della run di ingestione. Questo assorbe il caso tipico di
un lotto inviato due volte, quando il gateway ha perso la risposta del server e ha ritentato.

### Eventi in ritardo

Le finestre sono tenute in memoria, fino a 5.000 per run (con 20 macchine e finestre di 5
minuti, circa 19 ore di dati). Raggiunto il limite, le finestre più vecchie vengono scritte in
PostgreSQL e chiuse definitivamente. Un evento che appartiene a una finestra già chiusa viene accettato ma non può
essere aggiunto a nessuna riga di feature: la risposta dell'ingestione lo riporta in
`lateDropped` e la run lo conta in `lateEventsDropped`. Gli eventi fuori ordine la cui finestra è
ancora aperta vengono aggregati normalmente.

## Interruzioni di rete

L'edge gateway è progettato per un collegamento poco affidabile tra stabilimento e server.

- **Spool.** Ogni lettura viene scritta in un file SQLite locale (`EDGE_SPOOL_DB`) prima
  dell'invio e cancellata solo dopo che il server l'ha accettata. Lo spool sopravvive a un
  riavvio o a un'interruzione di corrente del gateway.
- **Store-and-forward.** Finché il server non è raggiungibile, il polling continua e le letture
  si accumulano nello spool. I tentativi si diradano da 2 fino a 60 secondi, con una componente
  casuale, e rispettano `Retry-After` quando il server lo invia. Quando il collegamento torna,
  l'arretrato viene inviato dal più vecchio, pochi secondi per ciclo.
- **Database fermo.** Il server conferma un lotto solo dopo che PostgreSQL l'ha salvato.
  Finché PostgreSQL è fermo, si riavvia o rifiuta le scritture (disco pieno), l'ingestione
  risponde 503 con `Retry-After: 10` e le letture restano nello spool; vengono inviate quando il
  database torna. Un riavvio del server durante l'interruzione non fa perdere nulla.
- **Conferma persa.** Ogni lotto ha un identificativo, salvato in PostgreSQL dalla stessa
  istruzione che salva le sue letture. Se il server si ferma dopo aver salvato un lotto e prima
  di rispondere, il gateway lo rimanda e il server lo riconosce: le letture vengono contate una
  sola volta. Senza PostgreSQL il controllo sugli identificativi degli eventi è in memoria e non
  sopravvive a un riavvio.
- **Limite di dimensione.** Lo spool è limitato a `EDGE_SPOOL_MAX_MB` (1024 MB come impostazione
  predefinita; la dimensione si può scegliere anche in Connessioni Impianto). Quando è pieno, le
  righe più vecchie vengono cancellate per fare posto alle nuove letture e il gateway registra
  quante ne ha eliminate (`spool_evicted_total`). Dimensionare lo spool per l'interruzione più
  lunga prevista.
- **Eventi rifiutati.** Un evento che il server rifiuta in modo definitivo (HTTP 400, 413 o 422)
  viene spostato in una tabella dead-letter dello spool, isolato dal resto del suo lotto, così
  non può bloccare i dati successivi.

### Timestamp di origine

L'istante dell'evento è quello della misura quando il dispositivo lo fornisce, altrimenti quello
del polling del gateway:

| Protocollo | Timestamp usato |
| --- | --- |
| OPC UA | Source timestamp dei valori (server timestamp se manca), il più recente tra i nodi associati |
| MQTT (JSON) | Campo `timestamp` del payload, altrimenti l'istante di arrivo del messaggio |
| Contatore HTTP | Campo `timestamp` della risposta JSON, altrimenti l'istante del polling |
| Modbus TCP | Istante del polling del gateway |

Poiché le letture portano con sé il proprio istante, i dati inviati dopo un'interruzione
finiscono nelle finestre in cui sono stati misurati, non in quella in cui sono arrivati (nei
limiti degli [eventi in ritardo](#eventi-in-ritardo)).

## Come verificare la completezza

1. **Log del gateway.** A ogni ciclo il gateway stampa una riga JSON con `collected`,
   `flushed`, `remaining_spool`, `spool_evicted_total`, `dead_lettered`,
   `server_quarantined_total` e `poll_errors`. Un `remaining_spool` in crescita indica che il
   server non è raggiungibile; uno `spool_evicted_total` diverso da zero indica dati persi.
2. **Console.** **Connessioni Impianto** mostra per ogni connessione le letture acquisite finora;
   la vista **Simulazione Live** mostra i conteggi di eventi validi, in quarantena e fuori ordine
   della run.
3. **Metriche.** `telemetry_events_ingested_total` e `telemetry_events_quarantined_total` su
   `/metrics` (vedi [osservabilità](../reference/observability.md)).
4. **SQL.** Confrontare i campioni ricevuti con quelli attesi dall'intervallo di polling.
   L'esempio assume un intervallo di 5 secondi (720 campioni l'ora):

```sql
SELECT date_trunc('hour', window_start) AS hour,
       machine_id,
       SUM(sample_count) AS received,
       3600 / 5 AS expected,
       ROUND(100.0 * SUM(sample_count) / (3600 / 5), 1) AS completeness_pct
FROM ml_machine_features
WHERE window_start >= now() - interval '24 hours'
  AND NOT is_simulated
GROUP BY 1, 2
ORDER BY 1, 2;
```

E per elencare i buchi, cioè gli intervalli senza alcun dato:

```sql
SELECT machine_id, window_start AS gap_after, next_start AS gap_until
FROM (
  SELECT machine_id, window_start, window_minutes,
         LEAD(window_start) OVER (PARTITION BY machine_id ORDER BY window_start) AS next_start
  FROM ml_machine_features
  WHERE window_start >= now() - interval '7 days'
    AND NOT is_simulated
) AS w
WHERE next_start > window_start + make_interval(mins => window_minutes)
ORDER BY machine_id, gap_after;
```

Le colonne `valid_sample_ratio` e `missing_heartbeat_count` danno la stessa risposta per
finestra: confrontano i campioni ricevuti con quelli attesi in base all'intervallo di polling
inviato dall'edge gateway (`sample_interval_ms`) oppure, per i mittenti che non lo inviano,
all'intervallo mediano tra le letture della finestra. L'intervallo usato è in
`expected_sample_interval_sec` (vedi
[l'envelope di telemetria](../concepts/telemetry-envelope.md#colonne-di-qualita-del-dato)).
