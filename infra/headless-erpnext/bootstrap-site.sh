#!/usr/bin/env bash
# One-time ERPNext site bootstrap for the single-org PostgreSQL stack.
#
# Usage:
#   DB_PASSWORD=admin ./bootstrap-site.sh [site-name] [admin-password]
#
# The site database is PostgreSQL 16 (service `db`). The FlowOS application
# database is separate and is NOT touched here.
set -euo pipefail

SITE_NAME="${1:-frontend}"
ADMIN_PASSWORD="${2:-admin}"
DB_PASSWORD="${DB_PASSWORD:-admin}"
SITE_DB_PASSWORD="${SITE_DB_PASSWORD:-admin}"
GST_SANDBOX="${GST_SANDBOX:-1}"
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

cd "$ROOT_DIR"

echo "==> Waiting for PostgreSQL..."
until docker compose exec -T db pg_isready -U postgres -q >/dev/null 2>&1; do
  sleep 2
done

echo "==> Waiting for Redis..."
until docker compose exec -T redis redis-cli ping >/dev/null 2>&1; do
  sleep 1
done

echo "==> Creating site '${SITE_NAME}' on PostgreSQL (installs ERPNext, then india_compliance; may take ~10 min)..."
if docker compose exec -T backend test -d "/home/frappe/frappe-bench/sites/${SITE_NAME}"; then
  echo "Site ${SITE_NAME} already exists — skipping new-site."
else
  docker compose exec -T backend bench new-site "${SITE_NAME}" \
    --db-type postgres \
    --db-host db \
    --db-port 5432 \
    --db-root-username postgres \
    --db-root-password "${DB_PASSWORD}" \
    --db-password "${SITE_DB_PASSWORD}" \
    --admin-password "${ADMIN_PASSWORD}" \
    --install-app erpnext \
    --set-default
fi

echo "==> Ensuring india_compliance is installed (idempotent)..."
if ! docker compose exec -T backend bench --site "${SITE_NAME}" list-apps | grep -qx "india_compliance"; then
  docker compose exec -T backend bench --site "${SITE_NAME}" install-app india_compliance
fi

echo "==> Running migrations..."
docker compose exec -T backend bench --site "${SITE_NAME}" migrate

echo "==> Configuring host_name for in-container PDF (wkhtmltopdf)..."
docker compose exec -T backend bench --site "${SITE_NAME}" set-config host_name "http://127.0.0.1:8000"

if [[ "${GST_SANDBOX}" != "0" ]]; then
  echo "==> Enabling India Compliance Sandbox Mode (GST_SANDBOX=0 to skip)..."
  docker compose exec -T backend bench --site "${SITE_NAME}" execute frappe.db.set_single_value \
    --args '["GST Settings", "sandbox_mode", 1]' \
    || echo "WARN: could not set GST Settings.sandbox_mode; set it manually before GST probes."
fi

# The scheduler process is inert unless System Settings.enable_scheduler is
# set. A freshly created site has it UNSET (the DocType field default is '0'),
# so `bench schedule` starts, takes its lock, ticks every scheduler_tick_interval
# seconds — and enqueues nothing, ever. Measured on v16.21.1: 0 of 86
# Scheduled Job Types had a last_execution after 40 minutes of runtime.
# See phase0/results/e-07-workers.md.
echo "==> Enabling the site scheduler (System Settings.enable_scheduler)..."
docker compose exec -T backend bench --site "${SITE_NAME}" execute frappe.db.set_single_value \
  --args '["System Settings", "enable_scheduler", 1]' \
  || echo "WARN: could not enable System Settings.enable_scheduler; scheduled jobs will NOT run."

# Verify the scheduler is actually live rather than trusting the write.
SCHED_STATE="$(docker compose exec -T backend bench --site "${SITE_NAME}" execute \
  frappe.utils.scheduler.is_scheduler_disabled 2>/dev/null || echo "unknown")"
if [[ "${SCHED_STATE}" == "True" ]]; then
  echo "WARN: the scheduler is still reported as DISABLED for site ${SITE_NAME}."
fi

# Client-owned compliance: the NIC GSP / India Compliance API secret belongs to
# the client's GST Settings, never to site_config.json.
#
# NOTE: `bench get-config` does not exist in this Frappe build (only
# `set-config` and `show-config`), so the check reads site_config.json
# directly. `show-config` is unsuitable because it renders a table and would
# also match unrelated values.
if docker compose exec -T backend python3 -c "
import json, sys
with open('/home/frappe/frappe-bench/sites/${SITE_NAME}/site_config.json') as f:
    cfg = json.load(f)
sys.exit(0 if cfg.get('ic_api_secret') else 1)
" 2>/dev/null; then
  echo "WARNING: ic_api_secret is present in site_config.json. Remove it; credentials belong to GST Settings."
fi

echo "==> Generating Administrator API keys..."
KEYS_JSON="$(docker compose exec -T backend bench --site "${SITE_NAME}" execute \
  "frappe.core.doctype.user.user.generate_keys" --args "['Administrator']")"

API_KEY="$(echo "$KEYS_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['api_key'])")"
API_SECRET="$(echo "$KEYS_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['api_secret'])")"

echo ""
echo "Site ready: ${SITE_NAME} (PostgreSQL 16)"
echo "ERPNext URL: http://localhost:${ERP_HTTP_PORT:-8081}"
echo "Admin login: Administrator / ${ADMIN_PASSWORD}"
echo ""
echo "Add to saas/.env:"
echo "ERNEXT_URL=http://localhost:${ERP_HTTP_PORT:-8081}"
echo "ERNEXT_API_KEY=${API_KEY}"
echo "ERNEXT_API_SECRET=${API_SECRET}"
echo "ERNEXT_SITE_NAME=${SITE_NAME}"
echo ""
echo "Verify: curl -H 'X-Frappe-Site-Name: ${SITE_NAME}' http://localhost:${ERP_HTTP_PORT:-8081}/api/method/ping"
