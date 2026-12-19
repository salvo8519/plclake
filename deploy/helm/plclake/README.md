# PLCLake Helm Chart (k3s / Kubernetes)

Production-grade Helm chart for deploying **PLCLake** into isolated **Staging** and **Production** namespaces on k3s (on-premise) or managed Kubernetes (GKE, EKS, AKS, Hetzner).

## 1. Create Environment Secrets (Never Commit to Git)

```bash
kubectl create namespace plclake-staging
kubectl -n plclake-staging create secret generic plclake-staging-secrets \
  --from-literal=DATABASE_URL="postgres://plclake:<PASSWORD>@<PG_HOST>:5432/plclake_staging?sslmode=require" \
  --from-literal=SECRETS_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --from-literal=AUTH_ADMIN_EMAIL="admin@company.com" \
  --from-literal=AUTH_ADMIN_PASSWORD="<STRONG_PASSWORD>" \
  --from-literal=API_READ_TOKEN="$(openssl rand -hex 32)"
```

Repeat in `plclake-prod` with `plclake-prod-secrets` pointing to your dedicated production PostgreSQL (Managed PostgreSQL or CloudNativePG + PgBouncer).

`API_READ_TOKEN` is the read-only credential Prometheus uses to scrape `/metrics` (see section 4). It is required whenever `metrics.serviceMonitor.enabled=true`.

### PostgreSQL TLS with a private CA (CloudNativePG, self-signed)

TLS is enabled by `DATABASE_SSL=true` (set in the staging and production values) or by an `sslmode` of `require`, `verify-ca` or `verify-full` in `DATABASE_URL`. PLCLake then removes the `sslmode`/`sslrootcert` parameters from the URL and passes an explicit TLS configuration, so `DATABASE_SSL_REJECT_UNAUTHORIZED` and `DATABASE_SSL_CA_FILE` are always honoured: the server certificate is verified by default. With a private CA (CloudNativePG, self-signed) verification against the system CAs fails ("self-signed certificate in certificate chain"). Do not disable verification; mount the CA instead:

```bash
# CloudNativePG publishes the CA in the <cluster>-ca Secret (key ca.crt)
helm upgrade --install plclake ./deploy/helm/plclake ... \
  --set db.caSecret=<cluster>-ca
# The chart mounts the CA and sets DATABASE_SSL_CA_FILE=<caMountPath>/ca.crt for you.
```

`db.caSecretKey` (default `ca.crt`) selects the key in the Secret and `db.caMountPath` (default `/etc/plclake/db-ca`) the directory; the file is always mounted as `ca.crt`. The CA is read when the pool is created, so a CA rotation needs a pod restart (automatic on `helm upgrade`, see section 5).

## 2. Deploy Staging & Production

```bash
# Staging
helm upgrade --install plclake ./deploy/helm/plclake \
  -n plclake-staging --create-namespace \
  -f ./deploy/helm/plclake/values-staging.yaml \
  --set image.repository="ghcr.io/salvo8519/plclake" \
  --set image.tag="1.3.1-<short-sha>" \
  --wait --timeout 3m

# Production (promote the exact same tested image tag)
helm upgrade --install plclake ./deploy/helm/plclake \
  -n plclake-prod --create-namespace \
  -f ./deploy/helm/plclake/values-prod.yaml \
  --set image.repository="ghcr.io/salvo8519/plclake" \
  --set image.tag="1.3.1-<short-sha>" \
  --wait --timeout 4m
```

Values are validated by `values.schema.json`: an unknown key (for example a typo such as `existingSecert`) makes `helm install/upgrade` fail instead of being ignored.

## 3. Instant Rollback & Verification

```bash
curl -fsS https://plclake.example.com/readyz
curl -fsS https://plclake.example.com/api/v1/version
helm rollback plclake -n plclake-prod
```

## 4. Metrics and Prometheus

`/metrics` requires a credential in production (`METRICS_AUTH_REQUIRED=true` in `values.yaml`): any read, edge or admin token, or a managed token with `read` scope, sent as `Authorization: Bearer <token>`. The ServiceMonitor sends the value of `API_READ_TOKEN` from `existingSecret` (override with `metrics.serviceMonitor.bearerTokenSecret.name/key`).

- The ServiceMonitor is rendered only when the cluster serves `monitoring.coreos.com/v1` (Prometheus Operator CRDs); otherwise the install succeeds and the release notes print a warning. With `helm template` add `--api-versions monitoring.coreos.com/v1` to see it.
- By default the token is set through `authorization.credentials` on the endpoint. For an old Prometheus Operator that does not know that field, set `metrics.serviceMonitor.bearerTokenSecret.useLegacyField=true` (deprecated `bearerTokenSecret`).
- The chart refuses to render a ServiceMonitor without a token while `/metrics` requires authentication, because every scrape would get 401.
- Values moved: the former top-level `serviceMonitor.*` keys are now `metrics.serviceMonitor.*` (the schema rejects the old key).

## 5. Operations Notes

- **Startup probe.** The HTTP server starts listening only after the PostgreSQL bootstrap, which retries for about a minute (`DATABASE_CONNECT_RETRIES`, default 10). The startup probe allows 120 s (24 x 5 s) before liveness takes over, so a slow database cold start or failover no longer ends in CrashLoopBackOff. Raise `probes.startup.failureThreshold` if you raise the retries.
- **Secret rotation.** With `rolloutOnSecretChange=true` (default), `helm upgrade` compares the content of `existingSecret` and `db.caSecret` (via `lookup`) and rolls the pods when it changed. A rotation done outside Helm (ExternalSecrets, SealedSecrets, `kubectl`) still needs `kubectl -n <ns> rollout restart deployment/<name>` or a reloader annotation in `podAnnotations`.
- **Hardening.** The root filesystem is read-only: the app writes only to `/app/.state` (PVC, or an `emptyDir` when `persistence.enabled=false`) and `/tmp` (`emptyDir`). No ServiceAccount token is mounted (`serviceAccount.automountServiceAccountToken=false`).
- **Single replica, Recreate strategy.** The feature windows being computed, the duplicate checks and the gateway ownership live in the memory of the process, so the chart fails the render when `replicaCount > 1` or `autoscaling.enabled=true`: two replicas that receive the batches of one gateway overwrite each other's windows and acknowledged readings are lost. Sessions and rate limits are shared through PostgreSQL. While `persistence.enabled=true` the Deployment uses `Recreate` (the old pod must release the ReadWriteOnce volume before the new one mounts it), so an upgrade causes a short downtime; meanwhile the edge gateways keep the readings in their spool. Support for several replicas is tracked in [issue #4](https://github.com/salvo8519/plclake/issues/4).
- **Request size.** The app accepts JSON bodies up to 4 MB; the overlays set `nginx.ingress.kubernetes.io/proxy-body-size: "4m"` (ingress-nginx default is 1m). Keep both in sync when using another ingress controller.
- **NetworkPolicy.** Off by default (`networkPolicy.enabled=false`) because the allowed peers are cluster-specific and some CNIs ignore NetworkPolicy. `values-prod.yaml` enables it and allows only the `ingress-nginx` and `monitoring` namespaces to reach the pods; adjust the namespace names to your cluster. If the ingress controller runs with `hostNetwork: true`, a namespace selector does not match its traffic: use an `ipBlock` for the node CIDR instead. Egress is not restricted unless `networkPolicy.egress.enabled=true` (DNS is then always allowed; add PostgreSQL, SMTP and webhook destinations to `networkPolicy.egress.rules`).
