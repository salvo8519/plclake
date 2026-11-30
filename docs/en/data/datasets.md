# Datasets

Feature windows exported as files, for analytics and machine learning: a CSV or Parquet export
of the PostgreSQL table, or the Parquet partitions written by the optional dataset builder kit.
For data scientists and analysts who work in Python, DuckDB or similar tools.

## What a dataset row is

One row per machine and window, with the columns of `ml_machine_features` described in the
[dataset schema](../reference/dataset-schema.md): window statistics of the channels, fault and
state counts, `is_anomalous_window` (the window itself) and `will_fail_next_window` (the
anomaly flag of the same machine one to three windows later, set by **Anti-Leakage Lead
Horizon** in Job Configuration). The future window is found by time (the window that starts
that many window lengths later), not by row order: after a gap, such as a machine stopped or a
gateway offline, the label stays empty instead of pointing at a window hours later. The label is
also empty for the last windows, whose future is not known yet: drop those rows before training.

`dataset_version` is a label, not a schema version: the columns are the same for every value.
Change it (**Dataset Schema Version** in Job Configuration) whenever you change the window
length, the horizon or the thresholds, so that rows computed with different settings can be told
apart. These settings are read when the server starts the run that receives the plant data, so
they apply after the next restart of the server; rows already written keep their label.

## Export from PostgreSQL

The simplest dataset is a query on the feature table. With `psql` and the read-only role (see
[Grafana and Power BI](bi-grafana-power-bi.md#a-read-only-role-for-bi)):

```bash
psql "host=<db host> dbname=plclake_telemetry user=plclake_bi_ro" \
  -c "\copy (SELECT * FROM ml_machine_features WHERE dt >= '2026-11-01') TO 'features.csv' WITH (FORMAT csv, HEADER)"
```

To convert it to Parquet with DuckDB:

```sql
COPY (SELECT * FROM read_csv('features.csv')) TO 'features.parquet' (FORMAT parquet);
```

`custom_metrics_json` arrives as text; parse it in your tool if you need the extra channels.

## The dataset builder kit

`project_repo/machine-logs-ml-pipeline` contains an optional, separate kit for teams that want
Parquet files and the raw readings:

- its edge gateway writes every reading to local JSONL files (it does not push to the PLCLake
  server);
- the dataset builder reads them incrementally every 30 seconds, quarantines invalid lines with
  the same reasons as the server (plus `json_decode_error` for a line that is not JSON),
  computes the same windows (5 minutes, label horizon 1) and writes Parquet partitions. As on
  the server, only the primary channel of the machine type is required: temperature, the
  secondary channel, vibration and cycle time are aggregated over the readings that carry them
  (`temp_sample_count`, `secondary_sample_count`, `vibration_sample_count`,
  `cycle_sample_count`) and are empty when no reading of the window has them, never filled
  with a default. Readings without a machine state (no `state` tag binding on the connection)
  are kept with an empty state: they do not count as faults, degraded readings or state
  transitions, and `availability_pct` is computed over the readings with a known state only
  (empty when none has one);
- it uploads the partitions to an S3-compatible bucket (Garage, `machine-ml-cold`) and writes the
  rows to its own PostgreSQL database (`machine_logs`).

Install it with `deploy/on-premise/install-onprem.sh` from the kit folder: the script generates
the secrets into `deploy/on-premise/.env` and starts the stack. Configuring its gateway is
described in the [edge gateway guide](../guides/edge-gateway.md).

### Partition layouts

Set with `BUILDER_PARTITION_LAYOUT` in the `.env` of the kit:

| Layout | Path of a file | Notes |
| --- | --- | --- |
| `domain/dt` (default) | `domain=<domain>/dt=<YYYY-MM-DD>/part-compacted-00000.parquet` | The kit compacts the batches of a partition into one file per cycle |
| `dt/machine_id` | `dt=<YYYY-MM-DD>/machine_id=<id>/part-00000.parquet` | One file per machine and day, merged on each cycle |

In both layouts the partition values (`domain`, `dt`, `machine_id`) are only in the folder
names, not inside the files: readers rebuild them from the path.

Files are written with ZSTD compression (`BUILDER_PARQUET_COMPRESSION`: `zstd`, `snappy` or
`gzip`) under `/var/log/machines/ml_dataset` in the builder container, and uploaded under the
prefix `lakehouse/<dataset version>/` of the bucket (`v1` unless the builder is started with
`--dataset-version`). The Parquet columns are those of `ml_machine_features` without
`custom_metrics_json`, `site_id`, `is_simulated` and `updated_at`; a missing channel is a null
value, which pandas reads as `NaN` and DuckDB as `NULL`. In its PostgreSQL table the builder
writes `is_simulated = false` for plant data; the development kit, which feeds it with the
simulator, starts it with `--mark-simulated` so those rows stay out of the views. The server rule
applies: a simulated row never replaces a real one.

To copy the files from the container:

```bash
docker cp plant-dataset-builder:/var/log/machines/ml_dataset ./ml_dataset
```

!!! note "Status"
    The partition layout, Parquet compression and cold storage settings of **Job
    Configuration** in the console do not write files: they describe the paths shown in the
    live view. Parquet files are written only by the dataset builder kit.

## Load the data

DuckDB and pandas read both layouts and turn the partition folders back into columns. With
DuckDB:

```python
import duckdb

features = duckdb.sql("""
    SELECT *
    FROM read_parquet('ml_dataset/**/*.parquet', hive_partitioning = true)
    WHERE will_fail_next_window IS NOT NULL
""").df()
```

With pandas (pyarrow engine), the dataset folder or a CSV export:

```python
import pandas as pd

features = pd.read_parquet("ml_dataset")          # either layout
features = pd.read_csv("features.csv", parse_dates=["window_start"])
```

Partition columns come back as categories; convert them if you need plain text, for example
`features["dt"] = features["dt"].astype(str)`.

Compacted files written by earlier releases also contain the `domain` and `dt` columns, which
pandas refuses to merge with the folders of the same name. The builder rewrites such a file at
its next compaction cycle; until then read the folder with DuckDB.

Split training and test sets by time (for example by `dt`), not at random: consecutive windows
of the same machine are strongly correlated.
