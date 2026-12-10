# E-03/E-04 — Candidate pin `v16.62.0`: the GST incompatibility clears, the GL blocker does not

> **SUPERSEDED (2026-12-10) — historical record, kept for the reasoning.**
>
> The conclusion below ("the only remaining remedy is to patch") was correct and
> is what the owner acted on. Two things changed afterwards:
>
> | | |
> |---|---|
> | Pin raised | `v16.62.0` → **`v16.63.0`**, pinned by **digest** (`sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481`), because `frappe/erpnext` tags are re-published and `v16.62.0` had been re-published 19 hours before measurement with a Frappe/ERPNext version skew |
> | The patch | The fork patch measured as the "minimum sufficient change" turned out to be **insufficient** on v16.63.0 — it predates the stock-side lookups. The patch that clears the gate is `infra/headless-erpnext/patches/postgres-portability/apply_patches.py`, and it needed **five** constructs, not three. See [`e-03c-postgres-inventory.md`](e-03c-postgres-inventory.md). |
> | Current status | E-03 **PASS**, E-04/E-05/E-06 **PASS** — `e-03-gl-rollback.json`, `e-04-gst-invoice.json`, `e-05-stock-entry-eway.json`, `e-06-gstr1.json` |
>
> The candidate stack files this file references
> (`Dockerfile.candidate-16.62.0`, `docker-compose.candidate.yml`,
> `bootstrap-site.candidate.sh`) have been **retired**; the single-stack rule
> in `infra/headless-erpnext/docker-compose.yml` forbids a second ERPNext
> stack. The A/B pair is now produced by swapping the **image** of the one
> stack, not by running a second stack.

**Status: FAIL (E-03). E-04's app-version incompatibility is RESOLVED by this pin.**

This file records the measurement of the **latest released v16** against both
gates, to establish that re-pinning cannot clear E-03 and to isolate exactly
which constraint each pin satisfies.

| Component | Value |
|---|---|
| image | `flowos/erpnext:candidate-16.62.0-ic` (base `frappe/erpnext:v16.62.0` @ `sha256:9126e46a87c021049d1a2db50c4725e22318861806fa02b8a9efc0567e37abf6`) |
| Frappe / ERPNext / india_compliance | **16.63.1 / 16.62.0** / 16.12.0 (`version-16`, commit `78587ee`) |
| database | PostgreSQL 16 (container `db`) |
| site | `frontend` (`db_type=postgres`), installed by `infra/headless-erpnext/bootstrap-site.candidate.sh` |
| `GST Settings.sandbox_mode` | `1` (confirmed read back by the probe) |
| stack | isolated project `flowos-erpnext-candidate`, port `8082`, own volumes |

## Result at a glance

| Gate | v16.21.1 (plan's pin) | v16.62.0 (latest released v16) |
|---|---|---|
| E-03 — Postgres GL rollback | **FAIL** — `GroupingError` | **FAIL** — **identical** `GroupingError` |
| E-04 — GST Sales Invoice | **FAIL** — `TypeError` (round-off signature) | **FAIL** — now blocked by the **same** `GroupingError` |
| `get_round_off_applicable_accounts` signature | 2 args (`company, account_list`) | **3 args** (`company, account_list, doc`) ✅ matches india_compliance |

## E-03 on v16.62.0 — identical failure

`probe1_gl_rollback.py` fails on its first check, exactly as on v16.21.1:

```
GroupingError: column "tabPeriod Closing Voucher.creation" must appear in the
GROUP BY clause or be used in an aggregate function

LINE 1: ...docstatus"= '1' AND "company"='GL Probe Co' ORDER BY "creation"...
                                                             ^
```

The `validate_against_pcv` call site in v16.62.0 is byte-identical to the
16.9.1 baseline:

```python
last_pcv_date = frappe.db.get_value(
    "Period Closing Voucher", {"docstatus": 1, "company": COMPANY}, [{"MAX": "period_end_date"}]
)
```

## E-04 on v16.62.0 — the india_compliance incompatibility is fixed

The `TypeError` from the pinned stack is **gone**. On v16.62.0:

- ERPNext defines `get_round_off_applicable_accounts(company, account_list, doc=None)`
  (`erpnext/controllers/taxes_and_totals.py:1458`)
- india_compliance calls `fetch_round_off_accounts(self.doc.company, [], self.doc)`
  (`india_compliance/gst_india/utils/taxes_controller.py:190`)

— the signatures now agree.

The probe demonstrates this by getting materially further. It **successfully
created every GST fixture** on the candidate stack:

```
company:       GST Probe Co
IGST account:  IGST - GST
tax template:  GST Probe IGST - GST
customer:      GST Probe Customer
item:          GST-STOCK
```

…before failing. On the pinned stack it never got past the tax-template step.

## The two blockers merge at v16.62.0

On v16.62.0 the GST probe now fails with the **same** `GroupingError` as Probe 1,
at the point where the Stock Entry tries to post its GL rows. That is the exact
signature of a single remaining defect: every GL-writing document on this
platform dies in `validate_against_pcv` before its rows are written.

So the constraint set is now unambiguous:

| Constraint | Requirement | Satisfied by |
|---|---|---|
| `india_compliance` 16.12.0 needs the 3-arg round-off helper | ERPNext **>= 16.24.0** | ✅ any tag ≥ v16.24.0, incl. v16.62.0 |
| Postgres PCV aggregate needs `order_by=None` | a **patched** ERPNext | ❌ **no released tag**, incl. v16.62.0; also not on `develop` |

**Raising the pin to the latest v16 clears E-04's app incompatibility and does
nothing for E-03.** There is no remaining released-image lever.

## Upstream status (re-verified on the live branches)

| Source | `order_by=None` on the PCV aggregate? |
|---|---|
| `frappe/erpnext` released tags v16.21.1 → v16.62.0 | **no** (all 7 sampled) |
| `frappe/erpnext@develop:erpnext/accounts/services/gl_validator.py` | **no** |
| `ili-ad/erpnext@fix-payment-ledger-postgres-groupby-v16:.../gl_validator.py` | **yes** |
| `frappe/frappe@version-16:frappe/database/database.py` (forced `ORDER BY creation`) | **still present** |
| `frappe/frappe@version-16:frappe/database/query.py` (guard `distinct or group_by`) | **still present** |

The live `version-16` branch of Frappe — the branch these images are built from —
still forces `ORDER BY "creation"` onto a bare aggregate and still only suppresses
it for `distinct`/`group_by` queries. There is no upstream fix to wait for.

## Conclusion

- **The plan's E-03 remedy is exhausted.** Upgrading the image cannot clear the
  gate; the newest released v16 fails identically.
- **The plan's pin has an additional defect the plan did not anticipate:**
  `v16.21.1` is below the `v16.24.0` floor required by `india_compliance`
  16.12.0. Any eventual working configuration must use **≥ v16.24.0**, and
  v16.62.0 is the natural candidate because it also carries the newest
  `india_compliance`-compatible core.
- **The only remaining remedy is to patch.** The upstream-maintainer-requested
  fork patch (`order_by=None` + the Payment Ledger CTE and
  `get_negative_outstanding_invoices` portability fixes) is the minimum
  sufficient change. It is SQL-portability only and valid on both databases.
- Applying it requires an explicit owner waiver of the handoff §1
  "unchanged ERPNext/Frappe core" constraint, recorded per the handoff's own
  "Stop for … required core changes. Obtain explicit continuation approval."

See `e-03-gl-rollback.json.md` for the full decision options.

## Reproduction

```bash
cd infra/headless-erpnext
docker compose -f docker-compose.candidate.yml build
docker compose -f docker-compose.candidate.yml up -d
DB_PASSWORD=admin ./bootstrap-site.candidate.sh frontend admin

docker compose -f docker-compose.candidate.yml exec -T backend bash -c \
  'cd /home/frappe/frappe-bench/sites && \
   /home/frappe/frappe-bench/env/bin/python -' \
  < ../../phase0/probes/probe1_gl_rollback.py
```
