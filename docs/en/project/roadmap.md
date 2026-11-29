# Roadmap

What is planned for PLCLake. The roadmap lists only work that has an issue on the tracker; the
current behaviour is described in the rest of the documentation and its history in the
[changelog](changelog.md).

## Open

| Issue | Outcome | Why it matters |
| --- | --- | --- |
| [#4](https://github.com/salvo8519/plclake/issues/4) | Sessions and rate limits move to a shared store, so the platform can run as several replicas | Today sessions and rate-limit counters live in the memory of one process: a restart signs everyone out, and the Helm chart runs a single replica ([ADR 0007](adr/0007-single-replica-in-memory-sessions.md)). With a shared store, Kubernetes deployments can scale out and survive the loss of a pod without signing users out. |

The proposal in the issue is a small storage interface for sessions and rate limits, with the
current in-memory implementation as the default and a shared implementation for production.

## How items get here

Proposals start as an issue: use the feature request form of the repository. A change to the
telemetry envelope or to the API contract needs a maintainer's approval, and a structural
decision is recorded as an [ADR](adr/index.md). See [contributing](contributing.md).
