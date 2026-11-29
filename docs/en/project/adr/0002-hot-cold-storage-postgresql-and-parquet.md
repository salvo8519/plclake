# ADR 0002: Hot storage in PostgreSQL, cold storage as Parquet in a separate kit

Status: Accepted · 2026-11-28

## Context

A plant needs recent data fast (console, alerts, dashboards, daily reports) and, sometimes, a
long history for analysis. Storing every raw reading for years in a relational database is
expensive to size and back up; running a distributed storage or streaming cluster on site is
more than a single plant can operate.

## Decision

- The platform aggregates readings into windows per machine (1, 5 or 15 minutes) and stores
  them in one PostgreSQL table, `ml_machine_features`, with SQL views for daily and monthly
  indicators. This is the hot tier, and the only storage the platform writes.
- Long-term history as files is produced by the separate dataset kit in
  `project_repo/machine-logs-ml-pipeline/`: its builder computes the same windows, writes them
  as partitioned Parquet files with ZSTD compression, compacts them with DuckDB and uploads
  them to S3-compatible storage. This is the cold tier.
- The cold-tier settings of the job configuration describe the kit; the platform does not act
  on them.

## Consequences

- One database to install, back up and query; BI tools read standard SQL.
- The number of rows depends on machines and window length, not on the polling rate.
- Raw readings are not kept by the platform: only windows are.
- Retention of the hot tier is not automatic: the operator removes old rows.
- A cold tier needs the separate kit, with its own PostgreSQL and object store.

## Alternatives considered

- **Store every raw reading in PostgreSQL.** Rejected: volume grows with the polling rate and
  most uses need aggregates.
- **A time-series database.** Rejected for now: another engine to operate, and BI tools in
  plants connect to PostgreSQL more easily.
- **Write Parquet from the platform.** Not done: it would add an object-store client and a
  background writer to a process meant to stay small. The kit keeps that work separate.
