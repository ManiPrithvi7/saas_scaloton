#!/usr/bin/env bash
# Bootstrap the CANDIDATE (v16.62.0) stack. Mirrors bootstrap-site.sh but uses
# the candidate compose file. Kept separate so the pinned stack's bootstrap
# stays exactly as committed.
set -euo pipefail

SITE_NAME="${1:-frontend}"
ADMIN_PASSWORD="${2:-admin}"
DB_PASSWORD="${DB_PASSWORD:-admin}"
SITE_DB_PASSWORD="${SITE_DB_PASSWORD:-admin}"
GST_SANDBOX="${GST_SANDBOX:-1}"
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
COMPOSE=(docker compose -f "${ROOT_DIR}/docker-compose.candidate.yml")

cd "$ROOT_DIR"

echo "==> Waiting for PostgreSQL..."
# `pg_isready --silent` is not supported by the postgres:16 image's pg_isready
# (the flag was removed), and the loop would spin forever. Use the exit code.
until "${COMPOSE[@]}" exec -T db pg_isready -U postgres >/dev/null 2>&1; do
  sleep 2
done

echo "==> Waiting for Redis..."
until "${COMPOSE[@]}" exec -T redis redis-cli ping >/dev/null 2>&1; do
  sleep 1
done

echo "==> Creating site '${SITE_NAME}' on PostgreSQL (installs ERPNext + india_compliance)..."
if "${COMPOSE[@]}" exec -T backend test -d "/home/frappe/frappe-bench/sites/${SITE_NAME}"; then
  echo "Site ${SITE_NAME} already exists - skipping new-site."
else
  "${COMPOSE[@]}" exec -T backend bench new-site "${SITE_NAME}" \
    --db-type postgres \
    --db-host db \
    --db-port 5432 \
    --db-root-username postgres \
    --db-root-password "${DB_PASSWORD}" \
    --db-password "${SITE_DB_PASSWORD}" \
    --admin-password "${ADMIN_PASSWORD}" \
    --install-app erpnext \
    --install-app india_compliance \
    --set-default
fi

echo "==> Ensuring india_compliance is installed (idempotent)..."
if ! "${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" list-apps | grep -qx "india_compliance"; then
  "${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" install-app india_compliance
fi

echo "==> Running migrations..."
"${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" migrate

echo "==> Configuring host_name..."
"${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" set-config host_name "http://127.0.0.1:8000"

if [[ "${GST_SANDBOX}" != "0" ]]; then
  echo "==> Enabling India Compliance Sandbox Mode..."
  "${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" execute frappe.client.set_value \
    --args '["GST Settings", "GST Settings", {"sandbox_mode": 1}]' \
    || echo "WARN: could not set GST Settings.sandbox_mode; set it manually before GST probes."
fi

# Client-owned compliance: the NIC GSP / India Compliance API secret belongs to
# the client's GST Settings, never to site_config.json.
# `bench get-config` does not exist in this Frappe build, so read the file.
if "${COMPOSE[@]}" exec -T backend python3 -c "
import json, sys
with open('/home/frappe/frappe-bench/sites/${SITE_NAME}/site_config.json') as f:
    cfg = json.load(f)
sys.exit(0 if cfg.get('ic_api_secret') else 1)
" 2>/dev/null; then
  echo "WARNING: ic_api_secret is present in site_config.json. Remove it; credentials belong to GST Settings."
fi

echo "==> Versions:"
"${COMPOSE[@]}" exec -T backend bench --site "${SITE_NAME}" list-apps

echo "==> Candidate site ready: ${SITE_NAME} (PostgreSQL 16)"
