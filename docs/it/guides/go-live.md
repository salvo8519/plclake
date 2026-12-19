---
source: guides/go-live.md
source_hash: 68b2c7923879
---
# Checklist di go-live

Che cosa verificare prima che uno stabilimento faccia affidamento su PLCLake, nell'ordine in cui
farlo. Ogni passo ha un risultato da annotare: OK, oppure che cosa è successo. L'elenco nasce dai
guasti provocati sul banco di prova del progetto prima della versione 1.3.1; l'ultima sezione
dice che cosa il banco ha coperto e che cosa può dimostrare solo l'impianto.

Prevedi da una a due settimane: la maggior parte del tempo va alla prova di durata e alla linea
pilota.

## 1. Configurazione del giorno zero

| Verifica | Perché |
| --- | --- |
| `PLANT_TIMEZONE` impostato sul fuso dello stabilimento, per esempio `Europe/Rome` | Gli orari della console, i giorni dei report BI e le e-mail di alert lo seguono. Impostalo prima dei primi report |
| NTP attivo sul server e su ogni host del gateway; `clock_offset_sec` nel log del gateway entro pochi secondi | Le letture portano l'ora del gateway. Un orologio ripartito dal 1970, o avanti di più di 5 minuti, manda ogni lettura in quarantena |
| Una sola istanza del server | Più repliche non sono supportate |
| `SECRETS_ENCRYPTION_KEY` e password del database conservate fuori dal server | Senza la chiave, dopo un ripristino i segreti salvati non si leggono |
| Spool del gateway su un volume persistente | Lo spool conserva le letture durante le interruzioni e l'identificativo del gateway |
| Ogni connessione ha il proprio ID macchina; nessuna rimasta dalle prove | Due dispositivi con lo stesso ID si mescolano nelle stesse finestre |
| Scadenza di ogni token del gateway annotata in calendario, con un responsabile | Un token scaduto ferma i dati: il gateway continua a leggere e il server rifiuta |
| Un solo gateway acceso per ogni gruppo di macchine; i gateway di prova sono spenti | Un secondo gateway con la stessa configurazione viene rifiutato e segnalato, ma raddoppia il carico sul PLC |

## 2. Gli alert arrivano a una persona

1. Configura SMTP o il webhook in **Notifiche & Alert** e invia il messaggio di prova.
2. Verifica che la regola **No data for more than 10 minutes** sia attiva e abbia i canali giusti.
3. Ferma un gateway per 12 minuti. Atteso: le connessioni mostrano **NESSUN DATO RECENTE** dopo
   circa due minuti, e l'alert arriva dopo dieci.
4. Annota chi riceve gli alert, anche di notte e nel fine settimana, e che cosa fa.

## 3. Primo collaudo su un dispositivo reale

Esegui il [Primo collaudo su un PLC reale](field-test.md) per ogni tipo di dispositivo e di
protocollo dell'impianto. Verifica indirizzi, ordine dei byte, impostazioni di sicurezza e valori
reali confrontandoli con l'HMI, cosa che nessun simulatore può fare.

## 4. Prova di durata sul server dello stabilimento

Esegui la configurazione reale per 24-72 ore sull'hardware dello stabilimento, con il numero
reale di dispositivi. Registra questi valori all'inizio, ogni qualche ora e alla fine:

| Valore | Dove | Sano |
| --- | --- | --- |
| Memoria del container `plclake` | `docker stats` | Stabile dopo il primo giorno. Una crescita costante su due giorni è un difetto da segnalare |
| Memoria e file aperti del gateway | `docker stats`; `ls /proc/1/fd \| wc -l` nel container | Stabili; poche decine di file aperti |
| Disco usato da PostgreSQL e dallo spool | `docker system df -v`; dimensione del file dello spool | PostgreSQL cresce con i dati; lo spool torna piccolo dopo ogni interruzione |
| `remaining_spool` nel log del gateway | Log del gateway | 0, tranne durante le interruzioni |
| `/readyz` | `curl` | 200 |
| Campioni per finestra | **Finestre feature** o l'SQL qui sotto | Uguali alla durata della finestra divisa per l'intervallo di polling, per ogni macchina |
| Quarantena | **Quarantena** nella console | Vuota, o solo con motivi che sai spiegare |

```sql
SELECT machine_id, window_start, sample_count, missing_heartbeat_count, valid_sample_ratio
FROM ml_machine_features
WHERE window_start > NOW() - INTERVAL '1 day'
  AND (missing_heartbeat_count > 0 OR valid_sample_ratio < 1)
ORDER BY window_start DESC;
```

Ogni riga di questa query è una finestra con letture mancanti o rifiutate: prima del go-live
ognuna deve avere una spiegazione (un fermo programmato, un'interruzione delle prove qui sotto).

## 5. Guasti provocati

Durante la prova di durata, provoca ogni guasto una volta e controlla il risultato. Sono i
guasti che uno stabilimento prima o poi incontra.

| Guasto | Come | Atteso |
| --- | --- | --- |
| Rete tra gateway e server | Staccala per 10 minuti | Le letture restano nello spool e arrivano dopo la riconnessione; nessuna finestra ha campioni mancanti |
| Riavvio del database | `docker compose restart postgres` | Il server resta attivo, l'ingestione risponde 503 nel frattempo, nulla va perso |
| Riavvio del server | `docker compose restart plclake` | I gateway rimandano; nessuna finestra ha più campioni dell'atteso |
| Blackout del server | Spegnilo senza arresto ordinato, poi riaccendilo | Come sopra, e la console mostra l'ultimo stato |
| Riavvio del gateway | `docker compose restart edge-gateway` | Al massimo un buco di pochi secondi; lo spool si conserva |
| Un dispositivo spento | Spegni un PLC per 5 minuti | Solo le sue finestre hanno campioni mancanti; le altre macchine mantengono il loro ritmo |

## 6. Backup, ripristino e aggiornamento

1. Esegui `./backup.sh`, poi ripristina il backup su un host di riserva con
   `./restore.sh <backup> --with-state --with-caddy` (vedi [Gestione operativa](operations.md#ripristino)).
   Confronta il numero di letture e apri la console. Un backup mai ripristinato non è una prova.
2. Verifica che il dump notturno esista e che una copia esca dal server.
3. Prova il prossimo aggiornamento sull'host di riserva con i dati ripristinati, prima di farlo
   sul server dello stabilimento.

## 7. Linea pilota

Parti con una linea per una settimana. Confronta PLCLake con una fonte di cui lo stabilimento si
fida già:

| PLCLake | Da confrontare con |
| --- | --- |
| Energia di un contatore in un giorno | Il display del contatore o il portale della bolletta |
| Pezzi o cicli di una macchina in un turno | Il contapezzi della macchina o il MES |
| Fermi e guasti di un giorno | Il registro di turno |
| Orari di due eventi noti | L'orologio dell'HMI |

Estendi alle altre linee quando le differenze sono spiegate.

## Via libera o no

Si parte quando ogni risposta è sì:

- Le sezioni da 1 a 3 sono complete per ogni tipo di dispositivo.
- La prova di durata non mostra crescita di memoria o di file aperti, e ogni finestra incompleta è
  spiegata.
- Ogni guasto della sezione 5 ha dato il risultato atteso.
- Un backup è stato ripristinato su un altro host.
- La linea pilota coincide con la fonte fidata, entro una differenza che lo stabilimento accetta.
- Una persona con nome e cognome riceve gli alert e conosce la guida
  [Risoluzione dei problemi](troubleshooting.md).
- La via del ritorno è scritta: il tag dell'immagine precedente e il backup fatto prima del
  go-live.

## Che cosa ha coperto il banco del progetto

Coperto prima della 1.3.1, con server di protocollo al posto dei dispositivi reali: i guasti
della sezione 5 sotto carico continuo per 15 minuti (ogni lettura salvata una volta), un
arretrato di 8 ore, due gateway con lo stesso token, l'orologio di un gateway ripartito dal 1970,
un aggiornamento dalla 1.3.0 con dati e un dump ripristinato dopo una perdita di dati.

Non coperto, e quindi motivo delle sezioni 3, 4 e 7: un PLC reale, MQTT contro un broker reale,
il livello freddo Garage ai volumi dello stabilimento e una prova più lunga di 15 minuti.
