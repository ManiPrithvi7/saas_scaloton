# syntax=docker/dockerfile:1
#
# Pinned ERPNext for the FlowOS reserve-governance staging stack.
#
# ---------------------------------------------------------------------------
# BASE IMAGE PIN - tag AND digest
# ---------------------------------------------------------------------------
# `frappe/erpnext:v16.63.0` is ERPNext 16.63.0 + Frappe 16.65.0.
#
# The tag alone is NOT a pin: these tags are RE-PUBLISHED. Measured on
# 2026-12-10: `frappe/erpnext:v16.62.0` was last updated 19 hours earlier
# and its Frapppe had moved from 16.63.1 to 16.65.0 while its ERPNext stayed
# at 16.62.0 - a Frappe/ERPNext version skew in a tag that claims to be a
# matched release. The digest is therefore pinned explicitly, and the tag is
# kept next to it so the human-readable version stays visible.
#
#   docker pull frappe/erpnext:v16.63.0
#   Digest: sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481
#
# ---------------------------------------------------------------------------
# VERSION PIN RATIONALE (measured, see phase0/results/)
# ---------------------------------------------------------------------------
#   * The plan's floor was ">= 16.21.1". That floor is NOT sufficient for the
#     client-owned GST app: india_compliance 16.12.0 calls
#     `erpnext.controllers.taxes_and_totals.get_round_off_applicable_accounts(
#     company, account_list, doc)` with three arguments, and the `doc`
#     parameter was only added to ERPNext in v16.24.0. On v16.21.1 every GST
#     tax calculation raises
#     `TypeError: get_round_off_applicable_accounts() takes 2 positional
#     arguments but 3 were given`.
#     -> the floor is really v16.24.0.
#
#   * v16.63.0 is the latest released v16 (ERPNext 16.63.0 / Frappe 16.65.0).
#     It satisfies the v16.24.0 floor and carries the newest
#     india_compliance-compatible core.
#
#   * The E-03 PostgreSQL blockers are NOT fixed by raising the pin. They are
#     present identically in Frappe 16.63.1 and Frappe 16.65.0, and in every
#     released v16 tag. Raising the pin does not fix them and does not make
#     them worse. See phase0/results/e-03c-postgres-inventory.md.
#
# Do not lower this tag below v16.24.0 without re-running
# phase0/probes/probe_gst_invoice.py, and do not raise it without re-running
# phase0/probes/probe1_gl_rollback.py.
ARG ERPNEXT_IMAGE=frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481
FROM ${ERPNEXT_IMAGE}

USER frappe
WORKDIR /home/frappe/frappe-bench

# Client-owned GST compliance. The Frappe app is named `india_compliance`
# (repository: resilient-tech/india-compliance). The v16 branch is the only
# supported line for this ERPNext version.
#
# `bench get-app` does NOT touch the Frappe or ERPNext sources - verified by
# running it in a throwaway container from the base image and diffing
# apps/frappe/frappe/__init__.py before and after (16.63.1 -> 16.63.1).
RUN bench get-app https://github.com/resilient-tech/india-compliance --branch version-16

# Assets are built once here so backend/scheduler/workers share one immutable
# image. A missing build would make the first GST page load build at runtime.
RUN bench build --app india_compliance

# PostgreSQL portability layer.
#
# ERPNext v16 targets MariaDB and contains four constructs that are invalid on
# PostgreSQL 16. They were reproduced at runtime on this exact image, and they
# break the GST and reserve-governance paths:
#
#   * Frappe forces `ORDER BY "creation"` onto every get_value() call and only
#     suppresses it for DISTINCT/GROUP BY queries, so every bare-aggregate
#     lookup fails with a GroupingError. This is hit unconditionally on every
#     GL write and every stock-ledger write.
#   * QueryPaymentLedger's CTEs select non-aggregated columns that are absent
#     from their GROUP BY.
#   * payment_entry.py uses MariaDB's `if(a, a, b)`.
#   * payment_entry.py uses `"Sales Invoice"` as a double-quoted identifier.
#
# A fifth construct lives in the client-owned GST app: india_compliance's
# GSTR-1 11A/11B queries select columns that are absent from their GROUP BY.
# It is patched by the same script, which runs AFTER `bench get-app` above, so
# the patch always lands on the source that actually ships in the image.
#
# The patch is SQL-portability only, changes no business logic, and is valid on
# MariaDB as well. It is applied as an exact-match patch layer that FAILS the
# build if the upstream source does not match, so an unpatched image can never
# be shipped by accident.
#
# Set APPLY_POSTGRES_PATCHES=0 to build the UNPATCHED baseline image. That
# image exists only to produce the A/B pair in the E-03 evidence: identical
# base, identical everything, the patch as the only variable. It must never
# be deployed.
#
# See phase0/results/e-03c-postgres-inventory.md and
# infra/headless-erpnext/patches/postgres-portability/apply_patches.py.
#
# The script is deliberately LEFT in the image at /tmp/apply_patches.py: it is
# the exact-match record of what was changed, and it can be re-run against the
# image to prove the patch is still applied. (It cannot be deleted in the same
# layer: /tmp is sticky and the COPY'd file is root-owned, while the build
# runs as `frappe`.)
ARG APPLY_POSTGRES_PATCHES=1
COPY patches/postgres-portability/apply_patches.py /tmp/apply_patches.py
RUN if [ "${APPLY_POSTGRES_PATCHES}" = "1" ]; then \
      python3 /tmp/apply_patches.py /home/frappe/frappe-bench; \
    else \
      echo "APPLY_POSTGRES_PATCHES=0 - building the UNPATCHED baseline image"; \
    fi

# ---------------------------------------------------------------------------
# RACE-SAFE ENTRYPOINT
# ---------------------------------------------------------------------------
# The upstream `frappe/erpnext` entrypoint does:
#     rm -rf "$ASSETS_PATH"; ln -s "$BAKED_PATH" "$ASSETS_PATH"
# which is unsafe when several containers share the `sites` volume and start at
# the same time - which is exactly what `docker compose up -d` does here
# (backend + scheduler + 3 workers all run it against one shared volume).
# `ln -s` treats an existing symlink-to-directory as a directory and writes
# LINK/basename(TARGET) instead of replacing the link, so concurrent starts
# either fail ("File exists", and `set -e` kills the container) or leave a
# self-referential symlink that turns the NEXT concurrent start into that
# failure. Measured: worker_default died on start and the `default` queue
# silently stopped draining, stalling the reserve expiry SLA.
#
# The replacement builds the link under a private temporary name and moves it
# into place with rename(2), which replaces an existing symlink atomically and
# never dereferences it.
#
# This is applied to BOTH A/B arms unconditionally: it is a deployment-harness
# fix, not the portability patch under test, so it must not be the only
# difference between the two arms.
COPY --chown=frappe:frappe --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh
