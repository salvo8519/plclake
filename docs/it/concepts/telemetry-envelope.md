---
source: concepts/telemetry-envelope.md
source_hash: 77002c638591
---
# L'envelope di telemetria

Ogni lettura che arriva a PLCLake ha la stessa forma: l'envelope di telemetria. Questa pagina
spiega cosa fa la piattaforma con ciascun campo, quando una lettura va in quarantena e cosa
riceve chi la invia. L'elenco dei campi è nello [schema dei dataset](../reference/dataset-schema.md).

## Una lettura, una macchina, un istante

Una lettura descrive una macchina in un istante: chi è (`machine_id`, `line_id`,
`machine_type`), quando (`timestamp`), con quali valori (`metrics`) e, quando il mittente lo
conosce, in quale stato (`state`). L'edge gateway costruisce gli envelope dai valori che legge; altri mittenti
possono inviare direttamente envelope a `POST /api/v1/ingest/batch`.

```json
{
  "events": [
    {
      "event_id": "gw-press-01-6f1c2a9e0b7d4d4f8a51c3e2b9d07a14",
      "timestamp": "2026-11-29T08:15:00Z",
      "machine_id": "press-01",
      "line_id": "line-01",
      "machine_type": "siemens-s7-1500",
      "state": "RUNNING",
      "error_code": null,
      "metrics": { "temp_c": 41.5, "cycle_ms": 980, "vibration_mm_s": 1.2 },
      "sample_interval_ms": 1000
    }
  ]
}
```

| Campo | Cosa ne fa la piattaforma |
| --- | --- |
| `event_id` | Chiave per la deduplicazione. Se manca, la piattaforma ne ricava una da un hash della lettura. |
| `timestamp` | Colloca la lettura nella sua finestra temporale. Deve indicare lo scostamento da UTC; le letture più di 5 minuti nel futuro vanno in quarantena. L'edge gateway usa l'ora fornita dal dispositivo quando c'è, altrimenti il proprio orologio. |
| `machine_id`, `line_id` | Identificano la macchina in finestre, viste e alert. Un `line_id` mancante diventa `line-01` (modalità permissiva). |
| `machine_type` | Seleziona il tipo del catalogo, che decide il dominio, il canale primario e secondario e le loro unità. Il campo `domain` dell'envelope non viene usato: lo decide il catalogo. |
| `state` | Facoltativo. Uno tra `IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE`. Determina i conteggi dei guasti, il tempo in guasto, la disponibilità e le anomalie; la gravità `level` ne viene ricavata. Una lettura senza stato (o con `null`) ha stato sconosciuto: viene aggregata, ma non conta mai come in marcia, disponibile o in guasto (vedi [Stato sconosciuto](#stato-sconosciuto)). Qualunque altro valore va in quarantena. |
| `error_code` | Facoltativo. Conteggiato come errore, salvo che sia nell'elenco dei codici ignorati della configurazione del job. |
| `metrics` | Valori numerici per nome di canale. Il canale primario del tipo di catalogo di `machine_type` è obbligatorio (ad esempio `cycle_ms` per un PLC, `power_kw` per un contatore elettrico, `flow_nm3_h` per un contatore gas). `temp_c` è facoltativo; se presente deve essere tra -50 e 250 °C. I canali primario e secondario vengono aggregati in colonne proprie; gli altri canali finiscono in `custom_metrics_json`. |
| `sample_interval_ms` | Facoltativo. Intervallo di campionamento della sorgente in millisecondi (l'edge gateway invia l'intervallo di polling della connessione). Determina i campioni attesi in una finestra (vedi [Colonne di qualità del dato](#colonne-di-qualita-del-dato)). |
| `source_protocol`, `source_host` | Facoltativi, inviati dall'edge gateway: protocollo e indirizzo del dispositivo da cui viene la lettura. Accettati in entrambe le modalità, non salvati. |

## Validazione permissiva e rigorosa

L'endpoint di acquisizione ha due modalità di validazione, scelte dal mittente a ogni
richiesta.

| Modalità | Come selezionarla | Comportamento |
| --- | --- | --- |
| Permissiva (predefinita) | nessuna azione | Accetta `events` oppure un singolo `event`, alias in camel case come `machineId` e campi aggiuntivi sconosciuti (che non vengono salvati). Ogni lettura viene controllata a sé: quelle non valide vanno in quarantena, il resto del blocco viene accettato. |
| Rigorosa | header `X-Validation-Mode: strict` oppure `?mode=strict` | L'intero blocco deve rispettare esattamente lo schema, campi sconosciuti compresi; altrimenti la richiesta viene rifiutata con `400` e l'elenco dei problemi, e non viene acquisito nulla. |

L'edge gateway usa la modalità permissiva. Le integrazioni che vogliono un errore al primo
sbaglio usano la modalità rigorosa.

## Quarantena

Una lettura di cui non ci si può fidare non viene scartata in silenzio: va in quarantena con
una motivazione, e la console la mostra con il suo contenuto originale.

| Motivazione | Causa |
| --- | --- |
| `invalid_json_object` | L'elemento non è un oggetto JSON |
| `missing_or_invalid_envelope` | Manca `machine_id` o un `timestamp` interpretabile, oppure `state` è presente ma non è uno dei cinque valori |
| `timestamp_in_future` | Il timestamp è più di 5 minuti avanti rispetto all'orologio del server |
| `timestamp_too_old` | Il timestamp è più vecchio di `INGEST_MAX_EVENT_AGE_DAYS` (30 giorni se non impostato) |
| `timestamp_without_offset` | Il timestamp non ha l'offset UTC (`Z` o `+01:00`): il suo fuso orario è sconosciuto |
| `duplicate_gateway` | Un altro edge gateway sta inviando la stessa macchina nello stesso momento: questa lettura è la sua seconda copia |
| `oversized_machine_id`, `oversized_line_id`, `oversized_site_id`, `oversized_event_id`, `oversized_error_code` | Un identificativo più lungo di 64 caratteri (128 per `event_id`) |
| `too_many_metrics`, `oversized_metric_key` | Più di 64 metriche, o un nome di metrica più lungo di 64 caratteri |
| `invalid_sample_interval` | `sample_interval_ms` non è un numero da 1 a 86.400.000 |
| `invalid_or_out_of_range_temp` | `temp_c` è presente ma non numerico, o fuori dall'intervallo da -50 a 250 °C |
| `missing_primary_metric` | Manca il canale primario del tipo di catalogo di `machine_type` |
| `invalid_primary_metric` | Il canale primario del tipo di catalogo è negativo o non numerico |

!!! warning "Ogni lettura richiede il canale primario del suo tipo"
    Associate un tag di ogni connessione al canale primario del suo tipo di catalogo. Una
    lettura che non lo contiene va in quarantena con `missing_primary_metric`: la piattaforma
    non riempie mai un canale mancante con il valore di un altro. La temperatura è
    facoltativa; nelle finestre senza alcuna lettura di `temp_c`, `temp_mean` e `temp_max`
    valgono null.

In modalità rigorosa le stesse regole rifiutano l'intero blocco con `400` (l'elenco dei
problemi indica il canale mancante). La piattaforma conserva in memoria gli ultimi 200 record
in quarantena per la console; con PostgreSQL li salva anche nella tabella `ingest_quarantine`
per 30 giorni (al massimo 100.000 record), con motivazione, ora, i primi 4.096 caratteri del
contenuto e un hash che lo identifica. I contatori valgono per l'intera esecuzione.

## Stato sconosciuto

Disponibilità, conteggi dei guasti e tempo in guasto sono calcolati solo sulle letture con
stato noto. Ogni finestra di feature riporta `state_known_count`; il suo `availability_pct` vale
null quando nessuna lettura della finestra aveva uno stato, e così `availability_oee_pct` nella
vista giornaliera e in `GET /api/v1/ba/kpi` per un giorno senza letture con stato. Quando una
finestra contiene letture con e senza stato, il tempo monitorato è la durata della finestra
ridotta in proporzione alle letture con stato. Le letture senza stato non fanno mai apparire
disponibile una macchina: un'informazione mancante resta null.

## Colonne di qualità del dato

`valid_sample_ratio` e `missing_heartbeat_count` confrontano le letture ricevute in una finestra
con quelle attese. Il numero atteso è la durata della finestra divisa per l'intervallo di
campionamento della sorgente: il `sample_interval_ms` inviato con le letture (l'ultimo valore
della finestra), altrimenti l'intervallo mediano tra le letture della finestra. Con meno di due
istanti di lettura e senza `sample_interval_ms` l'intervallo non è determinabile: la finestra
è considerata completa (`valid_sample_ratio` 1). L'intervallo usato è salvato in
`expected_sample_interval_sec`. Le esecuzioni simulate usano il loro intervallo simulato.

## Cosa riceve il mittente

La risposta a un blocco è `202 Accepted` con quattro contatori:

| Contatore | Significato |
| --- | --- |
| `accepted` | Letture aggiunte alle loro finestre |
| `deduplicated` | Letture già ricevute con lo stesso event id (la piattaforma ricorda le ultime 50.000 chiavi) |
| `quarantined` | Letture messe in quarantena, con una motivazione, come sopra |
| `lateDropped` | Letture accettate la cui finestra era già stata chiusa e scritta: conteggiate, ma non incluse in alcuna finestra |

Un blocco contiene al massimo 5.000 letture e 4 MB di JSON. Un blocco con più letture viene
rifiutato con `400`, un corpo più grande con `413` (l'edge gateway invia allora blocchi più
piccoli). Il gateway legge questi contatori, ritenta gli errori temporanei e sposta nella sua
tabella di dead-letter i blocchi rifiutati in modo definitivo. Come le letture diventano
finestre, e dove le finestre vengono conservate, è descritto in
[archivio hot e cold](hot-cold-storage.md).
