# E-03 — BLOCKER PERSISTS on `>= v16.21.1`: the Postgres GL gate does NOT open

> **SUPERSEDED (2026-12-10) — this file is the historical record of the
> FAIL arm.** The measurement below is still accurate as a measurement of an
> **unpatched** image, and it is preserved verbatim. But the gate has since
> been cleared by a build-time, SQL-portability-only patch, under an explicit
> owner waiver:
>
> | | |
> |---|---|
> | Current status | **PASS** — `e-03-gl-rollback.json` (patched arm), `e-03-gl-rollback-unpatched.json` (A/B FAIL arm) |
> | Waiver | [`docs/ADR-0002-postgres-portability-patch.md`](../../docs/ADR-0002-postgres-portability-patch.md) |
> | Full inventory | [`e-03c-postgres-inventory.md`](e-03c-postgres-inventory.md) |
>
> Two corrections to what this file concluded, both measured afterwards:
>
> 1. **The pin moved to `v16.63.0`, pinned by digest.** The `v16.21.1` image
>    used here sits *below* the `v16.24.0` floor that `india_compliance`
>    16.12.0 requires, and `frappe/erpnext` tags are **re-published** —
>    `v16.62.0` had been re-published 19 hours before measurement with its
>    Frappe moved 16.63.1 → 16.65.0 while its ERPNext stayed at 16.62.0. A tag
>    alone is not a pin; the Dockerfile now pins
>    `frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481`.
> 2. **The blocker was not one construct but five** (A–E), and option A below
>    ("vendor the fork patch") was measured to be **insufficient** on
>    v16.63.0 — the fork predates the stock-side lookups. The patch that
>    actually clears the gate is
>    `infra/headless-erpnext/patches/postgres-portability/apply_patches.py`.
>
> The A/B pair built from the same pinned base digest, with the patch as the
> only variable, is the evidence that replaced this conclusion.

**Status: FAIL.** The image upgrade the plan treats as the mandatory first fix
does **not** fix the blocker. Measured on the upgraded stack, not inferred.

| Component | Value |
|---|---|
| image | `frappe/erpnext:v16.21.1` → `sha256:56da9de0e007290a7ccbf8eedbcbe8c6ee826d82f9dd14a7582809e75e4859d5` |
| built image | `flowos/erpnext:16.21.1-ic` (adds `india_compliance` 16.12.0, branch `version-16`) |
| Frappe | **16.20.0** (up from 16.11.0) |
| ERPNext | **16.21.1** (up from 16.9.1) |
| india_compliance | 16.12.0 (`version-16`, commit `78587ee`) |
| database | PostgreSQL 16 (container `db`, service `db`) |
| site | `frontend` (`db_type=postgres`), installed by `infra/headless-erpnext/bootstrap-site.sh` |
| command | `docker compose exec -T backend bash -c 'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -' < phase0/probes/probe1_gl_rollback.py` |

The upgrade was performed exactly as the plan specifies: `infra/headless-erpnext/Dockerfile`
pins `ERPNEXT_VERSION=v16.21.1` and installs `india_compliance`; `bootstrap-site.sh`
installs both apps idempotently and sets `GST Settings.sandbox_mode = 1`. The site
installs cleanly and `list-apps` confirms all three apps.

## Result

`probe1_gl_rollback.py` fails on its **first** check, before any fixture is created:

```
GroupingError: column "tabPeriod Closing Voucher.creation" must appear in the
GROUP BY clause or be used in an aggregate function

LINE 1: ...docstatus"= '1' AND "company"='GL Probe Co' ORDER BY "creation"...
                                                             ^
```

Traceback (abridged, from the probe's own JSON output):

```
File "erpnext/accounts/general_ledger.py", line 831, in validate_against_pcv
    last_pcv_date = frappe.db.get_value(
File "frappe/database/database.py", line 564, in get_value
File "frappe/database/database.py", line 680, in get_values
File "frappe/database/database.py", line 372, in execute_query
psycopg2.errors.GroupingError: column "tabPeriod Closing Voucher.creation" must
appear in the GROUP BY clause or be used in an aggregate function
```

This is the **same failure, same call site, same error** as the retired 16.9.1
baseline (`baseline-erpnext-16.9.1/e-03-postgres-gl-blocker.md`). The pin moved;
the blocker did not.

## Why the upgrade does not fix it

The plan states that `>= 16.21.1` "includes upstream Postgres `GROUP BY` fixes for
`validate_against_pcv` and `QueryPaymentLedger`". That is not true of any released
v16 tag. The upstream issue was closed **without a merged fix**.

### The three layers are byte-identical in v16.21.1 and in the latest v16

| Layer | 16.9.1 (Frappe 16.11.0) | 16.21.1 (Frappe 16.20.0) | 16.62.0 (Frappe 16.63.1) |
|---|---|---|---|
| `erpnext/accounts/general_ledger.py` PCV aggregate | `[{"MAX": "period_end_date"}]` | identical | identical |
| `frappe/database/database.py` forced ordering | `order_by = "creation" if order_by == DefaultOrderBy else order_by` | identical | identical |
| `frappe/database/query.py` Postgres guard | `self.is_postgres and is_select and (distinct or group_by)` | identical | identical |

The guard only suppresses `ORDER BY` when `distinct` or `group_by` is set. A bare
aggregate (`[{"MAX": field}]`) with neither set still emits `ORDER BY "creation"`,
which PostgreSQL rejects. Nothing in the query builder sets `group_by` for a
function dict — verified in `parse_function` (`SQLFunctionParser`) on v16.62.0.

### No released v16 tag contains the fix

Checked against the upstream repository, `order_by=None` on the PCV aggregate lookup
(the one-line fix) appears in **no** released tag:

| tag | `order_by=None` present |
|---|---|
| v16.21.1 | no |
| v16.30.0 | no |
| v16.37.0 | no |
| v16.51.2 | no |
| v16.55.0 | no |
| v16.60.0 | no |
| v16.62.0 (latest v16) | no |

### The upstream issue was closed without merging a fix

`frappe/erpnext#55640` ("PostgreSQL: Sales Invoice submit and Payment Entry
outstanding lookup fail on accounting queries") is `state: closed`, but:

- The reporter supplied a tested patch on a **fork branch**, because PR creation is
  collaborator-only.
- A maintainer replied *"Rebase your branch on latest develop. Will create a PR from
  your fork."* — then the issue was closed on **2026-06-21** without that PR landing.
- The reporter's follow-up notes the PCV helper moved to
  `erpnext/accounts/services/gl_validator.py` on `develop`, and that the fix moved
  there with it.

Verified directly against upstream sources:

- `frappe/erpnext@develop:erpnext/accounts/services/gl_validator.py` — still
  `[{"MAX": "period_end_date"}]`, **no** `order_by=None`.
- `ili-ad/erpnext@fix-payment-ledger-postgres-groupby-v16:.../gl_validator.py` —
  **has** `order_by=None`.

So the fix exists only in an unmerged fork. `develop` is as broken as every release.

## Scope of the blocker on this target

The same upstream thread documents three further PostgreSQL failures in the same
accounting path, all unpatched in released v16:

1. `QueryPaymentLedger.query_for_outstanding()` — grouped CTE selects
   non-aggregated `account` → `GroupingError` on `tabPayment Ledger Entry.account`.
2. `get_negative_outstanding_invoices()` — `"Sales Invoice" as voucher_type` is a
   double-quoted **identifier**, so PostgreSQL reads it as a column → `UndefinedColumn`.
3. `get_orders_to_be_billed()` — MariaDB `IF(...)` → `UndefinedFunction: function
   if(numeric, numeric, numeric) does not exist`.

Fixes 1–3 are in the same fork. The E-03 probe cannot reach them yet because it
stops at the PCV validator, but they are on the critical path for Sales Invoice
submit and Payment Entry — i.e. the GST invoice gate (E-04) and the customer
billing path inherit them.

## Consequence for the plan

The plan's own gate rule is unambiguous:

> "No Phase 1 DocType or UI code begins until Probe 1 GL rollback and a GST Sales
> Invoice submission pass on the upgraded image."

and §7 of the handoff:

> "Stop for unsafe target, unsupported costing, partial rollback, incompatible
> locks/reservations, absent queues/sign-off or **required core changes**."

The upgrade path is exhausted: **no released v16 tag works**, and the fix is not
merged upstream even on `develop`. Re-pinning to a newer tag cannot clear E-03.
Proceeding to Phase 1 DocType/UI work would violate the plan's own gate.

The remaining options all require a decision that is **not** the plan's, and the
handoff's §1 constraint ("unchanged ERPNext/Frappe core") rules out the obvious
one (a monkeypatch or a core patch):

| Option | What it means | Cost / risk |
|---|---|---|
| **A. Vendor the fork patch** | Apply the 3-file patch from `ili-ad/erpnext` onto the pinned image at build time | A 3-file, SQL-portability-only patch, authored and validated upstream but never merged. It **is** a core change, so §1 must be relaxed by the owner. Lowest-risk option that clears the gate. |
| **B. Switch the ERPNext database to MariaDB** | Reverts the "stay on PostgreSQL" decision | Reverses a locked architectural decision; the plan's Postgres constraints (40001 handling, `REPEATABLE READ`) become moot. |
| **C. Pin a `develop`-based ERPNext build** | Build from `develop`, hoping the async PCV engine + newer query layer avoid the path | `develop` is **still unfixed** (verified above), and develop builds are explicitly disallowed by the plan's pinning discipline. Does not clear the gate. |
| **D. Stay blocked and escalate** | Keep the gate closed; report to the project owner | Matches the handoff's stop rule literally. Costs the Phase 1 timeline. |

Option C is ruled out by measurement, not preference — it is listed only so the
rejection is on the record.

## Recommendation

**Option A**, with an explicit, recorded owner waiver of the handoff §1
"unchanged core" constraint for these three files only, pinned by digest and
re-tested by Probe 1 on every image bump.

Rationale: the patch is the upstream maintainer's own requested change (a maintainer
asked for the branch to be rebased so a PR could be created), it changes no
business logic — it makes three queries SQL-standard, so it is valid on both MariaDB
and PostgreSQL — and it is the only option that both keeps PostgreSQL and clears the
gate. It must be applied as a **build-time patch layer** in
`infra/headless-erpnext/Dockerfile`, with the source commit recorded, so the pin
stays reproducible and the change is auditable rather than a silent monkeypatch.

Under any option, **E-03 stays FAIL until Probe 1 passes on the resulting image**,
and E-04/E-05/E-06 inherit the same blocker through Sales Invoice submit.

## Reproduction

```bash
cd infra/headless-erpnext
docker compose build && docker compose up -d
DB_PASSWORD=admin DB_PORT=8081 ./bootstrap-site.sh frontend admin

docker compose exec -T backend bash -c \
  'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -' \
  < ../../phase0/probes/probe1_gl_rollback.py
```

The probe is a plain script, not an IPython cell: `bench console` splits piped stdin
on blank lines and cannot hold a `try/except/finally` block together, so the probe
does its own `frappe.init` / `frappe.connect`. It prints one JSON object; here
`"status": "FAIL"` with the `GroupingError` above.
