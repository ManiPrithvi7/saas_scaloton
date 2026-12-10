# E-03 — complete PostgreSQL blocker inventory for ERPNext v16, and the patch that clears it

**Status: the inventory is COMPLETE, the patch is applied to the production
image, and E-03 / E-04 / E-05 / E-06 are measured PASS on it.**

This file supersedes the earlier "no released image can work" conclusion in
[`e-03-gl-rollback.json.md`](e-03-gl-rollback.json.md). That conclusion was
correct about *released images*, but it understated what a patch must contain.
Re-measuring the failure at runtime — rather than by reading source — changed
the picture in five ways:

1. The blocker is **six classes of construct**, not one, and only the first
   was known.
2. The upstream fix that the plan's premise relies on is **incomplete** and
   **branched from an older ERPNext**, so vendoring it as-is would not clear
   the gate.
3. A **single Frappe-layer change** covers the whole first class of failures,
   which is both smaller and more robust than fixing call sites one by one.
4. A **fifth construct lives in the client-owned `india_compliance` app**, and
   was only found after A–D were patched and the GSTR-1 gate could finally be
   exercised.
5. A **sixth class was found by a systematic static scan** rather than by
   running a report — and one of its sites (F1) sits directly on the
   reserve-governance critical path, while another (F9) is a **migration-time**
   blocker that `bench migrate` would have *skipped* rather than failed on.

The waiver that permits the patch is
[`docs/ADR-0002-postgres-portability-patch.md`](../../docs/ADR-0002-postgres-portability-patch.md).

| Component | Value |
|---|---|
| image under test | `flowos/erpnext:16.63.0-ic-pg1` (base `frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481`) |
| image digest | `sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b` |
| A/B baseline | `flowos/erpnext:16.63.0-ic`, digest `sha256:c0d4e4bc94f825c4100578b94097eca4e56cad41d34f70f7de56648e702be86f` (same base digest, patch not applied) |
| Frappe / ERPNext / india_compliance | 16.65.0 / 16.63.0 / 16.12.0 (`version-16`) |
| database | PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) (container `db`) |
| site | `frontend` (`db_type=postgres`) |
| stack | project `flowos-erpnext`, host port `8081` |
| patch | `infra/headless-erpnext/patches/postgres-portability/apply_patches.py` |

---

## Blocker A — Frappe forces `ORDER BY` onto a bare aggregate

### The mechanism

Two layers combine:

`frappe/database/database.py` (`get_values`):

```python
if order_by:
    order_by = "creation" if order_by == DefaultOrderBy else order_by
```

`frappe/database/query.py` (`Engine.execute`):

```python
if order_by:
    if not (
        self.is_postgres and is_select and (distinct or group_by)
    ):  # ignore in Postgres since order by fields need to appear in select distinct
        self.apply_order_by(order_by)
```

The guard suppresses the ordering only for `DISTINCT` and `GROUP BY` queries.
A bare aggregate — `[{"MAX": "period_end_date"}]` — is neither, so the forced
`ORDER BY "creation"` survives and PostgreSQL rejects it:

```
GroupingError: column "tabPeriod Closing Voucher.creation" must appear in the
GROUP BY clause or be used in an aggregate function

LINE 1: ...docstatus"= '1' AND "company"='GL Probe Co' ORDER BY "creation"...
                                                             ^
```

### Why it is fatal, not cosmetic

`validate_against_pcv` is called **unconditionally** on every GL write:

- `erpnext/accounts/general_ledger.py:451` — in `save_entries()`, for every
  GL entry, unless the voucher type *is* "Period Closing Voucher".
- `erpnext/accounts/general_ledger.py:771` — in `process_gl_entries()`.

There is no feature flag on the path. The same query also appears in the
**stock** path, called unconditionally on every stock-ledger write:

- `erpnext/stock/stock_ledger.py:135` → `stock_closing_entry.py:41`
  `get_closing_entry_for_closed_period()`.

So on PostgreSQL 16, **every** GL-writing and **every** stock-writing document
fails before its rows are written: Sales Invoice, Stock Entry, Payment Entry,
Purchase Invoice. That is why E-04/E-05/E-06 cannot be evaluated
independently of E-03.

### The three call sites (all identical, all broken)

| File | Line | Function |
|---|---|---|
| `erpnext/accounts/general_ledger.py` | 888 | `validate_against_pcv` |
| `erpnext/stock/doctype/stock_closing_entry/stock_closing_entry.py` | 41 | `get_closing_entry_for_closed_period` |
| `erpnext/stock/report/stock_and_account_value_comparison/stock_and_account_value_comparison.py` | 392 | report query |

### The upstream fix is incomplete

`frappe/erpnext#55640` was closed **without a merged fix**. The reporter's
patch lives on a fork branch, `ili-ad/erpnext@fix-payment-ledger-postgres-groupby-v16`,
and a maintainer asked for it to be rebased so a PR could be opened. It never
landed — `develop` is as unfixed as every release.

Inspecting that fork directly:

| Fork file | Contains the broken query? |
|---|---|
| `erpnext/accounts/services/gl_validator.py` | **fixed** — `order_by=None` added |
| `erpnext/stock/doctype/stock_closing_entry/stock_closing_entry.py` | **the query does not exist in the fork at all** |
| `erpnext/stock/report/stock_and_account_value_comparison/…py` | **the query does not exist in the fork at all** |

The fork is branched from an **older ERPNext**, before the stock-side lookups
were introduced. So vendoring the fork as-is fixes the accounts path and
leaves the stock path broken.

This was confirmed at runtime, not inferred: with only the accounts-side
`order_by=None` applied, the Stock Entry still failed —

```
File "erpnext/stock/stock_ledger.py", line 135, in validate_stock_frozen_by_closing_entry
File "erpnext/stock/doctype/stock_closing_entry/stock_closing_entry.py", line 40
GroupingError: column "tabPeriod Closing Voucher.creation" must appear in the
GROUP BY clause or be used in an aggregate function
```

### The fix applied

In the **Frappe query layer**, not at each ERPNext call site — so it covers
all three call sites today and any added later:

```python
has_aggregate = any(
    getattr(field, "is_aggregate", False) for field in (self.fields or [])
)
if not (
    self.is_postgres
    and is_select
    and (distinct or group_by or has_aggregate)
):
```

`pypika` aggregate functions (`Max`, `Sum`, …) expose `is_aggregate = True`,
and `Engine.parse_fields()` returns them as terms, so the guard can see them.

Semantically this is a no-op on MariaDB (the ordering is still applied there)
and correct on PostgreSQL: a bare aggregate has no meaningful row order, so
ordering it by `creation` was never meaningful in the first place.

---

## Blocker B — `QueryPaymentLedger` CTEs select non-grouped columns

```
File "erpnext/accounts/utils.py", line 2640, in query_for_outstanding
    self.voucher_outstandings = self.cte_query_voucher_amount_and_outstanding.run(as_dict=True)
psycopg2.errors.GroupingError: column "tabPayment Ledger Entry.account" must
appear in the GROUP BY clause or be used in an aggregate function
LINE 1: WITH vouchers AS (SELECT "account","voucher_type","voucher_n...
```

The `vouchers` CTE groups by `(voucher_type, voucher_no, party_type, party)`
but also selects `account`, `posting_date`, `due_date`, `currency`,
`cost_center` and `remarks` — none of which are in the GROUP BY and none of
which are aggregated. The `outstanding` CTE has the same problem for
`account`, `posting_date`, `due_date` and `currency`.

MariaDB accepts this (ERPNext does not enable `ONLY_FULL_GROUP_BY`);
PostgreSQL does not.

### The fix applied

Exactly the shape authored by the upstream reporter and reviewed by an
upstream maintainer: wrap the non-key columns in `Max(...)` and add `account`
to the GROUP BY.

```python
Max(ple.posting_date).as_("posting_date"),
Max(ple.due_date).as_("due_date"),
Max(ple.account_currency).as_("currency"),
Max(ple.cost_center).as_("cost_center"),
Sum(ple.amount).as_("amount"),
Sum(ple.amount_in_account_currency).as_("amount_in_account_currency"),
Max(ple.remarks).as_("remarks"),
...
.groupby(ple.account, ple.voucher_type, ple.voucher_no, ple.party_type, ple.party)
```

and for the `outstanding` CTE:

```python
.groupby(
    ple.account,
    ple.against_voucher_type,
    ple.against_voucher_no,
    ple.party_type,
    ple.party,
)
```

This is reached on the Sales Invoice submit path (`get_voucher_outstandings`),
so it is on the critical path for both the GST invoice and any reserve
settlement.

---

## Blocker C — MariaDB's `IF()` in `payment_entry.py`

`erpnext/accounts/doctype/payment_entry/payment_entry.py` uses MariaDB's
conditional function in two raw SQL statements:

```sql
if({rounded_total_field}, {rounded_total_field}, {grand_total_field}) as invoice_amount
```

PostgreSQL has no `IF()` outside PL/pgSQL:

```
UndefinedFunction: function if(numeric, numeric, numeric) does not exist
```

Four occurrences: three in `get_orders_to_be_billed()`, one in
`get_negative_outstanding_invoices()`.

### The fix applied

`coalesce(nullif(a, 0), b)`, which is exactly equivalent to MariaDB's
`IF(a, a, b)` for a numeric `a` (`a != 0` → `a`, otherwise → `b`) and is
valid on both databases.

---

## Blocker D — a double-quoted string literal in `payment_entry.py`

```sql
"{voucher_type}" as voucher_type, name as voucher_no, ...
```

In PostgreSQL, double quotes delimit an **identifier**, not a string, so this
reads as a column named `Sales Invoice`:

```
UndefinedColumn: column "Sales Invoice" does not exist
```

### The fix applied

Single quotes: `'{voucher_type}' as voucher_type`.

---

## Blocker E — `india_compliance`'s GSTR-1 queries select non-grouped columns

This one is **not in Frappe or ERPNext**. It is in the client-owned GST app,
`india_compliance` 16.12.0, and it only became reachable once A–D were patched
and the GSTR-1 gate could be exercised for the first time.

### The mechanism

`india_compliance/gst_india/utils/gstr_1/gstr_1_data.py`, class
`GSTR11A11BData`:

- `get_11A_query()` groups by `pe.name` but also selects `pe.place_of_supply`,
  `pe.base_paid_amount` and the `included_taxes` aggregate of a joined
  sub-query.
- `get_11B_query()` groups by `gl_entry.voucher_detail_no` but also selects
  `pe.place_of_supply`, `pe_ref.allocated_amount`, `pe.payment_type` and the
  two exchange rates used by a `CASE` expression.

Both queries then have **more columns added to the SELECT by their callers
after the GROUP BY has been set**:

| Caller | Adds to the SELECT |
|---|---|
| `gst_india/utils/gstr_1/gstr_1_books_map.py` → `prepare_advances_received_or_adjusted_data` | `pe.name`, `pe.party`, `pe.posting_date`, `pe.company_gstin` (+ `pe_ref.reference_name` for 11B) |
| `gst_india/utils/gstr3b/gstr3b_outward_data.py` → `get_advance_adjustment_invoices` | the same set |

And `GSTR1DocumentIssuedSummary.build_query()` groups by the document name and
then selects `is_return`, `is_debit_note`, `is_opening` and (through a join)
`gst_treatment`.

MariaDB accepts all of this: it infers functional dependency from the primary
key, and ERPNext does not enable `ONLY_FULL_GROUP_BY`. PostgreSQL does not
infer it, and rejects every one of these statements:

```
GroupingError: column "sq0.included_taxes" must appear in the GROUP BY clause
or be used in an aggregate function

GroupingError: column "tabPayment Entry.payment_type" must appear in the
GROUP BY clause or be used in an aggregate function

GroupingError: column "tabSales Invoice Item.gst_treatment" must appear in the
GROUP BY clause or be used in an aggregate function
```

Upstream `india-compliance@version-16` has the same defect — there is no
upstream fix to pull.

### The fix applied

Six exact-match replacements (E1–E6):

- **E1/E2** — add the ungrouped columns to the `GROUP BY` of the 11A/11B
  queries.
- **E3/E4** — in both callers, append the columns they select to the
  `GROUP BY` as well. pypika's `groupby()` **appends**, so the grouping set
  built inside `get_11A_query()`/`get_11B_query()` is preserved.
- **E5** — `build_query()`: `query.select(*additional_selects)` becomes
  `query.select(*additional_selects).groupby(*additional_selects)`.
- **E6** — the sales-invoice document-issued join groups by
  `sales_invoice_item.gst_treatment`.

Every added column is functionally dependent on the grouping key, so the
grouping granularity — and therefore the result set — is unchanged. The
statements remain valid on MariaDB too.

---

## Blocker F — `get_all(..., fields=[...], group_by=...)` selects non-grouped columns

### The mechanism

Frappe's ORM builds `SELECT <fields> ... GROUP BY <group_by>` without checking
that the selected columns are grouped. MariaDB accepts the result (it does not
enable `ONLY_FULL_GROUP_BY`) and takes an arbitrary row of each group to supply
the ungrouped values. PostgreSQL rejects the statement:

```
GroupingError: column "tabStock Ledger Entry.posting_date" must appear in the
GROUP BY clause or be used in an aggregate function
```

Blocker E is a special case of this — the GSTR-1 queries happen to be written
with pypika, where the `SELECT` and the `GROUP BY` are built separately — but
the ORM form is used all over ERPNext and `india_compliance`.

### How it was found

Blocker E was found by *running* a report. That only finds the sites the
probes happen to reach. The reserve-governance build then hit a `GroupingError`
on the **Stock Entry cancel** path, and that prompted a systematic scan
instead of another one-off fix.

The scanner (`phase0/scripts/scan_group_by.py` in the reserve harness) parses
every `get_all`/`get_list` call in the three installed apps that passes **both**
`fields` and `group_by`, and reports the selected columns that are neither
grouped nor aggregated. It returned **11 candidates**. Nine were real and are
patched as F1–F9:

| # | Site | Reached by |
|---|---|---|
| F1 | `erpnext/stock/stock_ledger.py` — `get_items_to_be_repost()` | **`Stock Entry.cancel()`** → `repost_future_sle_and_gle()`. Every reserve expiry, reassignment and rollback cancels or supersedes a Stock Entry, so this is the single most damaging site in the class. |
| F2 | `erpnext/accounts/doctype/journal_entry/journal_entry.py` | Journal Entry list (one row per entry, not per account row) |
| F3 | `erpnext/buying/doctype/request_for_quotation/request_for_quotation.py` | RFQ list |
| F4 | `erpnext/controllers/queries.py` | Blanket Order list |
| F5 | `erpnext/stock/report/stock_and_account_value_comparison/` — Stock Ledger query | Stock-vs-GL reconciliation report |
| F6 | same file — GL Entry query | same |
| F7 | `india_compliance/gst_india/overrides/subcontracting_transaction.py` — Subcontracting Receipt | job-work subcontracting (E-08 scope) |
| F8 | same file — Stock Entry | job-work subcontracting (E-08 scope) |
| F9 | `erpnext/patches/v12_0/repost_stock_ledger_entries_for_target_warehouse.py` | **`bench migrate` on every fresh site** |

Two of the eleven candidates are **not** patched, and the reasons are recorded
rather than glossed over:

- `erpnext/buying/doctype/purchase_receipt/purchase_receipt.py` is a **false
  positive**: its `group_by` is a backticked, table-qualified name, not a
  column list.
- `erpnext/patches/v15_0/refactor_closing_stock_balance.py` queries a DocType
  (`Closing Stock Balance`) that does not exist in v16, so the statement cannot
  execute; the patch is a no-op on this version.

### Why F9 is the most dangerous of the nine

`bench migrate` **skips** a failing patch instead of aborting. On an unpatched
image a newly created client site would therefore install with one migration
silently skipped and the failure recorded only in `tabPatch Log.skipped` — no
error, no non-zero exit, and a stock ledger that was never reposted for the
target warehouse. That is not an acceptable failure mode for a site about to
hold a client's stock.

Measured, on the unpatched image, by deleting the v12 patch's row from
`tabPatch Log` and re-running `bench migrate`:

```
Executing erpnext.patches.v12_0.repost_stock_ledger_entries_for_target_warehouse in probe.localhost
psycopg2.errors.GroupingError: column "tabUser Permission.is_default" must
appear in the GROUP BY clause or be used in an aggregate function
```

After the patch, a fresh site migration completes with `tabPatch Log.skipped`
empty.

### The fix applied

Seven sites (F1–F4, F7, F8) add each selected column to the `GROUP BY`. Every
added column is functionally dependent on the grouping key, so the grouping
granularity — and therefore the result set — is unchanged.

Two sites (F5, F6) need a **different** fix. They select the ledger row's
`name` alongside a `SUM()` grouped by the *voucher*:

```python
fields=["name", "voucher_type", "voucher_no",
        {"SUM": "stock_value_difference", "as": "stock_value"}, ...],
group_by="voucher_type, voucher_no",
```

`name` is the ledger row key and is **not** functionally dependent on the
voucher, so appending it to the `GROUP BY` would change the grouping
granularity and break the aggregation. Those two aggregate the key instead:

```python
fields=[{"MIN": "name", "as": "name"}, "voucher_type", "voucher_no", ...],
group_by="voucher_type, voucher_no, posting_date, posting_time",
```

which keeps exactly one row per voucher and preserves the sum.

One site (F9) drops the offending column from the `SELECT` instead, because
the patch never reads it:

```python
# before
fields=[{"COUNT": "*", "as": "p_count"}, "is_default", "user"]
# after
fields=[{"COUNT": "*", "as": "p_count"}, "user"]
```

The result set — one row per user with its permission count — is identical.

---

## Blast radius on this project

C and D are on the **Payment Entry** path, which is where reserve settlement
and advance-payment reconciliation live. They are therefore not academic for
this project — they are on the critical path of the feature being built, and
the plan never mentioned them.

| Blocker | Layer | Path it breaks | On this project's critical path? |
|---|---|---|---|
| A | Frappe | every GL write, every stock write | yes — all of it |
| B | ERPNext | Payment Ledger outstanding (Sales Invoice submit) | yes — invoice + settlement |
| C | ERPNext | Payment Entry order-to-bill / negative outstanding | yes — settlement |
| D | ERPNext | Payment Entry negative outstanding | yes — settlement |
| E | india_compliance (client-owned) | GSTR-1 books data, GSTR-3B outward advances | yes — GST compliance reporting |
| F | ERPNext core + india_compliance (client-owned) | **Stock Entry cancel** (reserve expiry / reassignment / rollback), Journal Entry list, RFQ list, Blanket Order list, Stock-vs-GL reconciliation report, **site migration**, job-work subcontracting | yes — F1 is on the reserve path itself, F9 on every new client site |

---

## How the patch is applied and audited

`infra/headless-erpnext/patches/postgres-portability/apply_patches.py` runs at
**image build time**, after the base image and `india_compliance` are in place.

Properties:

- **Exact-match only.** Every replacement is a literal byte-for-byte string.
  If the upstream source changes, the count no longer matches and the script
  **fails the build** rather than shipping an unpatched image.
- **Expected counts are explicit** (1 for A, B1, B2, D, E1–E6 and F1–F9;
  4 for C).
- **Post-conditions are verified** after patching: all patched files compile,
  the aggregate guard is present, the CTE rewrites are present, the
  `coalesce(nullif(...))` / quoted-literal counts are exactly as expected, and
  each of the six `india_compliance` rewrites and each of the nine blocker-F
  rewrites is present exactly once.
- **No business logic changes.** Every edit is SQL portability only, and every
  resulting statement is valid on MariaDB too — the same image runs on either
  database.

The patch is **23 exact-match replacements across 13 files in three apps**, in
six blocker classes (A, B1/B2, C, D, E1–E6, F1–F9).

The patch was dry-run against three different base images (`frappe 16.63.1`,
`frappe 16.65.0 / erpnext 16.62.0`, `frappe 16.65.0 / erpnext 16.63.0`) and
applied cleanly to all three, then applied for real to the production image.

The script is deliberately **left in the image** at `/tmp/apply_patches.py`:
it is the exact-match record of what was changed and can be re-run against the
image to prove the patch is still applied.

### The A/B pair

Both arms are built from the **same pinned base digest**; the patch is the
only variable.

| Arm | Build arg | Image digest | Patch detected by the probe | E-03 |
|---|---|---|---|---|
| Baseline | `APPLY_POSTGRES_PATCHES=0` | `sha256:c0d4e4bc94f825c4100578b94097eca4e56cad41d34f70f7de56648e702be86f` | `all_applied: false` | **FAIL** |
| Production | `APPLY_POSTGRES_PATCHES=1` | `sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b` | `all_applied: true` | **PASS** |

The probe **detects** the patch state by reading the patched files on disk, so
an evidence file cannot claim a patch state that was not actually in effect.

---

## Residual surface — what is NOT patched

`india_compliance` 16.12.0 contains **33 `.groupby(` sites**. The E-04 / E-05 /
E-06 probes exercise the GSTR-1 books-data path, the GSTR-1 item-wise invoice
query, the GSTR-1 document-issued query, the 11A/11B advance queries and the
GSTR-3B outward advance query — six of them, all now patched and measured.

The remaining sites are **not patched and are not claimed to work**. They are
listed here so the residual risk is bounded and visible rather than unknown:

| Area | Sites |
|---|---|
| `patches/` (one-time migration patches) | 3 |
| `gst_india/report/*` (ISD register, GST balance, API usage, BoE summary, advance detail) | 12 |
| `gst_india/overrides/payment_entry.py` | 2 |
| `gst_india/doctype/*` (purchase reconciliation tool, GST return log, invoice management system, bill of entry, GSTR-2 export) | 9 |
| `gst_india/utils/gstr3b/gstr3b_inward_data.py` | 1 |

Any screen that reaches one of these on PostgreSQL will raise a
`GroupingError` until it is patched the same way. The mitigation is structural
rather than exhaustive: the patch script fails the build on any source drift,
and each additional site is a single exact-match replacement in the same
mechanism.

---

## What the plan's premise should have said

The plan stated that `>= 16.21.1` "includes upstream Postgres `GROUP BY` fixes
for `validate_against_pcv` and `QueryPaymentLedger`". Measured reality:

| Plan's claim | Measured reality |
|---|---|
| a released tag fixes `validate_against_pcv` | **no released tag does**; the fix is on an unmerged fork only |
| a released tag fixes `QueryPaymentLedger` | **no**; same fork |
| the fix would be enough | **no** — the fork predates the stock-side lookups and leaves them broken |
| only two constructs are affected | **no** — six classes; four of them (C, D, E, F) were never mentioned, two of those (C, D) are on the Payment Entry path, E is in the client-owned GST app, and F includes a site-migration blocker that `bench migrate` would have *skipped* rather than failed on |
| raising the pin fixes it | **no** — the blockers are byte-identical in 16.9.1, 16.21.1, 16.62.0 and 16.63.0 |
| probing the gates is enough to find them all | **no** — E was found by running a report, F only by a static scan of every `get_all`/`get_list` call site |
