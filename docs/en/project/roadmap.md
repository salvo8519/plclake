# Roadmap

What is planned for PLCLake. The roadmap lists only work that has an issue on the tracker; the
current behaviour is described in the rest of the documentation and its history in the
[changelog](changelog.md).

## Open

| Issue | Outcome | Why it matters |
| --- | --- | --- |
| [#4](https://github.com/salvo8519/plclake/issues/4) | Several replicas of the server | Sessions (`auth_sessions`) and rate limits (`rate_limit_buckets`) are already shared through PostgreSQL behind `SessionStore` and `RateLimitStore` ([ADR 0008](adr/0008-core-extension-seams-shared-stores-and-hot-cold-api.md)). What still ties the server to one process is the data path: feature windows being computed, duplicate checks and gateway ownership live in memory, and connections and alert rules are read only at start. Two replicas today lose acknowledged readings, so the Helm chart refuses them. Moving that state out of the process would allow failover and upgrades without downtime. |

Sessions and rate limits already use PostgreSQL automatically whenever `DATABASE_URL` is set.

## How items get here

Proposals start as an issue: use the feature request form of the repository. A change to the
telemetry envelope or to the API contract needs a maintainer's approval, and a structural
decision is recorded as an [ADR](adr/index.md). See [contributing](contributing.md).
