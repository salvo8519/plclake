# machine-logs-ml-pipeline

Production-ready, Docker-reproducible industrial telemetry & ML feature store pipeline:

- **High-Throughput Simulator (`src/simulator/main.py`)**: emits structured JSON logs (`IDLE`, `RUNNING`, `DEGRADED`, `FAULT`, `MAINTENANCE`) with thermal/vibration drift, spikes, out-of-order timestamps, malformed records, log segment rotation (`segments/telemetry.*.jsonl`), and `telemetry_contract.json`.
- **Observability (`Alloy -> Loki -> Grafana`)**: watches active + rotated segments with strict low-cardinality stream labels (`env`, `service`, `line_id`, `machine_type`, `level`) and zero-click Grafana provisioning.
- **Incremental Dataset Builder (`src/dataset_builder/build_dataset.py`)**: tracks byte offsets and rotated segments via `builder_checkpoint.json`, uses DuckDB staging + event-time watermark lookback for late arrivals, writes idempotent Parquet partitions on **RustFS**, and upserts **PostgreSQL** with both `is_anomalous_window` and anti-leakage `will_fail_next_window` lead labels.

## Quickstart

```bash
# 1. Run automated unit & integration tests inside Docker
make test

# 2. Start the stack (scripts/dev-up.sh): creates .env from .env.example on the first run,
#    generates the secrets left empty, starts the services and prepares the Garage cold tier
#    (layout, access key, dataset and quarantine buckets)
make up

# 3. Trigger an immediate one-shot incremental dataset build
make build-dataset

# 4. Optional: check that uploads reach the cold tier
PYTHONPATH=src python scripts/check_cold_tier.py
```

## Endpoints

- **Grafana**: `http://localhost:3000` (user and password: `GF_SECURITY_ADMIN_USER` and `GF_SECURITY_ADMIN_PASSWORD` in `.env`)
- **Garage S3 (cold tier)**: `http://localhost:3900` (keys: `GARAGE_ACCESS_KEY` and `GARAGE_SECRET_KEY` in `.env`)
- **RustFS Console**: `http://localhost:9001` (`rustfsadmin` / `rustfsadmin`)
- **Loki API**: `http://localhost:3100/ready`
- **Alloy UI**: `http://localhost:12345`
- **PostgreSQL**: `postgresql://mlops:mlops@localhost:5432/machine_logs`
