---
source: reference/credentials-and-scopes.md
source_hash: b1cd609f45ac
---
# Credenziali e scope

Che cosa può fare ogni ruolo e ogni credenziale, e quali operazioni richiedono quale scope e quale
capacità del ruolo. Per emettere e ruotare le credenziali vedi
[Chiavi API e utenti](../guides/api-keys-and-users.md); per le motivazioni, il
[modello di sicurezza](../concepts/security-model.md).

## Come viene autorizzata una richiesta

Ogni operazione richiede uno scope API: `read`, `edge` o `admin` (oppure nessuno). Una
credenziale con scope `admin` soddisfa qualsiasi scope; `read` ed `edge` soddisfano solo se
stessi. Molte operazioni `admin` indicano anche una capacità del ruolo, verificata così:

| Credenziale | Scope | Capacità del ruolo |
| --- | --- | --- |
| Sessione della console (`sess_`) o utente autenticato tramite il proxy di identità | Lo scope API del ruolo dell'utente | Deve essere concessa al ruolo dell'utente |
| Token API personale (`pat_live_`) | Gli scope scelti alla creazione, senza `admin` se il ruolo attuale del proprietario non lo ha | Deve essere concessa al ruolo attuale del proprietario |
| Chiave macchina (`adm_live_`, `bi_live_`, `gw_live_`) o chiave d'ambiente | Il suo unico scope | Non verificata |

Un token API personale quindi non ha mai più di quanto il suo proprietario abbia in quel
momento: quando un amministratore declassa un utente, i token dell'utente perdono lo scope
`admin` e le capacità del vecchio ruolo dalla chiamata successiva.

Alcune operazioni verificano più di quanto mostri la tabella più sotto:

- `canManageUsers` può appartenere solo al ruolo `admin`: `PUT /api/v1/roles/permissions`
  risponde 400 quando viene concesso a `operator` o `viewer`, e una matrice salvata con questo
  permesso lo perde all'avvio del server (evento di log `auth.role_matrix_sanitized`).
- `GET /api/v1/audit/logs`, indicata con `view:audit`, richiede anche la vista **Registro
  Audit** (`audit` in `allowedViews`) del ruolo di chi chiama, o del ruolo attuale del
  proprietario per un token API personale. Fra le chiavi macchina passa solo la chiave `admin`;
  `bi_live_`, `gw_live_`, `API_READ_TOKEN` ed `EDGE_GATEWAY_TOKEN` ricevono 403.
- Ruotare la chiave macchina `admin` (`POST /api/v1/connections/api-keys/rotate` con
  `scope: admin`) richiede anche `canManageUsers`, indicata come "solo chiavi admin" nella
  [tabella delle operazioni](api.md#operazioni).
- Le chiavi macchina saltano ogni verifica delle capacità del ruolo. La chiave macchina `admin` e
  `API_ADMIN_TOKEN` possono gestire utenti, token e matrice dei ruoli: assegnale solo alle
  automazioni che ne hanno bisogno.

## Ruoli

Permessi predefiniti dei tre ruoli. Gli amministratori possono cambiare le capacità e le viste
della console di `operator` e `viewer` in **Ruoli e Permessi**; `admin` mantiene sempre l'accesso
completo. Lo scope API di un ruolo non si può cambiare.

<!-- BEGIN GENERATED: role-policy -->

| Permesso | `admin` | `operator` | `viewer` |
| --- | --- | --- | --- |
| Scope API | `admin` | `admin` | `read` |
| `canControlSimulation` | sì | sì | no |
| `canWriteConfig` | sì | no | no |
| `canManageAlerts` | sì | sì | no |
| `canManageUsers` | sì | no | no |
| Viste della console | `workbench`, `fleet`, `connections`, `plc_catalog`, `job_config`, `notifications`, `users`, `roles`, `tokens`, `audit` | `workbench`, `fleet`, `connections`, `plc_catalog`, `notifications`, `audit` | `workbench`, `fleet`, `plc_catalog` |
| Modificabile dagli amministratori | no | sì | sì |

<!-- END GENERATED -->

## Operazioni per scope e capacità

Operazioni raggruppate per lo scope e la capacità del ruolo che richiedono; `view:audit` è la
vista della console descritta sopra. Le operazioni sotto `nessuno` non richiedono credenziali; tra queste c'è `GET /api/v1/metrics`, che però in
produzione ne richiede una (vedi [Osservabilità](observability.md#endpoint-delle-metriche)).

<!-- BEGIN GENERATED: scope-operations -->

| Scope | Capacità del ruolo | Operazioni |
| --- | --- | --- |
| nessuno |  | `GET /api/v1/version`<br>`GET /api/v1/health`<br>`GET /healthz`<br>`GET /readyz`<br>`GET /api/v1/metrics`<br>`GET /api/v1/auth/whoami`<br>`POST /api/v1/auth/logout`<br>`GET /api/v1/auth/policy`<br>`POST /api/v1/auth/password`<br>`GET /api/v1/auth/me`<br>`POST /api/v1/auth/login`<br>`POST /api/v1/tokens/sandbox` |
| `edge` |  | `POST /api/v1/ingest/batch`<br>`GET /api/v1/edge/config` |
| `read` |  | `GET /api/v1/catalog/machines`<br>`GET /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/catalog/machines/{typeId}/preview-output`<br>`GET /api/v1/ingest/quarantine`<br>`GET /api/v1/connections`<br>`GET /api/v1/job/config`<br>`GET /api/v1/pipeline/runs/latest`<br>`GET /api/v1/pipeline/runs/{id}`<br>`GET /api/v1/pipeline/runs/{id}/stream`<br>`GET /api/v1/ba/kpi`<br>`GET /api/v1/features`<br>`GET /api/v1/datasets`<br>`GET /api/v1/datasets/{id}/download`<br>`GET /api/v1/alerts`<br>`GET /api/v1/roles/permissions` |
| `read` | `view:audit` | `GET /api/v1/audit/logs` |
| `admin` | `canControlSimulation` | `POST /api/v1/pipeline/runs`<br>`POST /api/v1/pipeline/runs/{id}/pause`<br>`POST /api/v1/pipeline/runs/{id}/resume`<br>`POST /api/v1/pipeline/runs/{id}/stop` |
| `admin` | `canManageAlerts` | `PUT /api/v1/alerts/channels`<br>`POST /api/v1/alerts/rules`<br>`DELETE /api/v1/alerts/rules/{id}`<br>`POST /api/v1/alerts/events/{id}/ack`<br>`POST /api/v1/alerts/events/{id}/unack`<br>`PATCH /api/v1/alerts/events/{id}/note`<br>`POST /api/v1/alerts/test-channel`<br>`POST /api/v1/alerts/smtp/verify`<br>`POST /api/v1/alerts/smtp/send-test`<br>`GET /api/v1/alerts/mailpit/status`<br>`GET /api/v1/alerts/mailpit/messages`<br>`DELETE /api/v1/alerts/mailpit/messages`<br>`GET /api/v1/alerts/mailpit/messages/{id}` |
| `admin` | `canManageUsers` | `GET /api/v1/users`<br>`POST /api/v1/users`<br>`PATCH /api/v1/users/{id}`<br>`POST /api/v1/users/{id}/sessions/end`<br>`PUT /api/v1/roles/permissions`<br>`GET /api/v1/tokens`<br>`POST /api/v1/tokens`<br>`POST /api/v1/tokens/{id}/rotate`<br>`DELETE /api/v1/tokens/{id}` |
| `admin` | `canWriteConfig` | `POST /api/v1/catalog/machines`<br>`DELETE /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/connections`<br>`PUT /api/v1/connections/settings`<br>`POST /api/v1/connections/gateway-token/rotate`<br>`POST /api/v1/connections/api-keys/rotate`<br>`POST /api/v1/connections/{id}/probe`<br>`POST /api/v1/connections/{id}/send-test-batch`<br>`DELETE /api/v1/connections/{id}`<br>`GET /api/v1/connections/deploy-bundle`<br>`PUT /api/v1/job/config`<br>`POST /api/v1/datasets/snapshot` |

<!-- END GENERATED -->
