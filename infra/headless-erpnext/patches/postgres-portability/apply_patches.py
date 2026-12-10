#!/usr/bin/env python3
"""PostgreSQL portability patch for Frappe v16 / ERPNext v16 on PostgreSQL 16.

WHY THIS EXISTS
---------------
ERPNext v16 targets MariaDB. Five constructs in it (and in the client-owned
`india_compliance` GST app) are invalid on PostgreSQL and break the
reserve-governance and GST paths. All five were reproduced at runtime on
PostgreSQL 16, not inferred from source reading:

  A. frappe/database/query.py
     Frappe forces `ORDER BY "creation"` onto every get_value()/get_values()
     call, and only suppresses it for DISTINCT/GROUP BY queries. A bare
     aggregate such as [{"MAX": "period_end_date"}] is neither, so the forced
     ORDER BY survives and PostgreSQL rejects it:
         GroupingError: column "tabPeriod Closing Voucher.creation" must
         appear in the GROUP BY clause or be used in an aggregate function

     This is hit UNCONDITIONALLY on every GL write
     (general_ledger.py:451, :771) and on every stock-ledger write
     (stock_ledger.py:135), so every Sales Invoice, Stock Entry, Payment
     Entry and Purchase Invoice dies before its rows are written.

     The fix is applied in the Frappe query layer rather than at each ERPNext
     call site, because there are at least three call sites and more may be
     added:
         erpnext/accounts/general_ledger.py:888
         erpnext/stock/doctype/stock_closing_entry/stock_closing_entry.py:41
         erpnext/stock/report/stock_and_account_value_comparison/
             stock_and_account_value_comparison.py:392

     The upstream issue's patch (frappe/erpnext#55640) fixes only the first
     one, and only on a fork branched from an older ERPNext whose stock path
     did not contain the query at all - so it does not clear the gate on
     v16.62.0. Verified at runtime.

  B. erpnext/accounts/utils.py - QueryPaymentLedger
     The `vouchers` and `outstanding` CTEs select non-aggregated columns
     (account, posting_date, due_date, currency, cost_center, remarks) that
     are absent from their GROUP BY. MariaDB accepts this; PostgreSQL raises:
         GroupingError: column "tabPayment Ledger Entry.account" must appear
         in the GROUP BY clause or be used in an aggregate function
     Fix as authored by the upstream reporter and reviewed by an upstream
     maintainer: wrap the non-key columns in Max(...) and add `account` to the
     GROUP BY.

  C. erpnext/accounts/doctype/payment_entry/payment_entry.py
     `if(a, a, b)` is MariaDB's conditional function and does not exist in
     PostgreSQL:
         UndefinedFunction: function if(numeric, numeric, numeric) does not exist
     Fixed with `coalesce(nullif(a, 0), b)`, which is exactly equivalent
     (a != 0 -> a, otherwise b) and valid on both databases.

  D. erpnext/accounts/doctype/payment_entry/payment_entry.py
     `"{voucher_type}" as voucher_type` uses double quotes, which PostgreSQL
     reads as an IDENTIFIER, not a string literal:
         UndefinedColumn: column "Sales Invoice" does not exist
     Fixed with single quotes.

  E. india_compliance/gst_india/utils/gstr_1/gstr_1_data.py
     The GSTR-1 11A/11B queries select columns that are absent from their
     GROUP BY. MariaDB infers functional dependency from the primary key and
     accepts the query; PostgreSQL does not:
         GroupingError: column "sq0.included_taxes" must appear in the GROUP
         BY clause or be used in an aggregate function

     11A groups by `pe.name` but also selects `pe.place_of_supply`,
     `pe.base_paid_amount` and the `included_taxes` aggregate of the joined
     sub-query. 11B groups by `gl_entry.voucher_detail_no` but also selects
     `pe.place_of_supply`, `pe_ref.allocated_amount`, `pe.payment_type` and
     the two exchange rates used by the CASE expression.

     Fixed by adding those columns to the GROUP BY. The grouping granularity
     does not change (the added columns are constant within each group
     because they are functionally dependent on the grouping key), so the
     result set is identical on MariaDB and PostgreSQL.

     The two callers of get_11A_query()/get_11B_query() - the GSTR-1 books
     map and the GSTR-3B outward data - add further columns to the SELECT
     after the GROUP BY has been set. Those callers are patched too, so that
     everything they select is also grouped by.

SCOPE AND SAFETY
----------------
* Every change is SQL-portability only. No business logic, no accounting
  semantics, no data model change.
* All changes are valid on MariaDB too, so the same image runs on either
  database.
* Every replacement is an EXACT string match. If the upstream source does not
  match byte for byte, this script FAILS the image build rather than silently
  shipping an unpatched image.
* Blockers A-D are in `frappe` and `erpnext`. Blocker E is in
  `india_compliance`, the client-owned GST app. That app is installed by this
  Dockerfile BEFORE this script runs, so the patch is applied to the exact
  source that ships in the image, and the build fails if the app's source has
  moved. A client-side app upgrade therefore cannot silently drop the fix:
  it either re-applies the patch or fails the build.

Usage:  python3 apply_patches.py <bench-path>
        e.g. python3 apply_patches.py /home/frappe/frappe-bench
"""

import os
import sys

BENCH = (sys.argv[1] if len(sys.argv) > 1 else "/home/frappe/frappe-bench").rstrip("/")
APPS = f"{BENCH}/apps"

FRAPPE_QUERY = f"{APPS}/frappe/frappe/database/query.py"
ERPNEXT_UTILS = f"{APPS}/erpnext/erpnext/accounts/utils.py"
PAYMENT_ENTRY = f"{APPS}/erpnext/erpnext/accounts/doctype/payment_entry/payment_entry.py"
IC_GSTR1_DATA = (
    f"{APPS}/india_compliance/india_compliance/gst_india/utils/gstr_1/gstr_1_data.py"
)
IC_GSTR1_BOOKS_MAP = (
    f"{APPS}/india_compliance/india_compliance/gst_india/utils/gstr_1/gstr_1_books_map.py"
)
IC_GSTR3B_OUTWARD = (
    f"{APPS}/india_compliance/india_compliance/gst_india/utils/gstr3b/gstr3b_outward_data.py"
)

# --------------------------------------------------------------------------
# A. Frappe query layer: do not order an aggregate select on PostgreSQL.
# --------------------------------------------------------------------------
A_OLD = """\t\tif order_by:
\t\t\tif not (
\t\t\t\tself.is_postgres and is_select and (distinct or group_by)
\t\t\t):  # ignore in Postgres since order by fields need to appear in select distinct
"""

A_NEW = """\t\tif order_by:
\t\t\t# A select that contains an aggregate function (e.g. MAX(...)) and has
\t\t\t# no GROUP BY cannot legally be ordered by a non-grouped column in
\t\t\t# PostgreSQL. Frappe forces a default "ORDER BY creation" on
\t\t\t# get_value()/get_values(), which made every bare-aggregate lookup
\t\t\t# fail with:
\t\t\t#   GroupingError: column "tabX.creation" must appear in the GROUP BY
\t\t\t#   clause or be used in an aggregate function
\t\t\t# Suppress the ordering for aggregate selects, exactly as it is
\t\t\t# already suppressed for DISTINCT and GROUP BY queries.
\t\t\thas_aggregate = any(
\t\t\t\tgetattr(field, "is_aggregate", False) for field in (self.fields or [])
\t\t\t)
\t\t\tif not (
\t\t\t\tself.is_postgres
\t\t\t\tand is_select
\t\t\t\tand (distinct or group_by or has_aggregate)
\t\t\t):  # ignore in Postgres since order by fields need to appear in select distinct
"""

# --------------------------------------------------------------------------
# B. QueryPaymentLedger CTEs (upstream reviewer-approved shape).
# --------------------------------------------------------------------------
B1_OLD = """\t\t\t\tple.posting_date,
\t\t\t\tple.due_date,
\t\t\t\tple.account_currency.as_("currency"),
\t\t\t\tple.cost_center.as_("cost_center"),
\t\t\t\tSum(ple.amount).as_("amount"),
\t\t\t\tSum(ple.amount_in_account_currency).as_("amount_in_account_currency"),
\t\t\t\tple.remarks,
\t\t\t)
\t\t\t.where(ple.delinked == 0)
\t\t\t.where(Criterion.all(filter_on_voucher_no))
\t\t\t.where(Criterion.all(self.common_filter))
\t\t\t.where(Criterion.all(self.dimensions_filter))
\t\t\t.where(Criterion.all(self.voucher_posting_date))
\t\t\t.groupby(ple.voucher_type, ple.voucher_no, ple.party_type, ple.party)
"""

B1_NEW = """\t\t\t\tMax(ple.posting_date).as_("posting_date"),
\t\t\t\tMax(ple.due_date).as_("due_date"),
\t\t\t\tMax(ple.account_currency).as_("currency"),
\t\t\t\tMax(ple.cost_center).as_("cost_center"),
\t\t\t\tSum(ple.amount).as_("amount"),
\t\t\t\tSum(ple.amount_in_account_currency).as_("amount_in_account_currency"),
\t\t\t\tMax(ple.remarks).as_("remarks"),
\t\t\t)
\t\t\t.where(ple.delinked == 0)
\t\t\t.where(Criterion.all(filter_on_voucher_no))
\t\t\t.where(Criterion.all(self.common_filter))
\t\t\t.where(Criterion.all(self.dimensions_filter))
\t\t\t.where(Criterion.all(self.voucher_posting_date))
\t\t\t.groupby(ple.account, ple.voucher_type, ple.voucher_no, ple.party_type, ple.party)
"""

B2_OLD = """\t\t\t\tple.posting_date,
\t\t\t\tple.due_date,
\t\t\t\tple.account_currency.as_("currency"),
\t\t\t\tSum(ple.amount).as_("amount"),
\t\t\t\tSum(ple.amount_in_account_currency).as_("amount_in_account_currency"),
\t\t\t)
\t\t\t.where(ple.delinked == 0)
\t\t\t.where(Criterion.all(filter_on_against_voucher_no))
\t\t\t.where(Criterion.all(self.common_filter))
\t\t\t.groupby(ple.against_voucher_type, ple.against_voucher_no, ple.party_type, ple.party)
"""

B2_NEW = """\t\t\t\tMax(ple.posting_date).as_("posting_date"),
\t\t\t\tMax(ple.due_date).as_("due_date"),
\t\t\t\tMax(ple.account_currency).as_("currency"),
\t\t\t\tSum(ple.amount).as_("amount"),
\t\t\t\tSum(ple.amount_in_account_currency).as_("amount_in_account_currency"),
\t\t\t)
\t\t\t.where(ple.delinked == 0)
\t\t\t.where(Criterion.all(filter_on_against_voucher_no))
\t\t\t.where(Criterion.all(self.common_filter))
\t\t\t.groupby(
\t\t\t\tple.account,
\t\t\t\tple.against_voucher_type,
\t\t\t\tple.against_voucher_no,
\t\t\t\tple.party_type,
\t\t\t\tple.party,
\t\t\t)
"""

# --------------------------------------------------------------------------
# C + D. payment_entry.py raw SQL.
# --------------------------------------------------------------------------
C_OLD = "if({rounded_total_field}, {rounded_total_field}, {grand_total_field})"
C_NEW = "coalesce(nullif({rounded_total_field}, 0), {grand_total_field})"

D_OLD = '"{voucher_type}" as voucher_type'
D_NEW = "'{voucher_type}' as voucher_type"

# --------------------------------------------------------------------------
# E. india_compliance GSTR-1 11A/11B: group by every selected column.
# --------------------------------------------------------------------------
E1_OLD = """            .select(
                (self.pe.base_paid_amount - IfNull(included_taxes_query.included_taxes, 0)).as_(
                    "taxable_value"
                )
            )
            .groupby(self.pe.name)
        )
"""

E1_NEW = """            .select(
                (self.pe.base_paid_amount - IfNull(included_taxes_query.included_taxes, 0)).as_(
                    "taxable_value"
                )
            )
            .groupby(
                self.pe.name,
                self.pe.place_of_supply,
                self.pe.base_paid_amount,
                included_taxes_query.included_taxes,
            )
        )
"""

E2_OLD = """            .select((self.pe_ref.allocated_amount * get_payment_exchange_rate(self.pe)).as_("taxable_value"))
            .groupby(self.gl_entry.voucher_detail_no)
        )
"""

E2_NEW = """            .select((self.pe_ref.allocated_amount * get_payment_exchange_rate(self.pe)).as_("taxable_value"))
            .groupby(
                self.gl_entry.voucher_detail_no,
                self.pe.place_of_supply,
                self.pe.payment_type,
                self.pe_ref.allocated_amount,
                self.pe.source_exchange_rate,
                self.pe.target_exchange_rate,
            )
        )
"""

# --------------------------------------------------------------------------
# E3 + E4. The two callers of get_11A_query()/get_11B_query() add more
# columns to the SELECT after the query builder has already been given its
# GROUP BY. Those columns are functionally dependent on the grouping key, so
# they are added to the GROUP BY as well. pypika's groupby() APPENDS, so the
# GROUP BY set inside get_11A_query()/get_11B_query() is preserved.
# --------------------------------------------------------------------------
E3_OLD = """        query = query.select(*fields)
        data = query.run(as_dict=True)
"""

E3_NEW = """        query = query.select(*fields).groupby(*fields)
        data = query.run(as_dict=True)
"""

E4_OLD = """            query = getattr(advance_data, method)().select(*fields)
            data = query.run(as_dict=True)
"""

E4_NEW = """            query = getattr(advance_data, method)().select(*fields).groupby(*fields)
            data = query.run(as_dict=True)
"""

# --------------------------------------------------------------------------
# E5 + E6. GSTR1DocumentIssuedSummary.build_query() groups by the document
# name and then adds more columns to the SELECT. Same defect, same shape.
# --------------------------------------------------------------------------
E5_OLD = """        if additional_selects:
            query = query.select(*additional_selects)
"""

E5_NEW = """        if additional_selects:
            query = query.select(*additional_selects).groupby(*additional_selects)
"""

E6_OLD = """        return (
            query.join(self.sales_invoice_item)
            .on(self.sales_invoice.name == self.sales_invoice_item.parent)
            .select(
                self.sales_invoice_item.gst_treatment,
            )
        )
"""

E6_NEW = """        return (
            query.join(self.sales_invoice_item)
            .on(self.sales_invoice.name == self.sales_invoice_item.parent)
            .select(
                self.sales_invoice_item.gst_treatment,
            )
            .groupby(self.sales_invoice_item.gst_treatment)
        )
"""

PATCHES = [
    # (label, path, [(old, new, expected_count), ...])
    ("A  frappe query layer: aggregate selects are not ordered", FRAPPE_QUERY, [(A_OLD, A_NEW, 1)]),
    ("B1 erpnext QueryPaymentLedger: vouchers CTE group by", ERPNEXT_UTILS, [(B1_OLD, B1_NEW, 1)]),
    ("B2 erpnext QueryPaymentLedger: outstanding CTE group by", ERPNEXT_UTILS, [(B2_OLD, B2_NEW, 1)]),
    (
        "C  payment_entry: MariaDB IF() -> coalesce/nullif",
        PAYMENT_ENTRY,
        # 3 in get_orders_to_be_billed, 1 in get_negative_outstanding_invoices
        [(C_OLD, C_NEW, 4)],
    ),
    (
        "D  payment_entry: double-quoted literal -> string literal",
        PAYMENT_ENTRY,
        [(D_OLD, D_NEW, 1)],
    ),
    ("E1 india_compliance GSTR-1 11A: group by selected columns", IC_GSTR1_DATA, [(E1_OLD, E1_NEW, 1)]),
    ("E2 india_compliance GSTR-1 11B: group by selected columns", IC_GSTR1_DATA, [(E2_OLD, E2_NEW, 1)]),
    (
        "E3 india_compliance GSTR-1 books map: group by the extra selected columns",
        IC_GSTR1_BOOKS_MAP,
        [(E3_OLD, E3_NEW, 1)],
    ),
    (
        "E4 india_compliance GSTR-3B outward: group by the extra selected columns",
        IC_GSTR3B_OUTWARD,
        [(E4_OLD, E4_NEW, 1)],
    ),
    (
        "E5 india_compliance GSTR-1 document issued: group by the extra selects",
        IC_GSTR1_DATA,
        [(E5_OLD, E5_NEW, 1)],
    ),
    (
        "E6 india_compliance GSTR-1 document issued: group by gst_treatment",
        IC_GSTR1_DATA,
        [(E6_OLD, E6_NEW, 1)],
    ),
]


def main():
    print("=" * 74)
    print("Applying PostgreSQL portability patches to", BENCH)
    print("=" * 74)

    failures = []

    for label, path, replacements in PATCHES:
        if not os.path.exists(path):
            failures.append(f"{label}: file not found: {path}")
            continue

        with open(path, encoding="utf-8") as f:
            content = f.read()

        for old, new, expected in replacements:
            count = content.count(old)
            if count == 0:
                failures.append(
                    f"{label}: pattern not found in {os.path.basename(path)}. "
                    f"The upstream source changed; refusing to build an "
                    f"unpatched image."
                )
                continue
            if count != expected:
                failures.append(
                    f"{label}: pattern matched {count} times in "
                    f"{os.path.basename(path)}; expected {expected}."
                )
                continue
            content = content.replace(old, new)

        with open(path, "w", encoding="utf-8") as f:
            f.write(content)

        print(f"  ok  {label}")

    print()
    if failures:
        print("PATCHING FAILED:")
        for failure in failures:
            print("  !!", failure)
        print()
        print("Refusing to continue. The image build must fail.")
        return 1

    print("All patches applied.")

    # Prove the result compiles and that the intended constructs are present.
    print()
    print("Verifying...")
    import py_compile

    for _, path, _ in PATCHES:
        try:
            py_compile.compile(path, doraise=True)
        except Exception as exc:
            print(f"  !! {path} does not compile: {exc}")
            return 1
    print("  ok  all patched files compile")

    with open(FRAPPE_QUERY, encoding="utf-8") as f:
        q = f.read()
    assert "has_aggregate" in q, "frappe query patch did not land"
    print("  ok  frappe query layer guards aggregate selects")

    with open(ERPNEXT_UTILS, encoding="utf-8") as f:
        u = f.read()
    assert "Max(ple.remarks).as_(\"remarks\")" in u, "erpnext B1 did not land"
    assert "Max(ple.posting_date).as_(\"posting_date\")" in u, "erpnext B2 did not land"
    print("  ok  QueryPaymentLedger CTEs group by every selected column")

    with open(PAYMENT_ENTRY, encoding="utf-8") as f:
        p = f.read()
    assert C_OLD not in p, "erpnext C did not land"
    assert D_OLD not in p, "erpnext D did not land"
    assert p.count(C_NEW) == 4, f"expected 4 coalesce/nullif rewrites, found {p.count(C_NEW)}"
    assert p.count(D_NEW) == 1, "expected 1 voucher_type literal rewrite"
    print("  ok  payment_entry raw SQL is PostgreSQL-valid")

    with open(IC_GSTR1_DATA, encoding="utf-8") as f:
        g = f.read()
    assert E1_OLD not in g, "india_compliance E1 did not land"
    assert E2_OLD not in g, "india_compliance E2 did not land"
    assert g.count(E1_NEW) == 1, "expected exactly one patched GSTR-1 11A query"
    assert g.count(E2_NEW) == 1, "expected exactly one patched GSTR-1 11B query"
    assert g.count(E5_NEW) == 1, "expected exactly one patched GSTR-1 document-issued query"
    assert g.count(E6_NEW) == 1, "expected exactly one patched GSTR-1 document-issued join"
    print("  ok  india_compliance GSTR-1 11A/11B group by every selected column")

    with open(IC_GSTR1_BOOKS_MAP, encoding="utf-8") as f:
        b = f.read()
    assert E3_OLD not in b, "india_compliance E3 did not land"
    assert b.count(E3_NEW) == 1, "expected exactly one patched GSTR-1 books-map query"

    with open(IC_GSTR3B_OUTWARD, encoding="utf-8") as f:
        o = f.read()
    assert E4_OLD not in o, "india_compliance E4 did not land"
    assert o.count(E4_NEW) == 1, "expected exactly one patched GSTR-3B outward query"
    print("  ok  india_compliance GSTR-1/GSTR-3B callers group by what they select")

    return 0


if __name__ == "__main__":
    sys.exit(main())
