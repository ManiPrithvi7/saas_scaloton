# ADR-0002: PostgreSQL portability patch to Frappe/ERPNext v16 (waiver of §1 "unchanged core")

- **Status:** Accepted (2026-12-10). Explicit owner waiver of the handoff §1 "unchanged ERPNext/Frappe core" constraint, for a narrowly scoped, SQL-portability-only patch. **Amended 2026-12-10** to extend the same waiver to the client-owned `india_compliance` GST app (blocker E) — see §1.4 and D1. **Amended 2026-12-10 (second time)** to add blocker F, a sixth class of PostgreSQL-invalid `GROUP BY` sites found by a full static scan of the three installed apps and reached from the reserve-governance critical path — see §1.6 and D1.
- **Related:** `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md` §1 (unchanged-core constraint), §7 (stop-for-core-changes rule), `phase0/results/e-03c-postgres-inventory.md`, `infra/headless-erpnext/patches/postgres-portability/apply_patches.py`.
- **Supersedes:** the implicit assumption in the implementation plan that a released `frappe/erpnext` tag `>= 16.21.1` contains upstream PostgreSQL `GROUP BY` fixes for `validate_against_pcv` and `QueryPaymentLedger`.

---

## 1. Context

The plan locked PostgreSQL 16 as the ERPNext database and stated that the pin floor "`>= 16.21.1`" already included upstream PostgreSQL `GROUP BY` fixes. **That premise was measured and it is false.**

Measured on 2026-12-10, on PostgreSQL 16, against released `frappe/erpnext` images:

| Base image | Frappe | ERPNext | E-03 result |
|---|---|---|---|
| `v16.9.1` (baseline) | — | — | FAIL |
| `v16.21.1` | 16.20.0 | 16.21.1 | FAIL |
| `v16.62.0` (old manifest) | 16.63.1 | 16.62.0 | FAIL |
| `v16.62.0` (re-published) | 16.65.0 | 16.62.0 | FAIL |
| `v16.63.0` | 16.65.0 | 16.63.0 | FAIL |

No released tag fixes it. The upstream issue `frappe/erpnext#55640` was closed **without a merged fix**; `develop` is as unfixed as every release.

Re-measuring the failure at runtime — rather than by reading source — changed the picture in three ways:

1. **There are six distinct classes of PostgreSQL-invalid construct, not the two the plan named.**

   | # | Construct | Layer | Path it breaks |
   |---|---|---|---|
   | A | Frappe forces `ORDER BY "creation"` onto every `get_value()`; the suppression guard covers only `DISTINCT`/`GROUP BY`, not bare aggregates | `frappe/database/query.py` | **every** GL write and **every** stock-ledger write |
   | B | `QueryPaymentLedger`'s `vouchers`/`outstanding` CTEs select non-aggregated columns absent from their `GROUP BY` | `erpnext/accounts/utils.py` | Payment Ledger outstanding (Sales Invoice submit) |
   | C | MariaDB's `if(a, a, b)` | `erpnext/accounts/doctype/payment_entry/payment_entry.py` | order-to-bill / negative outstanding |
   | D | `"Sales Invoice"` as a double-quoted **identifier** | same | negative outstanding |
   | E | GSTR-1 queries select columns absent from their `GROUP BY` (blocker class, added 2026-12-10) | `india_compliance/gst_india/utils/gstr_1/*`, `.../gstr3b/*` | GSTR-1 books data, GSTR-3B outward advances |
   | F | `get_all(..., fields=[...], group_by=...)` selects columns that are neither grouped nor aggregated (blocker class, added 2026-12-10) | `erpnext/stock/stock_ledger.py`, `erpnext/accounts/doctype/journal_entry/`, `erpnext/buying/doctype/request_for_quotation/`, `erpnext/controllers/queries.py`, `erpnext/stock/report/stock_and_account_value_comparison/`, `erpnext/patches/v12_0/`, `india_compliance/gst_india/overrides/subcontracting_transaction.py` | **Stock Entry cancel** (reserve expiry / reassignment / rollback), Journal Entry list, RFQ list, Blanket Order list, Stock-vs-GL reconciliation report, site migration, job-work subcontracting |

   C and D are on the **Payment Entry** path, which is where reserve settlement lives. They were never mentioned in the plan and are on this project's critical path. E is in the client-owned GST app. F reaches the reserve-governance path directly.

2. **The upstream fork patch is insufficient.** The reporter's branch, `ili-ad/erpnext@fix-payment-ledger-postgres-groupby-v16`, fixes only the accounts path, and it is branched from an **older ERPNext** whose stock-side lookups do not exist yet. Verified at runtime: with only the accounts-side `order_by=None` applied, the Stock Entry still failed in `stock_closing_entry.py`. Vendoring the fork as-is would **not** clear the gate on v16.63.0.

3. **A single Frappe-layer change covers the whole first class.** Fixing A in the Frappe query engine rather than at each ERPNext call site covers all three of its call sites today and any added later.

### 1.4 A fifth blocker, in the client-owned GST app

After A–D were patched, the E-06 GSTR-1 gate surfaced a **fifth** PostgreSQL-invalid construct — this time inside `india_compliance` 16.12.0, the client-owned GST app, not in Frappe or ERPNext:

| # | Construct | Layer | Path it breaks |
|---|---|---|---|
| E | The GSTR-1 11A/11B queries select columns that are absent from their `GROUP BY`; MariaDB infers functional dependency from the primary key and accepts the query, PostgreSQL does not | `india_compliance/gst_india/utils/gstr_1/gstr_1_data.py` (and the two callers that add more columns to the SELECT after the GROUP BY is set) | GSTR-1 books data, GSTR-3B outward advances |

Measured error, on the patched A–D image:

```
GroupingError: column "sq0.included_taxes" must appear in the GROUP BY clause
or be used in an aggregate function
```

Upstream `india-compliance@version-16` has the same defect — there is no upstream fix to pull.

This is the most fragile possible place for a local patch, because the client owns that app and upgrades it on their own schedule. It is accepted anyway, under three controls:

1. The patch is applied by the **same** build-time script, which runs **after** `bench get-app` in the Dockerfile, so it always lands on the source that actually ships in the image.
2. It is an **exact-match** patch with expected occurrence counts, so a client app upgrade that moves the source **fails the image build** instead of silently dropping the fix.
3. The patch is **SQL portability only** and produces the same result set on MariaDB.

The residual risk is explicitly recorded rather than hidden: `india_compliance` contains 33 further `GROUP BY` sites that the E-04/E-05/E-06 probes do **not** exercise. Those are inventoried in `phase0/results/e-03c-postgres-inventory.md` §"Residual surface". They are not patched and not claimed to work.

### 1.6 A sixth blocker class, found by a full static scan

Blocker E was found by *running* a report. That is not a sufficient method: it only finds the sites the probes happen to reach. The reserve-governance build then found the next class by **failing at runtime** on the reserve path itself, and that failure prompted a systematic scan instead of another one-off fix.

The scan (`phase0/scripts/scan_group_by.py` in the reserve harness) parses every `get_all`/`get_list` call in the three installed apps that passes **both** `fields` and `group_by`, and reports the selected columns that are neither grouped nor aggregated. It returned 11 candidates. Nine were real and are now patched as F1–F9:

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

Two of the eleven candidates were **not** patched, and the reasons are recorded rather than glossed over:

- `erpnext/buying/doctype/purchase_receipt/purchase_receipt.py` is a **false positive**: its `group_by` is a backticked, table-qualified name, not a column list.
- `erpnext/patches/v15_0/refactor_closing_stock_balance.py` queries a DocType (`Closing Stock Balance`) that does not exist in v16, so the statement cannot execute; the patch is a no-op on this version.

F9 is a **migration-time** blocker and deserves separate emphasis. `bench migrate` **skips** a failing patch instead of aborting, so on an unpatched image a newly created client site would install with one migration silently skipped and the failure recorded only in `tabPatch Log`. That is not an acceptable failure mode for a site that is about to hold a client's stock, so F9 is patched. Re-running the migration on a fresh site after the patch confirms the v12 patch executes cleanly and `tabPatch Log.skipped` is empty.

Two sites in the class needed a **different** fix from the other seven: F5 and F6 select the ledger row's `name` alongside a `SUM()` grouped by the *voucher*. `name` is not functionally dependent on the voucher, so appending it to the `GROUP BY` would change the grouping granularity and break the aggregation. Those two aggregate `name` with `MIN()` instead, which keeps one row per voucher and preserves the sum. The other seven add the selected columns to the `GROUP BY`, which leaves the result set unchanged on MariaDB and PostgreSQL alike.

### 1.7 An alternative was measured and rejected

MariaDB was evaluated as an escape from the whole patch layer. It is strictly better upstream: `frappe/erpnext`'s CI runs `server-tests-mariadb.yml` on **every** PR, while `server-tests-postgres.yml` runs only on PRs labelled `postgres` and against `postgres:13.3`, not 16. All five blockers above are PostgreSQL-only, and C and D are literally MariaDB-only syntax.

The owner nevertheless chose to **stay on PostgreSQL** (2026-12-10), accepting a permanent patch layer across three independently-versioned codebases. This ADR records that decision's scope.
## 2. Decision

**Vendor a SQL-portability-only patch into the ERPNext image at build time**, and record this ADR as the explicit waiver of handoff §1's "unchanged ERPNext/Frappe core" constraint for that patch.

The patch lives in `infra/headless-erpnext/patches/postgres-portability/apply_patches.py` and is applied by the `Dockerfile` after the base image and `india_compliance` are in place.

### D1. The patch is SQL portability only

Every edit changes how a statement is expressed for PostgreSQL, never what it means:

| # | Before | After | Why it is equivalent |
|---|---|---|---|
| A | `ORDER BY "creation"` forced onto a bare aggregate | suppress the ordering when the select contains an aggregate | a bare aggregate has no meaningful row order; the ordering was never meaningful, and it is already suppressed for `DISTINCT`/`GROUP BY` |
| B1 | `ple.posting_date, ple.due_date, ple.account_currency, ple.cost_center, ple.remarks` selected raw | `Max(...)` around each; `ple.account` added to `GROUP BY` | the shape authored by the upstream reporter and reviewed by an upstream maintainer |
| B2 | same in the `outstanding` CTE | same | same |
| C | `if(a, a, b)` | `coalesce(nullif(a, 0), b)` | exactly equivalent for a numeric `a`: `a != 0` → `a`, otherwise → `b` |
| D | `"{voucher_type}" as voucher_type` | `'{voucher_type}' as voucher_type` | single quotes are a string literal in both engines; double quotes are an identifier in PostgreSQL only |
| E1/E2 | GSTR-1 11A/11B select `place_of_supply`, `base_paid_amount`, `included_taxes`, `allocated_amount`, `payment_type` and the exchange rates without grouping by them | add each of those columns to the `GROUP BY` | every added column is functionally dependent on the grouping key, so the grouping granularity — and therefore the result set — is unchanged |
| E3/E4 | the two callers of the 11A/11B queries add more columns to the `SELECT` after the `GROUP BY` is set | append the same columns to the `GROUP BY` (pypika's `groupby()` appends) | same: the caller selects exactly what it now groups by |
| E5/E6 | `GSTR1DocumentIssuedSummary.build_query()` groups by the document name and then selects `is_return`, `is_debit_note`, `is_opening` and `gst_treatment` | add each of those columns to the `GROUP BY` | same |
| F1–F4, F7, F8 | the query selects columns that are functionally dependent on the grouping key (a child row's `posting_date`, a voucher's `remark`, a pool's `company`) but groups only by the key | add each selected column to the `GROUP BY` | every added column is functionally dependent on the key, so the grouping granularity — and therefore the result set — is unchanged |
| F5, F6 | the query selects a ledger row's `name` **and** a `SUM()` grouped by the *voucher*; `name` is not functionally dependent on the voucher | aggregate the row key with `MIN(name)` instead of selecting it raw, and group by the voucher's date/time columns | keeps exactly one row per voucher, so the `SUM()` is unchanged; selecting `name` raw would have changed the grouping granularity and broken the aggregate |
| F9 | the migration selects `is_default`, which is not functionally dependent on the grouped `user` and is never read by the patch | drop `is_default` from the `SELECT` | the patch only reads `p_count` and `user`; the result set (one row per user with its permission count) is identical |

**Every resulting statement is valid on MariaDB too.** The same image runs on either database, so this decision does not foreclose a later switch to MariaDB.

No business logic, accounting semantics, permission model, data model, or DocType is touched.

### D1b. The waiver now covers the client-owned GST app

Blockers A–D are in Frappe and ERPNext, and the original waiver covered "unchanged ERPNext/Frappe core". Blocker E is in `india_compliance`. The owner extended the same waiver to that app for the same narrow scope: **SQL portability only, exact-match, build-fails-on-drift.** Nothing else in `india_compliance` is modified, and the app is installed from its own upstream branch (`version-16`) exactly as before.

The mitigation for the ownership risk is that a client-side upgrade of `india_compliance` cannot silently produce a broken image: the patch script re-runs at build time and fails the build if the upstream source moved.

Blocker F extends the same waiver a second time: two of its nine sites (F7, F8) are in `india_compliance`, and seven are in ERPNext core. The scope is identical and the same controls apply.

### D2. The patch fails the build if upstream moves

Every replacement is an exact, byte-for-byte string match with an **explicit expected occurrence count** (1 for A, B1, B2, D, E1–E6 and F1–F9; 4 for C). If upstream source changes such that a pattern no longer matches — or matches a different number of times — the patch script exits non-zero and **the image build fails**. An unpatched image cannot be shipped by accident.

After patching, the script verifies that all patched files compile and that each intended construct is present.

The patch was dry-run against three different base images (`frappe 16.63.1`, `frappe 16.65.0 / erpnext 16.62.0`, `frappe 16.65.0 / erpnext 16.63.0`) and applied cleanly to all three. It was then applied for real to the production image, and the resulting image was measured by the full probe suite.

### D2b. The patch scope is declared, not implied

The patch script itself is the inventory: **23 exact-match replacements across 13 files in three apps**, in six blocker classes. `phase0/results/e-03c-postgres-inventory.md` lists each one with the runtime error it fixes and the path it breaks.

The provenance block that every evidence file carries (`phase0/probes/_provenance.py`) detects the state of all 20 named fixes **from the running system** — it reads the patched files on disk, it does not take the operator's word for it. An evidence file therefore cannot claim a patch state that was not actually in effect.

### D3. The image carries its own audit record

`apply_patches.py` is deliberately left in the image at `/tmp/apply_patches.py`. It is the exact-match record of what was changed and can be re-run against the image to prove the patch is still applied.

### D4. The base image is pinned by digest, not by tag

These tags are **re-published**. Measured on 2026-12-10: `frappe/erpnext:v16.62.0` had been re-published 19 hours earlier and its Frappe had moved 16.63.1 → 16.65.0 while its ERPNext stayed at 16.62.0 — a Frappe/ERPNext version skew inside a tag that claims to be a matched release. A tag alone is not a pin.

The Dockerfile therefore pins:

```
frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481
```

ERPNext 16.63.0 + Frappe 16.65.0 — the latest released v16, properly paired.

### D5. An unpatched baseline image exists only for the A/B evidence

`APPLY_POSTGRES_PATCHES=0` builds `flowos/erpnext:16.63.0-ic` from the **same pinned digest**. It exists solely to produce the E-03 A/B pair — identical base, identical everything, the patch as the only variable. **It must never be deployed.**

## 3. Consequences

### Accepted

- The ERPNext core is no longer byte-identical to upstream. Any future Frappe/ERPNext upgrade re-runs the patch script; a mismatch is a **build failure**, not a silent regression.
- The client-owned `india_compliance` app is no longer byte-identical to upstream either, for blocker E only. A client-side app upgrade re-runs the patch script; a mismatch is a **build failure**, not a silent regression.
- The patch must be re-validated whenever the base digest changes.
- Two extra constructs (C, D) that the plan never named had to be fixed; they were on the reserve-settlement critical path.
- A fifth construct (E) had to be fixed inside the client-owned GST app. The app now carries a local patch that must be re-applied on every client upgrade of `india_compliance`.
- A sixth construct (F) had to be fixed across ERPNext core and the client-owned GST app. **F1 is on the reserve-governance critical path**: without it, cancelling any submitted Stock Entry with ledger rows raises a `GroupingError`, which kills every reserve expiry, reassignment and rollback. **F9 is a migration-time blocker**: `bench migrate` skips a failing patch instead of aborting, so an unpatched image would create client sites with a silently skipped migration.
- **33 further `GROUP BY` sites inside `india_compliance` are not exercised by the Phase 0 probes and are not patched.** They are inventoried in `phase0/results/e-03c-postgres-inventory.md`. Any screen that reaches them on PostgreSQL will raise a `GroupingError` until each is patched. This is an accepted, bounded, and documented residual — not an unknown.

### Rejected

| Option | Why rejected |
|---|---|
| Stay on MariaDB | violates the plan's locked input `ERPNext database = PostgreSQL 16`; the entire E-03…E-06 probe suite would have to be re-measured against MariaDB, and the FlowOS application database is Postgres regardless. **Re-measured on 2026-12-10 and re-offered to the owner; the owner chose to stay on PostgreSQL.** See §1.7. |
| Stay blocked | freezes all Phase 1+ DocType/UI work indefinitely behind a defect that has a small, understood, auditable fix |
| Vendor the upstream fork branch as-is | measured to be **insufficient** on v16.63.0 — it predates the stock-side lookups and leaves them broken |
| Patch each ERPNext call site individually | three sites today, more tomorrow; a Frappe-layer fix is smaller and covers future call sites |
| Silently ship an unpatched image if the patch fails to apply | unacceptable for a gate that decides whether the platform can run at all — hence D2 |

### Neutral

- If upstream merges an equivalent fix, the patch becomes redundant but harmless: the exact-match build failure makes it impossible to miss, and the fix can then be dropped deliberately in a follow-up ADR.

## 4. Verification

The gate is closed on measurement, not on assertion. The A/B pair and the downstream gate results are recorded in `phase0/results/`:

| Evidence | File |
|---|---|
| Complete blocker inventory and mechanism | `phase0/results/e-03c-postgres-inventory.md` |
| E-03 FAIL on the pinned base, unpatched (A/B arm) | `phase0/results/e-03-gl-rollback-unpatched.json` |
| E-03 PASS on the pinned base, patched | `phase0/results/e-03-gl-rollback.json` |
| E-04 GST Sales Invoice submit | `phase0/results/e-04-gst-invoice.json` |
| E-05 Stock Entry / e-Way Bill path | `phase0/results/e-05-stock-entry-eway.json` |
| E-06 GSTR-1 report query | `phase0/results/e-06-gstr1.json` |
| E-07 worker / scheduler / cron observations | `phase0/results/e-07-workers.json` |

The A/B pair is produced from the **same pinned base digest** with the patch as the only variable:

| Arm | Image | Image digest | Patch detected | E-03 |
|---|---|---|---|---|
| Baseline | `flowos/erpnext:16.63.0-ic` | `sha256:c0d4e4bc94f825c4100578b94097eca4e56cad41d34f70f7de56648e702be86f` | `all_applied: false` | **FAIL** — `GroupingError` on `tabPeriod Closing Voucher.creation` |
| Production | `flowos/erpnext:16.63.0-ic-pg1` | `sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b` | `all_applied: true` | **PASS** |
