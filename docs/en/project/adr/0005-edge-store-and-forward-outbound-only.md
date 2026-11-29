# ADR 0005: The edge gateway stores and forwards, and connects only outwards

Status: Accepted · 2026-11-28

## Context

Plant networks are segmented: the network of the machines is protected, and opening an
inbound port towards it is rarely accepted. Links between the plant and a central server fail
from time to time. Readings taken during an outage cannot be read again later.

## Decision

- Only the edge gateway, a separate Python process on a host of the plant network, connects
  to PLCs and meters. The platform never polls a machine; its only connection towards a
  machine is the optional probe of a connection.
- The gateway writes every reading to a local SQLite spool (WAL mode) before sending it, and
  removes it only after the platform has accepted it.
- The gateway opens all connections itself: it sends batches to `POST /api/v1/ingest/batch`
  and downloads its connection list from `GET /api/v1/edge/config`, with an API key of scope
  `edge`. Nothing connects into the gateway.
- The spool has a size cap (1024 MB by default). When it is full, the oldest rows are evicted,
  dead letters first, and each eviction is logged and counted. Batches the platform refuses
  for good go to a dead-letter table.

## Consequences

- No inbound firewall rule towards the machine network.
- Outages up to the capacity of the spool lose no readings; longer outages lose the oldest
  readings, visibly.
- Configuration changes made in the console reach the gateways without restarting them.
- The gateway is a second deliverable to build, install and upgrade on each site.

## Alternatives considered

- **The platform polls the PLCs directly.** Rejected: it needs routes from the server into the
  machine network and loses data whenever the link is down.
- **A message broker between gateway and platform.** Rejected: another service to operate on
  site; HTTPS with a local spool covers the need.
- **An unbounded spool.** Rejected: a full disk on the gateway host would stop it altogether.
