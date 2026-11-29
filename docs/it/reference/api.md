---
source: reference/api.md
source_hash: f0e8d3d9b838
---
# API Reference & Scalar OpenAPI 3.1

La specifica OpenAPI 3.1 descrive ogni operazione dell'API (<!-- BEGIN GENERATED: api-operation-count -->60<!-- END GENERATED --> operazioni), in inglese e in italiano.

- **Autenticazione Predefinita**: `X-API-Key: pat_live_...` (`ApiKeyHeaderAuth`, gestita in **Amministrazione → Token API** oppure emessa per 1 ora dal pulsante **Chiave API / Test** sullo Scalar live).
- **Documentazione Interattiva Live**: `http://<host>:3000/api/v1/docs?lang=it`
- **OpenAPI 3.1 JSON (IT)**: [Scarica `openapi.it.json`](../api/openapi.it.json)
- **Viewer Scalar Editoriale Fullscreen (IT)**: [Apri Scalar a schermo intero](../api/scalar.html?lang=it){ target="_blank" }

---

## Come Interrogare ed Estrarre i Dati Salvati tramite API REST

Sì — le API REST fungono sia da **gateway di ingestione** (i Gateway Edge inviano i batch dai PLC) sia da **interfaccia di query ed estrazione** (Power BI, ERP, script Python o sistemi esterni leggono KPI, finestre ML, buffer log e audit). Ogni chiamata protetta invia la chiave nell'header `X-API-Key` (oppure `Authorization: Bearer pat_live_...`).

### 1. Query KPI Business Analytics (JSON o CSV)

Interroga automaticamente la vista PostgreSQL `vw_ba_controllo_gestione_daily` quando `DATABASE_URL` è attivo (con fallback sullo snapshot live in sviluppo locale):

```bash
# Query JSON con filtri dominio, intervallo date e selezione colonne
curl -sS "http://localhost:3000/api/v1/ba/kpi?domain=manufacturing&fromDate=2026-01-01&toDate=2026-12-31&fields=dt,machine_id,availability_oee_pct,primary_metric_avg" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ"

# Export CSV pronto per Power BI ("Recupera dati -> Web") o Excel
curl -sS "http://localhost:3000/api/v1/ba/kpi?format=csv" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ" -o ba_kpi_export.csv
```

### 2. Lettura Snapshot Run, Finestre ML, Buffer Log Completo e Quarantena

```bash
# Ultima run attiva/completata (include features[], recentLogs[], quarantineRecords[], segments[])
curl -sS "http://localhost:3000/api/v1/pipeline/runs/latest" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ"

# Run specifica per ID oppure stream live Server-Sent Events (SSE)
curl -sS "http://localhost:3000/api/v1/pipeline/runs/<runId>" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ"
curl -N "http://localhost:3000/api/v1/pipeline/runs/<runId>/stream" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ"
```

### 3. Invio Batch Telemetrici Esterni da PLC / Edge Gateway (Scope: `edge`)

```bash
curl -X POST "http://localhost:3000/api/v1/ingest/batch" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_EDGE" \
  -d '{
    "events": [
      {
        "event_id": "evt-line01-0001",
        "timestamp": "2026-06-15T10:15:00.000Z",
        "machine_id": "M-01",
        "line_id": "line-01",
        "machine_type": "siemens-s7-1500",
        "domain": "manufacturing",
        "state": "RUNNING",
        "level": "INFO",
        "metrics": { "temp_c": 64.2, "cycle_ms": 945, "vibration_mm_s": 1.42 }
      }
    ]
  }'
```

### 4. Esportazione Registro Audit Immutabile

```bash
curl -sS "http://localhost:3000/api/v1/audit?limit=100&format=csv" \
  -H "X-API-Key: pat_live_LA_TUA_CHIAVE_READ" -o audit_log.csv
```

> **Alternativa SQL / BI Diretta**: Per analisi storiche su milioni di righe, collega Grafana, Power BI o DuckDB direttamente a PostgreSQL (`ml_machine_features`, `vw_ba_controllo_gestione_daily`, `vw_ba_plant_cost_kpi`) oppure interroga le partizioni Parquet su Garage S3. Vedi [Hot/Cold Lakehouse & Storage](../concepts/hot-cold-storage.md).

---

<div class="pl-scalar-frame">
  <iframe
    src="../../api/scalar.html?lang=it"
    title="Industrial Telemetry OpenAPI 3.1 Scalar Reference (IT)"
    style="width: 100%; height: 100%; border: 0;"
    loading="lazy"
  ></iframe>
</div>

<!-- BEGIN GENERATED: api-endpoints -->

| Metodo | Percorso | Scope | Permesso del ruolo | Limite di frequenza | Descrizione |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/version` | nessuno |  |  | Versione release centralizzata della piattaforma, contratto API e metadati di build (anche su /version) |
| GET | `/api/v1/health` | nessuno |  |  | Stato di salute del servizio e heartbeat del run attivo |
| GET | `/healthz` | nessuno |  |  | Probe di liveness per Kubernetes / Docker |
| GET | `/readyz` | nessuno |  |  | Probe di readiness per Kubernetes / Docker |
| GET | `/api/v1/metrics` | nessuno |  |  | Endpoint di esposizione Prometheus OpenMetrics (montato anche su /metrics) |
| GET | `/api/v1/auth/whoami` | nessuno |  |  | Verifica la credenziale Bearer / X-API-Key attiva e lo scope concesso |
| GET | `/api/v1/catalog/machines` | `read` |  |  | Elenca tutti i profili PLC e contatori industriali del catalogo (scope: read) |
| POST | `/api/v1/catalog/machines` | `admin` | `canWriteConfig` |  | Registra o parametrizza un profilo PLC nel catalogo (scope: admin) |
| GET | `/api/v1/catalog/machines/{typeId}` | `read` |  |  | Recupera la specifica di un singolo profilo PLC (scope: read) |
| DELETE | `/api/v1/catalog/machines/{typeId}` | `admin` | `canWriteConfig` |  | Elimina un profilo PLC custom o ripristina un preset di fabbrica (scope: admin) |
| POST | `/api/v1/catalog/machines/{typeId}/preview-output` | `read` |  |  | Anteprima parametrizzata di telemetria, finestra ML e KPI BA (scope: read) |
| POST | `/api/v1/ingest/batch` | `edge` |  | `ingest` | Acquisisce batch normalizzati Common Telemetry Envelope |
| GET | `/api/v1/edge/config` | `edge` |  |  | Configurazione auto-sync Plug & Play per Edge Collector |
| GET | `/api/v1/connections` | `read` |  |  | Elenca gli endpoint PLC e contatori industriali configurati (scope: read) |
| POST | `/api/v1/connections` | `admin` | `canWriteConfig` |  | Crea o aggiorna un endpoint PLC/contatore (scope: admin) |
| PUT | `/api/v1/connections/settings` | `admin` | `canWriteConfig` |  | Aggiorna la topologia OT/IT aziendale e la policy di autenticazione (scope: admin) |
| POST | `/api/v1/connections/gateway-token/rotate` | `admin` | `canWriteConfig` | `key-rotate` | Emette o ruota il token Bearer dell'Edge Gateway (scope: admin) |
| POST | `/api/v1/connections/api-keys/rotate` | `admin` | `canWriteConfig`, `canManageUsers` (solo chiavi admin) | `key-rotate` | Emette o ruota una chiave API scoped (`edge`, `read`, `admin`) (scope: admin) |
| POST | `/api/v1/connections/{id}/probe` | `admin` | `canWriteConfig` | `probe` | Esegue probe TCP/HTTP anti-SSRF di raggiungibilità e latenza RTT (scope: admin) |
| POST | `/api/v1/connections/{id}/send-test-batch` | `admin` | `canWriteConfig` |  | Invia un envelope di test live nella pipeline di ingestione (scope: admin) |
| DELETE | `/api/v1/connections/{id}` | `admin` | `canWriteConfig` |  | Rimuove un endpoint PLC/contatore configurato (scope: admin) |
| GET | `/api/v1/connections/deploy-bundle` | `admin` | `canWriteConfig` |  | Genera Docker Compose On-Premise, config Edge e script di installazione (scope: admin) |
| GET | `/api/v1/job/config` | `read` |  |  | Recupera la policy attiva di Dataset Builder & Lakehouse (scope: read) |
| PUT | `/api/v1/job/config` | `admin` | `canWriteConfig` |  | Aggiorna e salva la policy di Dataset Builder e Tiering (scope: admin) |
| POST | `/api/v1/pipeline/runs` | `admin` | `canControlSimulation` | `run-create` | Avvia flusso di simulazione telemetrica multi-dominio in tempo reale (scope: admin) |
| GET | `/api/v1/pipeline/runs/latest` | `read` |  |  | Recupera l'ultimo snapshot di esecuzione (finestre ML, log, quarantena, tiering) (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}` | `read` |  |  | Recupera lo snapshot di un'esecuzione per id (scope: read) |
| GET | `/api/v1/pipeline/runs/{id}/stream` | `read` |  |  | Trasmette gli snapshot dell'esecuzione come Server-Sent Events (scope: read) |
| POST | `/api/v1/pipeline/runs/{id}/pause` | `admin` | `canControlSimulation` |  | Mette in pausa il flusso di simulazione attivo (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/resume` | `admin` | `canControlSimulation` |  | Riprende un flusso di simulazione in pausa (scope: admin) |
| POST | `/api/v1/pipeline/runs/{id}/stop` | `admin` | `canControlSimulation` |  | Arresta un flusso di simulazione attivo o in pausa (scope: admin) |
| GET | `/api/v1/ba/kpi` | `read` |  |  | Interroga KPI giornalieri OEE, energia (kWh) e volume gas (Nm3) (scope: read) |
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
| GET | `/api/v1/auth/me` | nessuno |  |  | Utente della sessione corrente, obbligo di autenticazione e permessi del ruolo |
| POST | `/api/v1/auth/login` | nessuno |  | `login` | Autentica operatore con email e password per emettere un token di sessione revocabile |
| GET | `/api/v1/users` | `admin` | `canManageUsers` |  | Elenca gli account operatori RBAC (scope: admin) |
| POST | `/api/v1/users` | `admin` | `canManageUsers` |  | Crea un nuovo utente RBAC (admin / operator / viewer) (scope: admin) |
| PATCH | `/api/v1/users/{id}` | `admin` | `canManageUsers` |  | Aggiorna ruolo, stato, nome o password di un utente (scope: admin) |
| GET | `/api/v1/audit/logs` | `read` |  |  | Interroga il Registro Audit immutabile (JSON o CSV) (scope: read) |
| GET | `/api/v1/roles/permissions` | `read` |  |  | Ottiene la Matrice Permessi Ruoli ERP configurabile (viste menu e capacità) (scope: read) |
| PUT | `/api/v1/roles/permissions` | `admin` | `canManageUsers` |  | Aggiorna la Matrice Permessi Ruoli ERP per operator e viewer (admin resta bloccato su accesso completo) (scope: admin) |
| GET | `/api/v1/tokens` | `admin` | `canManageUsers` |  | Elenca le chiavi API gestite e la telemetria d'uso (segreti mai restituiti) (scope: admin) |
| POST | `/api/v1/tokens` | `admin` | `canManageUsers` | `key-rotate` | Emette una nuova X-API-Key scoped (mostrata una sola volta, cifrata at rest) (scope: admin) |
| POST | `/api/v1/tokens/sandbox` | nessuno |  | `login` | Genera una X-API-Key sandbox da 1 ora per test su Scalar o integrazioni |
| POST | `/api/v1/tokens/{id}/rotate` | `admin` | `canManageUsers` | `key-rotate` | Ruota atomicamente una chiave API (revoca la precedente e restituisce il nuovo segreto una volta) (scope: admin) |
| DELETE | `/api/v1/tokens/{id}` | `admin` | `canManageUsers` |  | Revoca immediatamente una chiave API (scope: admin) |

<!-- END GENERATED -->
