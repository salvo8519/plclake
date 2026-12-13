---
source: reference/api.md
source_hash: a5dbd830ce85
---
# Riferimento API

Tutte le operazioni dell'API HTTP di PLCLake, dal documento OpenAPI 3.1
(<!-- BEGIN GENERATED: api-operation-count -->68<!-- END GENERATED --> operazioni), con la
credenziale che ciascuna richiede. Per esempi pratici vedi [Estrazione](../data/extraction.md) e
[Chiavi API e utenti](../guides/api-keys-and-users.md).

## Il documento OpenAPI

| Cosa | Dove |
| --- | --- |
| Riferimento interattivo di un'installazione in funzione | `<URL di base>/api/v1/docs?lang=it` (oppure `?lang=en`); `/docs` rimanda lì |
| Documento OpenAPI di un'installazione in funzione | `GET <URL di base>/api/v1/openapi.json`, nella lingua indicata da `?lang=`, dal cookie della lingua o da `Accept-Language` |
| Copie di questa versione | [openapi.it.json](../api/openapi.it.json), [openapi.en.json](../api/openapi.en.json), [visualizzatore a schermo intero](../api/scalar.html?lang=it){ target="_blank" } |

Il riferimento interattivo di un'installazione in funzione può anche emettere una chiave sandbox
valida un'ora con il pulsante **Chiave API / Test**, per provare le chiamate dal browser (vedi
[chiavi sandbox](../guides/api-keys-and-users.md#chiavi-sandbox)).

## Autenticazione

La credenziale si invia in uno di questi header, equivalenti tra loro:

```http
X-API-Key: pat_live_...
Authorization: Bearer pat_live_...
X-Gateway-Token: gw_live_...
```

| Credenziale | Prefisso | Dove si emette | Che cosa autorizza |
| --- | --- | --- | --- |
| Token API personale | `pat_live_` | Amministrazione, Token API (oppure il pulsante sandbox, per un'ora) | I suoi scope, limitati dal ruolo attuale del proprietario, e le capacità di quel ruolo |
| Chiave macchina | `adm_live_`, `bi_live_`, `gw_live_` | Connessioni Impianto | Solo il suo scope (`admin`, `read`, `edge`) |
| Chiave d'ambiente | Qualsiasi valore | `API_ADMIN_TOKEN`, `API_READ_TOKEN`, `EDGE_GATEWAY_TOKEN` | Solo il suo scope, come una chiave macchina |
| Sessione della console | `sess_` | `POST /api/v1/auth/login` | Lo scope e le capacità del ruolo dell'utente |

Una credenziale con scope `admin` soddisfa qualsiasi scope; `read` ed `edge` soddisfano solo se
stessi. Come si combinano scope e capacità dei ruoli è descritto in
[Credenziali e scope](credentials-and-scopes.md).

Con `NODE_ENV=production` l'autenticazione è sempre obbligatoria. Fuori dalla produzione lo è
quando `API_ENFORCE_AUTH=true` oppure quando **Obbligo Token API Ingest** in Connessioni Impianto
è impostato sulla modalità con Bearer obbligatorio; altrimenti le richieste senza credenziale
sono accettate. Una credenziale inviata ma non valida viene respinta in ogni caso.

| Stato | Significato |
| --- | --- |
| 401 | Credenziale assente dove è richiesta, oppure sconosciuta, scaduta o revocata (il messaggio indica quale) |
| 403 | Credenziale valida, ma senza lo scope o senza la capacità del ruolo che l'operazione richiede |
| 429 | Limite di frequenza superato; `Retry-After` indica i secondi di attesa |

## Livelli di validazione

I corpi delle richieste sono validati secondo uno di due livelli, scelto per ogni richiesta con
l'header `X-Validation-Mode` o con il parametro `?mode=` (se ci sono entrambi vale il parametro):

| Livello | Come si sceglie | Comportamento |
| --- | --- | --- |
| `permissive` | Predefinito, o qualsiasi valore diverso da `strict` | Accetta le varianti camelCase (`machineId` per `machine_id`) e campi aggiuntivi sconosciuti |
| `strict` | `X-Validation-Mode: strict` oppure `?mode=strict` | Il corpo deve corrispondere esattamente allo schema rigoroso del documento OpenAPI; altrimenti `400` con l'elenco dei problemi |

Per i batch di telemetria la differenza è descritta in
[L'envelope di telemetria](../concepts/telemetry-envelope.md#validazione-permissiva-e-rigorosa).
Il livello applicato è restituito nell'header di risposta `X-API-Validation-Tier`.

## Header di risposta

| Header | Contenuto |
| --- | --- |
| `X-Request-Id` | Id di correlazione: il tuo, se hai inviato un `X-Request-Id` breve, altrimenti uno nuovo. Compare anche nei corpi di errore e nei log |
| `X-API-Validation-Tier` | `permissive` o `strict` |
| `API-Version`, `X-API-Contract` | Versione e contratto API del server |
| `X-Auth-Scope` | Scope con cui la richiesta è stata autorizzata |
| `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` | Sulle operazioni con limite di frequenza: limite per indirizzo del client e minuto, chiamate rimaste, momento dell'azzeramento (secondi Unix) |

## Alias /api deprecato

Ogni operazione è raggiungibile anche senza versione, sotto `/api/...` invece di `/api/v1/...`.
Questo alias è deprecato: le sue risposte portano `Deprecation: true`, un header `Sunset` con la
data dopo la quale può essere rimosso e `X-API-Deprecated`. Usa `/api/v1/` nelle nuove
integrazioni e aggiorna quelle esistenti prima di quella data.

## Riferimento interattivo

<div class="pl-scalar-frame">
  <iframe
    src="../api/scalar.html?lang=it"
    title="Riferimento OpenAPI di PLCLake (IT)"
    style="width: 100%; height: 100%; border: 0;"
    loading="lazy"
  ></iframe>
</div>

## Operazioni

Una riga per operazione. **Scope** è lo scope API richiesto alla credenziale (`nessuno`: nessuna
credenziale). **Capacità del ruolo** è il permesso della matrice dei ruoli richiesto in più alla
credenziale di una persona; le chiavi macchina non ne hanno bisogno. **Limite di frequenza**
indica il limitatore condiviso dalle operazioni di quel gruppo. `GET /api/v1/metrics` non mostra
uno scope perché la sua protezione dipende da `METRICS_AUTH_REQUIRED` (vedi
[Osservabilità](observability.md)).

<!-- BEGIN GENERATED: api-endpoints -->

| Metodo | Percorso | Scope | Capacità del ruolo | Limite di frequenza | Descrizione |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/version` | nessuno |  |  | Versione del rilascio, contratto API e metadati di build (anche su /version) |
| GET | `/api/v1/health` | nessuno |  |  | Stato di salute del servizio e heartbeat del run attivo |
| GET | `/healthz` | nessuno |  |  | Probe di liveness per Kubernetes / Docker |
| GET | `/readyz` | nessuno |  |  | Probe di readiness per Kubernetes / Docker |
| GET | `/api/v1/metrics` | nessuno |  |  | Endpoint di esposizione Prometheus OpenMetrics (montato anche su /metrics) |
| GET | `/api/v1/auth/whoami` | nessuno |  |  | Verifica la credenziale Bearer / X-API-Key attiva e lo scope concesso |
| GET | `/api/v1/catalog/machines` | `read` |  |  | Elenca tutti i profili PLC e contatori industriali del catalogo (scope: read) |
| POST | `/api/v1/catalog/machines` | `admin` | `canWriteConfig` |  | Registra o parametrizza un profilo PLC nel catalogo (scope: admin) |
| GET | `/api/v1/catalog/machines/{typeId}` | `read` |  |  | Recupera la specifica di un singolo profilo PLC (scope: read) |
| DELETE | `/api/v1/catalog/machines/{typeId}` | `admin` | `canWriteConfig` |  | Elimina un profilo PLC custom o ripristina un preset di fabbrica (scope: admin) |
| POST | `/api/v1/catalog/machines/{typeId}/preview-output` | `read` |  |  | Anteprima di envelope telemetrico, finestra di feature e KPI BA di un profilo PLC (scope: read) |
| POST | `/api/v1/ingest/batch` | `edge` |  | `ingest` | Acquisisce batch normalizzati Common Telemetry Envelope |
| GET | `/api/v1/ingest/quarantine` | `read` |  |  | Elenca gli eventi di telemetria in quarantena (scope: read) |
| GET | `/api/v1/edge/config` | `edge` |  |  | Sincronizzazione della configurazione dell'edge gateway (connessioni e impostazioni) |
| GET | `/api/v1/connections` | `read` |  |  | Elenca gli endpoint PLC e contatori industriali configurati (scope: read) |
| POST | `/api/v1/connections` | `admin` | `canWriteConfig` |  | Crea o aggiorna un endpoint PLC/contatore (scope: admin) |
| PUT | `/api/v1/connections/settings` | `admin` | `canWriteConfig` |  | Aggiorna la topologia OT/IT d'impianto e la policy di autenticazione (scope: admin) |
| POST | `/api/v1/connections/gateway-token/rotate` | `admin` | `canWriteConfig` | `key-rotate` | Emette o ruota il token Bearer dell'Edge Gateway (scope: admin) |
| POST | `/api/v1/connections/api-keys/rotate` | `admin` | `canWriteConfig`, `canManageUsers` (solo chiavi admin) | `key-rotate` | Emette o ruota una chiave API scoped (`edge`, `read`, `admin`) (scope: admin) |
| POST | `/api/v1/connections/{id}/probe` | `admin` | `canWriteConfig` | `probe` | Esegue probe TCP/HTTP anti-SSRF di raggiungibilità e latenza RTT (scope: admin) |
| POST | `/api/v1/connections/{id}/send-test-batch` | `admin` | `canWriteConfig` |  | Verifica un envelope di prova con le regole di ingestione, senza salvarlo (scope: admin) |
| DELETE | `/api/v1/connections/{id}` | `admin` | `canWriteConfig` |  | Rimuove un endpoint PLC/contatore configurato (scope: admin) |
| GET | `/api/v1/connections/deploy-bundle` | `admin` | `canWriteConfig` |  | Genera Docker Compose On-Premise, config Edge e script di installazione (scope: admin) |
| GET | `/api/v1/job/config` | `read` |  |  | Recupera la policy attiva di Dataset Builder e archiviazione (scope: read) |
| PUT | `/api/v1/job/config` | `admin` | `canWriteConfig` |  | Aggiorna e salva la policy di Dataset Builder e archiviazione (scope: admin) |
| POST | `/api/v1/pipeline/runs` | `admin` | `canControlSimulation` | `run-create` | Avvia flusso di simulazione telemetrica multi-dominio in tempo reale (scope: admin) |
| GET | `/api/v1/pipeline/runs/latest` | `read` |  |  | Recupera l'ultimo snapshot di esecuzione (finestre di feature, log, quarantena, tiering) (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}` | `read` |  |  | Recupera lo snapshot di un'esecuzione per id (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}/stream` | `read` |  |  | Trasmette gli snapshot dell'esecuzione come Server-Sent Events (scope: read) |
| POST | `/api/v1/pipeline/runs/{id}/pause` | `admin` | `canControlSimulation` |  | Mette in pausa il flusso di simulazione attivo (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/resume` | `admin` | `canControlSimulation` |  | Riprende un flusso di simulazione in pausa (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/stop` | `admin` | `canControlSimulation` |  | Arresta un flusso di simulazione attivo o in pausa (scope: admin) |
| GET | `/api/v1/ba/kpi` | `read` |  |  | Interroga KPI giornalieri OEE, energia (kWh) e volume gas (Nm3) (scope: read) |
| GET | `/api/v1/features` | `read` |  |  | Interroga finestre feature granulari da 1/5/15 minuti in JSON, CSV o NDJSON (scope: read) |
| GET | `/api/v1/datasets` | `read` |  |  | Elenca i dataset cold-tier Parquet e gli archivi locali da Garage S3 e archivio locale (scope: read) |
| POST | `/api/v1/datasets/snapshot` | `admin` | `canWriteConfig` |  | Crea uno snapshot locale nell'archivio freddo dalle finestre feature correnti (scope: admin) |
| GET | `/api/v1/datasets/{id}/download` | `read` |  |  | Scarica un artefatto dataset Parquet, NDJSON o CSV dallo storage freddo (scope: read) |
| GET | `/api/v1/alerts` | `read` |  |  | Recupera config canali SMTP/Mailpit e Webhook, regole alert ed eventi recenti (scope: read) |
| PUT | `/api/v1/alerts/channels` | `admin` | `canManageAlerts` |  | Aggiorna i canali di notifica SMTP / Mailpit e Webhook HTTP (scope: admin) |
| POST | `/api/v1/alerts/rules` | `admin` | `canManageAlerts` |  | Crea o aggiorna una regola alert di soglia telemetrica (scope: admin) |
| DELETE | `/api/v1/alerts/rules/{id}` | `admin` | `canManageAlerts` |  | Elimina una regola alert di soglia telemetrica (scope: admin) |
| POST | `/api/v1/alerts/events/{id}/ack` | `admin` | `canManageAlerts` |  | Prende in carico un evento di alert con una nota facoltativa (scope: admin) |
| POST | `/api/v1/alerts/events/{id}/unack` | `admin` | `canManageAlerts` |  | Riapre un evento di alert preso in carico, con un motivo facoltativo (scope: admin) |
| PATCH | `/api/v1/alerts/events/{id}/note` | `admin` | `canManageAlerts` |  | Aggiorna la nota dell'operatore su un evento di alert (scope: admin) |
| POST | `/api/v1/alerts/test-channel` | `admin` | `canManageAlerts` | `probe` | Invia email di test live via SMTP/Mailpit o HTTP POST via Webhook (scope: admin) |
| POST | `/api/v1/alerts/smtp/verify` | `admin` | `canManageAlerts` | `probe` | Verifica handshake TCP/EHLO/AUTH del server SMTP attivo (scope: admin) |
| POST | `/api/v1/alerts/smtp/send-test` | `admin` | `canManageAlerts` | `probe` | Invia email diagnostica personalizzata con i parametri SMTP configurati (scope: admin) |
| GET | `/api/v1/alerts/mailpit/status` | `admin` | `canManageAlerts` |  | Interroga stato connessione API Mailpit, coda e statistiche runtime (scope: admin) |
| GET | `/api/v1/alerts/mailpit/messages` | `admin` | `canManageAlerts` |  | Interroga i messaggi email catturati tramite API REST Mailpit (scope: admin) |
| DELETE | `/api/v1/alerts/mailpit/messages` | `admin` | `canManageAlerts` |  | Svuota tutti i messaggi catturati nella casella Mailpit (scope: admin) |
| GET | `/api/v1/alerts/mailpit/messages/{id}` | `admin` | `canManageAlerts` |  | Ispeziona corpo, HTML e intestazioni di un singolo messaggio Mailpit (scope: admin) |
| POST | `/api/v1/auth/logout` | nessuno |  |  | Revoca il token di sessione corrente |
| GET | `/api/v1/auth/policy` | nessuno |  |  | Avviso di accesso, timeout di inattività e lunghezza minima della password (pubblico) |
| POST | `/api/v1/auth/password` | nessuno |  | `login` | Cambia la password dell'utente collegato (sessione della console) |
| GET | `/api/v1/auth/me` | nessuno |  |  | Utente della sessione corrente, obbligo di autenticazione e permessi del ruolo |
| POST | `/api/v1/auth/login` | nessuno |  | `login` | Autentica operatore con email e password per emettere un token di sessione revocabile |
| GET | `/api/v1/users` | `admin` | `canManageUsers` |  | Elenca gli account operatori RBAC (scope: admin) |
| POST | `/api/v1/users` | `admin` | `canManageUsers` |  | Crea un nuovo utente RBAC (admin / operator / viewer) (scope: admin) |
| PATCH | `/api/v1/users/{id}` | `admin` | `canManageUsers` |  | Aggiorna ruolo, stato, nome o password di un utente (scope: admin) |
| POST | `/api/v1/users/{id}/sessions/end` | `admin` | `canManageUsers` |  | Chiude tutte le sessioni della console di un utente (scope: admin) |
| GET | `/api/v1/audit/logs` | `read` | `view:audit` |  | Interroga il registro di audit (JSON o CSV) (scope: read) |
| GET | `/api/v1/roles/permissions` | `read` |  |  | Ottiene la matrice dei permessi dei ruoli configurabile (viste di menu e capacità per ruolo) (scope: read) |
| PUT | `/api/v1/roles/permissions` | `admin` | `canManageUsers` |  | Aggiorna la matrice dei permessi per i ruoli operator e viewer (admin resta bloccato su accesso completo) (scope: admin) |
| GET | `/api/v1/tokens` | `admin` | `canManageUsers` |  | Elenca le chiavi API gestite e la telemetria d'uso (segreti mai restituiti) (scope: admin) |
| POST | `/api/v1/tokens` | `admin` | `canManageUsers` | `key-rotate` | Emette una nuova X-API-Key scoped (mostrata una sola volta, cifrata at rest) (scope: admin) |
| POST | `/api/v1/tokens/sandbox` | nessuno |  | `login` | Genera una X-API-Key sandbox da 1 ora per test su Scalar o integrazioni |
| POST | `/api/v1/tokens/{id}/rotate` | `admin` | `canManageUsers` | `key-rotate` | Ruota atomicamente una chiave API (revoca la precedente e restituisce il nuovo segreto una volta) (scope: admin) |
| DELETE | `/api/v1/tokens/{id}` | `admin` | `canManageUsers` |  | Revoca immediatamente una chiave API (scope: admin) |

<!-- END GENERATED -->
