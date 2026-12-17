# Operations

Day-to-day running of a PLCLake installation: health checks, logs, monitoring, backup and
restore, password resets and rotation, and upgrades. The commands assume the
[on-premise stack](deploy-on-premise.md) and are run in `deploy/onprem`; differences for the
other deployments are noted.

## Health checks

| Endpoint | Authentication | Answer |
| --- | --- | --- |
| `/healthz` | None | 200 while the process runs; does not check the database. Used for liveness |
| `/readyz` | None | 200 with `storageMode` (`postgres`) when ready; 503 with `database_unavailable` when the database does not answer, or `shutting_down` during a stop |
| `/api/v1/health` | None | Version, environment, storage mode, database connection and the state of the latest run |
| `/api/v1/version` | None | Release, build commit and time, site id |

The Compose healthchecks and the Kubernetes readiness probe use `/readyz`; Caddy stops routing
to the app while it fails.

## Logs

The platform writes one JSON object per line to standard output, with `timestamp`, `level`,
`category`, `msg` and context fields; secrets and tokens are redacted. Health-probe requests are
not logged. `LOG_LEVEL` selects the minimum level: `debug`, `info` (default), `warn`, `error`.

```bash
docker compose logs -f --tail 200 plclake        # the app
docker compose logs pg-backup                    # backup runs
docker compose logs proxy                        # Caddy, certificates
```

Container logs are rotated (5 files of 20 MB per container). Security events carry an `event`
field, for example `token.auth_denied`, `token.scope_denied`, `auth.login_throttled`,
`token.issued`, `token.rotated`, `token.revoked`. The **Audit Log** view and
`GET /api/v1/audit/logs` keep the actions of users and keys.

![Searchable Audit Log view](../assets/screenshots/08-audit-log-en.png)

On Kubernetes use `kubectl logs deployment/plclake`. Edge gateway logs are described in
[Edge gateway](edge-gateway.md#logs).

## Monitoring

`/metrics` (also `/api/v1/metrics`) serves Prometheus metrics. In production it requires a
credential sent as `Authorization: Bearer`: any valid `read`, `edge` or `admin` credential,
that is a machine or environment key, a console session, or a personal API token within its
owner's current role. Otherwise it answers 401 (403 for a token without a usable scope).
`METRICS_AUTH_REQUIRED=false` turns the check off; do it only when nothing but the scraper can
reach the endpoint.

The metric names are generated in [Observability](../reference/observability.md). Useful
alert conditions:

| Condition | PromQL |
| --- | --- |
| Database disconnected | `telemetry_db_connected == 0` |
| No data from the plant for 15 minutes | `increase(telemetry_events_ingested_total[15m]) == 0` |
| Readings being quarantined | `increase(telemetry_events_quarantined_total[15m]) > 0` |
| Server errors | `sum(rate(telemetry_http_requests_total{status_class="5xx"}[5m])) > 0` |
| Alert deliveries failing | `increase(telemetry_alerts_dispatched_total{status="failed"}[1h]) > 0` |

Also watch the `pg-backup` container health (below) and the edge gateway logs: a gateway that
cannot reach the platform keeps its readings in its spool. On the platform side its connections
turn **NO RECENT DATA** and the no-data alert rule notifies them (see below).

On the on-premise stack the bundled Prometheus and Grafana are optional, see
[Deploy on premise](deploy-on-premise.md#observability). On Kubernetes use the
[ServiceMonitor](deploy-kubernetes.md#metrics-and-servicemonitor).

## Alerts, channels and SMTP diagnostics

Operators and maintenance teams configure notification channels (SMTP/Mailpit e-mail and
HMAC-SHA256 signed HTTP webhooks), threshold alert rules and alert acknowledgements in
**Notifications & Alerts**. Rules are evaluated automatically on every closed feature window.

A machine that stops sending produces no window, so the rules on window values never fire for
it. The metric **Minutes without data** (`minutes_without_data`) covers that case: it is
evaluated every minute for each enabled connection that delivered readings before. The default
rule **No data for more than 10 minutes** (warning, e-mail and webhook, at most one notification
per machine per hour) is created on new installations and added once when an installation is
upgraded; a rule deleted by the operator is not added again. Connections configured but not
installed yet stay quiet.

![Notifications, Alert Rules and Webhooks view](../assets/screenshots/10-notifications-alerts-en.png)

Before connecting a production mail relay, use the **SMTP Diagnostics** tab to verify the live
TCP/STARTTLS/AUTH handshake, send a custom test message and inspect Mailpit queue status and
captured e-mails directly inside the console.

![SMTP Handshake and Mailpit Diagnostics view](../assets/screenshots/12-smtp-diagnostics-en.png)

## Backup

The `pg-backup` service dumps the database every `BACKUP_INTERVAL_SEC` (one day by default)
into the `plclake_backups` volume, as `plclake_<UTC time>.dump`. Each dump is written to a temporary
file, checked with `pg_restore --list` and only then given its final name. Dumps older than
`BACKUP_RETENTION_DAYS` are deleted only after a successful run, and the newest
`BACKUP_KEEP_MIN` are always kept. When the last good dump is older than two intervals plus an
hour, the container turns `unhealthy` in `docker compose ps`.

The database alone is not enough to recover: the encrypted secrets in it need the key in
`.env`. `backup.sh` writes everything into one directory:

```bash
./backup.sh                 # into ./backups/plclake-<UTC time>
./backup.sh /mnt/nas/plclake
```

| File | Content |
| --- | --- |
| `plclake.dump` | A fresh, verified database dump |
| `state.tgz` | The app state volume (`/app/.state`) |
| `caddy-data.tgz` | Caddy data: certificates, keys, the internal CA |
| `env` | A copy of `.env`, including `SECRETS_ENCRYPTION_KEY` and every password |
| `SHA256SUMS` | Checksums, verified by `restore.sh` |

Copy the directory off the server: the dumps volume is on the same disk as the database. Keep
a copy of `SECRETS_ENCRYPTION_KEY` offline, apart from the backups. Grafana dashboards come from
files in `deploy/onprem`; Prometheus history is not backed up.

On Kubernetes, back up the database with the tools of your PostgreSQL service and keep the
Secret, including `SECRETS_ENCRYPTION_KEY`. On the evaluation stack nothing is backed up.

## Restore

`restore.sh` restores a backup directory, or a single dump, into the running stack. The
database is restored in one transaction, with the app stopped meanwhile.

```bash
./restore.sh backups/plclake-<time>                              # database only
./restore.sh backups/plclake-<time> --with-state --with-caddy    # also state and Caddy data
docker cp plclake-pg-backup:/backups/plclake_<time>.dump . && ./restore.sh plclake_<time>.dump
```

The script asks you to type `restore`; add `--yes` in automation. It checks the checksums and
the dump format before changing anything.

To restore on a new host: copy `deploy/onprem` and the backup directory, run
`cp <backup>/env .env`, `docker compose up -d`, then
`./restore.sh <backup> --with-state --with-caddy`. Restore a backup on a spare host from time
to time: a backup that was never restored is not proven.

## Reset a password from the server

When no administrator can sign in, reset a password with the `admin-reset-password` command. It
works on the server's own store (PostgreSQL when `DATABASE_URL` is set, otherwise the `.state`
directory), sets a new password for the account with the given e-mail, re-activates the account
if it was disabled and records an audit entry `user.password_reset` with the actor
`cli:admin-reset`. Personal API tokens revoked when the account was disabled stay revoked.

By default the command generates a 24-character password and prints it once: store it, then
change it from the console if you prefer one of your own. With `--stdin` it reads the password
from the first line of standard input (at least 12 characters) and prints nothing secret.

The command can run while the server is up, with no restart. Every save of the accounts
carries a write counter, so neither the server nor the command can overwrite a change made by
the other in the meantime. The running server applies the new password at the next sign-in,
and within 10 seconds ends the open sessions of the account. On Compose, run it in the app
container:

```bash
docker compose exec plclake node dist-server/admin-reset-password.mjs --email admin@plant.local
```

To choose the password, pass it on standard input (`-T` keeps the input free of a terminal):

```bash
printf '%s\n' "$NEW_PASSWORD" | docker compose exec -T plclake \
  node dist-server/admin-reset-password.mjs --email admin@plant.local --stdin
```

On the evaluation stack the service is called `app` instead of `plclake`.

On Kubernetes run the command in the running pod:

```bash
kubectl -n plclake-prod exec deployment/plclake -- \
  node dist-server/admin-reset-password.mjs --email admin@plant.local
```

A server of version 1.2 or earlier does not reload the accounts: restart it after the command
and before anyone signs in, otherwise its next save erases the reset.

From a source checkout (development), `npm run admin:reset-password -- --email <email>` runs the
same command. Exit codes: 0 done, 1 no account with that e-mail, 2 wrong arguments or password
too short, 3 store unreachable or other error. The command needs shell access to the host or
container: whoever has it can take over any account, as with access to `.env`.

## Rotate the database password

PostgreSQL keeps the password it was created with: change the role first, then `.env`.

```bash
NEW=$(openssl rand -hex 24)
docker compose exec -T postgres psql -U "${POSTGRES_USER:-plclake}" -d postgres \
  -v pw="$NEW" -v u="${POSTGRES_USER:-plclake}" <<'SQL'
ALTER ROLE :"u" WITH PASSWORD :'pw';
SQL
# Put $NEW into POSTGRES_PASSWORD in .env, then recreate the services that use it:
docker compose up -d
```

If you changed `POSTGRES_USER` in `.env`, export it in the shell before running the command.

## Upgrade

Read the [release notes](../project/release-notes.md) of the
target version first. The app migrates its database schema when it starts; rolling back to an
older image after a schema change requires the backup taken before the upgrade.

### On-premise stack

```bash
./backup.sh
# in .env set PLCLAKE_IMAGE to the new version, then:
docker compose pull
docker compose up -d
curl -fsS http://localhost/api/v1/version
```

The app runs as one container, so the upgrade causes a short downtime (one restart plus the
health check). Update the whole stack, not only the app: Compose recreates just the services
whose image or settings changed, and a release can change `pg-backup`, `pgbouncer` or the proxy
too. To roll back, restore the previous `PLCLAKE_IMAGE` and run
`docker compose up -d plclake`; after a schema change also restore the backup. When the new
release changes the Compose files, replace `deploy/onprem` with the new version and keep your
`.env` and `secrets/`.

### Other deployments

- Kubernetes: see [Deploy on Kubernetes](deploy-kubernetes.md#upgrade-roll-back-rotate-secrets).
- Evaluation stack: `git pull` and `docker compose up -d --build`. It keeps its volumes but has
  no backup and no supported upgrade path.
- Edge gateways: rebuild or load the new image and run
  `docker compose -f docker-compose.onprem.yml up -d` on each gateway host. The spool is kept.

### Upgrade from 1.0 to 1.1

Version 1.1 requires `SECRETS_ENCRYPTION_KEY` and `POSTGRES_PASSWORD`, and on an existing
installation both are traps:

- a new encryption key makes every stored API key, SMTP password and webhook secret
  unreadable. If 1.0 ran without the variable, it generated `/app/.state/.master.key`, and that
  value must become `SECRETS_ENCRYPTION_KEY`;
- PostgreSQL applies `POSTGRES_PASSWORD` only when the volume is created, so a new value in
  `.env` locks the app out of its database (the 1.0 evaluation stack used `mlops_local_dev`
  without saying so). Never run `docker compose down -v` to fix it: that deletes the data.

`upgrade-1.0-to-1.1.sh` handles both. Run it with the 1.0 containers still present, after
filling `.env` and before starting 1.1:

```bash
./upgrade-1.0-to-1.1.sh              # check only: prints what it found and what it would do
./upgrade-1.0-to-1.1.sh --apply      # adopts .master.key into .env if needed, dumps the
                                     # database (pre-1.1-<time>.dump), sets the role password
                                     # to POSTGRES_PASSWORD from .env, starts the stack
```

For the evaluation stack, run it from the repository root with the stack directory as
argument: `deploy/onprem/upgrade-1.0-to-1.1.sh . --apply`.

### Upgrade PostgreSQL from 16 to 18

PostgreSQL 18 introduces a new on-disk data format and changes the official container volume
mount from `/var/lib/postgresql/data` to `/var/lib/postgresql` (with
`PGDATA=/var/lib/postgresql/18/docker`). All Compose stacks therefore move to a dedicated
PostgreSQL 18 volume (`plclake_pgdata_18` on-premise, `telemetry_pgdata_18` for the evaluation
stack, `postgres_data_18` for the ML kit and edge optional profile), leaving any existing
PostgreSQL 16 volume untouched as a rollback safety net.

Migrate an existing on-premise installation using backup and restore:

1. While the PostgreSQL 16 stack is still running, take a verified full backup:

    ```bash
    ./backup.sh
    ```

2. Update the Compose files in `deploy/onprem/` (keeping your `.env` and `secrets/`), pull the
   new images and start the stack on the fresh `plclake_pgdata_18` volume:

    ```bash
    docker compose pull
    docker compose up -d
    ```

3. Restore the custom-format dump into PostgreSQL 18 (the script verifies checksums, stops the
   app during the single-transaction restore and restarts it automatically):

    ```bash
    ./restore.sh backups/plclake-<time>
    ```

4. Verify readiness (`curl -fsS http://localhost/readyz`). If the observability profile is
   enabled, run `docker compose up -d` once more so `grafana-db-role` reapplies read-only grants
   on the restored tables and views.
5. After confirming console access, historical KPIs and Grafana panels, remove the old
   PostgreSQL 16 volume (`docker volume ls` to confirm the exact name, then
   `docker volume rm <project>_plclake_pgdata`).

The edge gateway SQLite spool and Garage cold-tier metadata are unaffected by this upgrade.

### Changes after 1.1.0 that need attention

The current version changes behaviour in ways an upgrade can notice:

- Role permissions are enforced by the server. With the default matrix an operator can no
  longer change connections, catalog or job configuration, nor manage users and tokens through
  the API. Review **Roles & Permissions** first.
- Personal API tokens follow their owner's current role.
- The audit log needs the **Audit Log** view of the role (for personal tokens, of the owner's
  role); the `read` and `edge` machine keys, BI tools included, can no longer read it.
- `canManageUsers` can no longer be granted to operator or viewer; a stored grant is removed at
  start, with the log event `auth.role_matrix_sanitized`.
- `/metrics` accepts every valid `read`, `edge` or `admin` credential, including personal tokens
  with the `edge` scope only.
- `/metrics` requires a credential in production. On-premise: put a read token in
  `secrets/metrics_token`; Helm: add `API_READ_TOKEN` to the Secret.
- SMTP over STARTTLS verifies the relay certificate; for a self-signed internal relay set
  `SMTP_TLS_REJECT_UNAUTHORIZED=false`.
- `TRUST_PROXY_AUTH_HEADERS=true` requires `TRUST_PROXY_AUTH_SECRET`.
- New and changed passwords need at least 12 characters; existing ones keep working.
- On-premise: Prometheus and Grafana moved to `docker-compose.observability.yml`, enabled with
  `COMPOSE_FILE` in `.env` (the `observability` profile no longer exists) and
  `GRAFANA_DB_PASSWORD`.
- Helm: `serviceMonitor.*` moved to `metrics.serviceMonitor.*`, unknown values are rejected,
  and a private database CA is mounted with `db.caSecret`.
- Evaluation stack: the console binds to `127.0.0.1` (`PLCLAKE_APP_BIND_ADDR` opens it) and every
  setting in `.env` now reaches the app.
- Edge gateway: OPC UA `x509-cert` connections need `EDGE_OPCUA_SERVER_CERT_PATH`; missing OPC
  UA or MQTT credentials fail instead of falling back to anonymous; Modbus unit ids must be 0 to
  255.
- Images: the `latest` tag is no longer published; use the version tag.
- Users created by an administrator, or whose password an administrator or `admin-reset-password`
  set, must choose a new password at the next sign-in; until then the API refuses their other
  requests with code `password_change_required`.
- The console signs out after 30 minutes without input (`AUTH_SESSION_IDLE_MINUTES`, 0 turns it
  off), which matters for a console left on a wall display; Grafana is better suited to that.
- Sign-in, sessions, passwords, audit retention and optional functions have new settings,
  described in the [configuration reference](../reference/configuration.md); a value out of range
  stops the server at start.

## Routine checks

| Check | How |
| --- | --- |
| Backups are being made | `docker compose ps pg-backup` shows `healthy`; `docker compose logs pg-backup` shows `pg-backup: OK` |
| Backups leave the server | The directory written by `backup.sh` reaches the off-site store |
| Tokens are not about to expire | **API Tokens** lists the keys that expire soon; renew the ones used by gateways, Prometheus and BI tools |
| Gateways are delivering | The **Ingested** counter of each connection grows; the gateway log shows `remaining_spool` near 0 |
| Certificates | Caddy renews its certificates itself; check `docker compose logs proxy` after a network change |
| Disk space | Database volume growth and the free space of the backup destination |

## Decommission an installation

Removing PLCLake from a plant leaves no usable data or credentials behind only if every copy is
handled. Follow the plant's record-keeping policy first: some data or the audit log may have to
be kept.

1. **Keep what must be kept.** Export the data and the audit log (CSV from the console or
   `GET /api/v1/audit/logs?format=csv`) that the policy requires, and store them under the
   plant's control.
2. **Revoke the credentials.** In **API Tokens** revoke the personal keys, and rotate the
   machine keys (edge, read, admin), so that copies left on gateways, BI tools or scripts stop
   working even if a machine is not wiped.
3. **Stop the edge gateways.** On each gateway stop the service and delete the spool
   (`EDGE_SPOOL_DB`, by default `/var/spool/edge-gateway/spool.db`) and its environment file,
   which holds the edge key and any PLC credentials.
4. **Delete the platform data.** On premise, in `deploy/onprem`, run `docker compose down
   --volumes`: it removes the database, the backup volume, the application state and the proxy
   certificates. On Kubernetes, uninstall the release, then delete its persistent volume claims
   and the database it used.
5. **Delete the copies.** Remove the backups that left the server and any exported files, as
   the policy allows.
6. **Destroy the secrets.** Delete `.env` and the `secrets/` directory, and remove the entries
   from the password manager. Without `SECRETS_ENCRYPTION_KEY` the encrypted secrets of any
   leftover copy cannot be read.
7. **Release the disks safely.** Deleting a volume does not overwrite the disk. A disk that
   leaves the plant must be securely erased with the tools of its vendor or destroyed, unless it
   was fully encrypted and its key is destroyed.

