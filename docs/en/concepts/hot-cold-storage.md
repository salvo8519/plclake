# Hot and cold storage

How long PLCLake keeps data, where, and what is automatic. In short: the platform keeps
feature windows in PostgreSQL (the hot tier) and leaves their retention to you; a cold tier on
object storage exists only in the separate dataset kit.

## What is stored

The platform does not keep every raw reading. It aggregates readings per machine into time
windows of 1, 5 or 15 minutes (5 by default, set in the job configuration) and stores one row
per machine and window in the table `ml_machine_features`: counts, means, percentiles and
maxima of the channels, faults, time in fault, an anomaly flag and the extra channels. The
columns are listed in the [dataset schema](../reference/dataset-schema.md).

The number of rows depends only on machines and window length, not on the polling rate:

| Machines | Window | Rows per day | Rows per year |
| --- | --- | --- | --- |
| 10 | 5 minutes | 2,880 | about 1.05 million |
| 50 | 5 minutes | 14,400 | about 5.3 million |
| 200 | 1 minute | 288,000 | about 105 million |

Raw readings exist only in transit: in the spool of the edge gateway until they are
delivered, and in the memory of the platform for the console (the latest 180).

## Hot tier: PostgreSQL

The hot tier is the PostgreSQL database of the platform. The table `ml_machine_features` is
indexed by date and machine and by domain, date and line, which covers the queries of the SQL
views, the API and dashboards filtered by period. Two views sit on top of it:
`vw_ba_controllo_gestione_daily` (one row per machine and day) and `vw_ba_plant_cost_kpi` (one
row per line and month). Reports usually start from these views, and the
`GET /api/v1/ba/kpi` endpoint reads the daily one; see [extraction](../data/extraction.md).

!!! warning "Retention is not automatic"
    The job configuration has a hot retention setting (7, 30, 90 or 180 days), shown in the
    console. The platform records it but does not delete rows: the table grows until you
    remove old data. Plan a periodic clean-up that matches your reporting needs, after a
    backup, for example:

    ```sql
    DELETE FROM ml_machine_features WHERE dt < CURRENT_DATE - 90;
    ```

The configuration, users, API keys, connections and alert rules are in the table
`control_plane_state`, which stays small, and the audit log in `audit_log`, which grows with
activity and is kept until you delete old entries. All three tables are included in the backups of the on-premise stack; see
[operations](../guides/operations.md).

## Cold tier: what the platform does today

The job configuration also has cold-tier settings: storage target, cold retention, file
format, compression, partition layout and compaction schedule. In the platform these settings
are **descriptive only**: the console shows them, with an estimate of the Parquet volume the
current run would produce, but the platform writes no Parquet file, has no S3 client and
deletes nothing. They describe how the separate dataset kit is meant to be configured.

If you need history outside PostgreSQL today, you have two options:

- export the daily indicators periodically with the API (`GET /api/v1/ba/kpi?format=csv`), or
  the windows with SQL from the table, and keep the files where your organisation keeps data;
- run the dataset kit described below.

## Cold tier with the dataset kit

The dataset kit in `project_repo/machine-logs-ml-pipeline/` is a separate set of services,
installed with its own script (`deploy/on-premise/install-onprem.sh`). It has its own
PostgreSQL, a Garage object store and a Grafana. Its edge gateway writes readings to local
files for the builder instead of sending them to the platform; it can still download its list
of connections from the platform (`EDGE_CONFIG_URL` with an `edge` key).

| Step | What the kit does |
| --- | --- |
| Collect | The edge gateway writes readings as JSON lines on a shared volume |
| Build | The dataset builder reads new lines incrementally, quarantines invalid ones and computes feature windows, using DuckDB |
| Write | Windows are written as Parquet files with ZSTD compression, partitioned by domain and date by default, and compacted into one file per partition |
| Archive | Files are uploaded to the S3-compatible store (bucket `machine-ml-cold`, prefix `lakehouse/<dataset version>/`); quarantined records go to a separate bucket |
| Serve | Windows are also written to the kit's PostgreSQL, whose `ml_machine_features` table is partitioned by date, with a function `prune_hot_feature_partitions` to drop old partitions when you call it |

Parquet on S3-compatible storage can be read by most analytics tools. Use the kit when you
want a long history of windows as files, for analytics or for training datasets; see
[datasets](../data/datasets.md).

## Choosing a set-up

| Need | Set-up |
| --- | --- |
| Live console, alerts, dashboards and reports over months | Platform only, with a periodic clean-up of `ml_machine_features` |
| Several years of history for reports | Platform only, a larger disk and a longer clean-up period; or periodic CSV exports |
| History as Parquet files for analytics or machine learning | The dataset kit, which collects through its own gateway; or your own Parquet export from the platform database |
