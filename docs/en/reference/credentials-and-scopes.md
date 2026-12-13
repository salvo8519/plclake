# Credentials and scopes

What each role and each credential may do, and which operations need which scope and role
capability. For issuing and rotating credentials see
[API keys and users](../guides/api-keys-and-users.md); for the reasoning, the
[security model](../concepts/security-model.md).

## How a request is authorized

Every operation needs one API scope: `read`, `edge` or `admin` (or none). A credential with the
`admin` scope satisfies every scope; `read` and `edge` satisfy only themselves. Many `admin`
operations also name a role capability, checked as follows:

| Credential | Scope | Role capability |
| --- | --- | --- |
| Console session (`sess_`) or user signed in through the identity proxy | The API scope of the user's role | Must be granted to the user's role |
| Personal API token (`pat_live_`) | The scopes chosen at creation, without `admin` when the owner's current role does not have it | Must be granted to the owner's current role |
| Machine key (`adm_live_`, `bi_live_`, `gw_live_`) or environment key | Its single scope | Not checked |

Personal API tokens therefore never carry more than their owner holds now: when an
administrator demotes a user, the user's tokens lose the `admin` scope and the old capabilities
at the next call.

Some operations check more than the table below shows:

- `canManageUsers` can only be held by the `admin` role: `PUT /api/v1/roles/permissions`
  answers 400 when it is granted to `operator` or `viewer`, and a stored matrix with such a
  grant loses it when the server starts (log event `auth.role_matrix_sanitized`).
- `GET /api/v1/audit/logs`, shown with `view:audit`, also requires the **Audit Log** view
  (`audit` in `allowedViews`) of the caller's role, or of the owner's current role for a
  personal API token. Of the machine keys only the `admin` key passes; `bi_live_`, `gw_live_`,
  `API_READ_TOKEN` and `EDGE_GATEWAY_TOKEN` get 403.
- Rotating the `admin` machine key (`POST /api/v1/connections/api-keys/rotate` with
  `scope: admin`) also needs `canManageUsers`, shown as "admin keys only" in the
  [operations table](api.md#operations).
- Machine keys skip every role capability. The `admin` machine key and `API_ADMIN_TOKEN` can
  manage users, tokens and the role matrix: give them only to automation that needs this.

## Roles

Default permissions of the three roles. Administrators can change the capabilities and console
views of `operator` and `viewer` in **Roles & Permissions**; `admin` always keeps full access.
The API scope of a role cannot be changed.

<!-- BEGIN GENERATED: role-policy -->

| Permission | `admin` | `operator` | `viewer` |
| --- | --- | --- | --- |
| API scope | `admin` | `admin` | `read` |
| `canControlSimulation` | yes | yes | no |
| `canWriteConfig` | yes | no | no |
| `canManageAlerts` | yes | yes | no |
| `canManageUsers` | yes | no | no |
| Console views | `workbench`, `fleet`, `connections`, `plc_catalog`, `job_config`, `notifications`, `users`, `roles`, `tokens`, `audit` | `workbench`, `fleet`, `connections`, `plc_catalog`, `notifications`, `audit` | `workbench`, `fleet`, `plc_catalog` |
| Editable by administrators | no | yes | yes |

<!-- END GENERATED -->

## Operations by scope and capability

Operations grouped by the scope and role capability they need; `view:audit` is the console view
described above. Operations under `none` need no credential; `GET /api/v1/metrics` is among
them, but needs one in production (see [Observability](observability.md#metrics-endpoint)).

<!-- BEGIN GENERATED: scope-operations -->

| Scope | Role capability | Operations |
| --- | --- | --- |
| none |  | `GET /api/v1/version`<br>`GET /api/v1/health`<br>`GET /healthz`<br>`GET /readyz`<br>`GET /api/v1/metrics`<br>`GET /api/v1/auth/whoami`<br>`POST /api/v1/auth/logout`<br>`GET /api/v1/auth/policy`<br>`POST /api/v1/auth/password`<br>`GET /api/v1/auth/me`<br>`POST /api/v1/auth/login`<br>`POST /api/v1/tokens/sandbox` |
| `edge` |  | `POST /api/v1/ingest/batch`<br>`GET /api/v1/edge/config` |
| `read` |  | `GET /api/v1/catalog/machines`<br>`GET /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/catalog/machines/{typeId}/preview-output`<br>`GET /api/v1/ingest/quarantine`<br>`GET /api/v1/connections`<br>`GET /api/v1/job/config`<br>`GET /api/v1/pipeline/runs/latest`<br>`GET /api/v1/pipeline/runs/{id}`<br>`GET /api/v1/pipeline/runs/{id}/stream`<br>`GET /api/v1/ba/kpi`<br>`GET /api/v1/features`<br>`GET /api/v1/datasets`<br>`GET /api/v1/datasets/{id}/download`<br>`GET /api/v1/alerts`<br>`GET /api/v1/roles/permissions` |
| `read` | `view:audit` | `GET /api/v1/audit/logs` |
| `admin` | `canControlSimulation` | `POST /api/v1/pipeline/runs`<br>`POST /api/v1/pipeline/runs/{id}/pause`<br>`POST /api/v1/pipeline/runs/{id}/resume`<br>`POST /api/v1/pipeline/runs/{id}/stop` |
| `admin` | `canManageAlerts` | `PUT /api/v1/alerts/channels`<br>`POST /api/v1/alerts/rules`<br>`DELETE /api/v1/alerts/rules/{id}`<br>`POST /api/v1/alerts/events/{id}/ack`<br>`POST /api/v1/alerts/events/{id}/unack`<br>`PATCH /api/v1/alerts/events/{id}/note`<br>`POST /api/v1/alerts/test-channel`<br>`POST /api/v1/alerts/smtp/verify`<br>`POST /api/v1/alerts/smtp/send-test`<br>`GET /api/v1/alerts/mailpit/status`<br>`GET /api/v1/alerts/mailpit/messages`<br>`DELETE /api/v1/alerts/mailpit/messages`<br>`GET /api/v1/alerts/mailpit/messages/{id}` |
| `admin` | `canManageUsers` | `GET /api/v1/users`<br>`POST /api/v1/users`<br>`PATCH /api/v1/users/{id}`<br>`POST /api/v1/users/{id}/sessions/end`<br>`PUT /api/v1/roles/permissions`<br>`GET /api/v1/tokens`<br>`POST /api/v1/tokens`<br>`POST /api/v1/tokens/{id}/rotate`<br>`DELETE /api/v1/tokens/{id}` |
| `admin` | `canWriteConfig` | `POST /api/v1/catalog/machines`<br>`DELETE /api/v1/catalog/machines/{typeId}`<br>`POST /api/v1/connections`<br>`PUT /api/v1/connections/settings`<br>`POST /api/v1/connections/gateway-token/rotate`<br>`POST /api/v1/connections/api-keys/rotate`<br>`POST /api/v1/connections/{id}/probe`<br>`POST /api/v1/connections/{id}/send-test-batch`<br>`DELETE /api/v1/connections/{id}`<br>`GET /api/v1/connections/deploy-bundle`<br>`PUT /api/v1/job/config`<br>`POST /api/v1/datasets/snapshot` |

<!-- END GENERATED -->
