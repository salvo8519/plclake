# Troubleshooting

Known problems, grouped by where they show up. Each entry gives the symptom, the cause and the
fix. Commands assume the [on-premise stack](deploy-on-premise.md); on the evaluation stack the
app service is `app` instead of `plclake`.

## Installation and start

### Compose stops with "required variable ... is missing a value"

**Cause.** A required value is empty in `.env`. The message names it, for example
`AUTH_ADMIN_PASSWORD`, `SECRETS_ENCRYPTION_KEY` or `POSTGRES_PASSWORD`. With the observability
file enabled, `GRAFANA_ADMIN_PASSWORD` and `GRAFANA_DB_PASSWORD` are required too.

**Fix.** Set the value in the `.env` next to the Compose file and run the command again. See
[Installation](../getting-started/installation.md#prepare-the-secrets-before-the-first-command)
to generate it.

### Starting with observability fails on the secret file

**Cause.** `docker-compose.observability.yml` mounts `secrets/metrics_token` (or the file named
in `PLCLAKE_METRICS_TOKEN_FILE`), and the file does not exist.

**Fix.** Create the file with a token that has the `read` scope, as described in
[Deploy on premise](deploy-on-premise.md#observability).

### The app container restarts in a loop

**Cause.** In production the app refuses to start with an unsafe configuration. The log shows
`Refusing to start with insecure production configuration:` followed by the reasons:
`AUTH_ADMIN_PASSWORD` shorter than 12 characters, `SECRETS_ENCRYPTION_KEY` empty, or
`TRUST_PROXY_AUTH_HEADERS=true` without a `TRUST_PROXY_AUTH_SECRET` of at least 32 characters.

**Fix.** Read the reason with `docker compose logs plclake`, correct `.env` and run
`docker compose up -d`.

### `/readyz` answers 503 `database_unavailable`

**Cause.** The app cannot reach PostgreSQL: the database is down or still starting, or the
password in `.env` is not the one of the database role. The second case follows an upgrade from
1.0, or a change of `POSTGRES_PASSWORD` in `.env`: PostgreSQL applies that value only when the
volume is created. At start the app retries 10 times (`DATABASE_CONNECT_RETRIES`) and then
exits. If PostgreSQL stops while the app runs, the app stays up: ingest answers 503 and the
gateways keep the readings in their spool, console pages that read stored data show an error,
and everything resumes by itself when the database is back.

**Fix.** Check `docker compose ps postgres` and `docker compose logs plclake`. For a password
mismatch, put the old password back in `.env`, start, then rotate it with the procedure in
[Operations](operations.md#rotate-the-database-password); after an upgrade from 1.0 run
`upgrade-1.0-to-1.1.sh`. Never use `docker compose down -v`: it deletes the database.

### API keys and alert secrets stop working after an upgrade

**Symptom.** Gateways and BI tools get 401, the alert e-mail and webhooks fail, although the
keys were not changed. At start, the platform log has an error line saying that stored API
keys, the SMTP password or the webhook secret cannot be decrypted with the current
`SECRETS_ENCRYPTION_KEY`.

**Cause.** `SECRETS_ENCRYPTION_KEY` differs from the key the secrets were encrypted with, for
example a new key generated during an upgrade from 1.0, which used `/app/.state/.master.key`.

**Fix.** Put the original key back: the unreadable keys and secrets are kept unchanged, so they
work again at the next start. For a 1.0 installation, `upgrade-1.0-to-1.1.sh` adopts the
old key; see [Upgrade from 1.0 to 1.1](operations.md#upgrade-from-10-to-11). If the original key
is lost, issue new keys and enter the SMTP and webhook secrets again.

## Login and permissions

### Login fails after changing `AUTH_ADMIN_PASSWORD` in `.env`

**Cause.** `AUTH_ADMIN_PASSWORD` creates the first administrator on an empty installation only;
later changes do not touch the existing account.

**Fix.** Log in with the password the account was created with and change it in **Users**.
If the password is lost, another administrator can set a new one; the product has no other
reset procedure.

### Login answers 429

**Cause.** Either more than 20 login requests per minute came from the same client address, or
an account had more than 5 failed logins within an hour and must now wait before the next
attempt (2 seconds, doubling up to 15 minutes). The answer carries `Retry-After`.

**Fix.** Wait the indicated time and use the right password; a successful login clears the
count. If all users share the limit, the app sees the proxy address instead of the clients:
set `TRUST_PROXY` (see [Client addresses](#all-clients-appear-with-the-proxy-address)).

### A call answers 403

**Cause.** The credential lacks the scope or the role permission of the operation. The message
says which:

- `Role 'operator' lacks the 'canWriteConfig' permission required by this operation.`: the role
  matrix does not grant that permission;
- `Role 'viewer' lacks required 'admin' scope.` or
  `Insufficient scope: credential has 'read' but endpoint requires 'admin'.`: the credential is
  read-only;
- `Only administrators can ...`: users, tokens and the role matrix are managed by the `admin`
  role only;
- `API key '...' lacks required 'edge' scope`: a personal token without that scope.

**Fix.** Use a credential with the required scope, or have an administrator change the role or
the matrix in **Roles & Permissions**. The permissions of each operation are listed in
[Credentials and scopes](../reference/credentials-and-scopes.md).

### Single sign-on users get only viewer rights

**Cause.** An e-mail sent by the authenticating proxy that matches no active account gets the
`viewer` role.

**Fix.** Create the account with the same e-mail and the right role in **Users**.

## Edge gateway and data

### The edge gateway gets 401 or 403

**Symptom.** The gateway log shows `Ingest returned HTTP 401` (or 403) and `Config auto-sync
skipped`; `remaining_spool` grows. The readings are kept in the spool.

**Cause.** 401: `EDGE_GATEWAY_TOKEN` is missing, mistyped, expired or revoked, or a machine key
was rotated after the gateway was installed. The variable is missing when the bundle was
generated while the platform did not require a key and authentication was enabled afterwards
(for example by moving the platform to production). 403: the key has no `edge` scope.

**Fix.** Put a valid key with the `edge` scope in `edge-gateway.env`
(`EDGE_GATEWAY_TOKEN='...'`) and restart the gateway with
`docker compose -f docker-compose.onprem.yml up -d`. The spooled readings are then delivered.

### The edge gateway cannot reach the platform

**Symptom.** `Ingest unreachable; retained ... events in SQLite spool`, or HTTP 404.

**Cause.** The ingest URL is wrong, the platform name does not resolve on the gateway host, a
firewall blocks the port, or the platform certificate is not trusted
(`CERTIFICATE_VERIFY_FAILED`). A 404 means the path is wrong: it must end in
`/api/v1/ingest/batch`.

**Fix.** From the gateway host, `curl -fsS <platform>/api/v1/health` must work. A gateway
installed from the bundle has the URL pinned: correct `EDGE_INGEST_URL` (and `EDGE_CONFIG_URL`)
in `edge-gateway.env` on the gateway host, then run
`docker compose -f docker-compose.onprem.yml up -d`. Without the pin, correct **Batch Ingest
API Target** in the console. For an internal CA, set `SSL_CERT_FILE` (see
[Edge gateway](edge-gateway.md#platform-address-and-gateway-key)). The unversioned path
`/api/ingest/batch` still works but is deprecated, with an end date of 31 December 2026.

### The cycle log shows `settings_warnings`

**Cause.** A console setting was not applied by the gateway. The most common:
`ingest_api_url ... ignored: the ingest URL is pinned locally by --ingest-url/EDGE_INGEST_URL`.
The bundle sets `EDGE_INGEST_URL`, so the gateway keeps that URL. `sync_interval_sec ...
ignored: the sync interval is pinned locally` appears when `EDGE_CONFIG_SYNC_SEC` is set and
the configuration document carries another interval. Other warnings report an unsupported URL
scheme, a change from HTTPS to plain HTTP (refused, to protect the key) or an invalid value.

**Fix.** To move the gateway to the new URL, write it in `EDGE_INGEST_URL` in
`edge-gateway.env` and run `docker compose -f docker-compose.onprem.yml up -d`. To follow the
console instead, remove the line and run the same command.

### Readings are quarantined

**Symptom.** `server_quarantined_total` grows in the gateway log; the **Quarantine Sink** tab of
**Live Simulation** shows the readings with a reason.

**Cause and fix by reason:**

| Reason | Cause | Fix |
| --- | --- | --- |
| `invalid_or_out_of_range_temp` | The reading carries `temp_c` outside -50 to 250 °C, or not a number (`temp_c` is optional) | Check the scale factor of the temperature binding, or remove the binding if the device has no temperature |
| `missing_primary_metric` | The reading lacks the primary measure of its machine type | Bind the primary measure of the machine type (see [PLC types](../reference/plc-types.md)) and check the machine type of the connection |
| `timestamp_in_future` | The event time is more than 5 minutes ahead of the server clock | Synchronise the clocks of gateway, devices and server (NTP) |
| `timestamp_too_old` | The event time is older than `INGEST_MAX_EVENT_AGE_DAYS` (30 days by default); a date such as 1970 or 2000 means the gateway restarted without a clock | Set the gateway clock and NTP; for an import of old data, raise or turn off the limit |
| `timestamp_without_offset` | A client sent a time without `Z` or an offset, for example `2026-12-17T10:00:00`; the server would have read it in its own time zone | Send the time with its offset (`2026-12-17T10:00:00+01:00`) or in UTC (`2026-12-17T09:00:00Z`). The edge gateway always sends UTC |
| `duplicate_gateway` | Two edge gateways with the same configuration are running, for example a test gateway left on next to the production one. The server keeps the readings of the first and quarantines the copies of the second. The connection shows **Two gateways are sending**, and the second gateway logs an error | Stop one of the two gateways. A spare gateway that replaces a failed one takes over by itself 20 seconds after the other stops |
| `missing_or_invalid_envelope` | Machine id or timestamp missing, or a state that is not a machine state | Check the connection; this should not happen with the gateway |
| `invalid_primary_metric` | The primary measure of the machine type is negative or not a number | Check the binding and scale of the primary measure |

### Availability shows no data, or the state is unknown

**Symptom.** Readings arrive, but availability and fault figures stay empty for the machine; or
`invalid_values` in the gateway log shows `no state mapped to value ...; state left unknown`.

**Cause.** The gateway sends a machine state only when a tag provides it. The connection has no
binding with the target `state`, or the value read is not in its value map.

**Fix.** Add or correct the `state` binding of the connection and its value map, see
[Machine state and error code](edge-gateway.md#machine-state-and-error-code).

### Readings are moved to dead letters

**Cause.** The platform rejected a reading with HTTP 400 or 422 (or 413 for a single reading
too large). The gateway isolates it, delivers the others and moves it to the
`dead_letter_events` table of its spool.

**Fix.** Read the reason with the command in
[Edge gateway](edge-gateway.md#spool-and-delivery). Dead letters are not sent again.

### The spool is full

**Symptom.** `Spool full: evicted oldest rows to make room for new telemetry`, and
`spool_evicted_total` grows.

**Cause.** The platform has been unreachable longer than the spool cap can hold.

**Fix.** Restore the connection to the platform. The evicted readings are lost. If such outages
are expected, raise **Offline SQLite Spool Buffer** in the console (256, 1024 or 4096 MB) or
`EDGE_SPOOL_MAX_MB`, and check the disk space of the gateway host.

### A Modbus connection fails

| Message | Cause and fix |
| --- | --- |
| `Modbus TCP connect failed` or `Connection refused` | Wrong address or port, or the device does not accept TCP connections from the gateway host |
| `Invalid Modbus unit id` | The endpoint field has an invalid `unit=` value; use 0 to 255 |
| `Unsupported Modbus tag format` | The source address does not follow `AREA:ADDRESS[:TYPE]`; see [Tag addressing](edge-gateway.md#tag-addressing) |
| `Modbus exception ... code=2` or a read error | The device has no register at that address: check the register map and the 1-based or 0-based numbering |
| Values that make no sense | Wrong data type or word order: try `float32_le` instead of `float32`, or `int16` instead of `uint16` |

### An OPC UA connection fails

| Message | Cause and fix |
| --- | --- |
| `auth_mode x509-cert requires EDGE_OPCUA_CERT_PATH and EDGE_OPCUA_KEY_PATH` | Put the client certificate and key in the `certs` directory of the bundle and set both paths, gateway-wide or for this connection only ([per-connection credentials](edge-gateway.md#credentials-for-one-connection)) |
| `auth_mode x509-cert requires EDGE_OPCUA_SERVER_CERT_PATH ...` | Export the PLC server certificate and set its path, so that the gateway can pin it |
| `secure connect failed with the pinned server certificate ...` | The PLC presents another certificate (renewed, or another device answers), or it is unreachable. Export the current certificate and replace the file |
| `auth_mode username-password requires EDGE_OPCUA_USERNAME` | Set the user name and password in `edge-gateway.env` |
| `BadUserAccessDenied`, `BadSecurityChecksFailed` | The PLC does not accept the user or does not trust the gateway client certificate: add it to the trusted clients on the PLC |

See [OPC UA with X.509](edge-gateway.md#opc-ua-with-x509-and-server-certificate-pinning).

### An MQTT connection receives nothing

| Message or symptom | Cause and fix |
| --- | --- |
| `MQTT payload dropped: payload is not UTF-8 JSON (Sparkplug B protobuf payloads are not decoded ...)` | The broker publishes binary Sparkplug B. Only JSON payloads are supported: publish JSON on the topic |
| `retained message without timestamp (age unknown)` | The broker sent a stored message without a `timestamp` field; it is dropped on purpose |
| `auth_mode username-password requires EDGE_MQTT_USERNAME` | Set the broker credentials in `edge-gateway.env` |
| No message and no error | Wrong topic in the endpoint field, or nothing published on it. TLS is used on port 8883: set `EDGE_MQTT_CA_CERT` for a private CA |

### An HTTP meter refuses to send its token

**Symptom.** `Refusing to send bearer token over plain HTTP to ...`.

**Cause.** The connection uses `bearer-token` over plain HTTP.

**Fix.** Enable **Use HTTPS (TLS)** on the connection. Only on an isolated segment where the
meter has no TLS, set `EDGE_HTTP_METER_ALLOW_PLAINTEXT_TOKEN=true` on the gateway.

### The console probe fails

| Error | Cause and fix |
| --- | --- |
| `SSRF_BLOCKED: Loopback probing is blocked by default ...` | The host is `localhost` or a loopback address. Use the LAN address of the device, or set `ALLOW_LOOPBACK_PROBE=true` on the platform for a local test bench |
| `SSRF_BLOCKED: Cloud metadata endpoints are blocked ...` | Metadata addresses and names ending in `.internal` are always refused; use the IP address of the device |
| `ETIMEDOUT`, `ECONNREFUSED` | The platform server cannot reach the device. The probe runs from the platform, not from the gateway: if only the gateway can reach the PLC network, check the gateway log instead |

## Monitoring and Grafana

### `/metrics` answers 401

**Cause.** In production `/metrics` requires a credential. Personal tokens must have the `read`
or `admin` scope; an `edge`-only personal token is refused. A token used by Prometheus may also
have expired.

**Fix.** On-premise: write a valid read token to `secrets/metrics_token` and run
`docker compose up -d`. Helm: put the token in `API_READ_TOKEN` of the Secret. Evaluation stack
with `METRICS_AUTH_REQUIRED=true`: set `API_READ_TOKEN` in `.env`, which the bundled Prometheus
sends.

### Grafana dashboards are empty

Check in this order:

1. Time range: set **Last 1 hour** or more. A point of the plant dashboard is a time window,
   5 minutes by default.
2. Data: is a gateway sending (the **Ingested** counter grows) or a simulation running? A fresh
   installation has no plant data.
3. Prometheus: on `http://127.0.0.1:9090/targets` the target must be `UP`. If it shows 401, see
   the previous entry.
4. On-premise database access: the `grafana-db-role` job must have completed
   (`docker compose ps -a grafana-db-role`); it creates the read-only role used by the
   datasource.

### `pg-backup` is unhealthy

**Cause.** No successful dump for more than two intervals plus an hour. Existing dumps are kept
and nothing is pruned while dumps fail.

**Fix.** Read `docker compose logs pg-backup`. Common causes are a full disk and a database
password that no longer matches `.env`.

## Network, proxy and alerts

### All clients appear with the proxy address

**Symptom.** The audit log records the address of the reverse proxy, and all users share the
same rate limit.

**Cause.** `TRUST_PROXY` does not match the number of proxies in front of the app.

**Fix.** Set `TRUST_PROXY` to the number of proxy hops (on-premise: `1` for Caddy, `2` with a
load balancer in front of Caddy) or to the list of proxy subnets. Never trust more hops than
exist: clients could then forge their address.

### The browser warns about the certificate

**Cause.** Caddy uses its internal CA (`tls internal`) and the computer does not trust it.

**Fix.** Install the Caddy root certificate as a trusted root, see
[Deploy on premise](deploy-on-premise.md#tls).

### The API reference page is blank

**Cause.** The page loads its script from a public CDN, which the plant network cannot reach.

**Fix.** Set `SCALAR_CDN_URL` to an internal copy of the `@scalar/api-reference` standalone
script.

### Alert e-mail does not arrive

| Cause | Fix |
| --- | --- |
| Evaluation stack: alert e-mail goes to Mailpit | Read it at `http://127.0.0.1:8025`, or set the `SMTP_*` values of a real relay in `.env` |
| Evaluation stack started from a copy of `.env.example` | Delete the `SMTP_HOST` and `MAILPIT_UI_URL` lines, then `docker compose up -d` |
| On-premise: `SMTP_HOST` empty | Set the relay in `.env` |
| The relay uses a self-signed certificate on STARTTLS (port 587) | The certificate is verified: set `SMTP_TLS_REJECT_UNAUTHORIZED=false` only for such an internal relay |
| Many alerts at once | Each rule sends at most 20 notifications per minute |

The SMTP diagnostics in **Notifications & Alerts** test the connection and send a test message.
