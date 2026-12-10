#!/usr/bin/env bash
# Install the throwaway phase0_probe app into the running staging stack.
#
# Harness-only: it copies the app into each Frappe container's filesystem and
# installs it on the probe site. It is deliberately NOT part of the release
# image. Recreating a container from the image removes it; re-run this script.
#
# Usage: ./install.sh [site]
set -euo pipefail

SITE="${1:-frontend}"
HERE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_DIR="$(cd "$HERE/../../infra/headless-erpnext" && pwd)"
COMPOSE=(docker compose -f "$COMPOSE_DIR/docker-compose.yml")
APP_PATH="/home/frappe/frappe-bench/apps/phase0_probe"
SERVICES=(backend scheduler worker-default worker-short)

cd "$COMPOSE_DIR"

echo "==> Copying probe app into Frappe containers"
for service in "${SERVICES[@]}"; do
  cid="$("${COMPOSE[@]}" ps -q "$service")"
  if [[ -z "$cid" ]]; then
    echo "Service $service is not running" >&2
    exit 1
  fi
  docker exec "$cid" mkdir -p "$APP_PATH"
  docker cp "$HERE/phase0_probe/." "$cid:$APP_PATH/"
  docker exec "$cid" bash -lc "
    set -e
    cd /home/frappe/frappe-bench
    grep -qx phase0_probe sites/apps.txt || echo phase0_probe >> sites/apps.txt
    env/bin/pip install --no-deps --quiet -e apps/phase0_probe
  "
done

echo "==> Installing on site ${SITE}"
"${COMPOSE[@]}" exec -T backend bench --site "$SITE" install-app phase0_probe

echo "==> Restarting services so gunicorn/workers import the new app"
"${COMPOSE[@]}" restart backend scheduler worker-default worker-short >/dev/null

echo "==> Waiting for backend"
until curl -fsS -H "X-Frappe-Site-Name: ${SITE}" "http://localhost:${ERP_HTTP_PORT:-8081}/api/method/ping" >/dev/null 2>&1; do
  sleep 2
done

echo "==> Issuing an Administrator API token for the probe"
"${COMPOSE[@]}" exec -T backend bash -lc "
  cd /home/frappe/frappe-bench/sites
  /home/frappe/frappe-bench/env/bin/python - <<'PY'
import json
import frappe
frappe.init(site='${SITE}')
frappe.connect()
from frappe.core.doctype.user.user import generate_keys
print(json.dumps(generate_keys('Administrator')))
PY
" > /tmp/opencode/phase0-probe-keys.json

echo "Credentials written to /tmp/opencode/phase0-probe-keys.json"
echo "Probe app installed on ${SITE}"
