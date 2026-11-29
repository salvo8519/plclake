---
source: reference/credentials-and-scopes.md
source_hash: 54e5c5849b64
---
# Credenziali e scope

<!-- content: owner TBD -->

<!-- BEGIN GENERATED: role-policy -->

| Permesso | `admin` | `operator` | `viewer` |
| --- | --- | --- | --- |
| Scope API | `admin` | `admin` | `read` |
| `canControlSimulation` | sì | sì | no |
| `canWriteConfig` | sì | no | no |
| `canManageAlerts` | sì | sì | no |
| `canManageUsers` | sì | no | no |
| Viste della console | `workbench`, `fleet`, `connections`, `plc_catalog`, `job_config`, `notifications`, `users`, `roles`, `tokens`, `audit` | `workbench`, `fleet`, `connections`, `plc_catalog`, `notifications`, `audit` | `workbench`, `fleet`, `plc_catalog`, `audit` |
| Modificabile dagli amministratori | no | sì | sì |

<!-- END GENERATED -->

<!-- BEGIN GENERATED: scope-operations -->

| Scope | Permesso del ruolo | Operazioni |
| --- | --- | --- |
| nessuno |  | `GET /api/v1/version`<br>`GET /api/v1/health`<br>`GET /healthz`<br>`GET /readyz`<br>`GET /api/v1/metrics`<br>`GET /api/v1/auth/whoami`<br>`POST /api/v1/auth/logout`<br>`GET /api/v1/auth/me`<br>`POST /api/v1/auth/login`<br>`POST /api/v1/tokens/sandbox` |
| `edge` |  | `POST /api/v1/ingest/batch`<br>`GET /api/v1/edge/config` |
| `read` |  | `GET /api/v1/catalog/machines`<br>`GET /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/catalog/machines/{typeId}/preview-output`<br>`GET /api/v1/connections`<br>`GET /api/v1/job/config`<br>`GET /api/v1/pipeline/runs/latest`<br>`GET /api/v1/pipeline/runs/{id}`<br>`GET /api/v1/pipeline/runs/{id}/stream`<br>`GET /api/v1/ba/kpi`<br>`GET /api/v1/alerts`<br>`GET /api/v1/audit/logs`<br>`GET /api/v1/roles/permissions` |
| `admin` | `canControlSimulation` | `POST /api/v1/pipeline/runs`<br>`POST /api/v1/pipeline/runs/{id}/pause`<br>`POST /api/v1/pipeline/runs/{id}/resume`<br>`POST /api/v1/pipeline/runs/{id}/stop` |
| `admin` | `canManageAlerts` | `PUT /api/v1/alerts/channels`<br>`POST /api/v1/alerts/rules`<br>`DELETE /api/v1/alerts/rules/{id}`<br>`POST /api/v1/alerts/events/{id}/ack`<br>`POST /api/v1/alerts/events/{id}/unack`<br>`PATCH /api/v1/alerts/events/{id}/note`<br>`POST /api/v1/alerts/test-channel`<br>`POST /api/v1/alerts/smtp/verify`<br>`POST /api/v1/alerts/smtp/send-test`<br>`GET /api/v1/alerts/mailpit/status`<br>`GET /api/v1/alerts/mailpit/messages`<br>`DELETE /api/v1/alerts/mailpit/messages`<br>`GET /api/v1/alerts/mailpit/messages/{id}` |
| `admin` | `canManageUsers` | `GET /api/v1/users`<br>`POST /api/v1/users`<br>`PATCH /api/v1/users/{id}`<br>`PUT /api/v1/roles/permissions`<br>`GET /api/v1/tokens`<br>`POST /api/v1/tokens`<br>`POST /api/v1/tokens/{id}/rotate`<br>`DELETE /api/v1/tokens/{id}` |
| `admin` | `canWriteConfig` | `POST /api/v1/catalog/machines`<br>`DELETE /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/connections`<br>`PUT /api/v1/connections/settings`<br>`POST /api/v1/connections/gateway-token/rotate`<br>`POST /api/v1/connections/api-keys/rotate`<br>`POST /api/v1/connections/{id}/probe`<br>`POST /api/v1/connections/{id}/send-test-batch`<br>`DELETE /api/v1/connections/{id}`<br>`GET /api/v1/connections/deploy-bundle`<br>`PUT /api/v1/job/config` |

<!-- END GENERATED -->
