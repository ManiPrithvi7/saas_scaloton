# Phase 0 — Postgres, GL, and GST gate

This directory is the **evidence package** for the decision to run ERPNext on
PostgreSQL 16 and for the client-owned GST integration. It gates all Phase 1+
DocType/UI work.

> **Status: NOT CLOSED.**
> The pinned stack and probe harness exist in this repository, but the probes
> have not produced staging evidence yet. Do not start `reserve_governance`
> DocTypes, routing code, or GST UI work until every gate below is PASS.

## Locked inputs

| Decision | Value |
|---|---|
| Deployment | One ERPNext stack per client organization (single-org) |
| ERPNext database | PostgreSQL 16 (`db` service) |
| ERPNext image | `frappe/erpnext:v16.21.1` or newer, built in `infra/headless-erpnext/Dockerfile` |
| GST app | `india_compliance`, branch `version-16` (`resilient-tech/india-compliance`) |
| GST credentials | Client-owned India Compliance Account + NIC GSP credentials in `GST Settings`; **never** `ic_api_secret` in `site_config.json` |
| Identity / entitlements | Contract v2; see `docs/ADR-0001-...` and `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md` §6A |

The `>= 16.21.1` pin exists because earlier v16 images hit PostgreSQL `GROUP BY`
failures in `validate_against_pcv` and `QueryPaymentLedger`. Lowering the pin
requires re-running Probe 1 and the GST invoice probe.

## Gate checklist

| ID | Gate | Evidence file | Status |
|---|---|---|---|
| E-01 | Baseline harness findings captured before image change | `results/e-01-*.md` | **PENDING** — copy from the 16.9.1 harness |
| E-02 | … | `results/e-02-*.md` | **PENDING** |
| E-03 | Postgres GL rollback probe PASS | `results/e-03-gl-rollback.json` | **PENDING** |
| E-04 | GST Sales Invoice submit PASS (sandbox, no SQL errors) | `results/e-04-gst-invoice.json` | **PENDING** |
| E-05 | `> ₹50,000` Stock Entry / e-Way Bill path PASS | `results/e-05-stock-entry-eway.json` | **PENDING** |
| E-06 | GSTR-1 report query PASS | `results/e-06-gstr1.json` | **PENDING** |
| E-07 | Worker / scheduler / cron observations | `results/e-07-workers.md` | **PENDING** |
| E-08 | Accountant sign-off: same-SKU processing cost + job-work ITC-04 | `results/e-08-accountant-signoff.md` | **PENDING** |
| E-09 | Rollback drill timing (< 15 min) | `results/e-09-rollback.md` | **PENDING** |

`e-01`/`e-02` are copied from the retired `16.9.1` harness; this repository does
not fabricate their contents. Each evidence file must name the exact image tag,
Postgres version, site name, command, and stdout.

## Running the stack

```bash
cd infra/headless-erpnext
docker compose build
docker compose up -d
DB_PASSWORD=admin ./bootstrap-site.sh frontend admin
```

`bootstrap-site.sh` installs `erpnext` and `india_compliance`, runs `migrate`,
sets sandbox mode (disable with `GST_SANDBOX=0`), and prints the Administrator
API keys. It never writes an India Compliance API secret into `site_config.json`.

## Probes

Both probes run inside the backend container against the live site. They print a
single JSON object; anything other than `"status": "PASS"` (or `PASS_WITH_SKIPS`)
blocks the gate.

```bash
cd infra/headless-erpnext

# Probe 1: perpetual-inventory Stock Entry → SLE + GL commit, cancel reversal,
# and a failed submit that must leave no partial SLE/GL rows.
docker compose exec -T backend bench --site frontend console \
  < ../../phase0/probes/probe1_gl_rollback.py

# Probe 2: B2B GST Sales Invoice + > ₹50,000 Stock Entry in sandbox mode.
# NIC calls are SKIPPED unless client sandbox credentials are present.
docker compose exec -T backend bench --site frontend console \
  < ../../phase0/probes/probe_gst_invoice.py
```

Save the JSON output verbatim under `results/`.

## What each gate proves

- **E-03:** PostgreSQL 16 + the pinned image can commit and reverse both Stock
  Ledger Entry and GL Entry legs through a submitted Stock Entry, and a rejected
  submit leaves no partial accounting rows.
- **E-04:** A B2B GST Sales Invoice with inter-state IGST computes taxes and
  submits without a PostgreSQL SQL error under `india_compliance` sandbox mode.
- **E-05:** A Stock Entry above ₹50,000 can follow the e-Way Bill path without
  rolling back inventory custody; GST calls stay decoupled from the stock commit.
- **E-06:** The GSTR-1 report queries run on PostgreSQL without SQL errors.
- **E-08:** Accountant approval of same-SKU processing cost treatment (expense
  vs. capitalization) and job-work `Stock Entry` e-Way Bill / `ITC-04` treatment.

## Non-goals

- This harness does not use MariaDB. The app database used by FlowOS (Neon/Postgres)
  is separate and is not part of this stack.
- `india_compliance` API calls are never part of a stock/invoice transaction. A
  NIC timeout or zero credits must not roll back custody or billing.
