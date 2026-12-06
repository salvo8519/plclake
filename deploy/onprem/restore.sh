#!/usr/bin/env bash
# Restores a backup made by backup.sh (or a single pg-backup dump) into the running stack.
#
# Usage:
#   ./restore.sh <backup-dir> [--with-state] [--with-caddy] [--yes]
#   ./restore.sh <file.dump> [--yes]
#
# The stack must be up (docker compose up -d) with the .env matching the backup: when restoring
# onto a new host, first copy <backup-dir>/env to .env (and <backup-dir>/secrets/* to ./secrets),
# then `docker compose up -d`, then run this.
# The database is restored in one transaction (all or nothing); the app is stopped meanwhile.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

APP=plclake-app
PROXY=plclake-proxy
PGBACKUP=plclake-pg-backup
HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-postgres:16-alpine}"

SRC="${1:-}"
[ -n "$SRC" ] || { sed -n '2,11p' "$0"; exit 2; }
shift
WITH_STATE=false; WITH_CADDY=false; YES=false
for arg in "$@"; do
  case "$arg" in
    --with-state) WITH_STATE=true ;;
    --with-caddy) WITH_CADDY=true ;;
    --yes) YES=true ;;
    *) echo "Unknown option $arg" >&2; exit 2 ;;
  esac
done

if [ -d "$SRC" ]; then
  DIR="$(cd "$SRC" && pwd)"
  DUMP="$DIR/plclake.dump"
  if [ -f "$DIR/SHA256SUMS" ]; then (cd "$DIR" && sha256sum --quiet -c SHA256SUMS) || { echo "ERROR: checksum mismatch in $DIR" >&2; exit 1; }; fi
else
  DIR=""
  DUMP="$SRC"
  if $WITH_STATE || $WITH_CADDY; then echo "ERROR: --with-state/--with-caddy need a backup directory" >&2; exit 2; fi
fi
[ -s "$DUMP" ] || { echo "ERROR: dump $DUMP not found or empty" >&2; exit 1; }
[ "$(docker inspect -f '{{.State.Running}}' "$PGBACKUP" 2>/dev/null)" = "true" ] || { echo "ERROR: $PGBACKUP is not running (docker compose up -d first)" >&2; exit 1; }

if ! $YES; then
  read -r -p "This REPLACES the PLCLake database (also state: $WITH_STATE, caddy: $WITH_CADDY). Type 'restore' to continue: " answer
  [ "$answer" = "restore" ] || { echo "Aborted."; exit 1; }
fi

docker cp "$DUMP" "$PGBACKUP:/backups/restore.dump"
docker exec "$PGBACKUP" pg_restore --list /backups/restore.dump > /dev/null || { echo "ERROR: not a valid pg_dump custom-format file" >&2; exit 1; }

restart_app() { docker start "$APP" > /dev/null || true; }
trap restart_app EXIT
echo "Stopping $APP"
docker stop "$APP" > /dev/null

echo "Restoring database"
# --no-privileges: the dump holds the GRANTs to the Grafana read-only role, which does not exist
# on a new host (or without the observability profile) and would abort the whole transaction.
# The grafana-db-role job grants them again at the next `docker compose up -d`.
docker exec "$PGBACKUP" sh -c 'pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error -d "$PGDATABASE" /backups/restore.dump'
docker exec "$PGBACKUP" rm -f /backups/restore.dump

if $WITH_STATE; then
  echo "Restoring app state volume"
  docker run --rm --volumes-from "$APP" -v "$DIR:/in:ro" --entrypoint sh "$HELPER_IMAGE" \
    -c 'find /app/.state -mindepth 1 -delete && tar xzf /in/state.tgz -C /app/.state'
fi
if $WITH_CADDY && [ -f "$DIR/caddy-data.tgz" ]; then
  echo "Restoring Caddy data volume"
  docker stop "$PROXY" > /dev/null
  docker run --rm --volumes-from "$PROXY" -v "$DIR:/in:ro" --entrypoint sh "$HELPER_IMAGE" \
    -c 'find /data -mindepth 1 -delete && tar xzf /in/caddy-data.tgz -C /data'
  docker start "$PROXY" > /dev/null
fi

echo "Starting $APP"
trap - EXIT
docker start "$APP" > /dev/null
echo "Restore complete. Check: curl -fsS http://localhost/readyz"
