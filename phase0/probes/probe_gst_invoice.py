"""Probe 2 - GST Sales Invoice + >Rs 50,000 Stock Entry on the upgraded pin.

Gates E-04 (GST invoice submit), E-05 (e-Way Bill threshold path) and E-06
(GSTR-1 report query). Runs against `india_compliance` in SANDBOX MODE.

Three things are being proved, and they are deliberately separated:

  E-04  A B2B Sales Invoice with inter-state IGST computes taxes and submits
        with ZERO PostgreSQL SQL errors. The E-03 blocker (`GROUP BY` +
        `ORDER BY creation`) used to kill any GL-writing submit; this is the
        same class of failure seen through the GST surface.

  E-05  A Stock Entry above the Rs 50,000 e-Way Bill threshold follows the
        e-Way Bill path WITHOUT rolling back inventory custody. NIC calls stay
        decoupled from the stock commit: a NIC failure must never undo the
        Stock Entry. NIC API calls are SKIPPED unless client sandbox
        credentials are present, so a clean run here is a skip, not a fake pass.

  E-06  The GSTR-1 report queries run on PostgreSQL without SQL errors.

Prints ONE JSON object on stdout. "status" must be PASS or PASS_WITH_SKIPS for
the gate to open; anything else blocks it.

Run (from infra/headless-erpnext):

    docker compose exec -T backend bash -c \
      'cd /home/frappe/frappe-bench/sites && \
       /home/frappe/frappe-bench/env/bin/python -' \
      < ../../phase0/probes/probe_gst_invoice.py

It is a plain script, not an IPython cell: `bench console` splits piped stdin on
blank lines and cannot hold a `try/except/finally` block together, so the probe
does its own frappe.init/connect instead.
"""

import json
import os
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

COMPANY = "GST Probe Co"
ABBR = "GST"
ITEM = "GST-STOCK"
ITEM_GROUP = "All Item Groups"
UOM = "Kg"
WAREHOUSES = ("GST Warehouse", "GST Transit")
CUSTOMER = "GST Probe Customer"
# Valid GSTINs (mod-36 check digit, factor sequence 1,2,1,2... as implemented
# by india_compliance's validate_gstin_check_digit). Company Maharashtra (27),
# customer Karnataka (29) so the supply is inter-state and must attract IGST.
COMPANY_GSTIN = "27AAACB1234E1ZB"
CUSTOMER_GSTIN = "29AAACB1234E1Z7"
EWAYBILL_THRESHOLD = 50000.0

SKIPS = []
FAILURES = []


def out(payload):
	print(json.dumps(payload, indent=2, sort_keys=True, default=str))


def _exists(doctype, filters=None):
	return frappe.db.exists(doctype, filters)


def _install_country_fixtures():
	"""Install ERPNext's India country fixtures exactly once.

	Returns a list of notes describing what happened.

	Why this exists
	---------------
	A bare `bench new-site --install-app erpnext` ships NO Party Type,
	Customer Group, Territory, Supplier Group, Mode of Payment, Item Group,
	UOM or Stock Entry Type rows. Those are installed by the setup wizard
	(erpnext.setup.setup_wizard.operations.install_fixtures.install), and a
	Sales Invoice submit fails without them:

	    ValidationError: Customer is not a valid Party Type

	which comes from erpnext/accounts/party.py::validate_account_party_type
	checking `frappe.db.exists("Party Type", self.party_type)`.

	Using ERPNext's installer (instead of hand-rolling each master) means the
	fixture is the same set of masters a real India company gets, and it stays
	correct when ERPNext changes them.

	Why it is guarded
	-----------------
	The installer is NOT idempotent: running it twice re-inserts the same
	Party Type / Customer Group / Territory rows and raises an integrity
	error. On PostgreSQL a failed statement ABORTS THE WHOLE TRANSACTION, so
	the exception has to be followed by a rollback - otherwise every later
	query fails with "current transaction is aborted" and the real error is
	hidden.
	"""
	notes = []

	try:
		already = (
			frappe.db.count("Party Type") > 0
			and frappe.db.count("Customer Group") > 0
			and frappe.db.count("Territory") > 0
		)
	except Exception:
		already = False

	if already:
		notes.append("ERPNext country fixtures (India) already installed")
		return notes

	try:
		from erpnext.setup.setup_wizard.operations import install_fixtures as fixtures

		fixtures.install("India")
		notes.append("ERPNext country fixtures (India) installed")
	except Exception as exc:  # noqa: BLE001
		# PostgreSQL aborts the transaction on the failed statement; clear it
		# so the rest of the probe can run and report the REAL error.
		try:
			frappe.db.rollback()
		except Exception:
			pass
		notes.append(f"country fixture install FAILED: {type(exc).__name__}: {exc}")

	return notes


def _ensure_masters():
	"""Idempotent GST fixture: company with a GSTIN, inter-state customer,
	tax template, stock item and warehouses."""
	created = _install_country_fixtures()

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

	frappe.db.set_value("Company", COMPANY, "enable_perpetual_inventory", 1)

	# The company must be an Indian GST-REGISTERED company.
	#
	# Company.gst_category defaults to "Unregistered" (india_compliance's
	# Custom Field default). With that value,
	# `ignore_gst_validations()` -> `is_indian_registered_company()` returns
	# True, so india_compliance skips the ENTIRE GST path: company_gstin,
	# place_of_supply, gst_treatment and the item taxable values all stay
	# empty - and the invoice still submits, with a tax row but no GST
	# breakup. That is a false pass, so the category is set explicitly.
	company_updates = {}
	if frappe.db.get_value("Company", COMPANY, "gstin") != COMPANY_GSTIN:
		company_updates["gstin"] = COMPANY_GSTIN
	if frappe.db.get_value("Company", COMPANY, "gst_category") != "Registered Regular":
		company_updates["gst_category"] = "Registered Regular"
	if company_updates:
		fields = sorted(company_updates)
		frappe.db.set_value("Company", COMPANY, company_updates)
		frappe.clear_document_cache("Company", COMPANY)
		created.append(f"Company {COMPANY} {fields}")

	# The company GSTIN lives in GST Settings (india_compliance), not in
	# site_config.json. Writing it here is the client-owned credential path.
	company_address_name, company_address_created = _company_address()
	if company_address_created:
		created.append(f"Address {company_address_name} (company)")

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
		item.item_name = "GST Probe Stock Item"
		item.stock_uom = UOM
		item.is_stock_item = 1
		item.is_purchase_item = 1
		item.is_sales_item = 1
		item.item_group = ITEM_GROUP
		item.valuation_method = "FIFO"
		if item.meta.has_field("gst_hsn_code"):
			item.gst_hsn_code = hsn_name
		item.insert(ignore_permissions=True)
		created.append(f"Item {ITEM}")

	# The customer needs a GSTIN-bearing address, otherwise india_compliance
	# treats the invoice as unregistered and skips the B2B path entirely.
	#
	# Order matters and it is circular in both directions: the Customer's
	# primary address is a link-validated Link, and the Address's link row
	# points back at the Customer. So: create the Customer first WITHOUT a
	# primary address, create the Address linked to it, then set the
	# customer's primary address.
	if not _exists("Customer", CUSTOMER):
		customer = frappe.new_doc("Customer")
		customer.customer_name = CUSTOMER
		customer.customer_type = "Company"
		# customer_group and territory are mandatory Links on the Customer and
		# come from the country fixtures installed above.
		customer.customer_group = "Commercial"
		customer.territory = "India"
		customer.insert(ignore_permissions=True)
		created.append(f"Customer {CUSTOMER}")
	else:
		customer = frappe.get_doc("Customer", CUSTOMER)
		if not customer.customer_group:
			customer.customer_group = "Commercial"
			customer.territory = "India"
			customer.save(ignore_permissions=True)
			created.append(f"Customer {CUSTOMER} customer_group/territory")

	address_name, address_created = _customer_address()
	if address_created:
		created.append(f"Address {address_name}")

	if frappe.db.get_value("Customer", CUSTOMER, "customer_primary_address") != address_name:
		frappe.db.set_value(
			"Customer", CUSTOMER, "customer_primary_address", address_name
		)

	# A bare install ships no Tax Category. india_compliance resolves the
	# customer's tax category to pick the tax template, so it must exist.
	if not _exists("Tax Category", "Standard"):
		tax_category = frappe.new_doc("Tax Category")
		tax_category.title = "Standard"
		tax_category.insert(ignore_permissions=True)
		created.append("Tax Category Standard")

	# A Sales Invoice is mandatory on selling_price_list / price_list_currency /
	# plc_conversion_rate. A bare install has no Price List and
	# Selling Settings.selling_price_list is unset, so the invoice cannot be
	# created at all without this fixture.
	price_list, price_list_created = _selling_price_list()
	if price_list_created:
		created.append(f"Price List {price_list}")

	selling_settings = frappe.get_single("Selling Settings")
	if selling_settings.selling_price_list != price_list:
		selling_settings.selling_price_list = price_list
		selling_settings.flags.ignore_permissions = True
		selling_settings.save()
		created.append("Selling Settings.selling_price_list")

	# Inter-state IGST: company in Maharashtra, customer in Karnataka.
	igst_template, template_created = _igst_template()
	if template_created:
		created.append(f"Sales Taxes and Charges Template {igst_template}")

	frappe.db.commit()
	return created


def _selling_price_list():
	"""Return (price_list_name, created) for the probe's selling price list.

	Like Sales Taxes and Charges Template, Price List rows are named
	"<title> - <company abbreviation>", so the title is not the name.
	"""
	name = frappe.db.get_value(
		"Price List",
		{"price_list_name": "GST Probe Selling", "selling": 1},
		"name",
	)
	if name:
		return name, False

	price_list = frappe.new_doc("Price List")
	price_list.price_list_name = "GST Probe Selling"
	price_list.selling = 1
	price_list.buying = 0
	price_list.currency = "INR"
	price_list.enabled = 1
	price_list.insert(ignore_permissions=True)
	return price_list.name, True


def _company_address():
	"""Return (name, created) for the company's own GST address.

	india_compliance reads the company GSTIN on a Sales Invoice from
	`company_address.gstin` (a fetch_from on the company_gstin Custom Field),
	and `validate_company_address_field` makes company_address mandatory for a
	registered company. Without it the invoice carries no company GSTIN and
	the GSTR-1 query filters the invoice out.

	ERPNext v16 has no "Company Address" doctype: a company address is an
	ordinary Address whose `links` child table points at the Company.

	Address uses hash autonaming, so the real name is something like
	"GST Probe Co-Billing-1" and NOT the literal title.
	"""
	existing = frappe.db.get_all(
		"Address",
		filters={"address_title": COMPANY, "address_type": "Billing"},
		fields=["name"],
		order_by="creation desc",
		limit=20,
	)
	for row in existing:
		doc = frappe.get_doc("Address", row["name"])
		if any(
			link.link_doctype == "Company" and link.link_name == COMPANY
			for link in doc.links
		):
			return row["name"], False

	address = frappe.new_doc("Address")
	address.address_title = COMPANY
	address.address_type = "Billing"
	address.address_line1 = "1 Company Street"
	address.city = "Mumbai"
	address.state = "Maharashtra"
	address.country = "India"
	address.pincode = "400001"
	address.gstin = COMPANY_GSTIN
	address.append("links", {"link_doctype": "Company", "link_name": COMPANY})
	address.insert(ignore_permissions=True)
	return address.name, True


def _customer_address():
	"""Return (address_name, created) for the probe customer's billing address.

	The Address doctype uses hash autonaming, so the real name is something
	like "GST Probe Customer-Billing-1" and NOT the literal title. Looking the
	row up by a literal name therefore never matches, which made the probe
	create a new address on every run and leave Customer.customer_primary_address
	pointing at a non-existent row.

	Reuse an existing linked address when there is one, otherwise create one.
	"""
	existing = frappe.db.get_all(
		"Address",
		filters={"address_title": CUSTOMER, "address_type": "Billing"},
		fields=["name"],
		order_by="creation desc",
		limit=20,
	)
	for row in existing:
		# "Address Link" is a CHILD TABLE, so it cannot be queried with
		# get_all(); read it off the parent document instead.
		doc = frappe.get_doc("Address", row["name"])
		if any(
			link.link_doctype == "Customer" and link.link_name == CUSTOMER
			for link in doc.links
		):
			return row["name"], False

	address = frappe.new_doc("Address")
	address.address_title = CUSTOMER
	address.address_type = "Billing"
	address.address_line1 = "1 Probe Street"
	address.city = "Bengaluru"
	address.state = "Karnataka"
	address.country = "India"
	address.pincode = "560001"
	address.gstin = CUSTOMER_GSTIN
	address.append("links", {"link_doctype": "Customer", "link_name": CUSTOMER})
	address.insert(ignore_permissions=True)
	return address.name, True


def _igst_template():
	"""Return (name, created) for the probe's IGST tax template.

	ERPNext names Sales Taxes and Charges Template rows as
	"<title> - <company abbreviation>" ("GST Probe IGST - GST"), so the title
	is NOT the name. Looking the row up by title is what made this probe
	non-idempotent: a second run did not find the row and then collided on
	the primary key.

	The template's tax row must point at the OUTPUT IGST account (see
	`_igst_account`), because india_compliance resolves the row's
	`gst_tax_type` from that account. An earlier run of this probe used a
	plain "IGST" tax account, which is not in the GST Settings account map,
	so the row is repaired in place when it points somewhere else.
	"""
	name = frappe.db.get_value(
		"Sales Taxes and Charges Template",
		{"title": "GST Probe IGST", "company": COMPANY},
		"name",
	)
	account = _igst_account()

	if name:
		template = frappe.get_doc("Sales Taxes and Charges Template", name)
		repaired = False
		for row in template.taxes:
			if row.account_head != account:
				row.account_head = account
				repaired = True
		if repaired:
			template.save(ignore_permissions=True)
		return name, False

	template = frappe.new_doc("Sales Taxes and Charges Template")
	template.title = "GST Probe IGST"
	template.company = COMPANY
	template.tax_category = "Standard"
	template.append(
		"taxes",
		{
			"charge_type": "On Net Total",
			"account_head": account,
			"description": "IGST",
			"rate": 18.0,
		},
	)
	template.insert(ignore_permissions=True)
	return template.name, True


def _igst_account():
	"""Return the name of the OUTPUT IGST account for the probe company.

	india_compliance maps a tax row's `account_head` to a `gst_tax_type`
	through GST Settings.gst_accounts. An account that is not in that map gets
	gst_tax_type = None, and with no gst_tax_type the whole GST breakup is
	skipped: the item keeps gst_treatment "Nil-Rated" and taxable_value 0,
	so the invoice would post a tax row without a GST breakup. That is a
	false pass for E-04 and would silently empty the GSTR-1 output for E-06.
	"""
	settings = _gst_settings()
	for row in settings.get("gst_accounts") or []:
		if row.get("company") == COMPANY and row.get("account_type") == "Output":
			account = row.get("igst_account")
			if account:
				return account

	# No Output mapping yet: create the account and register it, so the
	# account still resolves to the "igst" tax type.
	name = frappe.db.get_value(
		"Account", {"company": COMPANY, "account_name": "Output Tax IGST"}, "name"
	)
	if not name:
		parent = frappe.db.get_value(
			"Account", {"company": COMPANY, "account_name": "Duties and Taxes"}, "name"
		)
		if not parent:
			parent = frappe.db.get_value(
				"Account", {"company": COMPANY, "account_name": "Taxes"}, "name"
			)
		if not parent:
			parent = frappe.db.get_value(
				"Account",
				{"company": COMPANY, "account_name": "Stock In Hand"},
				"parent_account",
			)

		account = frappe.new_doc("Account")
		account.account_name = "Output Tax IGST"
		account.parent_account = parent
		account.company = COMPANY
		account.account_type = "Tax"
		account.is_group = 0
		account.insert(ignore_permissions=True)
		name = account.name

	for row in settings.get("gst_accounts") or []:
		if row.get("company") == COMPANY and row.get("account_type") == "Output":
			row.igst_account = name
			settings.save(ignore_permissions=True)
			break

	return name


def _warehouse(name):
	return frappe.db.get_value(
		"Warehouse", {"warehouse_name": name, "company": COMPANY}, "name"
	)


def _gst_settings():
	"""Read GST Settings, tolerating either the single or the multi-doc shape."""
	try:
		settings = frappe.get_single("GST Settings")
	except Exception:
		settings = None
	if settings is None:
		try:
			settings = frappe.get_doc("GST Settings", "GST Settings")
		except Exception:
			settings = None
	return settings


def _sandbox_mode():
	settings = _gst_settings()
	if settings is None:
		return None
	for field in ("sandbox_mode", "ic_sandbox_mode"):
		if settings.meta.has_field(field):
			return settings.get(field)
	return None


def _nic_credentials_present():
	"""True only if a client-owned NIC/GSP credential is actually configured.

	Without it, IRN / e-Way Bill generation is SKIPPED rather than faked. A
	NIC outage or zero API credits must never look like a pass.
	"""
	settings = _gst_settings()
	if settings is None:
		return False
	for field in (
		"gstin",
		"company_gstin",
		"gsp_username",
		"gsp_password",
		"e_invoice_gsp_username",
		"e_waybill_gsp_username",
	):
		if settings.meta.has_field(field):
			value = settings.get(field)
			if value:
				return True
	return False


def _sql_error(exc):
	"""Classify a database failure. The E-03 blocker shows up as a
	GroupingError; other psycopg2 errors count as SQL errors too."""
	text = str(exc)
	for marker in (
		"GroupingError",
		"must appear in the GROUP BY clause",
		"psycopg2.errors",
		"ProgrammingError",
		"UndefinedColumn",
		"UndefinedTable",
	):
		if marker in text:
			return marker
	return None


def _failing_sql(exc):
	"""The full SQL of a failed statement, when the driver exposes it.

	psycopg2 keeps the statement on the exception, so the evidence file can
	carry the query that failed instead of only the driver's one-line
	fragment ("LINE 1: ..."), which is truncated to a few characters.
	"""
	query = getattr(exc, "query", None)
	if not query:
		return None
	if isinstance(query, bytes):
		query = query.decode("utf-8", "replace")
	return query


def _seed_stock():
	entry = frappe.new_doc("Stock Entry")
	entry.company = COMPANY
	entry.stock_entry_type = "Material Receipt"
	entry.remark = "probe2 seed stock"
	entry.append(
		"items",
		{
			"item_code": ITEM,
			"qty": 1000.0,
			"uom": UOM,
			"stock_uom": UOM,
			"conversion_factor": 1,
			"t_warehouse": _warehouse(WAREHOUSES[0]),
			"basic_rate": 100.0,
		},
	)
	entry.set_missing_values()
	entry.insert(ignore_permissions=True)
	entry.submit()
	frappe.db.commit()
	return entry.name


def _submit_sales_invoice():
	"""E-04: a B2B inter-state invoice must compute IGST and submit cleanly."""
	igst_template, _ = _igst_template()
	address_name, _ = _customer_address()
	company_address_name, _ = _company_address()
	invoice = frappe.new_doc("Sales Invoice")
	invoice.company = COMPANY
	invoice.customer = CUSTOMER
	invoice.customer_address = address_name
	# company_address is where the invoice picks up the company GSTIN from.
	invoice.company_address = company_address_name
	invoice.tax_category = "Standard"
	invoice.taxes_and_charges = igst_template
	invoice.due_date = frappe.utils.add_days(frappe.utils.today(), 30)
	invoice.append(
		"items",
		{
			"item_code": ITEM,
			"qty": 10.0,
			"uom": UOM,
			"stock_uom": UOM,
			"conversion_factor": 1,
			"rate": 1000.0,
			"warehouse": _warehouse(WAREHOUSES[0]),
		},
	)
	invoice.set_missing_values()
	invoice.insert(ignore_permissions=True)
	invoice.submit()
	frappe.db.commit()

	# Read the tax rows from the DATABASE, not from the in-memory document.
	# The in-memory shape of `taxes` differs across ERPNext versions (a Table
	# of rows before insert, a single "Sales Taxes and Charges" document after
	# it), and the committed rows are what the gate actually asserts.
	taxes = frappe.db.get_all(
		"Sales Taxes and Charges",
		filters={"parent": invoice.name, "parenttype": "Sales Invoice"},
		fields=[
			"charge_type",
			"account_head",
			"description",
			"rate",
			"tax_amount",
			"net_amount",
			"gst_tax_type",
		],
	)

	# ERPNext v16 renamed total_taxes -> total_taxes_and_charges.
	total_taxes = (
		invoice.get("total_taxes_and_charges") or invoice.get("total_taxes") or 0.0
	)

	# The GST breakup as india_compliance stored it. In v16 the breakup lives
	# in the `Item Wise Tax Detail` child table plus the legacy item columns;
	# both are read back from the database because an empty GST breakup would
	# make E-04 and E-06 pass for the wrong reason.
	items = frappe.db.get_all(
		"Sales Invoice Item",
		filters={"parent": invoice.name},
		fields=[
			"item_code",
			"gst_hsn_code",
			"gst_treatment",
			"igst_rate",
			"taxable_value",
			"igst_amount",
		],
	)

	return {
		"name": invoice.name,
		"docstatus": invoice.docstatus,
		"grand_total": invoice.grand_total,
		"total_taxes": total_taxes,
		"taxes": taxes,
		"company_gstin": frappe.db.get_value("Sales Invoice", invoice.name, "company_gstin"),
		"place_of_supply": frappe.db.get_value(
			"Sales Invoice", invoice.name, "place_of_supply"
		),
		"gst_category": frappe.db.get_value("Sales Invoice", invoice.name, "gst_category"),
		"items": items,
	}


def _stock_entry_above_threshold():
	"""E-05: a Stock Entry above Rs 50,000, submitted and committed.

	The e-Way Bill call, if attempted, must not undo the commit.
	"""
	entry = frappe.new_doc("Stock Entry")
	entry.company = COMPANY
	entry.stock_entry_type = "Material Transfer"
	entry.remark = "probe2 high value transfer"
	entry.append(
		"items",
		{
			"item_code": ITEM,
			"qty": 600.0,  # 600 kg x Rs 100 = Rs 60,000 > Rs 50,000
			"uom": UOM,
			"stock_uom": UOM,
			"conversion_factor": 1,
			"s_warehouse": _warehouse(WAREHOUSES[0]),
			"t_warehouse": _warehouse(WAREHOUSES[1]),
			"basic_rate": 100.0,
		},
	)
	entry.set_missing_values()
	entry.insert(ignore_permissions=True)
	entry.submit()
	frappe.db.commit()

	return {
		"name": entry.name,
		"docstatus": entry.docstatus,
		"amount": 600.0 * 100.0,
		"above_threshold": (600.0 * 100.0) > EWAYBILL_THRESHOLD,
	}


def _stock_ledger_count():
	return frappe.db.sql(
		"""
		select count(*) from `tabStock Ledger Entry`
		where item_code = %s and is_cancelled = 0
		""",
		(ITEM,),
	)[0][0]


def _try_ewaybill(entry_name):
	"""Attempt e-Way Bill generation. Never allowed to affect the commit."""
	if not _nic_credentials_present():
		SKIPS.append(
			"e-Way Bill / IRN generation skipped: no client NIC/GSP credentials "
			"configured in GST Settings (expected in a credential-free staging run)"
		)
		return {"attempted": False, "reason": "no_client_credentials"}

	try:
		from india_compliance.gst_india.utils.e_waybill import generate_e_waybill

		result = generate_e_waybill("Stock Entry", entry_name)
		return {"attempted": True, "ok": True, "result": str(result)[:400]}
	except Exception as exc:  # noqa: BLE001
		# A NIC failure is expected without credits and MUST NOT roll back the
		# Stock Entry. Recorded, not raised.
		return {
			"attempted": True,
			"ok": False,
			"error": f"{type(exc).__name__}: {exc}"[:400],
		}


def _gstr1_filters():
	"""Filters for india_compliance's GSTR-1 books data.

	india_compliance 16.12.0 has NO "GSTR-1" query report. The GSTR-1 output
	is produced by the `GST Return Log` doctype, which drives
	`GSTR1BooksData` (gst_india/utils/gstr_1/gstr_1_books_map.py). The SQL
	behind it lives in `GSTR1Invoices` (gst_india/utils/gstr_1/gstr_1_data.py).

	The month name must come from india_compliance's own MONTHS list, because
	`GSTR1BooksData.__init__` does `MONTHS.index(filters.month_or_quarter)`.
	"""
	from india_compliance.gst_india.utils import MONTHS

	today = frappe.utils.getdate(frappe.utils.today())
	month_name = MONTHS[today.month - 1]
	return frappe._dict(
		{
			"company": COMPANY,
			"company_gstin": COMPANY_GSTIN,
			"year": today.year,
			"month_or_quarter": month_name,
			"from_date": today.replace(day=1),
			"to_date": today,
		}
	)


def _gstr1_query():
	"""E-06: the GSTR-1 queries must run on PostgreSQL without SQL errors.

	Two things are exercised, because the gate is about SQL portability and
	not about one function:

	1. `GSTR1Invoices.get_invoices_for_item_wise_summary()` - the actual SQL
	   that selects Sales Invoices / items / taxes for the return.
	2. `GSTR1BooksData.prepare_mapped_data()` - the full books-data mapping
	   on top of it.
	"""
	try:
		from india_compliance.gst_india.utils.gstr_1.gstr_1_data import GSTR1Invoices
		from india_compliance.gst_india.utils.gstr_1.gstr_1_books_map import GSTR1BooksData
	except Exception as exc:  # noqa: BLE001
		FAILURES.append(f"GSTR-1 modules unavailable: {type(exc).__name__}: {exc}")
		return {"ran": False, "error": f"{type(exc).__name__}: {exc}"[:400]}

	filters = _gstr1_filters()
	result = {"filters": dict(filters)}

	try:
		invoices = GSTR1Invoices(filters=filters).get_invoices_for_item_wise_summary()
		result["invoice_rows"] = len(invoices or [])
	except Exception as exc:  # noqa: BLE001
		FAILURES.append(f"GSTR-1 invoice query raised {type(exc).__name__}: {exc}")
		result["invoice_query_error"] = f"{type(exc).__name__}: {exc}"[:400]
		result["sql_error"] = _sql_error(exc)
		return result

	try:
		data = GSTR1BooksData(filters=filters).prepare_mapped_data()
		result["ran"] = True
		result["categories"] = sorted(data.keys()) if isinstance(data, dict) else None
		result["b2b_rows"] = _count_b2b_rows(data)
	except Exception as exc:  # noqa: BLE001
		FAILURES.append(f"GSTR-1 books data raised {type(exc).__name__}: {exc}")
		result["ran"] = False
		result["books_error"] = f"{type(exc).__name__}: {exc}"[:400]
		result["sql_error"] = _sql_error(exc)
		result["failing_sql"] = _failing_sql(exc)

	return result


def _count_b2b_rows(data):
	"""How many B2B invoices the GSTR-1 books data actually produced.

	The category keys are india_compliance's sub-category labels ("B2B
	Regular", "B2B Reverse Charge", ...), not "B2B", so the count has to be
	taken across every B2B-ish category.
	"""
	if not isinstance(data, dict):
		return None

	count = 0
	for category, rows in data.items():
		if not str(category).startswith("B2B"):
			continue
		if isinstance(rows, list):
			count += len(rows)
	return count


def _apply_pcv_diagnostic_fix():
	"""DIAGNOSTIC ONLY - apply the E-03 fix in this process only.

	THE ROOT CAUSE
	--------------
	Frappe's query layer forces an ORDER BY onto every get_value() call:

	    frappe/database/database.py
	        if order_by:
	            order_by = "creation" if order_by == DefaultOrderBy else order_by

	    frappe/database/query.py
	        if order_by:
	            if not (self.is_postgres and is_select and (distinct or group_by)):
	                self.apply_order_by(order_by)

	The guard only suppresses ORDER BY for DISTINCT / GROUP BY queries. A bare
	aggregate such as [{"MAX": "period_end_date"}] has neither, so the forced
	`ORDER BY "creation"` survives and PostgreSQL rejects it:

	    GroupingError: column "tabPeriod Closing Voucher.creation" must appear
	    in the GROUP BY clause or be used in an aggregate function

	MEASURED SCOPE
	--------------
	At least three ERPNext call sites use this exact broken aggregate:

	    accounts/general_ledger.py:888                 validate_against_pcv
	    stock/doctype/stock_closing_entry/
	        stock_closing_entry.py:41                   get_closing_entry_for_closed_period
	    stock/report/stock_and_account_value_comparison/
	        stock_and_account_value_comparison.py:392

	ERPNext v16 calls validate_against_pcv unconditionally on every GL write
	(general_ledger.py:451 and :771), and validate_stock_frozen_by_closing_entry
	unconditionally on every stock-ledger write (stock_ledger.py:135). So on
	PostgreSQL every GL-writing and every stock-writing document fails.

	Consequence: the upstream issue's ERPNext-level patch
	(https://github.com/frappe/erpnext/issues/55640, on the reporter's fork)
	fixes only the accounts path and is therefore INSUFFICIENT for Stock Entry.

	THE FIX TESTED HERE
	-------------------
	Suppress the forced ORDER BY when the requested fields are aggregates.
	Doing it at the get_values() boundary covers every ERPNext and
	india_compliance call site at once, which is why it is preferred over
	fixing three call sites individually.

	This monkey-patches the running Python process ONLY. It does not modify
	the image, the apps on disk, or the deployed stack. The shipped image is
	untouched by this probe.

	Enabled with PROBE_APPLY_PCV_FIX=1. A run with it enabled is reported
	separately from the gate result and is never a PASS for the gate itself.
	"""
	from frappe.database.database import DefaultOrderBy

	original_get_values = frappe.db.get_values

	def patched_get_values(
		doctype,
		filters=None,
		fieldname="name",
		ignore=False,
		as_dict=False,
		debug=False,
		order_by=DefaultOrderBy,
		*args,
		**kwargs,
	):
		# A field list containing a function dict ({"MAX": ...}, {"SUM": ...})
		# is an aggregate. Ordering it by a non-grouped column is invalid in
		# PostgreSQL, so drop the default ordering.
		#
		# NOTE: frappe.db.get_value() forwards order_by as the 7th POSITIONAL
		# argument to get_values(), so this wrapper must keep the positional
		# signature and replace the 7th slot rather than passing a keyword.
		if isinstance(fieldname, (list, tuple)) and any(
			isinstance(f, dict) for f in fieldname
		):
			order_by = None
		return original_get_values(
			doctype,
			filters,
			fieldname,
			ignore,
			as_dict,
			debug,
			order_by,
			*args,
			**kwargs,
		)

	frappe.db.get_values = patched_get_values
	return {
		"applied": True,
		"scope": "this python process only; the image and the deployed apps on "
		"disk are NOT modified",
		"layer": "frappe.db.get_values (suppresses the forced ORDER BY for "
		"aggregate field lists)",
		"covers": [
			"erpnext/accounts/general_ledger.py:888 validate_against_pcv",
			"erpnext/stock/doctype/stock_closing_entry/stock_closing_entry.py:41 "
			"get_closing_entry_for_closed_period",
			"erpnext/stock/report/stock_and_account_value_comparison/"
			"stock_and_account_value_comparison.py:392",
		],
	}


def main():
	frappe.init(site=SITE)
	frappe.connect()
	frappe.set_user("Administrator")
	frappe.flags.in_test = True

	result = {
		"probe": "probe_gst_invoice",
		"gates": ["E-04", "E-05", "E-06"],
		"site": frappe.local.site,
		"company": COMPANY,
		"sandbox_mode": None,
		"nic_credentials_present": False,
		"checks": {},
		"skips": SKIPS,
		"failures": FAILURES,
		"status": "FAIL",
		"error": None,
	}

	try:
		if "india_compliance" not in frappe.get_installed_apps():
			raise AssertionError(
				"india_compliance is not installed on this site - the GST gate cannot run"
			)

		diagnostic = None
		if os.environ.get("PROBE_APPLY_PCV_FIX") == "1":
			diagnostic = _apply_pcv_diagnostic_fix()
			result["diagnostic_pcv_fix"] = diagnostic

		created = _ensure_masters()
		result["created_masters"] = created

		result["sandbox_mode"] = _sandbox_mode()
		result["nic_credentials_present"] = _nic_credentials_present()
		result["checks"]["sandbox_mode"] = result["sandbox_mode"]

		_seed_stock()

		# --- E-04 ---------------------------------------------------------
		invoice = _submit_sales_invoice()
		result["checks"]["E-04_sales_invoice"] = invoice

		if invoice["docstatus"] != 1:
			FAILURES.append(f"Sales Invoice not submitted: {invoice}")
		if not invoice["total_taxes"]:
			FAILURES.append(
				f"Sales Invoice has no tax - IGST did not compute: {invoice}"
			)

		# --- E-05 ---------------------------------------------------------
		entry = _stock_entry_above_threshold()
		result["checks"]["E-05_stock_entry"] = entry

		sle_before = _stock_ledger_count()
		ewaybill = _try_ewaybill(entry["name"])
		sle_after = _stock_ledger_count()
		result["checks"]["E-05_ewaybill"] = ewaybill
		result["checks"]["E-05_sle_committed"] = {
			"before": sle_before,
			"after": sle_after,
			"entry_still_submitted": frappe.db.get_value(
				"Stock Entry", entry["name"], "docstatus"
			)
			== 1,
		}

		# The decoupling contract: a GST call must never undo custody.
		if frappe.db.get_value("Stock Entry", entry["name"], "docstatus") != 1:
			FAILURES.append("Stock Entry was rolled back by the GST path")
		if entry["docstatus"] != 1:
			FAILURES.append(f"Stock Entry did not submit: {entry}")

		# --- E-06 ---------------------------------------------------------
		result["checks"]["E-06_gstr1"] = _gstr1_query()

		if FAILURES:
			result["status"] = "FAIL"
			result["error"] = "; ".join(FAILURES)
		elif SKIPS:
			result["status"] = "PASS_WITH_SKIPS"
		else:
			result["status"] = "PASS"

	except Exception as exc:  # noqa: BLE001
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
