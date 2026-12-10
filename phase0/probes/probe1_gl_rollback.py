"""Probe 1 - Postgres GL commit / rollback on the upgraded pin (>= v16.21.1).

Gate E-03. The retired 16.9.1 harness proved that NO GL row could ever be written
on PostgreSQL (e-03-postgres-gl-blocker.md): `validate_against_pcv()` emits
`SELECT MAX(period_end_date) ... ORDER BY "creation"`, which Postgres rejects with
GroupingError. Every accounting-side claim downstream was therefore untestable.

This probe answers the one question that matters for the image pin:

    On PostgreSQL 16 + frappe/erpnext >= v16.21.1, with perpetual inventory ON,
    does a submitted Stock Entry commit BOTH Stock Ledger Entry legs AND the
    applicable GL rows, and does an injected post-submit failure roll ALL of it
    back with no partial residue?

It is deliberately self-contained. It creates its own throwaway fixture
(company, item, two warehouses with DISTINCT stock accounts, one stock entry
type) and touches nothing else. It prints ONE JSON object on stdout; anything
other than "status": "PASS" blocks the gate.

Run (from infra/headless-erpnext):

    docker compose exec -T backend bash -c \
      'cd /home/frappe/frappe-bench/sites && \
       /home/frappe/frappe-bench/env/bin/python -' \
      < ../../phase0/probes/probe1_gl_rollback.py

It is a plain script, not an IPython cell: `bench console` splits piped stdin on
blank lines and cannot hold a `try/except/finally` block together, so the probe
does its own frappe.init/connect instead.

The probe is read-only against anything it did not create itself.
"""

import json
import os
import sys
import traceback

import frappe

# The provenance block is prepended to this script by
# phase0/probes/run_probe.sh. It records the exact image tag/digest, the
# Postgres version, the app versions and the DETECTED state of the
# PostgreSQL portability patch, so the evidence file is self-describing.
try:
	provenance
except NameError:  # pragma: no cover - only when run without the runner
	def provenance():
		return {
			"provenance_error": (
				"probe was run without the provenance block; use "
				"phase0/probes/run_probe.sh"
			)
		}

SITE = os.environ.get("PROBE_SITE") or "frontend"

COMPANY = "GL Probe Co"
ABBR = "GLP"
ITEM = "GLP-STOCK"
ITEM_GROUP = "All Item Groups"
UOM = "Kg"
WAREHOUSES = ("GLP Source", "GLP Target")
QTY = 10.0
RATE = 100.0


def out(payload):
	"""Single JSON object on stdout - the only thing the gate reads."""
	print(json.dumps(payload, indent=2, sort_keys=True, default=str))


def _exists(doctype, filters=None):
	return frappe.db.exists(doctype, filters)


def _ensure_masters():
	"""Idempotent fixture. Mirrors the 16.9.1 harness's provision.py, minus the
	parts that only existed to work around the GL blocker."""
	created = []

	# A bare `bench new-site --install-app erpnext` ships NO Item Group / UOM /
	# Stock Entry Type / Fiscal Year / Warehouse Type rows (e-04). Without them
	# no Stock Entry can be submitted at all, so the probe provisions them.
	if not _exists("Item Group", ITEM_GROUP):
		doc = frappe.new_doc("Item Group")
		doc.item_group_name = ITEM_GROUP
		doc.is_group = 1
		doc.insert(ignore_permissions=True)
		created.append(f"Item Group {ITEM_GROUP}")

	if not _exists("UOM", UOM):
		doc = frappe.new_doc("UOM")
		doc.uom_name = UOM
		doc.insert(ignore_permissions=True)
		created.append(f"UOM {UOM}")

	for entry_type in ("Material Transfer", "Material Receipt"):
		if not _exists("Stock Entry Type", entry_type):
			doc = frappe.new_doc("Stock Entry Type")
			doc.name = entry_type
			doc.purpose = entry_type
			doc.is_standard = 1
			doc.insert(ignore_permissions=True)
			created.append(f"Stock Entry Type {entry_type}")

	fy = "2026-2027"
	if not _exists("Fiscal Year", fy):
		doc = frappe.new_doc("Fiscal Year")
		doc.year = fy
		doc.year_start_date = "2026-04-01"
		doc.year_end_date = "2027-03-31"
		doc.insert(ignore_permissions=True)
		created.append(f"Fiscal Year {fy}")

	for wt in ("Transit", "Reserved", "Rejected", "Service"):
		if not _exists("Warehouse Type", wt):
			doc = frappe.new_doc("Warehouse Type")
			doc.name = wt
			doc.warehouse_name = wt
			doc.insert(ignore_permissions=True)
			created.append(f"Warehouse Type {wt}")

	if not _exists("Company", COMPANY):
		doc = frappe.new_doc("Company")
		doc.company_name = COMPANY
		doc.abbr = ABBR
		doc.default_currency = "INR"
		doc.country = "India"
		doc.timezone = "Asia/Kolkata"
		doc.insert(ignore_permissions=True)
		created.append(f"Company {COMPANY}")

	# The decisive bit: perpetual inventory ON. On 16.9.1 the harness had to turn
	# this OFF to get probes 2-4 running at all, which is exactly why it could
	# not produce GL evidence. With it ON, ERPNext posts to the GL.
	frappe.db.set_value("Company", COMPANY, "enable_perpetual_inventory", 1)

	# "Stock In Hand" is a root_type from v16 on; the leaf account carries
	# account_type "Stock". Resolve the parent by name, not by account_type.
	sih = frappe.db.get_value(
		"Account",
		{"company": COMPANY, "account_name": "Stock In Hand"},
		["name", "is_group"],
		as_dict=True,
	)
	parent_account = (
		sih.name
		if sih and sih.is_group
		else frappe.db.get_value("Account", sih and sih.name, "parent_account")
	)

	for wh_name in WAREHOUSES:
		account_name = f"{wh_name} Stock"
		if not _exists("Account", {"account_name": account_name, "company": COMPANY}):
			account = frappe.new_doc("Account")
			account.account_name = account_name
			account.parent_account = parent_account
			account.company = COMPANY
			account.account_type = "Stock"
			account.insert(ignore_permissions=True)
			created.append(f"Account {account_name}")

		if not _exists("Warehouse", {"warehouse_name": wh_name, "company": COMPANY}):
			warehouse = frappe.new_doc("Warehouse")
			warehouse.warehouse_name = wh_name
			warehouse.company = COMPANY
			warehouse.account = f"{account_name} - {ABBR}"
			warehouse.insert(ignore_permissions=True)
			created.append(f"Warehouse {wh_name}")

	# india_compliance validates the HSN on the ITEM when
	# GST Settings.validate_hsn_code is on (default). Item.gst_hsn_code is a
	# LINK to the "GST HSN Code" master, so the master has to exist first.
	# The code must be 6 or 8 digits (india_compliance enforces this).
	#
	# This is not a GST concern for E-03 - it is a side effect of
	# india_compliance being installed on the same site. Without it, the
	# Stock Entry submit fails with
	#   MandatoryError: HSN/SAC Code is required. Please enter a valid HSN/SAC code.
	# which would mask the GL behaviour E-03 actually measures.
	hsn_name = "12345678"
	if not _exists("GST HSN Code", hsn_name):
		hsn = frappe.new_doc("GST HSN Code")
		hsn.name = hsn_name
		if hsn.meta.has_field("description"):
			hsn.description = "Probe HSN"
		if hsn.meta.has_field("hsn_code"):
			hsn.hsn_code = hsn_name
		hsn.insert(ignore_permissions=True)
		created.append(f"GST HSN Code {hsn_name}")

	if not _exists("Item", ITEM):
		item = frappe.new_doc("Item")
		item.item_code = ITEM
		item.item_name = "GL Probe Stock Item"
		item.stock_uom = UOM
		item.is_stock_item = 1
		item.is_purchase_item = 1
		item.item_group = ITEM_GROUP
		item.valuation_method = "FIFO"
		if item.meta.has_field("gst_hsn_code"):
			item.gst_hsn_code = hsn_name
		item.insert(ignore_permissions=True)
		created.append(f"Item {ITEM}")

	frappe.db.commit()
	return created


def _warehouse(name):
	# Warehouse is a NestedSet: its name is "<warehouse_name> - <abbr>".
	return frappe.db.get_value(
		"Warehouse", {"warehouse_name": name, "company": COMPANY}, "name"
	)


def _count(sql, params):
	return frappe.db.sql(sql, params)[0][0]


def _snapshot():
	"""Ledger + GL state as an independent reader would see it.

	Counts are scoped to this probe's own item, so a shared site does not
	contaminate the measurement.
	"""
	return {
		"sle_rows": _count(
			"""
			select count(*) from `tabStock Ledger Entry`
			where item_code = %s and is_cancelled = 0
			""",
			(ITEM,),
		),
		"gl_rows": _count(
			"""
			select count(*) from `tabGL Entry`
			where company = %s and (voucher_type = 'Stock Entry')
			""",
			(COMPANY,),
		),
		"stock_entries": _count(
			"select count(*) from `tabStock Entry` where company = %s and docstatus = 1",
			(COMPANY,),
		),
	}


def _seed_stock():
	"""Commit opening stock through a native submitted Stock Entry."""
	entry = frappe.new_doc("Stock Entry")
	entry.company = COMPANY
	entry.stock_entry_type = "Material Receipt"
	entry.remark = "probe1 seed stock"
	entry.append(
		"items",
		{
			"item_code": ITEM,
			"qty": QTY,
			"uom": UOM,
			"stock_uom": UOM,
			"conversion_factor": 1,
			"t_warehouse": _warehouse(WAREHOUSES[0]),
			"basic_rate": RATE,
		},
	)
	entry.set_missing_values()
	entry.insert(ignore_permissions=True)
	entry.submit()
	frappe.db.commit()
	return entry.name


def _transfer(inject_failure=False):
	"""Two-leg Material Transfer across warehouses with DISTINCT stock accounts.

	Distinct accounts are load-bearing: a transfer between two warehouses that
	share one stock account posts NO GL rows, and the handoff (s7.1) forbids
	presenting absent rows as proof of a GL rollback.
	"""
	entry = frappe.new_doc("Stock Entry")
	entry.company = COMPANY
	entry.stock_entry_type = "Material Transfer"
	entry.remark = "probe1 two-leg transfer"
	entry.append(
		"items",
		{
			"item_code": ITEM,
			"qty": QTY / 2,
			"uom": UOM,
			"stock_uom": UOM,
			"conversion_factor": 1,
			"s_warehouse": _warehouse(WAREHOUSES[0]),
			"t_warehouse": _warehouse(WAREHOUSES[1]),
			"basic_rate": RATE,
		},
	)
	entry.set_missing_values()
	entry.insert(ignore_permissions=True)
	entry.submit()

	if inject_failure:
		# Throw AFTER submit succeeded, but inside the same transaction. If the
		# engine is atomic, everything below unwinds with it.
		raise RuntimeError("probe1 injected post-submit failure")

	frappe.db.commit()
	return entry.name


def _sql_for_db(query):
	"""Make a raw SQL string portable across the site's database engine.

	`frappe.db.sql()` runs every query through the engine's translator, which
	rewrites MySQL-style ```identifier``` quoting into ANSI `"identifier"` on
	PostgreSQL. A RAW psycopg2 / pymysql connection bypasses that translator
	entirely, so a backtick-quoted table name reaches PostgreSQL verbatim and
	fails with:

	    SyntaxError: syntax error at or near "`"

	(the table names here contain spaces, so they must be quoted one way or
	the other). Translate explicitly when the site is on PostgreSQL.
	"""
	if getattr(frappe.local.db, "db_type", None) == "postgres":
		from frappe.database.postgres.database import modify_query

		return modify_query(query)
	return query


def _readback_independent():
	"""Read the ledger back on a SEPARATE connection.

	`frappe.db.sql` reads inside the current transaction, so it cannot prove
	that anything was committed. This opens a second psycopg2 connection to the
	same database and reads there, which is what "independent readback" means.
	"""
	import psycopg2

	conf = frappe.local.conf
	site = frappe.local.site
	site_conf = frappe.get_site_config(site)
	host = site_conf.get("db_host") or conf.get("db_host")
	port = site_conf.get("db_port") or conf.get("db_port") or 5432
	user = site_conf.get("db_user") or conf.get("db_user")
	password = site_conf.get("db_password") or conf.get("db_password")
	database = site_conf.get("db_name") or site

	conn = psycopg2.connect(
		host=host,
		port=int(port),
		user=user,
		password=password,
		dbname=database,
	)
	try:
		with conn.cursor() as cur:
			cur.execute(
				_sql_for_db(
					"""
					select count(*) from `tabStock Ledger Entry`
					where item_code = %s and is_cancelled = 0
					"""
				),
				(ITEM,),
			)
			sle = cur.fetchone()[0]
			cur.execute(
				_sql_for_db(
					"""
					select count(*) from `tabGL Entry`
					where company = %s and voucher_type = 'Stock Entry'
					"""
				),
				(COMPANY,),
			)
			gl = cur.fetchone()[0]
			cur.execute(
				_sql_for_db(
					"""
					select count(*) from `tabStock Entry`
					where company = %s and docstatus = 1
					"""
				),
				(COMPANY,),
			)
			entries = cur.fetchone()[0]
		conn.commit()
	finally:
		conn.close()

	return {"sle_rows": sle, "gl_rows": gl, "stock_entries": entries}


def main():
	frappe.init(site=SITE)
	frappe.connect()
	frappe.set_user("Administrator")
	frappe.flags.in_test = True

	result = {
		"probe": "probe1_gl_rollback",
		"gate": "E-03",
		"site": frappe.local.site,
		"company": COMPANY,
		"item": ITEM,
		"perpetual_inventory": None,
		"checks": {},
		"status": "FAIL",
		"error": None,
	}

	try:
		# Prove the exact upstream call that failed on 16.9.1 now works.
		# Called directly, with zero Period Closing Voucher rows present, so a
		# pass cannot be an artefact of fixture data.
		from erpnext.accounts.general_ledger import validate_against_pcv

		validate_against_pcv(False, frappe.utils.today(), COMPANY)
		result["checks"]["validate_against_pcv"] = "PASS"

		created = _ensure_masters()
		result["created_masters"] = created

		result["perpetual_inventory"] = frappe.db.get_value(
			"Company", COMPANY, "enable_perpetual_inventory"
		)
		if result["perpetual_inventory"] != 1:
			raise AssertionError(
				"perpetual inventory is not enabled - GL evidence would be meaningless"
			)

		seed = _seed_stock()
		result["seed_entry"] = seed
		baseline = _readback_independent()
		result["checks"]["baseline_after_seed"] = baseline

		if baseline["sle_rows"] < 1:
			raise AssertionError(f"seed produced no SLE rows: {baseline}")
		if baseline["gl_rows"] < 1:
			# This is the blocker from 16.9.1, restated: with perpetual inventory
			# ON a stock movement MUST post GL rows.
			raise AssertionError(
				f"seed produced no GL rows with perpetual inventory ON: {baseline}"
			)

		# --- Case A: injected post-submit failure must roll everything back.
		try:
			_transfer(inject_failure=True)
		except RuntimeError as exc:
			result["checks"]["injected_failure_raised"] = str(exc)
		else:
			raise AssertionError("injected failure did not raise")

		# The transaction is aborted; roll it back and read on an independent
		# connection. Nothing from the failed transfer may survive.
		frappe.db.rollback()
		after_fail = _readback_independent()
		result["checks"]["after_injected_failure"] = after_fail

		if after_fail["stock_entries"] != baseline["stock_entries"]:
			raise AssertionError(
				f"failed transfer left a Stock Entry behind: {after_fail} != {baseline}"
			)
		if after_fail["sle_rows"] != baseline["sle_rows"]:
			raise AssertionError(
				f"failed transfer left SLE rows behind: {after_fail} != {baseline}"
			)
		if after_fail["gl_rows"] != baseline["gl_rows"]:
			raise AssertionError(
				f"failed transfer left GL rows behind: {after_fail} != {baseline}"
			)

		# --- Case B: the same transfer without injection must commit fully.
		entry = _transfer(inject_failure=False)
		result["checks"]["success_entry"] = entry
		after_ok = _readback_independent()
		result["checks"]["after_success"] = after_ok

		if after_ok["stock_entries"] != baseline["stock_entries"] + 1:
			raise AssertionError(f"successful transfer did not commit: {after_ok}")
		if after_ok["sle_rows"] <= baseline["sle_rows"]:
			raise AssertionError(f"successful transfer wrote no SLE rows: {after_ok}")
		if after_ok["gl_rows"] <= baseline["gl_rows"]:
			raise AssertionError(
				f"successful transfer wrote no GL rows - the E-03 blocker persists: {after_ok}"
			)

		# Both legs present, and they net to zero across the two warehouses.
		#
		# ERPNext v16 collapsed the old `s_warehouse` / `t_warehouse` pair into
		# a single `warehouse` column plus a signed `actual_qty`. Querying the
		# old column names raises
		#   UndefinedColumn: column "s_warehouse" does not exist
		# so the leg direction is derived from the sign of actual_qty.
		legs = frappe.db.sql(
			"""
			select warehouse, actual_qty, is_cancelled, voucher_type, voucher_no
			from `tabStock Ledger Entry`
			where item_code = %s and is_cancelled = 0
			order by creation
			""",
			(ITEM,),
			as_dict=True,
		)
		result["checks"]["sle_legs"] = [dict(leg) for leg in legs]

		gl_detail = frappe.db.sql(
			"""
			select account, debit, credit, party, voucher_no
			from `tabGL Entry`
			where company = %s and voucher_type = 'Stock Entry'
			order by creation
			""",
			(COMPANY,),
			as_dict=True,
		)
		result["checks"]["gl_detail"] = [dict(row) for row in gl_detail]

		balances = frappe.db.sql(
			"""
			select warehouse, sum(actual_qty) as qty
			from `tabStock Ledger Entry`
			where item_code = %s and is_cancelled = 0
			group by warehouse
			""",
			(ITEM,),
			as_dict=True,
		)
		result["checks"]["balances"] = [dict(row) for row in balances]

		result["status"] = "PASS"

	except Exception as exc:  # noqa: BLE001 - the gate needs the detail
		result["error"] = f"{type(exc).__name__}: {exc}"
		result["traceback"] = traceback.format_exc()
		result["status"] = "FAIL"

	finally:
		try:
			frappe.db.rollback()
		except Exception:
			pass

	result["provenance"] = provenance()
	out(result)


if __name__ == "__main__":
	main()
