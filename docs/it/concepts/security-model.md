---
source: concepts/security-model.md
source_hash: 6f5bdd28c3d0
---
# Modello di sicurezza

Come PLCLake decide chi può fare cosa, come protegge le credenziali e le connessioni in uscita
e cosa si rifiuta di fare in produzione. Le tabelle complete di ruoli, scope e operazioni sono
in [credenziali e scope](../reference/credentials-and-scopes.md); come creare utenti e chiavi è
spiegato in [chiavi API e utenti](../guides/api-keys-and-users.md).

## Chi chiama la piattaforma

Ogni richiesta a `/api/v1` arriva da uno di quattro tipi di chiamante. La piattaforma prima
identifica il chiamante, poi verifica cosa gli è consentito.

| Chiamante | Credenziale | Agisce come |
| --- | --- | --- |
| Persona nella console | Token di sessione `sess_...`, dopo il login, valido 12 ore per impostazione predefinita, tenuto in memoria dal browser e dal server | L'utente con il suo ruolo attuale |
| Persona tramite un proxy di single sign-on | Header di identità inviati da un proxy di autenticazione, accettati solo insieme al segreto condiviso del proxy | L'utente con quell'e-mail, oppure un nuovo viewer |
| Integrazione intestata a una persona | Chiave API personale `pat_live_...` con uno o più scope | Il titolare, entro gli scope della chiave e il ruolo attuale del titolare |
| Integrazione macchina | Chiave macchina: `adm_live_...` (admin), `bi_live_...` (read), `gw_live_...` (edge), creata nella console o impostata nell'ambiente | Solo il suo scope |

Le chiavi API si inviano come `X-API-Key` oppure come `Authorization: Bearer`. La piattaforma
non usa cookie per l'autenticazione, quindi richieste partite da altre pagine web non possono
sfruttare il login di un utente.

## Scope e capacità dei ruoli

L'autorizzazione ha due livelli, ed entrambi vengono verificati dal server a ogni richiesta.

Gli **scope** stabiliscono il tipo di operazione:

- `read`: consultare dati, configurazione, catalogo e alert, e il registro di audit per i ruoli
  che ne hanno la vista nella console;
- `edge`: inviare letture e scaricare l'elenco delle connessioni, nient'altro;
- `admin`: modificare.

Le **capacità dei ruoli** stabiliscono quali modifiche può fare una persona. Ogni operazione
admin richiede una capacità della matrice dei ruoli: `canWriteConfig` (connessioni, catalogo,
configurazione del job, chiavi dei gateway), `canManageAlerts` (canali e regole di alert,
presa in carico, diagnostica della posta), `canManageUsers` (utenti, ruoli, chiavi API
personali) oppure `canControlSimulation` (esecuzioni della simulazione).

Ogni ruolo corrisponde a uno scope: `admin` e `operator` ad `admin`, `viewer` a `read`. Gli
amministratori hanno tutte le capacità e la loro politica non può essere ridotta. Per
impostazione predefinita gli operatori possono eseguire la simulazione e gestire gli alert ma
non modificare configurazione o utenti, e i viewer possono solo consultare. La matrice
completa, con le operazioni dietro ogni scope e capacità, è in
[credenziali e scope](../reference/credentials-and-scopes.md).

Gli amministratori possono modificare capacità e viste della console di operatori e viewer in
**Ruoli e Permessi**. La modifica vale per le API oltre che per la console: un operatore senza
`canWriteConfig` non può modificare una connessione nemmeno tramite le API. Alcune regole
chiudono le vie di escalation più evidenti:

- un token API personale non porta mai più di quanto il titolare possiede in quel momento:
  se il titolare viene declassato, la chiave perde subito lo scope admin e le capacità del
  ruolo precedente; se il titolare viene disattivato, chiave e sessioni vengono revocate;
- `canManageUsers` spetta solo al ruolo `admin`: la matrice rifiuta di concederlo a operatori o
  visualizzatori, perché gestire gli utenti comprende l'emissione di chiavi e la modifica della
  matrice;
- la rotazione della chiave macchina admin richiede `canManageUsers` oltre a `canWriteConfig`,
  perché quella chiave può gestire gli utenti;
- l'ultimo amministratore attivo non può essere declassato né disattivato;
- una chiave richiesta per un titolare sconosciuto viene rifiutata, non assegnata a un
  amministratore.

Le chiavi macchina non sono legate a una persona né a un ruolo: valgono solo per il loro scope,
salvo per il registro di audit, che solo la chiave macchina `admin` può leggere. Date a ogni integrazione la chiave più ristretta che le serve: `edge` per i gateway, `read` per
gli strumenti di BI.

## Credenziali a riposo

| Segreto | Come viene conservato |
| --- | --- |
| Password degli utenti | Hash `scrypt` con salt; almeno 12 caratteri |
| Chiavi API create nella console | Hash SHA-256 per la verifica, copia cifrata (AES-256-GCM); la chiave in chiaro viene mostrata una sola volta |
| Password SMTP, segreto di firma dei webhook | Cifrati con AES-256-GCM |
| Chiavi impostate nell'ambiente (`API_ADMIN_TOKEN`, `API_READ_TOKEN`, `EDGE_GATEWAY_TOKEN`) | Tenute nell'ambiente del container e confrontate in tempo costante; proteggete il file `.env` di conseguenza |

La chiave di cifratura è `SECRETS_ENCRYPTION_KEY` (64 caratteri esadecimali, generati con
`openssl rand -hex 32`; qualsiasi altro valore viene trasformato in chiave per derivazione).
Perderla o cambiarla rende illeggibili le chiavi e i segreti cifrati: conservatela insieme ai
backup.

Le chiavi API hanno una scadenza facoltativa e si ruotano o revocano dalla console; nessun
meccanismo le ruota in automatico. Il login è limitato a 20 tentativi al minuto per indirizzo
client, e i login falliti su uno stesso account vengono rallentati con un ritardo crescente;
non c'è un blocco permanente.

Ogni impianto può allineare le regole di accesso alla propria politica, con impostazioni
controllate all'avvio ([configurazione](../reference/configuration.md)):

- un avviso mostrato nella pagina di accesso (`AUTH_LOGIN_NOTICE`);
- la console disconnette dopo un periodo senza attività (`AUTH_SESSION_IDLE_MINUTES`, 30 minuti
  per impostazione predefinita), il server chiude una sessione rimasta inutilizzata per quel
  tempo, e ogni sessione termina dopo `AUTH_SESSION_TTL_HOURS`;
- la lunghezza minima delle password (`AUTH_PASSWORD_MIN_LENGTH`, mai sotto 12) e le soglie del
  ritardo di accesso (`AUTH_LOGIN_FREE_ATTEMPTS`, `AUTH_LOGIN_MAX_DELAY_SEC`).

Gli utenti cambiano la propria password dalla console, e le altre sessioni dell'account
terminano. Una password impostata da altri (un amministratore, il comando di reset, una password
generata al primo avvio fuori produzione) va sostituita all'accesso successivo: fino ad allora il
server rifiuta ogni altra richiesta di quell'account dalle sue sessioni e chiavi sandbox, e le
chiavi API personali create prima del reset restano sospese. L'amministratore creato da `AUTH_ADMIN_PASSWORD`
mantiene la password scelta all'installazione. Gli amministratori vedono le sessioni della
console aperte di ogni utente e possono chiuderle; le chiavi API si revocano a parte, e le
sessioni single sign-on terminano presso il provider di identità.

Le funzioni che un impianto non usa si possono spegnere con `PLCLAKE_DISABLED_FEATURES`: la
simulazione dal vivo, la casella di prova Mailpit, il riferimento interattivo dell'API (che
carica il proprio visualizzatore da una CDN) e le chiavi sandbox per provare l'API. Sono attive
per impostazione predefinita. Le immagini di rilascio sono firmate e
portano la provenienza della build e una distinta dei componenti software
([verificare un'immagine di rilascio](../guides/verify-release.md)).

## La produzione fallisce in modo sicuro

Con `NODE_ENV=production`, impostato da ogni installazione di questo repository, la
piattaforma rifiuta le impostazioni non sicure invece di ripiegare su valori predefiniti di
comodo.

| Regola | Comportamento in produzione |
| --- | --- |
| Autenticazione | Sempre obbligatoria sulle API. `API_ENFORCE_AUTH=false` e l'opzione della console per una LAN fidata senza autenticazione non hanno effetto; l'opzione appare bloccata. |
| Password dell'amministratore | `AUTH_ADMIN_PASSWORD` crea il primo amministratore quando l'elenco utenti è vuoto, e in quel caso è obbligatoria; se impostata deve avere almeno 12 caratteri, altrimenti la piattaforma non si avvia. Dopo il primo avvio si può togliere dall'ambiente. |
| Chiave di cifratura | `SECRETS_ENCRYPTION_KEY` è obbligatoria. |
| Account demo | Mai creati. |
| Header di single sign-on | `TRUST_PROXY_AUTH_HEADERS=true` richiede `TRUST_PROXY_AUTH_SECRET` (almeno 32 caratteri); altrimenti la piattaforma non si avvia. |
| `/metrics` | Richiede una credenziale valida `read`, `edge` o `admin` (sessione, chiave macchina o d'ambiente, chiave personale nei limiti del ruolo del titolare), salvo che `METRICS_AUTH_REQUIRED=false` sia impostata esplicitamente. |
| Database | Se `DATABASE_URL` è impostata e il database non è raggiungibile, la piattaforma ritenta e poi si arresta; non ripiega mai sui file locali. Vale anche fuori produzione. |

Fuori produzione l'autenticazione è disattivata salvo `API_ENFORCE_AUTH=true` o la modalità
rigorosa della console, e le password mancanti vengono generate al primo avvio e scritte una
sola volta in `.state/initial-credentials.txt`. Lo stack di valutazione gira in modalità
produzione ma lascia aperto `/metrics`, perché per impostazione predefinita pubblica la
piattaforma solo su `127.0.0.1`.

## Dietro un reverse proxy

- `TRUST_PROXY` indica alla piattaforma quanti proxy, o quali sottoreti, la precedono, così
  che i limiti di frequenza e il registro di audit vedano l'indirizzo reale del client. È
  disattivato per impostazione predefinita, così un client diretto non può falsificare
  `X-Forwarded-For`; lo stack on-premise lo imposta a un passaggio per il proprio proxy.
- Single sign-on: con `TRUST_PROXY_AUTH_HEADERS=true` la piattaforma accetta l'e-mail
  dell'utente in `X-Auth-Request-Email` o `X-Forwarded-Email`, ma solo nelle richieste che
  portano anche il segreto condiviso in `X-PLCLake-Proxy-Secret`. Il proxy di autenticazione
  deve aggiungere il segreto e rimuovere questi header dalle richieste in arrivo. Un'e-mail
  nota riceve il ruolo di quell'utente; un'e-mail sconosciuta viene trattata come viewer.

## Risposte HTTP

- In produzione ogni risposta porta una Content Security Policy (`default-src 'none'` per le
  API, una politica `'self'` per la console); `Strict-Transport-Security` viene inviato solo
  su TLS.
- Le chiamate cross-origin sono consentite solo dalle origini elencate in `CORS_ORIGIN`; sulle
  API non ci sono caratteri jolly.
- Gli errori imprevisti restituiscono un messaggio generico con un request id; i dettagli
  restano nel log del server, dove le credenziali sono oscurate.
- Gli export CSV neutralizzano le celle che un foglio di calcolo eseguirebbe come formule.

## Connessioni in uscita

La piattaforma apre connessioni in uscita per le verifiche degli endpoint, SMTP, i webhook e
la diagnostica della posta. Ogni destinazione passa per un'unica politica:

- gli indirizzi dei servizi di metadati cloud sono bloccati (`169.254.0.0/16`,
  `metadata.google.internal`, `fd00:ec2::/32`), insieme agli indirizzi non specificati e alle
  forme codificate o IPv4-mapped degli stessi;
- gli indirizzi di loopback sono bloccati salvo `ALLOW_LOOPBACK_PROBE=true`; le uniche
  eccezioni sono il relay SMTP configurato e la casella di posta di test;
- i nomi host vengono risolti, ogni indirizzo viene controllato e la connessione si apre
  verso l'indirizzo controllato, così una seconda risposta DNS non può deviarla; TLS verifica
  comunque il certificato rispetto al nome host;
- i redirect HTTP vengono rifiutati.

Le reti private sono consentite di proposito: PLC e contatori stanno lì. SMTP verifica il
certificato del server sia con TLS implicito sia con STARTTLS; impostate
`SMTP_TLS_REJECT_UNAUTHORIZED=false` solo per un relay interno con certificato autofirmato. I
webhook di alert sono firmati con HMAC-SHA256 nell'header `X-Telemetry-Signature` quando è
impostato un segreto.

## Edge gateway

- Il gateway si autentica con una chiave con scope `edge` e non possiede credenziali del
  database.
- Il token bearer di un contatore HTTP non viene mai inviato in HTTP senza TLS, salvo
  `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` impostata per una rete isolata; le credenziali
  vengono rimosse nei redirect verso un altro host, e un redirect da HTTPS a HTTP con un token
  viene rifiutato.
- OPC UA con certificati vincola il certificato del server (`EDGE_OPCUA_SERVER_CERT_PATH`); una
  modalità di autenticazione dichiarata senza le relative credenziali fallisce invece di
  ripiegare sull'accesso anonimo. Lo stesso vale per le credenziali MQTT.

## Registro di audit

Ogni modifica fatta tramite le API (`POST`, `PUT`, `PATCH`, `DELETE`) viene registrata con il
chiamante, il suo ruolo, l'esito e il request id, compresi i tentativi negati e i login falliti
con l'e-mail tentata. Le letture inviate all'endpoint di acquisizione non vengono registrate, e
nemmeno le richieste anonime rifiutate perché non autenticate o dirette a route inesistenti. Il
registro è la tabella `audit_log` in PostgreSQL; senza database, un file locale conserva le
ultime 2.000 voci. Si esporta in CSV dalla console o con `GET /api/v1/audit/logs`. Gli
amministratori del database possono modificare la tabella: il registro documenta l'attività,
non è a prova di manomissione.
Quando una voce non si può scrivere in PostgreSQL la richiesta si completa comunque, la voce resta
nel file locale e l'errore viene registrato nel log e contato in
`telemetry_persistence_failures_total`, così si può impostare un allarme.

Il registro contiene le e-mail degli utenti e gli indirizzi dei client, perciò per leggerlo
serve la vista **Registro Audit** nella matrice dei ruoli (per un token API personale, nel ruolo
del titolare) oppure la chiave macchina `admin`; le chiavi macchina `read` ed `edge` vengono
rifiutate. Le password reimpostate dal server con `admin-reset-password` vengono registrate con
l'attore `cli:admin-reset`.

## Limiti

- Sessioni e contatori dei limiti di frequenza sono tenuti nella memoria di un solo processo:
  un riavvio disconnette tutti, e la piattaforma gira in una sola replica
  ([ADR 0007](https://salvo8519.github.io/plclake/project/adr/0007-single-replica-in-memory-sessions/)).
- Per impostazione predefinita il ruolo operator ha la vista **Registro Audit** e vede quindi
  e-mail degli utenti e indirizzi dei client; i viewer no. Togliete la vista agli operator se
  non devono vederli.
- Una password reimpostata dal server (`admin-reset-password`) arriva al server in funzione al
  successivo accesso, e chiude le sessioni aperte dell'account entro 10 secondi.
- PLCLake non è certificato secondo la IEC 62443 né secondo altre norme di sicurezza. La
  [mappatura rispetto a IEC 62443](iec-62443.md) mostra, come autovalutazione, che cosa copre
  la piattaforma e che cosa resta all'impianto. Segmentazione della rete, certificati TLS e
  protezione dell'host restano a carico di chi gestisce l'impianto; vedi le
  [avvertenze](../disclaimer.md).

Le vulnerabilità si segnalano in privato, come descritto nella
[politica di sicurezza](https://github.com/salvo8519/plclake/blob/main/SECURITY.md).
