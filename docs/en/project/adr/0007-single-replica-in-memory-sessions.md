# ADR 0007: One replica, sessions and rate limits in memory

Status: Accepted · 2026-11-28

## Context

A single plant needs one platform process: the load of a plant is well within what one
Node.js process handles. Keeping sessions and rate-limit counters in memory avoids another
service to install and secure. Kubernetes users, however, expect to scale out and to lose a
pod without consequences.

## Decision

The platform runs as one replica. Login sessions (12 hours) and the counters of the rate
limits and of the login throttle are kept in the memory of the process. The Helm chart sets
one replica and refuses to render more replicas, or autoscaling, while persistence uses a
`ReadWriteOnce` state volume. A shared store for several replicas is tracked in
[issue #4](https://github.com/salvo8519/plclake/issues/4).

## Consequences

- Nothing beyond PostgreSQL to operate.
- A restart or an upgrade signs every user out; API keys keep working.
- No horizontal scaling and no failover without downtime: availability depends on restarting
  the single process quickly.
- With several replicas, rate limits would multiply and sessions would not be found, which is
  why the chart refuses them.

## Alternatives considered

- **Redis or Valkey for sessions now.** Deferred: another service for every installation,
  needed only by multi-replica deployments. Issue #4 proposes it behind an interface, with
  memory as the default.
- **Sessions in PostgreSQL.** Possible implementation of the same interface; deferred with it.
- **Stateless signed tokens.** Rejected: they cannot be revoked at once when a user is
  disabled or demoted.

## Update, 2026-12-19

Sessions and rate limits moved to PostgreSQL behind `SessionStore` and `RateLimitStore`
([ADR 0008](0008-core-extension-seams-shared-stores-and-hot-cold-api.md)); a restart no longer
signs users out. The decision of one replica stands, for a reason verified on the code of
1.3.1: the feature windows being computed, the duplicate checks and the gateway ownership live
in the memory of the process, and connections and alert rules are read only at start. In a
test, 20 readings sent in turn to two processes on one database left 12 stored. The chart
refuses several replicas in every configuration, also without the state volume.
