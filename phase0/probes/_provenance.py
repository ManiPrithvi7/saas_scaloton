"""Provenance block for the phase0 probes.

Every evidence file must name the exact image tag, image digest, Postgres
version, site, command and stdout (phase0/README.md). The probes are plain
standalone scripts piped into `python -`, so they cannot import a sibling
module; this block is duplicated into each probe verbatim and kept in sync by
hand.

The provenance is captured from the RUNNING system, not asserted by the
caller:

  * the app versions come from the installed apps on disk,
  * the Postgres version comes from `SELECT version()`,
  * the patch state is DETECTED by reading the patched file, so an evidence
    file cannot claim a patch state that was not actually in effect,
  * the image tag and digest come from environment variables that the caller
    must set, because a container cannot reliably determine its own digest.
"""

import os
import re


def _read(path):
	try:
		with open(path, encoding="utf-8") as f:
			return f.read()
	except OSError:
		return ""


def _app_version(app_path, init_path):
	"""Read `__version__` out of an app's source tree."""
	content = _read(init_path)
	match = re.search(r'__version__\s*=\s*["\']([^"\']+)["\']', content)
	return match.group(1) if match else None


def provenance():
	BENCH = "/home/frappe/frappe-bench"

	postgres_version = None
	try:
		row = frappe.db.sql("SELECT version()", as_dict=True)
		postgres_version = row[0].get("version") if row else None
	except Exception:
		postgres_version = None

	# Detect the PostgreSQL portability patch by reading the file it edits.
	# This is the point of the whole exercise: the evidence file must state
	# whether the patch was in effect, and that statement must be derived from
	# the running system rather than from the operator's memory.
	query_py = f"{BENCH}/apps/frappe/frappe/database/query.py"
	utils_py = f"{BENCH}/apps/erpnext/erpnext/accounts/utils.py"
	payment_entry_py = (
		f"{BENCH}/apps/erpnext/erpnext/accounts/doctype/payment_entry/payment_entry.py"
	)
	gstr1_data_py = (
		f"{BENCH}/apps/india_compliance/india_compliance/gst_india/utils/gstr_1/gstr_1_data.py"
	)
	gstr1_books_map_py = (
		f"{BENCH}/apps/india_compliance/india_compliance/gst_india/utils/gstr_1/gstr_1_books_map.py"
	)
	gstr3b_outward_py = (
		f"{BENCH}/apps/india_compliance/india_compliance/gst_india/utils/gstr3b/gstr3b_outward_data.py"
	)

	query_src = _read(query_py)
	utils_src = _read(utils_py)
	payment_src = _read(payment_entry_py)
	gstr1_src = _read(gstr1_data_py)
	gstr1_books_src = _read(gstr1_books_map_py)
	gstr3b_outward_src = _read(gstr3b_outward_py)

	patch_state = {
		"A_frappe_query_aggregate_guard": "has_aggregate" in query_src,
		"B1_querypaymentledger_vouchers_cte": 'Max(ple.remarks).as_("remarks")' in utils_src,
		"B2_querypaymentledger_outstanding_cte": (
			'Max(ple.posting_date).as_("posting_date")' in utils_src
		),
		"C_payment_entry_mariadb_if": (
			"coalesce(nullif({rounded_total_field}" in payment_src
			and "if({rounded_total_field}, {rounded_total_field}" not in payment_src
		),
		"D_payment_entry_quoted_literal": (
			"'{voucher_type}' as voucher_type" in payment_src
			and '"{voucher_type}" as voucher_type' not in payment_src
		),
		"E1_gstr1_11a_group_by": (
			"self.pe.base_paid_amount,\n"
			"                included_taxes_query.included_taxes,\n" in gstr1_src
		),
		"E2_gstr1_11b_group_by": (
			"self.pe_ref.allocated_amount,\n"
			"                self.pe.source_exchange_rate,\n" in gstr1_src
		),
		"E3_gstr1_books_map_group_by": (
			"query = query.select(*fields).groupby(*fields)" in gstr1_books_src
		),
		"E4_gstr3b_outward_group_by": (
			"getattr(advance_data, method)().select(*fields).groupby(*fields)" in gstr3b_outward_src
		),
		"E5_gstr1_document_issued_group_by": (
			"query = query.select(*additional_selects).groupby(*additional_selects)" in gstr1_src
		),
		"E6_gstr1_document_issued_join_group_by": (
			".groupby(self.sales_invoice_item.gst_treatment)" in gstr1_src
		),
	}
	patch_state["all_applied"] = all(patch_state.values())

	return {
		"image_tag": os.environ.get("ERPNEXT_IMAGE_TAG"),
		"image_digest": os.environ.get("ERPNEXT_IMAGE_DIGEST"),
		"base_image": os.environ.get("ERPNEXT_BASE_IMAGE"),
		"site": frappe.local.site,
		"db_type": getattr(frappe.local.db, "db_type", None),
		"postgres_version": postgres_version,
		"frappe_version": _app_version(
			"frappe", f"{BENCH}/apps/frappe/frappe/__init__.py"
		),
		"erpnext_version": _app_version(
			"erpnext", f"{BENCH}/apps/erpnext/erpnext/__init__.py"
		),
		"india_compliance_version": _app_version(
			"india_compliance", f"{BENCH}/apps/india_compliance/india_compliance/__init__.py"
		),
		"postgres_portability_patch": patch_state,
		"python": os.sys.version.split()[0],
	}
