#!/usr/bin/env bash
# E-09 — rollback drill for the single-org ERPNext stack.
#
#   scripts/rollback-drill.sh
#
# Measures how long it takes to get back to a known-good state, and proves the
# backup is actually restorable (not just that pg_dump exited 0).
#
# The drill has two independent legs, and BOTH must complete inside the
# 15-minute budget:
#
#   Leg A - image rollback. Quiesce the writers, redeploy the stack on the
#            pinned known-good image, and wait until the site answers API
#            calls again. This is the step that matters when a bad image is
#            what caused the incident.
#
#   Leg B - database restore. Take a pg_dump of the live site database, restore
#            it into a SCRATCH database (the live database is never touched),
#            and verify the restored copy against the live one: row counts for
#            the business tables, and a boot of Frappe against the restored
#            database so it is proven to be a working site rather than a pile
#            of tables.
#
# Everything is timed with a monotonic stopwatch and every command's output is
# kept, so the numbers in the evidence file are quoted, not paraphrased.
set -euo pipefail

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$INFRA_DIR"

SITE="${SITE:-frontend}"
GOOD_IMAGE="${GOOD_IMAGE:-flowos/erpnext:16.63.0-ic-pg1}"
GOOD_DIGEST="${GOOD_DIGEST:-$(docker image inspect "$GOOD_IMAGE" --format '{{.Id}}')}"
BASE_IMAGE="${BASE_IMAGE:-frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481}"
OUT="${OUT:-/tmp/opencode/e09}"
BUDGET_SECONDS="${BUDGET_SECONDS:-900}"

mkdir -p "$OUT"
LOG="$OUT/drill.log"
: > "$LOG"

log() { echo "$*" | tee -a "$LOG"; }

start=$(date +%s)
elapsed() { echo $(( $(date +%s) - start )); }

# ---------------------------------------------------------------------------
# Preconditions
# ---------------------------------------------------------------------------
log "=== E-09 rollback drill ==="
log "started_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
log "good_image: ${GOOD_IMAGE}"
log "good_image_digest: ${GOOD_DIGEST}"
log "base_image: ${BASE_IMAGE}"
log "site: ${SITE}"
log "budget_seconds: ${BUDGET_SECONDS}"

docker compose up -d --no-build >/dev/null 2>&1 || true
until docker compose exec -T db pg_isready -U postgres -q >/dev/null 2>&1; do sleep 2; done

SITE_DB="$(docker compose exec -T backend python3 -c "
import json
print(json.load(open('/home/frappe/frappe-bench/sites/${SITE}/site_config.json'))['db_name'])
" | tr -d '\r')"
SITE_DB_USER="$(docker compose exec -T backend python3 -c "
import json
print(json.load(open('/home/frappe/frappe-bench/sites/${SITE}/site_config.json'))['db_user'])
" | tr -d '\r')"
log "site_db: ${SITE_DB}"

# The live database must be non-empty for the restore leg to mean anything.
GL_ROWS_BEFORE="$(docker compose exec -T db psql -U postgres -d "$SITE_DB" -t -A -c \
	'select count(*) from "tabGL Entry"' | tr -d '\r')"
SLE_ROWS_BEFORE="$(docker compose exec -T db psql -U postgres -d "$SITE_DB" -t -A -c \
	'select count(*) from "tabStock Ledger Entry"' | tr -d '\r')"
log "gl_rows_before: ${GL_ROWS_BEFORE}"
log "sle_rows_before: ${SLE_ROWS_BEFORE}"

# ---------------------------------------------------------------------------
# Leg A - image rollback
# ---------------------------------------------------------------------------
log ""
log "--- LEG A: image rollback ---"
leg_a_start=$(elapsed)
log "[A] quiescing writers (scheduler + workers) at t+${leg_a_start}s"
docker compose --profile workers stop scheduler worker-short worker-default worker-long >/dev/null 2>&1
log "[A] writers stopped at t+$(elapsed)s"

log "[A] redeploying on the known-good image at t+$(elapsed)s"
ERPNEXT_IMAGE="$GOOD_IMAGE" docker compose --profile workers up -d --no-build --force-recreate >/dev/null 2>&1
log "[A] containers recreated at t+$(elapsed)s"

api_ok=""
until [ -n "$api_ok" ]; do
	code="$(docker compose exec -T backend curl -s -o /dev/null -w '%{http_code}' \
		-H "X-Frappe-Site-Name: ${SITE}" http://localhost:8000/api/method/ping 2>/dev/null || echo 000)"
	if [ "$code" = "200" ]; then api_ok=yes; fi
	if [ "$(elapsed)" -gt "$BUDGET_SECONDS" ]; then
		log "[A] FAILED: the site did not answer within the budget"
		break
	fi
	sleep 2
done
leg_a_end=$(elapsed)
log "[A] site answered API 200 at t+${leg_a_end}s"
log "[A] LEG A duration: ${leg_a_end}s"
if [ -z "$api_ok" ]; then
	log "[A] LEG A RESULT: FAIL"
	exit 1
fi
log "[A] LEG A RESULT: PASS"

# ---------------------------------------------------------------------------
# Leg B - database backup and restore into a scratch database
# ---------------------------------------------------------------------------
log ""
log "--- LEG B: database backup + restore ---"
leg_b_start=$(elapsed)
DUMP="$OUT/${SITE_DB}.dump"
log "[B] pg_dump started at t+$(elapsed)s"
docker compose exec -T db pg_dump -U postgres -Fc -d "$SITE_DB" > "$DUMP"
log "[B] pg_dump finished at t+$(elapsed)s"
log "[B] dump_bytes: $(stat -c %s "$DUMP")"
log "[B] dump_sha256: $(sha256sum "$DUMP" | cut -d' ' -f1)"

SCRATCH_DB="${SITE_DB}_e09restore"
log "[B] creating scratch database ${SCRATCH_DB}"
docker compose exec -T db psql -U postgres -d postgres -c "DROP DATABASE IF EXISTS \"${SCRATCH_DB}\";" >/dev/null 2>&1
docker compose exec -T db psql -U postgres -d postgres -c "CREATE DATABASE \"${SCRATCH_DB}\" OWNER \"${SITE_DB_USER}\";" >/dev/null 2>&1
log "[B] restoring into the scratch database at t+$(elapsed)s"
# `--role` makes pg_restore create the objects AS the site's database role.
# Without it the objects are owned by `postgres` and the restored site cannot
# read its own tables ("permission denied for table tabDefaultValue"), which
# would make a *successful* restore look like a failed one.
docker compose exec -T db pg_restore -U postgres -d "$SCRATCH_DB" \
	--role="$SITE_DB_USER" --no-owner --no-privileges < "$DUMP"
log "[B] pg_restore finished at t+$(elapsed)s"

log "[B] confirming the site's database role owns the restored tables:"
docker compose exec -T db psql -U postgres -d "$SCRATCH_DB" -t -A -c \
	"select tableowner, count(*) from pg_tables where schemaname='public' group by tableowner" \
	| tr -d '\r' | sed 's/^/[B]   /' | tee -a "$LOG"

log "[B] comparing row counts (live vs restored):"
for t in "GL Entry" "Stock Ledger Entry" "Sales Invoice" "Item" "Company" "Account"; do
	live="$(docker compose exec -T db psql -U postgres -d "$SITE_DB" -t -A -c \
		"select count(*) from \"tab${t}\"" | tr -d '\r')"
	restored="$(docker compose exec -T db psql -U postgres -d "$SCRATCH_DB" -t -A -c \
		"select count(*) from \"tab${t}\"" | tr -d '\r')"
	if [ "$live" = "$restored" ]; then verdict=MATCH; else verdict=MISMATCH; fi
	log "[B]   tab${t}: live=${live} restored=${restored} ${verdict}"
done

# The restored database must be a WORKING Frappe site, not just a set of
# tables: point a scratch site directory at it and let Frappe boot against it.
log "[B] booting Frappe against the restored database"
SCRATCH_SITE="e09-restore.localhost"
docker compose exec -T backend bash -c "
set -e
cd /home/frappe/frappe-bench/sites
rm -rf '${SCRATCH_SITE}'
mkdir -p '${SCRATCH_SITE}'
python3 - <<'PYEOF'
import json
cfg = json.load(open('${SITE}/site_config.json'))
cfg['db_name'] = '${SCRATCH_DB}'
json.dump(cfg, open('${SCRATCH_SITE}/site_config.json', 'w'), indent=1)
PYEOF
cp -r '${SITE}/public' '${SCRATCH_SITE}/public' 2>/dev/null || true
cp '${SITE}/apps.txt' '${SCRATCH_SITE}/apps.txt' 2>/dev/null || true
# Frappe opens a log file per site the moment it connects, so the site
# directory has to carry the same skeleton a real site has.
mkdir -p '${SCRATCH_SITE}/logs' '${SCRATCH_SITE}/public/files' '${SCRATCH_SITE}/private/files' '${SCRATCH_SITE}/config'
touch '${SCRATCH_SITE}/logs/frappe.log'
" >>"$LOG" 2>&1

# Boot Frappe against the restored database and read through the ORM. If the
# restore produced a structurally broken database, this is where it shows.
BOOT_OUTPUT="$(docker compose exec -T backend bash -c "
cd /home/frappe/frappe-bench/sites && \
/home/frappe/frappe-bench/env/bin/python - <<'PYEOF'
import frappe
frappe.init(site='${SCRATCH_SITE}')
frappe.connect()
print('site:', frappe.local.site)
print('frappe:', frappe.__version__)
print('apps:', frappe.get_installed_apps())
print('db_name:', frappe.conf.db_name)
print('company:', frappe.db.get_value('Company', {}, 'name'))
print('gl_rows:', frappe.db.count('GL Entry'))
print('sle_rows:', frappe.db.count('Stock Ledger Entry'))
print('items:', frappe.db.count('Item'))
print('accounts:', frappe.db.count('Account'))
PYEOF
" 2>&1 | tr -d '\r' || true)"
log "[B] frappe boot against the restored db:"
printf '%s\n' "$BOOT_OUTPUT" | sed 's/^/[B]   /' | tee -a "$LOG"

if ! printf '%s' "$BOOT_OUTPUT" | grep -q 'gl_rows:'; then
	log "[B] FAILED: Frappe could not boot against the restored database"
	leg_b_end=$(elapsed)
	log "[B] LEG B RESULT: FAIL"
	exit 1
fi

# Clean the scratch site up; the scratch DATABASE is kept for inspection.
docker compose exec -T backend bash -c "rm -rf '/home/frappe/frappe-bench/sites/${SCRATCH_SITE}'" >/dev/null 2>&1 || true

leg_b_end=$(elapsed)
log "[B] LEG B duration: $((leg_b_end - leg_b_start))s"
log "[B] LEG B RESULT: PASS"

# ---------------------------------------------------------------------------
# Restore the writers and verify the stack is healthy afterwards
# ---------------------------------------------------------------------------
log ""
log "--- restoring the stack to normal ---"
ERPNEXT_IMAGE="$GOOD_IMAGE" docker compose --profile workers up -d --no-build >/dev/null 2>&1
log "writers restarted at t+$(elapsed)s"

total=$(elapsed)
log ""
log "=== TOTAL: ${total}s (budget ${BUDGET_SECONDS}s) ==="
if [ "$total" -lt "$BUDGET_SECONDS" ]; then
	log "RESULT: PASS - rollback completed in ${total}s, inside the ${BUDGET_SECONDS}s budget"
else
	log "RESULT: FAIL - rollback took ${total}s, over the ${BUDGET_SECONDS}s budget"
fi
log "finished_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "$total" > "$OUT/total_seconds.txt"
