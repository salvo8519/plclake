---
source: guides/api-keys-and-users.md
source_hash: 46bebd3febd9
---
# Chiavi API e utenti

PLCLake ha account utente per le persone e chiavi per le macchine. Questa pagina spiega i ruoli
e i permessi che il server applica, i tipi di credenziale e quale dare a ciascun client, le
protezioni dell'accesso e il single sign-on attraverso un proxy di autenticazione.

## Utenti e ruoli

Ogni account ha uno di tre ruoli.

| Ruolo | Pensato per | Scope API delle sue sessioni |
| --- | --- | --- |
| `admin` | Amministratori della piattaforma | `admin` |
| `operator` | Personale di manutenzione e produzione | `admin`, limitato dai permessi dell'operatore |
| `viewer` | Chi consulta dati e dashboard | `read` |

Il primo amministratore viene creato su un'installazione vuota da `AUTH_ADMIN_EMAIL`
(predefinito `admin@plant.local`) e `AUTH_ADMIN_PASSWORD`. In produzione nessun altro account
viene creato in automatico; fuori dalla produzione `AUTH_SEED_DEMO_USERS=true` aggiunge un
operatore e un viewer dimostrativi.

Gli amministratori gestiscono gli account in **Utenti**:

![Vista Utenti e sessioni attive](../assets/screenshots/11-users-sessions-it.png)

- le password hanno almeno 12 caratteri, per ogni account (`AUTH_PASSWORD_MIN_LENGTH` può alzare
  il minimo);
- una password impostata o reimpostata da un amministratore è provvisoria: l'utente deve
  sceglierne una nuova all'accesso successivo; fino ad allora le sue sessioni vengono rifiutate,
  come i token API personali creati prima di un reset;
- impostare una password chiude le sessioni aperte di quell'account;
- la colonna **Sessioni aperte** mostra le sessioni della console di ogni utente, e **Chiudi
  sessioni** le termina, per esempio quando una postazione è rimasta collegata;
- disabilitare un account ne chiude le sessioni e ne revoca i token API personali;
- l'ultimo amministratore attivo non può essere declassato né disabilitato.

Un amministratore reimposta la password di un utente in **Utenti**. Se nessun amministratore
riesce ad accedere, la password si reimposta dal server con il comando `admin-reset-password`,
che richiede l'accesso alla shell dell'host o del container: vedi
[Reimpostare una password dal server](operations.md#reimpostare-una-password-dal-server). Tenere
due account amministratore evita di doverlo usare.

Ogni utente cambia la propria password con **Cambia password** nell'intestazione della console;
le altre sessioni dell'account terminano, quella corrente resta aperta.

Una sessione della console dura 12 ore (`AUTH_SESSION_TTL_HOURS`) e termina dopo 30 minuti senza
uso (`AUTH_SESSION_IDLE_MINUTES`). La pagina di accesso può mostrare l'avviso dell'impianto
(`AUTH_LOGIN_NOTICE`).

## Permessi applicati dal server

![Matrice RBAC Ruoli e Permessi](../assets/screenshots/03-rbac-roles-it.png)

Ogni operazione dell'API richiede uno scope (`read`, `edge` o `admin`). Gran parte delle
operazioni `admin` richiede anche uno dei quattro permessi della matrice dei ruoli:

| Permesso | Copre |
| --- | --- |
| `canWriteConfig` | Connessioni, policy di rete, sonde, chiavi macchina, bundle di installazione, catalogo PLC, configurazione dei job |
| `canManageAlerts` | Canali e regole di allarme, presa in carico, diagnostica SMTP e Mailpit |
| `canManageUsers` | Utenti, matrice dei ruoli, token API personali, rotazione della chiave macchina admin |
| `canControlSimulation` | Avvio, pausa, ripresa e arresto del flusso simulato |

Il server controlla il permesso per le sessioni, per gli utenti entrati attraverso il proxy e
per i token API personali, usando il ruolo attuale dell'account. Gli amministratori possono
cambiare i permessi e le viste della console dei ruoli `operator` e `viewer` in **Ruoli e
Permessi**; il ruolo `admin` ha sempre tutti i permessi.

`canManageUsers` spetta solo al ruolo `admin`. Gestire gli utenti comprende l'emissione di
chiavi API e la modifica della matrice, quindi un ruolo che lo avesse potrebbe rendersi
amministratore: la matrice rifiuta di assegnarlo a `operator` o `viewer` (la console mostra la
casella disattivata, l'API risponde 400). Una matrice salvata da una versione precedente con
questo permesso lo perde all'avvio del server, e il log registra `auth.role_matrix_sanitized`.

La vista **Registro Audit** decide chi legge il registro audit, che contiene le email degli
utenti e gli indirizzi dei client: una persona ha bisogno di un ruolo con quella vista, sia dalla
console sia dall'API, e un token API personale di un proprietario il cui ruolo la abbia. Le
chiavi macchina `read` ed `edge` non possono leggerlo. Per impostazione predefinita i ruoli
operator e viewer hanno la vista; toglila in **Ruoli e Permessi** ai ruoli che non devono vedere
questi dati.

La matrice predefinita, lo scope e il permesso di ogni operazione sono generati dal codice in
[Credenziali e scope](../reference/credentials-and-scopes.md).

Una chiamata rifiutata risponde 403 con il motivo, per esempio
`Role 'operator' lacks the 'canWriteConfig' permission required by this operation.`

## Credenziali

| Credenziale | Prefisso | Chi la emette | Scope | Legata a un utente |
| --- | --- | --- | --- | --- |
| Sessione della console | `sess_` | L'accesso | Dal ruolo | Sì |
| Token API personale | `pat_live_` | Un amministratore, in **Token API** | `read`, `edge`, `admin`, scelti alla creazione, limitati dal ruolo del proprietario | Sì |
| Chiave macchina | `gw_live_`, `bi_live_`, `adm_live_` | Un amministratore, in **Connessioni Impianto** | `edge`, `read`, `admin` | No |
| Chiave d'ambiente | Libero | Chi installa, come `EDGE_GATEWAY_TOKEN`, `API_READ_TOKEN`, `API_ADMIN_TOKEN` | `edge`, `read`, `admin` | No |
| Chiave sandbox | `pat_live_` | La pagina di riferimento dell'API | Dal ruolo, 1 ora | Sì |

I client inviano la credenziale come `Authorization: Bearer <valore>` oppure
`X-API-Key: <valore>`; è accettato anche `X-Gateway-Token`.

### Token API personali

![Vista Token API](../assets/screenshots/07-api-tokens-it.png)

Un amministratore crea un token in **Token API** con un nome, un proprietario, uno o più scope e
una scadenza: 1 ora, 1, 7, 30, 90 o 365 giorni, oppure nessuna. Attraverso l'API la scadenza
predefinita è di 30 giorni e la più lunga di due anni. Il token viene mostrato una sola volta;
il server ne conserva solo un hash cifrato.

- **Ruota Chiave** emette un nuovo segreto e revoca subito quello vecchio.
- **Revoca Chiave** ferma il token immediatamente.
- Un token non ha mai più diritti del suo proprietario in quel momento: se il proprietario perde
  il ruolo `admin` o `operator`, il token perde lo scope `admin`, e a ogni chiamata si applicano
  i permessi del ruolo del proprietario.
- Un token scaduto, revocato o senza proprietario attivo riceve 401 con il motivo
  (`API key has expired.`, `API key has been revoked.`, `API key owner account is disabled.`).

### Chiavi macchina

Le chiavi macchina si ruotano in [Connessioni di impianto](plant-connections.md#chiavi-macchina).
Per ogni scope esiste una sola chiave macchina alla volta, e la rotazione la sostituisce
subito. Valgono solo per il loro scope, senza permessi di ruolo, con un'eccezione: solo la
chiave macchina `admin` legge il registro audit. Le chiavi d'ambiente si comportano allo stesso
modo e vengono lette dall'ambiente all'avvio.

### Quale credenziale per quale client

| Client | Credenziale |
| --- | --- |
| Edge gateway | Un token API personale con lo scope `edge` per ogni gateway, oppure la chiave macchina `gw_live_` |
| Grafana, Power BI, script che leggono | Un token con lo scope `read` |
| Prometheus che raccoglie `/metrics` | `API_READ_TOKEN`, la chiave `bi_live_` o un token personale con lo scope `read`; è accettata qualsiasi credenziale valida, vedi [Osservabilità](../reference/observability.md#endpoint-delle-metriche) |
| Automazioni che modificano la configurazione | Un token personale con lo scope `admin` di proprietà di un amministratore |
| Prove dell'API nella pagina di riferimento | Una chiave sandbox |

Preferisci i token personali: ogni client ha la sua chiave, con un proprietario e una scadenza,
e si può revocare da solo. La rotazione di una chiave macchina ferma tutti i client che la
condividono.

### Chiavi sandbox

Il riferimento dell'API su `/api/v1/docs` può emettere una chiave valida un'ora. In produzione
chiede e-mail e password (o una sessione di amministratore); la chiave riceve gli scope del
ruolo, e un amministratore può chiedere una chiave limitata agli scope di operatore o viewer.

## Protezione dell'accesso

| Protezione | Comportamento |
| --- | --- |
| Per indirizzo | 20 richieste di accesso o di chiave sandbox al minuto dallo stesso indirizzo client, poi 429 `Rate limit exceeded for login` |
| Per account | Dopo 5 accessi falliti (`AUTH_LOGIN_FREE_ATTEMPTS`) su un account entro un'ora, ogni nuovo tentativo deve attendere 2, 4, 8 secondi e così via, fino a 15 minuti (`AUTH_LOGIN_MAX_DELAY_SEC`); il server risponde 429 con `Retry-After`. Un accesso riuscito azzera il conteggio; l'account non viene mai bloccato |

Gli accessi falliti e rallentati compaiono nel **Registro Audit**. Dietro un reverse proxy
imposta `TRUST_PROXY`, così limiti e registro di audit vedono l'indirizzo del client e non
quello del proxy.

## Single sign-on attraverso un proxy

PLCLake può fidarsi dell'identità impostata da un proxy di autenticazione (per esempio
oauth2-proxy davanti a un provider OIDC).

1. Imposta `TRUST_PROXY_AUTH_HEADERS=true` e `TRUST_PROXY_AUTH_SECRET` con un valore casuale di
   almeno 32 caratteri (`openssl rand -hex 32`). In produzione l'app non parte con il primo e
   senza il secondo.
2. Configura il proxy perché invii, a ogni richiesta che inoltra:
    - `X-PLCLake-Proxy-Secret` con il valore di `TRUST_PROXY_AUTH_SECRET`;
    - `X-Auth-Request-Email` oppure `X-Forwarded-Email` con l'e-mail dell'utente.
3. Assicurati che i client raggiungano PLCLake solo attraverso il proxy, e che il proxy
   sostituisca queste intestazioni se le invia il client.

Una richiesta senza il segreto corretto viene trattata come anonima, qualunque intestazione di
identità contenga. Un'e-mail che corrisponde a un account attivo riceve il ruolo di
quell'account; qualsiasi altra e-mail riceve il ruolo `viewer`. Per dare più diritti a qualcuno,
crea il suo account con la stessa e-mail e il ruolo che gli serve.
