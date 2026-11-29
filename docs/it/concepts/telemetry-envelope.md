---
source: concepts/telemetry-envelope.md
source_hash: aa2def77554f
---
# L'envelope di telemetria

Ogni lettura che arriva a PLCLake ha la stessa forma: l'envelope di telemetria. Questa pagina
spiega cosa fa la piattaforma con ciascun campo, quando una lettura va in quarantena e cosa
riceve chi la invia. L'elenco dei campi è nello [schema dei dataset](../reference/dataset-schema.md).

## Una lettura, una macchina, un istante

Una lettura descrive una macchina in un istante: chi è (`machine_id`, `line_id`,
`machine_type`), quando (`timestamp`), in quale stato (`state`) e con quali valori
(`metrics`). L'edge gateway costruisce gli envelope dai valori che legge; altri mittenti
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
      "metrics": { "temp_c": 41.5, "cycle_ms": 980, "vibration_mm_s": 1.2 }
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
| `state` | Uno tra `IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE`. Determina i conteggi dei guasti, il tempo in guasto e le anomalie. La gravità `level` ne viene ricavata. |
| `error_code` | Conteggiato come errore, salvo che sia nell'elenco dei codici ignorati della configurazione del job. |
| `metrics` | Valori numerici per nome di canale. `temp_c` è obbligatorio in ogni lettura. I canali primario e secondario del tipo di catalogo vengono aggregati in colonne proprie; gli altri canali finiscono in `custom_metrics_json`. |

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
| `missing_or_invalid_envelope` | Manca `machine_id`, `timestamp` o uno `state` valido |
| `timestamp_in_future` | Il timestamp è più di 5 minuti avanti rispetto all'orologio del server |
| `oversized_machine_id`, `oversized_line_id`, `oversized_site_id`, `oversized_event_id`, `oversized_error_code` | Un identificativo più lungo di 64 caratteri (128 per `event_id`) |
| `too_many_metrics`, `oversized_metric_key` | Più di 64 metriche, o un nome di metrica più lungo di 64 caratteri |
| `invalid_or_out_of_range_temp` | `temp_c` mancante, non numerico o fuori dall'intervallo da -50 a 250 °C |
| `invalid_primary_metric` | Il canale primario del tipo di catalogo è negativo o non numerico |

!!! warning "Ogni lettura richiede `temp_c`"
    Una lettura senza un `temp_c` numerico va in quarantena, qualunque sia il tipo di
    macchina. Se un dispositivo non ha una temperatura, associate un canale di temperatura
    nella connessione, altrimenti le letture di quel dispositivo non arriveranno alle
    finestre. Se in una lettura manca il canale primario del tipo di catalogo, la piattaforma
    usa al suo posto il valore della temperatura.

La piattaforma conserva in memoria gli ultimi 200 record in quarantena per la console; i
contatori valgono per l'intera esecuzione.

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
