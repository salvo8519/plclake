#!/usr/bin/env bash
# Starts the development stack of the ML kit (docker-compose.yml) with a working cold tier.
#
# - Creates .env from .env.example on the first run.
# - Fills the secrets left empty there with generated values: GARAGE_RPC_SECRET,
#   GARAGE_ACCESS_KEY / GARAGE_SECRET_KEY (in Garage key format) and GF_SECURITY_ADMIN_PASSWORD.
#   Values already set are kept.
# - Starts the stack (or only the services named as arguments) and prepares Garage with
#   scripts/garage-bootstrap.sh, so the dataset builder can upload to the cold tier.
#
# Usage: scripts/dev-up.sh [SERVICE...]     e.g. scripts/dev-up.sh garage-cold
set -euo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$KIT_DIR/.env"
COMPOSE=(docker compose --project-directory "$KIT_DIR" --env-file "$ENV_FILE" -f "$KIT_DIR/docker-compose.yml")

hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
# Sets KEY=VALUE in .env: replaces an empty KEY= line, or appends the line when KEY is missing.
fill_if_empty() {
  local key="$1" value="$2"
  if [ -n "$(env_value "$key")" ]; then return; fi
  if grep -q "^$key=" "$ENV_FILE"; then
    sed -i.bak "s|^$key=\$|$key=$value|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  else
    echo "$key=$value" >> "$ENV_FILE"
  fi
  echo "  $key generated"
}

if [ ! -f "$ENV_FILE" ]; then
  (umask 077 && cp "$KIT_DIR/.env.example" "$ENV_FILE")
  echo "Created $ENV_FILE from .env.example"
fi
fill_if_empty GARAGE_RPC_SECRET "$(hex 32)"
fill_if_empty GARAGE_ACCESS_KEY "GK$(hex 12)"
fill_if_empty GARAGE_SECRET_KEY "$(hex 32)"
fill_if_empty GF_SECURITY_ADMIN_PASSWORD "$(hex 16)"

"$KIT_DIR/scripts/garage-bootstrap.sh" --check "$ENV_FILE"
"${COMPOSE[@]}" up -d --build "$@"
"$KIT_DIR/scripts/garage-bootstrap.sh" "$ENV_FILE" "${COMPOSE[@]}"
