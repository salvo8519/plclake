# Roadmap

What is planned for PLCLake. The roadmap lists only work that has an issue on the tracker; the
current behaviour is described in the rest of the documentation and its history in the
[changelog](changelog.md).

## Open

| Issue | Outcome | Why it matters |
| --- | --- | --- |
| [#4](https://github.com/salvo8519/plclake/issues/4) | Multi-replica Helm rollout on top of shared PostgreSQL stores | Shared PostgreSQL stores for sessions (`auth_sessions`) and rate limits (`rate_limit_buckets`) are implemented behind `SessionStore` and `RateLimitStore` ([ADR 0008](adr/0008-core-extension-seams-shared-stores-and-hot-cold-api.md)), with in-memory fallback when PostgreSQL is not configured. Removing the single-replica guard in the Helm chart remains tracked here for deployments running without a `ReadWriteOnce` local state volume. |

Sessions and rate limits already use PostgreSQL automatically whenever `DATABASE_URL` is set.

## How items get here

Proposals start as an issue: use the feature request form of the repository. A change to the
telemetry envelope or to the API contract needs a maintainer's approval, and a structural
decision is recorded as an [ADR](adr/index.md). See [contributing](contributing.md).
