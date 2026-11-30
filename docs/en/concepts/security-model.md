# Security model

How PLCLake decides who may do what, how it protects credentials and outbound connections,
and what it refuses to do in production. The full tables of roles, scopes and operations are
in [credentials and scopes](../reference/credentials-and-scopes.md); how to create users and
keys is in [API keys and users](../guides/api-keys-and-users.md).

## Who calls the platform

Every request to `/api/v1` is made by one of four kinds of caller. The platform resolves the
caller first, then checks what it may do.

| Caller | Credential | Acts as |
| --- | --- | --- |
| Person in the console | Session token `sess_...`, after login, valid 12 hours by default, kept in memory by the browser and the server | The user and the current role |
| Person through a single sign-on proxy | Identity headers from an authenticating proxy, accepted only with the shared proxy secret | The user with that e-mail, or a new viewer |
| Integration owned by a person | Personal API key `pat_live_...` with one or more scopes | The owner, limited to the key's scopes and the owner's current role |
| Machine integration | Machine key: `adm_live_...` (admin), `bi_live_...` (read), `gw_live_...` (edge), created in the console or set in the environment | Its scope only |

API keys are sent as `X-API-Key` or as `Authorization: Bearer`. The platform uses no cookies
for authentication, so requests from other web pages cannot ride on a user's login.

## Scopes and role capabilities

Authorization has two layers, and both are checked by the server on every request.

**Scopes** decide the kind of operation:

- `read`: look at data, configuration, the catalog and alerts, and the audit log for roles that
  have its console view;
- `edge`: send readings and download the connection list, nothing else;
- `admin`: change things.

**Role capabilities** decide which changes a person may make. Every admin operation requires
one capability of the role matrix: `canWriteConfig` (connections, catalog, job configuration,
gateway keys), `canManageAlerts` (alert channels, rules, acknowledgements, mail diagnostics),
`canManageUsers` (users, roles, personal API tokens) or `canControlSimulation` (simulation
runs).

Each role maps to a scope: `admin` and `operator` to `admin`, `viewer` to `read`. Administrators
hold every capability, and their policy cannot be reduced. By default operators may run the
simulation and manage alerts but not change configuration or users, and viewers only read.
The full matrix, and the operations behind each scope and capability, are in
[credentials and scopes](../reference/credentials-and-scopes.md).

Administrators can change the capabilities and console views of operators and viewers in
**Roles & Permissions**. The change applies to the API as well as to the console: an
operator without `canWriteConfig` cannot change a connection through the API either. A few
rules close the obvious escalation paths:

- a personal API token never carries more than its owner holds now: when an owner is demoted,
  the key loses the admin scope and the old capabilities at once; when an owner is disabled,
  the key and the sessions are revoked;
- `canManageUsers` belongs to the `admin` role only: the matrix refuses to grant it to
  operators or viewers, because managing users includes issuing keys and editing the matrix;
- rotating the admin machine key requires `canManageUsers` as well as `canWriteConfig`, since
  that key can manage users;
- the last active administrator cannot be demoted or disabled;
- a key requested for an unknown owner is refused, not assigned to an administrator.

Machine keys are not tied to a person or a role: they are governed by their scope only, except
for the audit log, which only the `admin` machine key can read. Give each integration the
narrowest key it needs: `edge` for gateways, `read` for BI tools.

## Credentials at rest

| Secret | How it is stored |
| --- | --- |
| User passwords | Salted `scrypt` hashes; at least 12 characters |
| API keys created in the console | SHA-256 hash for verification, encrypted copy (AES-256-GCM); the plain key is shown once |
| SMTP password, webhook signing secret | Encrypted with AES-256-GCM |
| Keys set in the environment (`API_ADMIN_TOKEN`, `API_READ_TOKEN`, `EDGE_GATEWAY_TOKEN`) | Kept in the environment of the container and compared in constant time; protect the `.env` file accordingly |

The encryption key is `SECRETS_ENCRYPTION_KEY` (64 hexadecimal characters, generated with
`openssl rand -hex 32`; any other value is turned into a key by derivation). Losing or
changing it makes the encrypted keys and secrets unreadable: keep it with the backups.

API keys have an optional expiry and are rotated or revoked from the console; nothing rotates
them automatically. Login is limited to 20 attempts per minute per client address, and failed
logins against one account are slowed down with an increasing delay; there is no permanent
lock-out.

Each plant can align the sign-in rules with its own policy, through settings validated at start
([configuration](../reference/configuration.md)):

- a notice shown on the sign-in page (`AUTH_LOGIN_NOTICE`);
- the console signs out after a period without input (`AUTH_SESSION_IDLE_MINUTES`, 30 minutes by
  default), the server ends a session left unused for that time, and every session ends after
  `AUTH_SESSION_TTL_HOURS`;
- the minimum password length (`AUTH_PASSWORD_MIN_LENGTH`, never below 12) and the thresholds of
  the login delay (`AUTH_LOGIN_FREE_ATTEMPTS`, `AUTH_LOGIN_MAX_DELAY_SEC`).

Users change their own password from the console, and the other sessions of the account end. A
password set by someone else (an administrator, the reset command, a password generated at the
first start outside production) must be replaced at the next sign-in: until then the server
refuses every other request of that account through its sessions and sandbox keys, and the
personal API keys created before the reset are suspended until then. The administrator created from `AUTH_ADMIN_PASSWORD` keeps the password
chosen at installation. Administrators see the open console sessions of each user and can end
them; API keys are revoked separately, and single sign-on sessions end at the identity
provider.

Functions a plant does not need can be switched off with `PLCLAKE_DISABLED_FEATURES`: the live
simulation, the Mailpit test mailbox, the interactive API reference (which loads its viewer from
a CDN) and the sandbox keys used to try the API. They are on by default. Release images are signed and carry a build provenance
and a software bill of materials ([verify a release image](../guides/verify-release.md)).

## Production fails closed

With `NODE_ENV=production`, which every deployment of this repository sets, the platform
refuses insecure settings instead of falling back to convenient defaults.

| Rule | Behaviour in production |
| --- | --- |
| Authentication | Always required on the API. `API_ENFORCE_AUTH=false` and the console option for an unauthenticated trusted LAN have no effect; the option is shown locked. |
| Administrator password | `AUTH_ADMIN_PASSWORD` creates the first administrator when the user list is empty, and is required then; once set it must have at least 12 characters, otherwise the platform does not start. After the first start it can be removed from the environment. |
| Encryption key | `SECRETS_ENCRYPTION_KEY` is required. |
| Demo accounts | Never created. |
| Single sign-on headers | `TRUST_PROXY_AUTH_HEADERS=true` requires `TRUST_PROXY_AUTH_SECRET` (at least 32 characters); otherwise the platform does not start. |
| `/metrics` | Requires a valid `read`, `edge` or `admin` credential (session, machine or environment key, personal key within its owner's role), unless `METRICS_AUTH_REQUIRED=false` is set explicitly. |
| Database | When `DATABASE_URL` is set and the database cannot be reached, the platform retries and then stops; it never falls back to local files. This applies outside production too. |

Outside production, authentication is off unless `API_ENFORCE_AUTH=true` or the strict mode of
the console is on, and missing passwords are generated at first start and written once to
`.state/initial-credentials.txt`. The evaluation stack runs in production mode but leaves
`/metrics` open, because by default it publishes the platform on `127.0.0.1` only.

## Behind a reverse proxy

- `TRUST_PROXY` tells the platform how many proxies, or which subnets, sit in front of it, so
  that rate limits and the audit log see the real client address. It is off by default, so a
  direct client cannot forge `X-Forwarded-For`; the on-premise stack sets it to one hop for
  its own proxy.
- Single sign-on: with `TRUST_PROXY_AUTH_HEADERS=true` the platform accepts the user e-mail in
  `X-Auth-Request-Email` or `X-Forwarded-Email`, but only on requests that also carry the
  shared secret in `X-PLCLake-Proxy-Secret`. The authenticating proxy must add the secret and
  must strip these headers from incoming requests. A known e-mail gets the role of that user;
  an unknown e-mail is treated as a viewer.

## HTTP responses

- In production every response carries a Content Security Policy (`default-src 'none'` for
  the API, a `'self'` policy for the console); `Strict-Transport-Security` is sent only over
  TLS.
- Cross-origin calls are allowed only from the origins listed in `CORS_ORIGIN`; there is no
  wildcard on the API.
- Unexpected errors return a generic message with a request id; the details stay in the
  server log, where credentials are redacted.
- CSV exports neutralise cells that a spreadsheet would run as formulas.

## Outbound connections

The platform connects out for endpoint probes, SMTP, webhooks and mail diagnostics. Every
target goes through one policy:

- cloud metadata addresses are blocked (`169.254.0.0/16`, `metadata.google.internal`,
  `fd00:ec2::/32`), together with unspecified addresses and encoded or IPv4-mapped forms of
  the same;
- loopback addresses are blocked unless `ALLOW_LOOPBACK_PROBE=true`; the configured SMTP
  relay and the test mail inbox are the only exceptions;
- host names are resolved, every address is checked, and the connection is made to the
  checked address, so a second DNS answer cannot redirect it; TLS still verifies the
  certificate against the host name;
- HTTP redirects are refused.

Private address ranges are allowed on purpose: PLCs and meters live there. SMTP verifies the
server certificate with implicit TLS and with STARTTLS; set `SMTP_TLS_REJECT_UNAUTHORIZED=false`
only for an internal relay with a self-signed certificate. Alert webhooks are signed with
HMAC-SHA256 in the `X-Telemetry-Signature` header when a secret is set.

## Edge gateway

- The gateway authenticates with a key of scope `edge` and holds no database credentials.
- A bearer token for an HTTP meter is never sent over plain HTTP, unless
  `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` is set for an isolated network; credentials are
  removed on redirects to another host, and a redirect from HTTPS to HTTP with a token is
  refused.
- OPC UA with certificates pins the server certificate (`EDGE_OPCUA_SERVER_CERT_PATH`); a
  declared authentication mode whose credentials are missing fails instead of falling back to
  anonymous access. The same applies to MQTT credentials.

## Audit log

Every change made through the API (`POST`, `PUT`, `PATCH`, `DELETE`) is recorded with the
caller, its role, the outcome and the request id, including denied attempts and failed logins
with the e-mail tried. Readings sent to the ingest endpoint are not recorded, and neither are
anonymous requests refused as unauthenticated or aimed at unknown routes. The log is the
`audit_log` table in PostgreSQL; without a database, a local file keeps the latest 2,000
entries. It can be exported as CSV from the console or with `GET /api/v1/audit/logs`.
Database administrators can edit the table: the log records activity, it is not tamper-proof.
When an entry cannot be written to PostgreSQL the request still completes, the entry stays in
the local file, and the failure is logged and counted in `telemetry_persistence_failures_total`,
so an alert can be set on it.

The log contains user e-mails and client addresses, so reading it needs the **Audit Log** view
in the role matrix (for a personal API token, in its owner's role) or the `admin` machine key;
the `read` and `edge` machine keys are refused. Passwords reset from the server with
`admin-reset-password` are recorded with the actor `cli:admin-reset`.

## Limits

- Sessions and rate-limit counters are kept in the memory of one process: a restart signs
  everyone out, and the platform runs as a single replica
  ([ADR 0007](../project/adr/0007-single-replica-in-memory-sessions.md)).
- By default the operator role has the **Audit Log** view and therefore sees user e-mails and
  client addresses; viewers do not. Remove the view from operators if they must not see them.
- A password reset from the server (`admin-reset-password`) reaches the running server at the
  next sign-in, and ends the open sessions of the account within 10 seconds.
- PLCLake is not certified to IEC 62443 or to any other security standard. The
  [IEC 62443 capability mapping](iec-62443.md) shows, as a self-assessment, what the platform
  covers and what stays with the plant. Network segmentation, TLS certificates and the
  protection of the host stay with the operator; see the [disclaimer](../disclaimer.md).

Vulnerabilities are reported privately, as described in the
[security policy](https://github.com/salvo8519/plclake/blob/main/SECURITY.md).
