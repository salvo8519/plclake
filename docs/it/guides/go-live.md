---
source: guides/go-live.md
source_hash: 9fd524549783
---
# Checklist di go-live

Una scheda di controllo per chi installa PLCLake in uno stabilimento e per la persona dello
stabilimento che lo accetta. Si usa come un verbale di collaudo: esegui i controlli nell'ordine,
scrivi l'esito di ciascuno nella colonna **Esito** (OK, non OK, oppure una nota) e firma l'ultima
sezione.

Un controllo non OK ferma il go-live finché non è risolto, o finché il responsabile dello
stabilimento non lo accetta per iscritto nelle note. Prevedi da una a due settimane: la maggior
parte del tempo va al funzionamento continuo (fase 4) e alla linea pilota (fase 7).

I comandi per i controlli da fare sul server sono raccolti
nell'[appendice](#appendice-comandi-per-i-controlli-sul-server).

## Scheda dell'installazione

| Voce | Valore |
| --- | --- |
| Stabilimento e linea | |
| Server (nome, indirizzo) | |
| Versione di PLCLake (in fondo al menu della console) | |
| Numero di gateway, numero di dispositivi | |
| Controlli eseguiti da | |
| Data di inizio, data di fine | |

## Fase 1. Installazione e impostazioni

| N. | Controllo | Come verificare | Esito atteso | Esito |
| --- | --- | --- | --- | --- |
| 1.1 | Fuso orario dello stabilimento | Apri una pagina della console con delle date | Gli orari sono quelli dell'orologio dello stabilimento, seguiti dal fuso (per esempio CET) | |
| 1.2 | Orologio del server e di ogni gateway | Confronta con un'ora ufficiale; leggi la differenza di orologio nel log del gateway (appendice A.1) | Differenza di pochi secondi; la sincronizzazione automatica dell'ora è attiva | |
| 1.3 | Un solo server | Chiedi a chi ha installato | Per lo stabilimento è in esecuzione un solo server PLCLake | |
| 1.4 | Chiave di cifratura e password del database | Chiedi dove sono conservate | Ne esiste una copia fuori dal server, nel posto che lo stabilimento usa per le password | |
| 1.5 | Memoria del gateway | Chiedi a chi ha installato, oppure appendice A.2 | Il gateway tiene il suo buffer su un disco che sopravvive a un riavvio | |
| 1.6 | Nomi delle macchine | **Connessioni impianto**: leggi l'elenco | Ogni connessione ha il proprio ID macchina; non è rimasta nessuna connessione di prova | |
| 1.7 | Chiavi di accesso dei gateway | **Token API** e **Connessioni impianto > Rete e sicurezza** | La scadenza di ogni chiave è in un calendario, con il nome di chi la rinnova | |
| 1.8 | Gateway accesi | **Connessioni impianto**: nessuna connessione mostra "Due gateway stanno inviando" | Sono in esecuzione solo i gateway di produzione; quelli di prova sono spenti | |
| 1.9 | Utenti | **Utenti** | Ogni utente è una persona reale con il ruolo giusto; la prima password dell'amministratore è stata cambiata | |

## Fase 2. Alert

| N. | Controllo | Come verificare | Esito atteso | Esito |
| --- | --- | --- | --- | --- |
| 2.1 | Canale degli alert | **Notifiche e allerte**: invia il messaggio di prova | Il messaggio arriva alla casella o al sistema dello stabilimento | |
| 2.2 | Regola per i dati mancanti | **Notifiche e allerte**: regola "No data for more than 10 minutes" | Attiva, con il canale del controllo 2.1 | |
| 2.3 | I dati mancanti si vedono | Spegni un gateway per 12 minuti | Dopo circa 2 minuti le sue connessioni mostrano "NESSUN DATO RECENTE"; dopo 10 minuti arriva l'alert | |
| 2.4 | Chi riceve gli alert | Chiedi allo stabilimento | Li riceve una persona con nome e cognome, anche di notte e nel fine settimana, e sa che cosa fare | |

## Fase 3. Dispositivi

Per ogni tipo di dispositivo e di protocollo dello stabilimento, esegui il
[Primo collaudo su un PLC reale](field-test.md) e annota qui l'esito.

| N. | Dispositivo (modello, protocollo) | Valori uguali all'HMI | Rete staccata e ricollegata | Esito |
| --- | --- | --- | --- | --- |
| 3.1 | | | | |
| 3.2 | | | | |
| 3.3 | | | | |

## Fase 4. Funzionamento continuo

Lascia in funzione la configurazione reale per almeno 24 ore, meglio 72, sul server dello
stabilimento e con tutti i suoi dispositivi. Compila una riga all'inizio, alcune durante la prova
e una alla fine (l'appendice A.3 dice dove leggere ogni valore).

| Data e ora | Memoria del server | Memoria del gateway | Disco usato | Letture in attesa nel gateway | Server pronto | Finestre incomplete | Letture in quarantena |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |

| N. | Controllo | Esito atteso | Esito |
| --- | --- | --- | --- |
| 4.1 | Memoria del server e memoria del gateway | Stabili dopo il primo giorno; nessuna crescita costante | |
| 4.2 | Disco | Cresce lentamente con i dati; il buffer del gateway torna piccolo dopo ogni interruzione | |
| 4.3 | Letture in attesa nel gateway | Zero, tranne durante le interruzioni della fase 5 | |
| 4.4 | Finestre incomplete | Ognuna ha una causa nota (un fermo programmato, una prova della fase 5) | |
| 4.5 | Letture in quarantena | Nessuna, o solo con un motivo compreso | |

## Fase 5. Prove di guasto

Durante il funzionamento continuo, provoca ogni guasto una volta. Concorda l'orario con la
produzione: le prove non toccano le macchine, PLCLake legge soltanto.

| N. | Guasto | Come | Esito atteso | Esito |
| --- | --- | --- | --- | --- |
| 5.1 | Rete tra gateway e server | Stacca il cavo per 10 minuti | I dati di quei 10 minuti compaiono dopo la riconnessione; nessuna finestra è incompleta | |
| 5.2 | Riavvio del database | Appendice A.4 | La console mostra un errore per qualche secondo, poi riprende da sola; nessun dato mancante | |
| 5.3 | Riavvio del server | Appendice A.4 | Riprende da solo; nessuna finestra ha più letture dell'atteso | |
| 5.4 | Blackout del server | Spegnilo senza arresto ordinato, poi riaccendilo | Come 5.3; la console mostra l'ultimo stato | |
| 5.5 | Riavvio del gateway | Appendice A.4 | Al massimo un buco di pochi secondi | |
| 5.6 | Un dispositivo spento | Spegni un PLC o un contatore per 5 minuti | Mancano solo i suoi dati; le altre macchine continuano come prima | |

## Fase 6. Backup e ripristino

| N. | Controllo | Come verificare | Esito atteso | Esito |
| --- | --- | --- | --- | --- |
| 6.1 | Backup giornaliero | Appendice A.5 | Esiste un backup dell'ultima notte | |
| 6.2 | Copia fuori dal server | Chiedi allo stabilimento | Il backup viene copiato su un'altra macchina o su un altro archivio | |
| 6.3 | Ripristino | Ripristina il backup su un computer di riserva ([Gestione operativa](operations.md#ripristino)) | La console si apre con le stesse connessioni, gli stessi utenti e gli stessi dati | |
| 6.4 | Via del ritorno | Scrivila nelle note | Sono annotati la versione precedente e il backup fatto prima del go-live | |

## Fase 7. Linea pilota

Parti con una linea per una settimana e confronta PLCLake con una fonte di cui lo stabilimento si
fida già.

| N. | Grandezza | Valore di PLCLake | Valore di riferimento e fonte | Differenza | Accettata dallo stabilimento |
| --- | --- | --- | --- | --- | --- |
| 7.1 | Energia di un contatore in un giorno | | Display del contatore o portale del fornitore | | |
| 7.2 | Pezzi o cicli di una macchina in un turno | | Contapezzi o MES | | |
| 7.3 | Fermi e guasti di un giorno | | Registro di turno | | |
| 7.4 | Orario di due eventi noti | | Orologio dell'HMI | | |

## Decisione di go-live

| Condizione | Sì o no |
| --- | --- |
| Le fasi 1, 2 e 3 sono OK per ogni tipo di dispositivo | |
| La fase 4 è durata almeno 24 ore senza crescita di memoria, e ogni finestra incompleta è spiegata | |
| Ogni guasto della fase 5 ha dato l'esito atteso | |
| Un backup è stato ripristinato su un altro computer | |
| Le differenze della fase 7 sono accettate dallo stabilimento | |
| La persona che riceve gli alert ha un nome e ha la guida [Risoluzione dei problemi](troubleshooting.md) | |

| | Nome | Data | Firma |
| --- | --- | --- | --- |
| Installatore | | | |
| Responsabile dello stabilimento | | | |

Note ed eccezioni accettate:

## Appendice: comandi per i controlli sul server

Per chi ha accesso al server. Installazione on-premise, dalla cartella `deploy/onprem`;
sull'host del gateway, dalla cartella del suo bundle.

**A.1 Differenza di orologio del gateway.** Il valore `clock_offset_sec` nelle ultime righe del
log è la differenza in secondi rispetto al server:

```bash
docker compose -f docker-compose.onprem.yml logs --tail 5 edge-gateway
```

**A.2 Memoria del gateway.** Il volume di `/var/spool/edge-gateway` deve comparire nell'elenco:

```bash
docker volume ls
```

**A.3 Valori del funzionamento continuo.**

| Valore | Dove |
| --- | --- |
| Memoria del server, memoria del gateway | `docker stats --no-stream` su ogni host |
| Disco usato | `docker system df -v` |
| Letture in attesa nel gateway | `remaining_spool` nel log del gateway (A.1) |
| Server pronto | `curl -s -o /dev/null -w "%{http_code}" http://localhost/readyz` risponde 200 |
| Finestre incomplete | **Finestre feature** nella console: finestre con meno campioni delle altre della stessa macchina |
| Letture in quarantena | **Quarantena** nella console |

**A.4 Riavvii per le prove di guasto.**

```bash
docker compose restart postgres       # 5.2 database
docker compose restart plclake        # 5.3 server
docker compose -f docker-compose.onprem.yml restart edge-gateway   # 5.5, sull'host del gateway
```

**A.5 Backup.**

```bash
docker compose exec pg-backup ls -l /backups   # backup notturni
./backup.sh                                    # un backup completo adesso
```

## Che cosa aggiungono questi controlli alle prove del progetto

Prima di ogni rilascio il progetto prova PLCLake con dispositivi simulati e con i guasti della
fase 5. Quelle prove non possono coprire un PLC reale, MQTT contro il broker dello stabilimento,
l'archivio ai volumi dello stabilimento né un funzionamento di più giorni: le fasi 3, 4 e 7
esistono per questo.
