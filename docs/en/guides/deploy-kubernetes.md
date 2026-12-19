# Deploy on Kubernetes

The Helm chart in `deploy/helm/plclake` runs the platform as one hardened pod in front of a
PostgreSQL database that you provide. This page covers the secret, the values that matter and
the limits of the chart.

## Requirements

- Kubernetes and Helm 3, with the repository checked out (the chart is installed from the
  `deploy/helm/plclake` directory).
- PostgreSQL 18 reachable from the cluster: a managed service or an operator such as
  CloudNativePG. Its backups are your responsibility.
- An ingress controller. The staging and production values are written for ingress-nginx and
  cert-manager.
- Optional: the Prometheus Operator, for the ServiceMonitor.

## Create the secret

The pod reads every key of the Secret named in `existingSecret` as an environment variable.

| Key | Required | Content |
| --- | --- | --- |
| `DATABASE_URL` | Yes | `postgres://user:password@host:5432/database`, optionally with `?sslmode=require` |
| `SECRETS_ENCRYPTION_KEY` | Yes | 64 hexadecimal characters; keep it for the life of the installation |
| `AUTH_ADMIN_PASSWORD` | On the first install | At least 12 characters; creates the first administrator on an empty database, and can be removed from the Secret afterwards |
| `AUTH_ADMIN_EMAIL` | No | Login of the first administrator, default `admin@plant.local` |
| `API_READ_TOKEN` | With the ServiceMonitor | The credential Prometheus sends to `/metrics` |
| `SMTP_USER`, `SMTP_PASS`, `ALERT_WEBHOOK_SECRET` | No | Mail relay and webhook credentials |
| `TRUST_PROXY_AUTH_SECRET` | With single sign-on | See [API keys and users](api-keys-and-users.md#single-sign-on-through-a-proxy) |

```bash
kubectl create namespace plclake-prod
kubectl -n plclake-prod create secret generic plclake-prod-secrets \
  --from-literal=DATABASE_URL="postgres://plclake:<password>@<pg-host>:5432/plclake?sslmode=require" \
  --from-literal=SECRETS_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --from-literal=AUTH_ADMIN_EMAIL="admin@example.com" \
  --from-literal=AUTH_ADMIN_PASSWORD="<at least 12 characters>" \
  --from-literal=API_READ_TOKEN="$(openssl rand -hex 32)"
```

Store a copy of `SECRETS_ENCRYPTION_KEY` outside the cluster. Secrets managed by
ExternalSecrets or SealedSecrets work the same way, as long as the Secret carries these keys.

## Install

```bash
helm upgrade --install plclake ./deploy/helm/plclake \
  -n plclake-prod --create-namespace \
  -f ./deploy/helm/plclake/values-prod.yaml \
  --wait --timeout 4m
```

`image.tag` defaults to the chart `appVersion`, the release the chart belongs to. Release
images are tagged with the version (`X.Y.Z`) and with the version plus the commit
(`X.Y.Z-<sha>`); there is no `latest` tag. Edit the host names and TLS secret of the ingress in
your copy of the values file.

Check the deployment:

```bash
curl -fsS https://plclake.example.com/readyz
curl -fsS https://plclake.example.com/api/v1/version
```

## Values that matter

`values.schema.json` validates every value: an unknown key, such as a typo, makes
`helm install` and `helm upgrade` fail instead of being ignored.

| Value | Default | Meaning |
| --- | --- | --- |
| `existingSecret` | `plclake-secrets` | Name of the Secret above |
| `env.*` | See `values.yaml` | Non-secret settings, passed as environment variables (`TRUST_PROXY`, `METRICS_AUTH_REQUIRED`, `SMTP_HOST`, `LOG_LEVEL`, ...) |
| `env.TRUST_PROXY` | `"false"`; `"1"` in staging and production values | Set `"1"` behind one ingress controller, so that rate limits and the audit log see client addresses |
| `ingress.*` | Disabled; enabled in staging and production values | Host, class, TLS secret and annotations |
| `persistence.enabled` | `true` | Volume for `/app/.state` (ReadWriteOnce). With the database configured, the state that matters is in PostgreSQL |
| `db.caSecret` | Empty | Secret with the CA of a private database certificate |
| `metrics.serviceMonitor.enabled` | `false`; `true` in staging and production values | ServiceMonitor for the Prometheus Operator |
| `networkPolicy.enabled` | `false`; `true` in production values | Restricts which pods can reach the app |
| `probes.*` | See below | Startup, liveness and readiness probes |
| `rolloutOnSecretChange` | `true` | Restarts the pods when the Secret content changed between two `helm upgrade` runs |
| `resources` | 200m CPU and 256 MiB requested, 1 CPU and 1 GiB limit | Raised in the production values |

The full list of environment variables is in [Configuration](../reference/configuration.md).

## Database TLS with a private CA

TLS is used when `DATABASE_SSL=true` (set in the staging and production values) or when the
`sslmode` of `DATABASE_URL` is `require`, `verify-ca` or `verify-full`. The server certificate
is always verified. With a private CA, such as CloudNativePG's, verification against the system
CAs fails with `self-signed certificate in certificate chain`. Do not disable verification;
mount the CA:

```bash
helm upgrade --install plclake ./deploy/helm/plclake ... --set db.caSecret=<cluster>-ca
```

The chart mounts the key `ca.crt` of that Secret (`db.caSecretKey`) under `/etc/plclake/db-ca`
(`db.caMountPath`) and sets `DATABASE_SSL_CA_FILE`. The CA is read when the pod starts.

## Metrics and ServiceMonitor

In production `/metrics` requires a credential (`METRICS_AUTH_REQUIRED="true"`). The
ServiceMonitor sends the `API_READ_TOKEN` key of `existingSecret` as a bearer token; another
Secret or key can be chosen with `metrics.serviceMonitor.bearerTokenSecret.name` and `.key`.

- The ServiceMonitor is created only when the cluster serves `monitoring.coreos.com/v1`. Without
  the Prometheus Operator the install succeeds and the release notes print a warning.
- The chart refuses to render a ServiceMonitor without a token while `/metrics` requires one,
  because every scrape would get 401.
- For an old Prometheus Operator without endpoint `authorization`, set
  `metrics.serviceMonitor.bearerTokenSecret.useLegacyField=true`.

Never set `METRICS_AUTH_REQUIRED="false"` where the ingress exposes the service outside the
cluster. Metric names are listed in [Observability](../reference/observability.md).

## NetworkPolicy

`values-prod.yaml` enables the NetworkPolicy and lets only the namespaces `ingress-nginx` and
`monitoring` reach the pod. Adjust the namespace names to your cluster
(`kubectl get ns --show-labels`). An ingress controller that runs with `hostNetwork: true` is not
matched by a namespace selector: allow the node addresses with an `ipBlock` instead.
`networkPolicy.ingressFrom` must not be empty when the policy is enabled.

Outgoing traffic is not restricted unless `networkPolicy.egress.enabled=true`. DNS is then
always allowed; add the database, the mail relay and the webhook targets to
`networkPolicy.egress.rules`.

## One replica

The platform runs as one replica. The feature windows being computed, the duplicate checks and
the gateway ownership live in the memory of the process: two replicas that receive the batches
of one gateway overwrite each other's windows, and readings already acknowledged are lost.
The chart therefore fails the render when `replicaCount` is greater than 1 or autoscaling is
enabled. Sessions and rate limits are shared through PostgreSQL. Support for several replicas
is tracked in [issue #4](https://github.com/salvo8519/plclake/issues/4).

With persistence enabled the Deployment uses the `Recreate` strategy, so every upgrade has a
short downtime: the old pod releases the volume before the new one starts. Meanwhile the edge
gateways keep the readings in their spool and deliver them afterwards.

## Probes

| Probe | Path | Setting |
| --- | --- | --- |
| Startup | `/healthz` | Up to 120 seconds (24 x 5 s): the server listens only after connecting to the database, which it retries for about a minute (`DATABASE_CONNECT_RETRIES`, default 10) |
| Liveness | `/healthz` | Every 15 s, does not depend on the database |
| Readiness | `/readyz` | Every 10 s; 503 while the database is unreachable or the pod is stopping |

Raise `probes.startup.failureThreshold` if you raise `DATABASE_CONNECT_RETRIES`.

## Ingress request size

The app accepts JSON bodies up to 4 MB; the staging and production values set
`nginx.ingress.kubernetes.io/proxy-body-size: "4m"` (the ingress-nginx default is 1 MB). Keep
the same limit with another ingress controller, otherwise large ingest batches get 413 from the
ingress.

## Upgrade, roll back, rotate secrets

- Upgrade with the same `helm upgrade --install` command and the new chart. The app migrates its
  database schema at start: take a database backup first.
- `helm rollback plclake -n plclake-prod` returns to the previous release. After a schema
  change, rolling back also needs the database backup taken before the upgrade.
- After changing the Secret outside Helm, restart the pod:
  `kubectl -n plclake-prod rollout restart deployment/plclake` (the deployment takes the
  release name, `<release>-plclake` when the release name does not contain `plclake`).
- Values written for the 1.1.0 chart: the top-level `serviceMonitor.*` keys are now
  `metrics.serviceMonitor.*`, and the schema rejects the old key.
