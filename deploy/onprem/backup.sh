#!/usr/bin/env bash
# Full backup of the PLCLake on-prem stack into ONE timestamped directory:
#   plclake.dump   PostgreSQL dump (custom format, verified with pg_restore --list)
#   state.tgz      app state volume (/app/.state)
#   caddy-data.tgz Caddy data volume (TLS certificates, ACME account, internal CA)
#   env            copy of .env (holds SECRETS_ENCRYPTION_KEY and every password)
#   secrets/       copy of ./secrets (metrics_token for the observability profile), if present
#   SHA256SUMS
#
# Usage: ./backup.sh [destination-dir]      (default: ./backups, created with mode 0700)
#
# Copy the result OFF this host. Without SECRETS_ENCRYPTION_KEY the stored API keys, SMTP and
# webhook secrets in the dump cannot be decrypted: keep a copy of the key offline, separately
# from the dumps.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

APP=plclake-app
PROXY=plclake-proxy
PGBACKUP=plclake-pg-backup
HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-postgres:16-alpine}"

DEST_ROOT="${1:-./backups}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
umask 077
mkdir -p "$DEST_ROOT"
DEST="$(cd "$DEST_ROOT" && pwd)/plclake-$TS"
mkdir "$DEST"

fail() {
  echo "ERROR: $*" >&2
  echo "Incomplete backup left in $DEST" >&2
  exit 1
}

for c in "$APP" "$PGBACKUP"; do
  [ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null)" = "true" ] || fail "container $c is not running (docker compose up -d first)"
done

echo "[1/4] PostgreSQL dump"
REMOTE="/backups/manual_${TS}.dump"
docker exec "$PGBACKUP" sh -c "pg_dump --format=custom --compress=9 --file='${REMOTE}.partial' && pg_restore --list '${REMOTE}.partial' > /dev/null && mv '${REMOTE}.partial' '${REMOTE}'" \
  || { docker exec "$PGBACKUP" rm -f "${REMOTE}.partial" || true; fail "pg_dump failed"; }
docker cp "$PGBACKUP:$REMOTE" "$DEST/plclake.dump" || fail "could not copy the dump out of $PGBACKUP"
docker exec "$PGBACKUP" rm -f "$REMOTE"
[ -s "$DEST/plclake.dump" ] || fail "empty dump"

echo "[2/4] App state volume"
docker run --rm --volumes-from "$APP:ro" -v "$DEST:/out" --entrypoint tar "$HELPER_IMAGE" \
  czf /out/state.tgz -C /app/.state . || fail "state volume archive failed"

echo "[3/4] Caddy data volume"
if docker inspect "$PROXY" > /dev/null 2>&1; then
  docker run --rm --volumes-from "$PROXY:ro" -v "$DEST:/out" --entrypoint tar "$HELPER_IMAGE" \
    czf /out/caddy-data.tgz -C /data . || fail "Caddy data archive failed"
else
  echo "  container $PROXY not found, skipped"
fi

echo "[4/4] .env and secrets"
if [ -f .env ]; then cp .env "$DEST/env"; else echo "  WARNING: no .env next to the compose file" >&2; fi
# The token Prometheus sends to /metrics (observability profile): without it a restored host
# scrapes nothing until a new token is created.
if find secrets -maxdepth 1 -type f ! -name '.gitignore' 2>/dev/null | grep -q .; then
  mkdir "$DEST/secrets"
  find secrets -maxdepth 1 -type f ! -name '.gitignore' -exec cp {} "$DEST/secrets/" \;
fi

(cd "$DEST" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
echo "Backup complete: $DEST"
echo "Copy it off this host; store SECRETS_ENCRYPTION_KEY offline, separately from the dumps."
