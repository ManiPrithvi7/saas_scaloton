# Phase 0 — Postgres, GL, and GST gate

This directory is the **evidence package** for the decision to run ERPNext on
PostgreSQL 16 and for the client-owned GST integration. It gates all Phase 1+
DocType/UI work.

> **Status: E-03 … E-07 and E-09 are PASS on the patched, digest-pinned image.**
> The PostgreSQL `GROUP BY` blocker that stopped the 16.9.1 baseline is **not**
> fixed by any released v16 tag. It was cleared by a narrowly scoped,
> SQL-portability-only patch applied at image build time, under an explicit
> owner waiver ([`docs/ADR-0002-postgres-portability-patch.md`](../docs/ADR-0002-postgres-portability-patch.md)).
> The gate is closed on **measurement**: an A/B pair built from the same pinned
> base digest, with the patch as the only variable, FAILs without the patch
> and PASSes with it.
>
> **E-08 (accountant sign-off) is the only gate still open.** It needs a
> human, not a probe. Do not start `reserve_governance` DocTypes, routing
> code, or GST UI work until every gate below is PASS.

## Locked inputs

| Decision | Value |
|---|---|
| Deployment | One ERPNext stack per client organization (single-org) |
| ERPNext database | PostgreSQL 16 (`db` service) |
| ERPNext image | `frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481`, built in `infra/headless-erpnext/Dockerfile` |
| GST app | `india_compliance`, branch `version-16` (`resilient-tech/india-compliance`), version 16.12.0 |
| GST credentials | Client-owned India Compliance Account + NIC GSP credentials in `GST Settings`; **never** `ic_api_secret` in `site_config.json` |
| Identity / entitlements | Contract v2; see `docs/ADR-0001-...` and `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md` §6A |

### Why the pin moved, and why it is a digest

The plan's pin floor was "`>= 16.21.1`", chosen because it was believed to
already include upstream PostgreSQL `GROUP BY` fixes for `validate_against_pcv`
and `QueryPaymentLedger`. **That premise was measured and it is false** — the
defect is byte-identical in 16.9.1, 16.21.1, 16.62.0 and 16.63.0, and the
upstream issue was closed without a merged fix.

Two corrections followed:

1. **The floor is really `v16.24.0`**, because `india_compliance` 16.12.0 calls
   `get_round_off_applicable_accounts(company, account_list, doc)` and the
   `doc` parameter only exists from ERPNext v16.24.0. On v16.21.1 every GST
   tax calculation raises a `TypeError`.
2. **The tag is re-published.** `frappe/erpnext:v16.62.0` was last updated 19
   hours before measurement and its Frappe had moved 16.63.1 → 16.65.0 while
   its ERPNext stayed at 16.62.0 — a version skew inside a tag that claims to
   be a matched release. A tag alone is not a pin, so the Dockerfile pins the
   **digest** and keeps the tag next to it for readability.

## The A/B pair

Both arms are built from the same pinned base digest. The patch is the only
variable, and the probe **detects** the patch state by reading the patched
files on disk — an evidence file cannot claim a patch state that was not
actually in effect.

| Arm | Image | Digest | Patch detected | E-03 |
|---|---|---|---|---|
| Baseline (never deployed) | `flowos/erpnext:16.63.0-ic` | `sha256:c0d4e4bc94f825c4100578b94097eca4e56cad41d34f70f7de56648e702be86f` | `all_applied: false` | **FAIL** |
| Production | `flowos/erpnext:16.63.0-ic-pg1` | `sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b` | `all_applied: true` | **PASS** |

Swap arms with `ERPNEXT_IMAGE=... docker compose up -d backend`.

## Gate checklist

| ID | Gate | Evidence file | Status |
|---|---|---|---|
| E-01 | Baseline harness findings captured before image change | `results/baseline-erpnext-16.9.1/` | **PASS** — copied verbatim with provenance |
| E-02 | … | `results/baseline-erpnext-16.9.1/e-02-vendor-doctype-absent.md` | **PASS** — `Vendor` absent; `Supplier` is the native link |
| E-03 | Postgres GL rollback probe PASS | `results/e-03-gl-rollback.json` | **PASS** — full rollback on injected failure; balanced GL legs; A/B FAIL arm in `results/e-03-gl-rollback-unpatched.json` |
| E-04 | GST Sales Invoice submit PASS (sandbox, no SQL errors) | `results/e-04-gst-invoice.json` | **PASS** — B2B inter-state invoice, IGST 18%, `gst_treatment=Taxable`, docstatus 1 |
| E-05 | `> ₹50,000` Stock Entry / e-Way Bill path PASS | `results/e-05-stock-entry-eway.json` | **PASS_WITH_SKIPS** — the decoupling contract is measured; the NIC/GSP call is **skipped, not faked**, because no client credentials are configured on this credential-free site |
| E-06 | GSTR-1 report query PASS | `results/e-06-gstr1.json` | **PASS** — the real `india_compliance` GSTR-1 books-data path runs to completion on PostgreSQL 16 |
| E-07 | Worker / scheduler / cron observations | `results/e-07-workers.json`, `results/e-07-workers.md` | **PASS** — 60 s effective tick, 5 cron firings at 60 s intervals, all three queues consumed |
| E-08 | Accountant sign-off: same-SKU processing cost + job-work ITC-04 | `results/e-08-accountant-signoff.md` | **PENDING** — needs a human accountant; no probe can produce it |
| E-09 | Rollback drill timing (< 15 min) | `results/e-09-rollback.md`, `results/e-09-rollback.json` | **PASS** — image rollback 39 s + backup/restore/verify 5 s = **53 s** against a 900 s budget; the restored database is booted with Frappe, not just counted |

Each evidence file must name the exact image tag, image digest, Postgres
version, site name, command, and stdout.

## Measured findings

### E-03 — the Postgres GL blocker is NOT fixed by any released tag

On `frappe/erpnext:v16.21.1` (Frappe 16.20.0 / ERPNext 16.21.1) with
`enable_perpetual_inventory = 1`, `validate_against_pcv()` fails with the same
`GroupingError` as the 16.9.1 baseline:

```
column "tabPeriod Closing Voucher.creation" must appear in the GROUP BY clause
or be used in an aggregate function
```

All three layers of the defect are byte-identical in 16.9.1, 16.21.1,
16.62.0 and 16.63.0. The upstream issue `frappe/erpnext#55640` was closed
**without a merged fix**; the patch exists only on a contributor's fork, and
`develop` is as unfixed as every release.

Re-measuring at runtime found **six classes** of PostgreSQL-invalid construct,
not the two the plan named — A and B in Frappe/ERPNext, C and D in
`payment_entry.py`, **E inside the client-owned `india_compliance` app**
(the GSTR-1 11A/11B and document-issued queries select columns absent from
their `GROUP BY`), and **F** across ERPNext core and `india_compliance`
(`get_all(..., fields=[...], group_by=...)` selecting non-grouped columns),
found by a static scan of every call site rather than by running a report.
Class F includes a **migration-time** blocker that `bench migrate` would have
*skipped* rather than failed on, and one site that sits directly on the
reserve-expiry path (`Stock Entry.cancel()`). The full inventory, mechanism
analysis and the exact-match patch are in
[`results/e-03c-postgres-inventory.md`](results/e-03c-postgres-inventory.md).

### E-04 — the GST fixture must be a *real* GST fixture, not a plausible one

The first passing run of E-04 was a **false pass**, and the probe was changed
because of it. `Company.gst_category` defaults to `Unregistered` in
`india_compliance`, which makes `ignore_gst_validations()` true and skips the
**entire** GST path: `company_gstin`, `place_of_supply`, `gst_treatment` and
the item taxable values all stay empty — and the invoice still submits, with a
tax row but no GST breakup.

The fixture now sets the company up properly:

| Requirement | Why |
|---|---|
| `Company.gst_category = "Registered Regular"` | otherwise `is_indian_registered_company()` is false and the whole GST path is skipped |
| a company `Address` with the company GSTIN, set as `company_address` | `company_gstin` is a `fetch_from` on `company_address.gstin`, and `company_address` is mandatory for a registered company |
| the **Output Tax IGST** account in the tax template | `india_compliance` maps `account_head` → `gst_tax_type` through `GST Settings.gst_accounts`; an unmapped account leaves `gst_tax_type` empty and the whole GST breakdown empty |
| ERPNext's own India country fixtures | a bare `bench new-site --install-app erpnext` ships no `Party Type`, `Customer Group` or `Territory`, and `Sales Invoice.submit()` fails with `Customer is not a valid Party Type` |

The measured result on the production image:

```
company_gstin     27AAACB1234E1ZB
place_of_supply   29-Karnataka          (inter-state: Maharashtra -> Karnataka)
gst_category      Registered Regular
gst_treatment     Taxable
taxable_value     10000.00
igst_rate         18.0
igst_amount       1800.00
grand_total       11800.00
docstatus         1
```

### E-05 — the e-Way Bill leg is skipped, never faked

A Stock Entry of ₹60,000 (above the ₹50,000 threshold) submits and commits.
The e-Way Bill / IRN call is **skipped** because no client NIC/GSP credentials
are configured in `GST Settings` on this credential-free staging site. A NIC
outage or zero API credits must never look like a pass, so the probe records
`attempted: false, reason: no_client_credentials` and asserts the decoupling
contract it *can* measure: the Stock Ledger Entry count is unchanged across
the attempt and the Stock Entry is still `docstatus 1` afterwards.

### E-06 — there is no "GSTR-1" query report in `india_compliance` 16.12.0

The GSTR-1 output is produced by the `GST Return Log` doctype, which drives
`GSTR1BooksData`. The probe exercises the real SQL path —
`GSTR1Invoices.get_invoices_for_item_wise_summary()` and
`GSTR1BooksData.prepare_mapped_data()` — and both run to completion on
PostgreSQL 16, returning the expected categories (`B2B Regular`,
`Document Issued`, `HSN Summary - B2B`).

### E-09 — the rollback drill, and what it does *not* yet cover

The drill has two independent legs and both must finish inside 15 minutes:
redeploy the stack on the pinned known-good image (39 s), and dump, restore
and verify the database (5 s). **Total: 53 s.**

The restore leg restores into a **scratch** database and then boots Frappe
against it — a backup that was never restored is not a backup, and a restored
database that was never booted is not a working site. The live database is
never touched.

Two harness defects surfaced while running it, both of which would have made
a *correct* restore look like a *failed* one: the scratch site directory
needed the `logs/` skeleton Frappe opens on connect, and `pg_restore
--no-owner` had left `postgres` — not the site's database role — owning the
restored tables, so the restored site was denied access to its own data. Both
are documented in
[`results/e-09-rollback.md`](results/e-09-rollback.md).

The drill proves the *mechanism*. It does not yet prove the *process*: the
production runbook still has to decide which database the live site is
restored into and how the switchover is made, how the write quiesce is
performed on a live site, and how a destructive restore-over-the-live-database
is exercised. Those are listed as open items in the evidence file.

## Running the stack

```bash
cd infra/headless-erpnext

# Minimal stack: db + redis + backend + configurator (~1.7 GB). Enough for
# every probe, because the probes execute in the backend process.
docker compose up -d
DB_PASSWORD=admin ./bootstrap-site.sh frontend admin

# + scheduler and workers. Required for the E-07 scheduler/cron evidence
# and for the reserve expiry SLA.
docker compose --profile workers up -d
```

`bootstrap-site.sh` installs `erpnext` and `india_compliance`, runs `migrate`,
sets sandbox mode (disable with `GST_SANDBOX=0`), and prints the Administrator
API keys. It never writes an India Compliance API secret into `site_config.json`.

### Resource budget

This machine also runs other applications and their test suites (a stray
`bun test` once grew to 27 GB and took the host down). Every service carries
an explicit `mem_limit` and `cpus` cap; the whole stack is capped at ~3.1 GB
and 5.5 CPUs. **Never remove the caps.** Check `free -h` before starting the
workers profile.

## Probes

The probes run inside the backend container against the live site. They print a
single JSON object; anything other than `"status": "PASS"` (or
`PASS_WITH_SKIPS`) blocks the gate.

They are **plain scripts, not IPython cells**: `bench console` splits piped stdin
on blank lines and cannot hold a `try/except/finally` block together, so each
probe does its own `frappe.init` / `frappe.connect`.

Use `run_probe.sh`, which prepends the canonical provenance block
(`probes/_provenance.py`) so the evidence file records the exact image tag and
digest, the Postgres version, the app versions and the **detected** state of
the PostgreSQL portability patch:

```bash
cd infra/headless-erpnext

export ERPNEXT_IMAGE_TAG="flowos/erpnext:16.63.0-ic-pg1"
export ERPNEXT_IMAGE_DIGEST="$(docker image inspect flowos/erpnext:16.63.0-ic-pg1 --format '{{.Id}}')"
export ERPNEXT_BASE_IMAGE="frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481"

# E-03: perpetual-inventory Stock Entry -> SLE + GL commit, cancel reversal,
# and a failed submit that must leave no partial SLE/GL rows.
../../phase0/probes/run_probe.sh probe1_gl_rollback.py

# E-04 / E-05 / E-06: B2B GST Sales Invoice + > Rs 50,000 Stock Entry in
# sandbox mode. NIC calls are SKIPPED unless client sandbox credentials exist.
../../phase0/probes/run_probe.sh probe_gst_invoice.py
```

E-07 needs the workers profile and a longer observation window, and takes its
options from the environment:

```bash
docker compose --profile workers up -d

cat ../../phase0/probes/_provenance.py ../../phase0/probes/probe_e07_scheduler.py \
  | docker compose exec -T \
      -e ERPNEXT_IMAGE_TAG="$ERPNEXT_IMAGE_TAG" \
      -e ERPNEXT_IMAGE_DIGEST="$ERPNEXT_IMAGE_DIGEST" \
      -e ERPNEXT_BASE_IMAGE="$ERPNEXT_BASE_IMAGE" \
      -e PROBE_OBSERVE_SECONDS=360 \
      backend bash -c \
      'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -'
```

Save the JSON output verbatim under `results/`. E-04, E-05 and E-06 come from
**one** probe run; `results/e-05-stock-entry-eway.json` and
`results/e-06-gstr1.json` are labelled excerpts of
`results/e-04-gst-invoice.json`, not separate runs.

## What each gate proves

- **E-03:** PostgreSQL 16 + the pinned image can commit and reverse both Stock
  Ledger Entry and GL Entry legs through a submitted Stock Entry, and a rejected
  submit leaves no partial accounting rows.
- **E-04:** A B2B GST Sales Invoice with inter-state IGST computes taxes and
  submits without a PostgreSQL SQL error under `india_compliance` sandbox mode,
  **with a real GST breakup** (`gst_treatment = Taxable`, `gst_tax_type =
  igst`, non-zero taxable value and IGST amount).
- **E-05:** A Stock Entry above ₹50,000 can follow the e-Way Bill path without
  rolling back inventory custody; GST calls stay decoupled from the stock commit.
- **E-06:** The GSTR-1 books-data queries run on PostgreSQL without SQL errors.
- **E-07:** The scheduler ticks at 60 s, the 1-minute cron fires on a ~60 s
  cadence, and every queue the job types route to has a live consumer.
- **E-08:** Accountant approval of same-SKU processing cost treatment (expense
  vs. capitalization) and job-work `Stock Entry` e-Way Bill / `ITC-04` treatment.
- **E-09:** The stack can be put back on a known-good image and its database
  can be dumped, restored and read back **inside 15 minutes**.

## Non-goals

- This harness does not use MariaDB. The app database used by FlowOS (Neon/Postgres)
  is separate and is not part of this stack.
- `india_compliance` API calls are never part of a stock/invoice transaction. A
  NIC timeout or zero credits must not roll back custody or billing.
- The patch layer does **not** claim that every `india_compliance` query works
  on PostgreSQL. The unexercised `GROUP BY` sites are inventoried in
  [`results/e-03c-postgres-inventory.md`](results/e-03c-postgres-inventory.md)
  under "Residual surface".
