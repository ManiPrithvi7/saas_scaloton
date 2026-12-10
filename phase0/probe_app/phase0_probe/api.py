"""Phase 0 probe endpoints (throwaway).

Every endpoint is whitelisted and authenticated. Nothing here is imported by
FlowOS, and the app must never be installed in a release image.

The probe is deliberately split into separate HTTP calls so each readback opens
a fresh request/connection, and the injected-failure call proves that an
uncaught exception rolls the whole request back.
"""

import frappe
from frappe.utils import flt, nowdate

COMPANY = "Probe Co"
ABBR = "PC"
ITEM = "PROBE-STOCK"
WAREHOUSE_A = "Probe A"
WAREHOUSE_B = "Probe B"
GSTIN = "27AAAPL1234C1ZE"
COMPANY_GST_CATEGORY = "Registered Regular"


# --------------------------------------------------------------------------
# Setup
# --------------------------------------------------------------------------


def _ensure_masters() -> None:
    """Install the native masters a bare `bench new-site` omits."""
    from erpnext.setup.setup_wizard.operations import install_fixtures

    if not (
        frappe.db.exists("UOM", "Kg")
        and frappe.db.exists("Item Group", "All Item Groups")
        and frappe.db.exists("Warehouse Type", "Transit")
        and frappe.db.exists("Stock Entry Type", "Material Issue")
    ):
        install_fixtures.install(country="India")

    today = nowdate()
    if not frappe.db.exists(
        "Fiscal Year",
        {"year_start_date": ("<=", today), "year_end_date": (">=", today)},
    ):
        frappe.get_doc(
            {
                "doctype": "Fiscal Year",
                "year": "2026-2027",
                "year_start_date": "2026-04-01",
                "year_end_date": "2027-03-31",
            }
        ).insert()


def _ensure_company() -> None:
    if not frappe.db.exists("Company", COMPANY):
        frappe.get_doc(
            {
                "doctype": "Company",
                "company_name": COMPANY,
                "abbr": ABBR,
                "country": "India",
                "default_currency": "INR",
                "chart_of_accounts": "India - Chart of Accounts",
                "create_chart_of_accounts_based_on": "Standard Template",
                "enable_perpetual_inventory": 1,
                "gstin": GSTIN,
                "gst_category": COMPANY_GST_CATEGORY,
                "default_gst_rate": "18.0",
            }
        ).insert()

    company = frappe.get_doc("Company", COMPANY)
    changed = False
    if not company.enable_perpetual_inventory:
        company.enable_perpetual_inventory = 1
        changed = True
    if not company.default_inventory_account:
        company.update_default_account = 1
        company.set_default_accounts()
        changed = True
    if changed:
        company.save()


def _warehouse_root() -> str:
    name = frappe.db.get_value(
        "Warehouse", {"company": COMPANY, "warehouse_name": "All Warehouses"}, "name"
    )
    if not name:
        frappe.throw("All Warehouses not created for Probe Co")
    return name


def _ensure_warehouses() -> None:
    root = _warehouse_root()
    for warehouse_name in (WAREHOUSE_A, WAREHOUSE_B):
        if frappe.db.exists(
            "Warehouse", {"company": COMPANY, "warehouse_name": warehouse_name}
        ):
            continue
        frappe.get_doc(
            {
                "doctype": "Warehouse",
                "warehouse_name": warehouse_name,
                "company": COMPANY,
                "parent_warehouse": root,
            }
        ).insert()


def _ensure_item() -> None:
    if frappe.db.exists("Item", ITEM):
        return
    frappe.get_doc(
        {
            "doctype": "Item",
            "item_code": ITEM,
            "item_name": "Probe Stock",
            "item_group": "Products",
            "stock_uom": "Kg",
            "is_stock_item": 1,
            "valuation_method": "FIFO",
        }
    ).insert()


def _warehouse(name: str) -> str:
    return frappe.db.get_value(
        "Warehouse", {"company": COMPANY, "warehouse_name": name}, "name"
    )


# --------------------------------------------------------------------------
# Probe endpoints
# --------------------------------------------------------------------------


@frappe.whitelist()
def provision():
    """Idempotently create masters, company, warehouses and the probe item."""
    _ensure_masters()
    _ensure_company()
    _ensure_warehouses()
    _ensure_item()
    frappe.db.commit()
    return state()


@frappe.whitelist()
def pcv_check():
    """Call the exact validator that used to raise GroupingError on Postgres."""
    from erpnext.accounts.general_ledger import validate_against_pcv

    try:
        validate_against_pcv(False, nowdate(), COMPANY)
    except Exception as exc:  # noqa: BLE001 - the exception *is* the evidence
        return {
            "status": "FAIL",
            "error_type": type(exc).__name__,
            "error": str(exc),
        }
    return {"status": "PASS", "error_type": None, "error": None}


@frappe.whitelist()
def stock_in(qty=None, rate=None):
    """Commit fixture stock with a Material Receipt (perpetual inventory on)."""
    qty = flt(qty or 10)
    rate = flt(rate or 100)
    entry = frappe.get_doc(
        {
            "doctype": "Stock Entry",
            "stock_entry_type": "Material Receipt",
            "company": COMPANY,
            "posting_date": nowdate(),
            "items": [
                {
                    "item_code": ITEM,
                    "qty": qty,
                    "basic_rate": rate,
                    "t_warehouse": _warehouse(WAREHOUSE_A),
                }
            ],
        }
    )
    entry.insert()
    entry.submit()
    frappe.db.commit()
    return {"stock_entry": entry.name, "state": state()}


@frappe.whitelist()
def issue_ok(qty=None):
    """Submit a Material Issue (an accounting-appropriate GL case) and commit."""
    entry = _material_issue(flt(qty or 2))
    frappe.db.commit()
    return {"stock_entry": entry.name, "state": state(docname=entry.name)}


@frappe.whitelist()
def issue_fail(qty=None, marker=None):
    """Submit a Material Issue, write a marker, then throw uncaught.

    No commit happens here. Frappe's request handler rolls the whole
    transaction back, so neither the Stock Entry, its SLE/GL rows, nor the
    marker may survive.
    """
    entry = _material_issue(flt(qty or 2))
    marker = marker or "MARKER-PROBE-1"
    frappe.get_doc(
        {
            "doctype": "Comment",
            "comment_type": "Info",
            "reference_doctype": "Company",
            "reference_name": COMPANY,
            "content": marker,
        }
    ).insert()
    raise RuntimeError(f"injected post-submit failure ({entry.name}, {marker})")


@frappe.whitelist()
def cancel(docname: str):
    """Cancel a submitted probe Stock Entry to exercise GL/SLE reversal."""
    entry = frappe.get_doc("Stock Entry", docname)
    entry.cancel()
    frappe.db.commit()
    return {"cancelled": docname, "state": state(docname=docname)}


@frappe.whitelist()
def state(docname=None):
    """Read back through a fresh request (independent connection)."""
    bins = frappe.db.sql(
        """select warehouse, actual_qty, stock_value
           from "tabBin" where item_code=%s order by warehouse""",
        (ITEM,),
        as_dict=True,
    )
    company = frappe.db.get_value(
        "Company", COMPANY, ["enable_perpetual_inventory", "default_inventory_account"], as_dict=True
    )
    stock_entries = frappe.get_all(
        "Stock Entry",
        filters={"company": COMPANY},
        fields=["name", "stock_entry_type", "docstatus", "posting_date", "total_outgoing_value", "total_incoming_value"],
        order_by="creation asc",
    )
    result = {
        "company": COMPANY,
        "enable_perpetual_inventory": company.enable_perpetual_inventory,
        "default_inventory_account": company.default_inventory_account,
        "bins": bins,
        "stock_entries": stock_entries,
        "sle_count": frappe.db.count("Stock Ledger Entry", {"item_code": ITEM}),
        "gl_count": frappe.db.count("GL Entry", {"company": COMPANY}),
        "markers": frappe.get_all(
            "Comment",
            filters={"reference_doctype": "Company", "reference_name": COMPANY},
            fields=["name", "content", "creation"],
            order_by="creation asc",
        ),
    }
    if docname:
        result["voucher"] = {
            "stock_entry": docname,
            "sle": frappe.db.sql(
                """select name, actual_qty, warehouse, stock_value_difference, is_cancelled
                   from "tabStock Ledger Entry" where voucher_no=%s order by creation""",
                (docname,),
                as_dict=True,
            ),
            "gl": frappe.db.sql(
                """select name, account, debit, credit, is_cancelled
                   from "tabGL Entry" where voucher_no=%s order by creation""",
                (docname,),
                as_dict=True,
            ),
        }
    return result


def _material_issue(qty):
    company = frappe.get_doc("Company", COMPANY)
    entry = frappe.get_doc(
        {
            "doctype": "Stock Entry",
            "stock_entry_type": "Material Issue",
            "company": COMPANY,
            "posting_date": nowdate(),
            "items": [
                {
                    "item_code": ITEM,
                    "qty": qty,
                    "s_warehouse": _warehouse(WAREHOUSE_A),
                    "expense_account": company.stock_adjustment_account,
                    "cost_center": company.cost_center,
                }
            ],
        }
    )
    entry.insert()
    entry.submit()
    return entry
