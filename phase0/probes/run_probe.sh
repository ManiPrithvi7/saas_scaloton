#!/usr/bin/env bash
# Run a phase0 probe inside the backend container WITH the provenance block
# prepended.
#
# The probes are plain standalone scripts piped into `python -`, so they cannot
# import a sibling module. Instead the canonical provenance block
# (phase0/probes/_provenance.py) is concatenated in front of the probe, and
# the probe calls `provenance()`.
#
# Concatenation rather than duplication matters: the provenance block is the
# thing that makes an evidence file self-describing (exact image tag, image
# digest, base digest, Postgres version, app versions, and the DETECTED state
# of the PostgreSQL portability patch). A copy that drifts from the original
# is worse than no provenance at all.
#
# Usage (from infra/headless-erpnext):
#
#     ../../phase0/probes/run_probe.sh probe1_gl_rollback.py
#     ../../phase0/probes/run_probe.sh probe_gst_invoice.py
#
# Environment (all optional; the probe still runs without them, but the
# evidence file will then be missing the image identity):
#
#     ERPNEXT_IMAGE_TAG     e.g. flowos/erpnext:16.63.0-ic-pg1
#     ERPNEXT_IMAGE_DIGEST  e.g. sha256:0f38abf9...
#     ERPNEXT_BASE_IMAGE    e.g. frappe/erpnext:v16.63.0@sha256:95a1e2d9...
#
# Set COMPOSE_PROJECT / run from the infra/headless-erpnext directory.
set -euo pipefail

PROBE="${1:-}"
if [[ -z "$PROBE" ]]; then
  echo "usage: $0 <probe.py>" >&2
  exit 1
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROVENANCE="$HERE/_provenance.py"

if [[ ! -f "$PROBE" ]]; then
  PROBE="$HERE/$PROBE"
fi
if [[ ! -f "$PROBE" ]]; then
  echo "probe not found: $1" >&2
  exit 1
fi
if [[ ! -f "$PROVENANCE" ]]; then
  echo "provenance block not found: $PROVENANCE" >&2
  exit 1
fi

INFRA_DIR="$(cd "$HERE/../../infra/headless-erpnext" && pwd)"
cd "$INFRA_DIR"

# `cat` both files into one stdin stream: the provenance block defines
# `provenance()`, the probe defines `main()` and calls it.
{
  cat "$PROVENANCE"
  cat "$PROBE"
} | docker compose exec -T \
      -e ERPNEXT_IMAGE_TAG="${ERPNEXT_IMAGE_TAG:-}" \
      -e ERPNEXT_IMAGE_DIGEST="${ERPNEXT_IMAGE_DIGEST:-}" \
      -e ERPNEXT_BASE_IMAGE="${ERPNEXT_BASE_IMAGE:-}" \
      backend bash -c \
      'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -'
