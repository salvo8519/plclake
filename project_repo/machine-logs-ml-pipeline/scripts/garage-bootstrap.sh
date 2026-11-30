#!/usr/bin/env bash
# Prepares the Garage cold tier (garage-cold service) for the dataset builder, idempotently:
# single-node layout, the builder's access key, the dataset and quarantine buckets, and the key's
# rights on both. Safe to run on every start: what already exists is left as it is.
#
# Usage: garage-bootstrap.sh ENV_FILE COMPOSE_COMMAND...
#        garage-bootstrap.sh --check ENV_FILE   (only validates the keys, before building)
#   ENV_FILE          .env with GARAGE_ACCESS_KEY, GARAGE_SECRET_KEY and, optionally,
#                     S3_COLD_BUCKET, S3_QUARANTINE_BUCKET, GARAGE_CAPACITY
#   COMPOSE_COMMAND   the docker compose invocation of the stack, e.g.
#                     docker compose -f docker-compose.yml
# Used by deploy/on-premise/install-onprem.sh and scripts/dev-up.sh.
set -euo pipefail

CHECK_ONLY=0
if [ "${1:-}" = "--check" ]; then
  CHECK_ONLY=1
  shift
fi
if [ "$#" -lt 1 ] || { [ "$CHECK_ONLY" -eq 0 ] && [ "$#" -lt 2 ]; }; then
  sed -n '2,13p' "$0" >&2
  exit 2
fi
ENV_FILE="$1"
shift
COMPOSE=("$@")

env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
ACCESS_KEY="$(env_value GARAGE_ACCESS_KEY)"
SECRET_KEY="$(env_value GARAGE_SECRET_KEY)"
if ! [[ "$ACCESS_KEY" =~ ^GK[0-9a-f]{24}$ ]] || ! [[ "$SECRET_KEY" =~ ^[0-9a-f]{64}$ ]]; then
  echo "ERROR: in $ENV_FILE GARAGE_ACCESS_KEY must be GK + 24 hex characters and GARAGE_SECRET_KEY 64 hex characters (Garage key format)." >&2
  exit 1
fi
[ "$CHECK_ONLY" -eq 1 ] && exit 0
COLD_BUCKET="$(env_value S3_COLD_BUCKET)"
QUARANTINE_BUCKET="$(env_value S3_QUARANTINE_BUCKET)"
CAPACITY="$(env_value GARAGE_CAPACITY)"
COLD_BUCKET="${COLD_BUCKET:-machine-ml-cold}"
QUARANTINE_BUCKET="${QUARANTINE_BUCKET:-machine-quarantine}"
CAPACITY="${GARAGE_CAPACITY:-${CAPACITY:-100G}}"
KEY_NAME=plclake-dataset-builder

garage() { "${COMPOSE[@]}" exec -T garage-cold /garage "$@"; }

echo "Waiting for Garage..."
ready=0
for _ in $(seq 1 30); do
  if garage status > /dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  echo "ERROR: Garage (garage-cold) did not answer within 60 seconds." >&2
  exit 1
fi

# Single-node layout, only once: layout version 0 means it was never applied.
if garage layout show | grep -q "Current cluster layout version: 0"; then
  NODE_ID="$(garage node id -q | cut -d@ -f1)"
  garage layout assign -z dc1 -c "$CAPACITY" "$NODE_ID"
  garage layout apply --version 1
fi

if ! garage key info "$KEY_NAME" > /dev/null 2>&1; then
  garage key import --yes -n "$KEY_NAME" "$ACCESS_KEY" "$SECRET_KEY"
fi
# The builder uploads the Parquet files to the dataset bucket and the quarantine file to the
# quarantine bucket. Its key cannot create buckets, so both are created here.
for bucket in "$COLD_BUCKET" "$QUARANTINE_BUCKET"; do
  if ! garage bucket info "$bucket" > /dev/null 2>&1; then
    garage bucket create "$bucket"
  fi
  garage bucket allow --read --write --owner "$bucket" --key "$KEY_NAME"
done
echo "Garage ready: buckets $COLD_BUCKET and $QUARANTINE_BUCKET, key $KEY_NAME."
