#!/usr/bin/env bash
# Minimal, resource-capped helper for the FlowOS ERPNext staging stack.
#
# This machine also runs other applications and their test suites. A stray
# `bun test` in an unrelated project once grew to 27 GB RSS and exhausted
# 31 GB of RAM plus all 8 GB of swap, taking the whole machine down. This
# script therefore keeps the ERPNext stack small and explicit:
#
#   ./stack.sh up            db + redis + backend        (~1.7 GB cap)
#   ./stack.sh up-workers    + scheduler + 3 workers      (~3.1 GB cap)
#   ./stack.sh down          stop everything (keep data)
#   ./stack.sh status        services + live memory use
#   ./stack.sh probe <file>  run a phase0 probe in the backend
#   ./stack.sh logs <svc>    tail logs
#
# The phase0 probes all execute inside the backend process, so `up` (without
# the workers) is enough for every probe except the E-07 scheduler evidence.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

COMPOSE=(docker compose)

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

cmd_up() {
  echo "==> starting the MINIMAL stack (db + redis + backend, no workers)"
  "${COMPOSE[@]}" up -d db redis configurator backend
  echo "==> running the probes against the minimal stack"
}

cmd_up_workers() {
  echo "==> starting the FULL stack (adds scheduler + worker-short/default/long)"
  "${COMPOSE[@]}" --profile workers up -d
}

cmd_down() {
  echo "==> stopping the stack (data is kept)"
  "${COMPOSE[@]}" --profile workers down
}

cmd_status() {
  echo "==> services"
  "${COMPOSE[@]}" --profile workers ps --format '{{.Service}}\t{{.Status}}'
  echo ""
  echo "==> live memory use"
  docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' \
    $(docker compose --profile workers ps -q) 2>/dev/null | sed 's/^/  /' || true
  echo ""
  echo "==> host memory"
  free -h | sed 's/^/  /'
}

cmd_probe() {
  local probe="${1:-}"
  [[ -z "$probe" ]] && usage
  local path="$probe"
  [[ -f "$path" ]] || path="${ROOT_DIR}/../../phase0/probes/$probe"
  [[ -f "$path" ]] || { echo "probe not found: $probe" >&2; exit 1; }
  echo "==> running $(basename "$path")"
  # run_probe.sh prepends the provenance block so the evidence file records the
  # exact image tag/digest, the Postgres version and the DETECTED state of the
  # PostgreSQL portability patch.
  "${ROOT_DIR}/../../phase0/probes/run_probe.sh" "$path"
}

case "${1:-}" in
  up) cmd_up ;;
  up-workers) cmd_up_workers ;;
  down) cmd_down ;;
  status) cmd_status ;;
  probe) shift; cmd_probe "$@" ;;
  logs) shift; "${COMPOSE[@]}" logs -f "${1:-backend}" ;;
  *) usage ;;
esac
