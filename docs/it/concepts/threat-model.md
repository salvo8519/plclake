---
source: concepts/threat-model.md
source_hash: c2feeb2053d0
---
# Threat model

Che cosa protegge PLCLake, dove stanno i suoi confini di fiducia, quali minacce affronta e
quali lascia all'impianto. Va letto insieme al [modello di sicurezza](security-model.md), che
descrive i controlli, e alla [mappatura rispetto a IEC 62443](iec-62443.md), che li collega
alla norma.

## Perimetro e ipotesi

PLCLake raccoglie le letture di PLC e contatori, le cataloga e le rende disponibili per
l'analisi. Non è un sistema di controllo né di sicurezza funzionale: legge dall'impianto e non
scrive mai comandi o set point. Compromettere PLCLake può esporre o falsificare i dati raccolti
e disturbare l'analisi, ma non può comandare una macchina.

Il modello presuppone un'installazione come documentata: la piattaforma dietro un reverse proxy
TLS, l'edge gateway sulla rete di impianto con sole connessioni in uscita, PostgreSQL
raggiungibile solo dalla piattaforma, e host aggiornati e protetti dall'impianto.

## Beni da proteggere

| Bene | Perché conta |
| --- | --- |
| Letture raccolte e finestre di feature | Base delle analisi di produzione, dei report BI e dei dataset; dati falsificati portano a decisioni sbagliate |
| Credenziali: password, chiavi API, chiave di cifratura | Danno accesso ai dati e alla configurazione |
| Configurazione: connessioni, catalogo, matrice dei ruoli | Decide che cosa si raccoglie e chi può fare che cosa |
| Registro audit | Mostra chi ha cambiato che cosa; contiene e-mail e indirizzi dei client |
| Disponibilità della raccolta | I buchi nei dati non si recuperano più quando lo spool dell'edge è pieno |

## Confini di fiducia

```mermaid
flowchart LR
  subgraph OT["Rete di impianto (OT)"]
    PLC["PLC e contatori"] --> EDGE["Edge gateway<br/>spool locale"]
  end
  subgraph IT["Zona server"]
    PROXY["Reverse proxy TLS"] --> APP["Piattaforma PLCLake"]
    APP --> DB[("PostgreSQL")]
  end
  subgraph USERS["Utenti e strumenti"]
    CONSOLE["Utenti della console"]
    BI["Grafana, Power BI"]
  end
  EDGE -- "HTTPS, chiave edge<br/>solo in uscita" --> PROXY
  CONSOLE -- "HTTPS, sessione" --> PROXY
  BI -- "ruolo database in sola lettura" --> DB
```

Ogni freccia che attraversa un confine porta una propria credenziale, limitata a ciò che serve
a quel chiamante: la chiave edge può solo inviare letture, gli strumenti BI leggono dalle viste
e le persone agiscono secondo il proprio ruolo.

## Minacce e contromisure

| Minaccia | Esempio | Contromisura in PLCLake | Lasciato all'impianto |
| --- | --- | --- | --- |
| Tentativi sulle credenziali | Accessi ripetuti su un account | Attesa crescente dopo i tentativi falliti, limite per indirizzo, lunghezza minima delle password, nessuna password predefinita | Single sign-on con autenticazione a più fattori tramite il proxy |
| Sessione rubata o condivisa | Una console lasciata aperta su una postazione condivisa, un token copiato | La console disconnette dopo un periodo di inattività e il server chiude le sessioni inutilizzate; una durata massima della sessione; gli amministratori possono chiudere le sessioni della console; un reset della password da parte di un amministratore sospende le chiavi personali create prima del reset | Politica di blocco delle postazioni; chiusura delle sessioni single sign-on presso il provider di identità |
| Escalation dei privilegi | Un operatore si attribuisce la gestione utenti | Controllo del ruolo su ogni richiesta, gestione utenti riservata agli amministratori, chiavi limitate al ruolo del proprietario | Revisione della matrice dei ruoli |
| Dati falsificati dalla rete | Un dispositivo invia letture inventate | Chiave edge obbligatoria, validazione dello schema, quarantena delle letture non valide | Segmentazione di rete, perché solo il gateway raggiunga la piattaforma |
| Immagine manomessa | Viene installata un'immagine container modificata | Immagini firmate con provenienza e SBOM | Verifica della firma prima dell'installazione ([guida](../guides/verify-release.md)) |
| Richieste forzate lato server | Una prova di connessione puntata su servizi interni | Indirizzi di metadati e di loopback bloccati, risposte DNS fissate, nessun redirect | Regole del firewall in uscita |
| Divulgazione di informazioni | Segreti in log o messaggi di errore | Segreti cifrati a riposo, log oscurati, messaggi di errore generici | Cifratura del disco, accesso all'host |
| Manomissione o perdita dell'audit | Voci cancellate o non scritte | Audit di ogni modifica, scritture fallite registrate e contate, conservazione decisa dall'impianto | Inoltro dei log a un sistema esterno |
| Blocco del servizio | Raffiche di richieste, spool pieno | Limiti di frequenza e di dimensione delle richieste, store-and-forward all'edge con spool limitato | Protezione di rete, monitoraggio della capacità |

## Fuori perimetro

- Attacchi ai PLC stessi, o ai protocolli industriali tra gateway e PLC, oltre alle opzioni di
  autenticazione di OPC UA e MQTT.
- Compromissione dell'host, del runtime dei container o del server di database.
- Personale interno con diritti di amministratore del database: può modificare qualunque
  tabella, compreso il registro audit.
- Accesso fisico all'hardware.
