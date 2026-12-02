# API keys and users

PLCLake has user accounts for people and keys for machines. This page explains the roles and
the permissions the server enforces, the kinds of credential and which one to give each client,
the login protections and single sign-on through an authenticating proxy.

## Users and roles

Every account has one of three roles.

| Role | Intended for | API scope of its sessions |
| --- | --- | --- |
| `admin` | Platform administrators | `admin` |
| `operator` | Maintenance and production staff | `admin`, limited by the operator permissions |
| `viewer` | Readers of data and dashboards | `read` |

The first administrator is created on an empty installation from `AUTH_ADMIN_EMAIL` (default
`admin@plant.local`) and `AUTH_ADMIN_PASSWORD`. In production no other account is created
automatically; outside production `AUTH_SEED_DEMO_USERS=true` adds a demo operator and viewer.

Administrators manage accounts in **Users**:

![Users and active sessions view](../assets/screenshots/11-users-sessions-en.png)

- passwords have at least 12 characters, for every account (`AUTH_PASSWORD_MIN_LENGTH` can raise
  the minimum);
- a password set or reset by an administrator is temporary: the user must choose a new one at
  the next sign-in; until then its sessions are refused, and so are the personal API tokens
  created before a reset;
- setting a password ends the existing sessions of that account;
- the **Open sessions** column shows the console sessions of each user, and **End Sessions**
  ends them, for example when a workstation was left signed in;
- disabling an account ends its sessions and revokes its personal API tokens;
- the last active administrator cannot be demoted or disabled.

An administrator resets a user's password in **Users**. When no administrator can sign in, the
password is reset from the server with the `admin-reset-password` command, which needs shell
access to the host or the container: see
[Reset a password from the server](operations.md#reset-a-password-from-the-server). Keeping two
administrator accounts avoids the need for it.

Every user changes their own password with **Change password** in the console header; the
other sessions of the account end, the current one stays open.

A console session lasts 12 hours (`AUTH_SESSION_TTL_HOURS`) and ends after 30 minutes without
use (`AUTH_SESSION_IDLE_MINUTES`). The sign-in page can show the plant's notice
(`AUTH_LOGIN_NOTICE`).

## Permissions enforced by the server

![Roles and Permissions RBAC matrix](../assets/screenshots/03-rbac-roles-en.png)

Each API operation requires a scope (`read`, `edge` or `admin`). Most `admin` operations also
require one of four permissions of the role matrix:

| Permission | Covers |
| --- | --- |
| `canWriteConfig` | Connections, network policy, probes, machine keys, deploy bundle, PLC catalog, job configuration |
| `canManageAlerts` | Alert channels and rules, acknowledgements, SMTP and Mailpit diagnostics |
| `canManageUsers` | Users, role matrix, personal API tokens, rotation of the admin machine key |
| `canControlSimulation` | Start, pause, resume and stop of the simulated stream |

The server checks the permission for sessions, for users signed in through the proxy and for
personal API tokens, using the current role of the account. Administrators can change the
permissions and the visible console views of the `operator` and `viewer` roles in **Roles &
Permissions**; the `admin` role always has every permission.

`canManageUsers` belongs to the `admin` role only. Managing users includes issuing API keys and
editing the matrix, so a role holding it could make itself administrator: the matrix refuses to
grant it to `operator` or `viewer` (the console shows that box disabled, the API answers 400).
A matrix saved by an earlier version with this grant loses it when the server starts, and the
log records `auth.role_matrix_sanitized`.

The **Audit Log** view decides who reads the audit log, which contains user e-mails and client
addresses: a person needs a role with that view, through the console or the API, and a personal
API token needs an owner whose role has it. The `read` and `edge` machine keys cannot read it.
By default the operator and viewer roles have the view; remove it in **Roles & Permissions** from
roles that must not see this data.

The default matrix and the scope and permission of every operation are generated from the code
in [Credentials and scopes](../reference/credentials-and-scopes.md).

A refused call returns 403 with the reason, for example
`Role 'operator' lacks the 'canWriteConfig' permission required by this operation.`

## Credentials

| Credential | Prefix | Who issues it | Scope | Tied to a user |
| --- | --- | --- | --- | --- |
| Console session | `sess_` | Login | From the role | Yes |
| Personal API token | `pat_live_` | An administrator, in **API Tokens** | `read`, `edge`, `admin`, chosen at creation, capped by the owner's role | Yes |
| Machine key | `gw_live_`, `bi_live_`, `adm_live_` | An administrator, in **Plant Connections** | `edge`, `read`, `admin` | No |
| Environment key | Free | The installer, as `EDGE_GATEWAY_TOKEN`, `API_READ_TOKEN`, `API_ADMIN_TOKEN` | `edge`, `read`, `admin` | No |
| Sandbox key | `pat_live_` | The API reference page | From the role, 1 hour | Yes |

Clients send the credential as `Authorization: Bearer <value>` or `X-API-Key: <value>`;
`X-Gateway-Token` is accepted as well.

### Personal API tokens

![API Tokens view](../assets/screenshots/07-api-tokens-en.png)

An administrator creates a token in **API Tokens** with a name, an owner, one or more scopes
and an expiry: 1 hour, 1, 7, 30, 90 or 365 days, or never. Through the API the default expiry
is 30 days and the longest is two years. The token is shown once; the server keeps only an
encrypted hash.

- **Rotate Key** issues a new secret and revokes the old one at once.
- **Revoke Key** stops the token immediately.
- A token never carries more than its owner holds now: if the owner loses the `admin` or
  `operator` role, the token loses the `admin` scope, and the owner's role permissions apply to
  every call.
- An expired, revoked or orphaned token gets 401 with the reason (`API key has expired.`,
  `API key has been revoked.`, `API key owner account is disabled.`).

### Machine keys

The machine keys are rotated in [Plant connections](plant-connections.md#machine-keys). Each
scope has one machine key at a time, and rotating replaces it immediately. They are governed by
their scope only, without role permissions, with one exception: only the `admin` machine key
reads the audit log. Environment keys behave the same way and are read at start from the
environment.

### Which credential for which client

| Client | Credential |
| --- | --- |
| Edge gateway | A personal API token with the `edge` scope per gateway, or the `gw_live_` machine key |
| Grafana, Power BI, scripts that read | A token with the `read` scope |
| Prometheus scraping `/metrics` | `API_READ_TOKEN`, the `bi_live_` key or a personal token with the `read` scope; any valid credential is accepted, see [Observability](../reference/observability.md#metrics-endpoint) |
| Automation that changes configuration | A personal token with the `admin` scope owned by an administrator |
| Trying the API in the reference page | A sandbox key |

Prefer personal tokens: each client gets its own key, with an owner and an expiry, and can be
revoked alone. Rotating a machine key stops every client that shares it.

### Sandbox keys

The API reference at `/api/v1/docs` can issue a key valid for one hour. In production it asks
for an e-mail and password (or an administrator session); the key gets the scopes of the role,
and an administrator can ask for a key limited to the operator or viewer scopes.

## Login protection

| Protection | Behaviour |
| --- | --- |
| Per address | 20 login or sandbox requests per minute from one client address, then 429 `Rate limit exceeded for login` |
| Per account | After 5 failed logins (`AUTH_LOGIN_FREE_ATTEMPTS`) on one account within an hour, each new attempt must wait 2, 4, 8 seconds and so on, up to 15 minutes (`AUTH_LOGIN_MAX_DELAY_SEC`); the server answers 429 with `Retry-After`. A successful login clears the count; the account is never locked |

Failed and throttled logins appear in the **Audit Log**. Behind a reverse proxy, set
`TRUST_PROXY` so that the limits and the audit log see the client address instead of the proxy.

## Single sign-on through a proxy

PLCLake can trust the identity set by an authenticating proxy (for example oauth2-proxy in
front of an OIDC provider).

1. Set `TRUST_PROXY_AUTH_HEADERS=true` and `TRUST_PROXY_AUTH_SECRET` to a random value of at
   least 32 characters (`openssl rand -hex 32`). Production refuses to start with the first and
   not the second.
2. Configure the proxy to send, on every request it forwards:
    - `X-PLCLake-Proxy-Secret` with the value of `TRUST_PROXY_AUTH_SECRET`;
    - `X-Auth-Request-Email` or `X-Forwarded-Email` with the user's e-mail.
3. Make sure clients can reach PLCLake only through the proxy, and that the proxy replaces any
   of these headers sent by the client.

A request without the correct secret is treated as anonymous, whatever identity headers it
carries. An e-mail that matches an active account gets that account's role; any other e-mail
gets the `viewer` role. To give someone more rights, create their account with the same e-mail
and the role they need.
