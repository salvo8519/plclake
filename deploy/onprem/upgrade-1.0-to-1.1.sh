#!/usr/bin/env bash
# Upgrade helper 1.0 -> 1.1 for an EXISTING installation (on-prem stack or root quick stack).
#
# 1.1 needs two values that 1.0 could leave implicit, and both are traps on an existing volume:
#   SECRETS_ENCRYPTION_KEY  A NEW random key makes every stored API key, SMTP password and webhook
#                           secret undecryptable. If 1.0 ran without it, the app generated
#                           /app/.state/.master.key: that value must become SECRETS_ENCRYPTION_KEY.
#   POSTGRES_PASSWORD       PostgreSQL applies it only when the volume is created. A new value in
#                           .env locks the app out (the root stack used to default to
#                           "mlops_local_dev"). This script sets the DB role password to the value
#                           in .env (over the local socket, no old password needed).
#
# Usage (with the 1.0 containers still present, before `docker compose up` with 1.1):
#   deploy/onprem/upgrade-1.0-to-1.1.sh [stack-dir] [--apply]
#     stack-dir  directory with docker-compose.yml and .env (default: this directory;
#                use the repository root for the quick stack)
#     --apply    write the recovered key into .env, align the DB password, start the stack.
#                Without it the script only checks and prints what it would do.
set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLY=false
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=true ;;
    -*) echo "Unknown option $arg" >&2; exit 2 ;;
    *) STACK_DIR="$(cd "$arg" && pwd)" ;;
  esac
done
cd "$STACK_DIR"
[ -f docker-compose.yml ] || { echo "ERROR: no docker-compose.yml in $STACK_DIR" >&2; exit 1; }
[ -f .env ] || { echo "ERROR: no .env in $STACK_DIR (copy the example and fill it first)" >&2; exit 1; }

HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-postgres:16-alpine}"
if grep -q 'container_name: telemetry-postgres' docker-compose.yml; then
  STACK=root; APP=plclake-platform; PG=telemetry-postgres; DB_USER=mlops; DB_NAME=machine_logs
else
  STACK=onprem; APP=plclake-app; PG=plclake-postgres; DB_USER=plclake; DB_NAME=plclake_telemetry
fi

env_value() { sed -n "s/^$1=//p" .env | tail -n 1 | sed -e "s/^'\(.*\)'$/\1/" -e 's/^"\(.*\)"$/\1/'; }
set_env_value() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp .env.XXXXXX)"
  grep -v "^$key=" .env > "$tmp" || true
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" .env
}
if [ "$STACK" = onprem ]; then
  DB_USER="$(env_value POSTGRES_USER)"; DB_USER="${DB_USER:-plclake}"
  DB_NAME="$(env_value POSTGRES_DB)"; DB_NAME="${DB_NAME:-plclake_telemetry}"
fi
echo "Stack: $STACK ($STACK_DIR), app container $APP, database $DB_NAME as $DB_USER"

# ---- 1. Encryption key ---------------------------------------------------------------------
ENV_KEY="$(env_value SECRETS_ENCRYPTION_KEY)"
FILE_KEY=""
if docker inspect "$APP" > /dev/null 2>&1; then
  FILE_KEY="$(docker run --rm --volumes-from "$APP:ro" --entrypoint sh "$HELPER_IMAGE" \
    -c 'cat /app/.state/.master.key 2>/dev/null || true' | tr -d '[:space:]')"
else
  echo "NOTE: container $APP not found; cannot look for a 1.0 auto-generated .master.key."
fi
if [ -n "$FILE_KEY" ]; then
  if [ -z "$ENV_KEY" ]; then
    echo "Key: 1.0 used the auto-generated .master.key; it becomes SECRETS_ENCRYPTION_KEY."
    if $APPLY; then set_env_value SECRETS_ENCRYPTION_KEY "$FILE_KEY"; ENV_KEY="$FILE_KEY"; fi
  elif [ "$ENV_KEY" != "$FILE_KEY" ]; then
    echo "ERROR: SECRETS_ENCRYPTION_KEY in .env differs from the .master.key the data was encrypted with." >&2
    echo "       Unless 1.0 already ran with this exact SECRETS_ENCRYPTION_KEY, remove the line from .env" >&2
    echo "       and re-run: the script then adopts the existing key." >&2
    exit 1
  else
    echo "Key: .env already matches .master.key."
  fi
elif [ -z "$ENV_KEY" ]; then
  echo "Key: no .master.key found. Set SECRETS_ENCRYPTION_KEY in .env (openssl rand -hex 32) ONLY if"
  echo "     1.0 never stored integrations secrets; otherwise use the key 1.0 ran with."
  if $APPLY; then echo "ERROR: SECRETS_ENCRYPTION_KEY is empty" >&2; exit 1; fi
else
  echo "Key: SECRETS_ENCRYPTION_KEY set in .env, no .master.key to reconcile."
fi

# ---- 2. Database password ------------------------------------------------------------------
DB_PASSWORD="$(env_value POSTGRES_PASSWORD)"
[ -n "$DB_PASSWORD" ] || { echo "ERROR: set POSTGRES_PASSWORD in .env" >&2; exit 1; }
docker inspect "$PG" > /dev/null 2>&1 || { echo "ERROR: container $PG not found (is this an existing 1.0 install?)" >&2; exit 1; }

if ! $APPLY; then
  echo "Dry run: re-run with --apply to back up the database, set the role password of $DB_USER"
  echo "to POSTGRES_PASSWORD from .env, and start the 1.1 stack."
  exit 0
fi

[ "$(docker inspect -f '{{.State.Running}}' "$PG")" = "true" ] || docker start "$PG" > /dev/null
for _ in $(seq 1 30); do
  docker exec "$PG" pg_isready -U "$DB_USER" -d "$DB_NAME" > /dev/null 2>&1 && break
  sleep 2
done

BACKUP_FILE="$STACK_DIR/pre-1.1-$(date -u +%Y%m%dT%H%M%SZ).dump"
echo "Pre-upgrade backup: $BACKUP_FILE"
(umask 077; docker exec "$PG" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom > "$BACKUP_FILE")
[ -s "$BACKUP_FILE" ] || { echo "ERROR: pre-upgrade dump is empty" >&2; exit 1; }

echo "Setting the password of role $DB_USER to POSTGRES_PASSWORD from .env"
printf '%s\n' 'ALTER ROLE :"db_user" WITH PASSWORD :'"'"'db_password'"'"';' |
  docker exec -i "$PG" psql -X -q -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" \
    -v db_user="$DB_USER" -v db_password="$DB_PASSWORD"

echo "Starting the 1.1 stack"
if [ "$STACK" = root ]; then docker compose up -d --build; else docker compose up -d; fi
for _ in $(seq 1 40); do
  status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$APP" 2>/dev/null || true)"
  [ "$status" = healthy ] && { echo "Upgrade complete: $APP is healthy."; exit 0; }
  sleep 3
done
echo "WARNING: $APP not healthy yet; check: docker logs $APP" >&2
exit 1
