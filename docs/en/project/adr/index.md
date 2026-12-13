# Architecture decisions

Each structural decision of PLCLake is recorded once, with its context, the decision, its
consequences and the alternatives considered. A decision is changed only by a new record that
supersedes it. The records describe choices already present in the code; the date is the
earliest commit of the public history that contains the decision.

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-connector-not-ml-system.md) | A connector, not a machine learning system | Accepted |
| [0002](0002-hot-cold-storage-postgresql-and-parquet.md) | Hot storage in PostgreSQL, cold storage as Parquet in a separate kit | Accepted |
| [0003](0003-contract-first-openapi-from-zod.md) | The API contract is generated from the Zod schemas that validate requests | Accepted |
| [0004](0004-english-source-bilingual-docs.md) | English source, documentation in English and Italian | Accepted |
| [0005](0005-edge-store-and-forward-outbound-only.md) | The edge gateway stores and forwards, and connects only outwards | Accepted |
| [0006](0006-fail-closed-production-baseline.md) | Production refuses insecure settings | Accepted |
| [0007](0007-single-replica-in-memory-sessions.md) | One replica, sessions and rate limits in memory | Superseded by [0008](0008-core-extension-seams-shared-stores-and-hot-cold-api.md) (with PostgreSQL) |
| [0008](0008-core-extension-seams-shared-stores-and-hot-cold-api.md) | Shared PostgreSQL session and rate-limit stores, unified hot/cold data API, and ingestion port seam | Accepted |

New records follow the same sections and are numbered in sequence; see
[conventions](../conventions.md).
