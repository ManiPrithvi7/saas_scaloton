#!/usr/bin/env python3
"""Generate the E-05 and E-06 evidence files as EXCERPTS of the E-04 probe run.

E-04, E-05 and E-06 are produced by ONE probe invocation
(`probe_gst_invoice.py`); the raw JSON of that run is
`results/e-04-gst-invoice.json`. This script slices that single run into the
two per-gate evidence files, carrying the SAME provenance block through, so an
excerpt can never claim a different image digest or patch state than the run
it came from.

    python3 phase0/probes/make_excerpts.py
"""

import json
import pathlib

RESULTS = pathlib.Path(__file__).resolve().parent.parent / "results"

COMMAND = (
    "cd infra/headless-erpnext && "
    "ERPNEXT_IMAGE_TAG=flowos/erpnext:16.63.0-ic-pg1 "
    "ERPNEXT_IMAGE_DIGEST=$(docker image inspect flowos/erpnext:16.63.0-ic-pg1 "
    "--format '{{.Id}}') "
    "ERPNEXT_BASE_IMAGE=frappe/erpnext:v16.63.0@sha256:"
    "95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481 "
    "../../phase0/probes/run_probe.sh probe_gst_invoice.py"
)

SOURCE_PROBE = {
    "evidence_file": "e-04-gst-invoice.json",
    "note": (
        "E-04, E-05 and E-06 are produced by ONE probe run. This file is an "
        "EXCERPT of that run, not a separate run: the raw JSON is in "
        "e-04-gst-invoice.json. The excerpt carries the same provenance block "
        "as the source file."
    ),
    "probe": "probe_gst_invoice",
}

E05 = {
    "what_this_proves": (
        "A Stock Entry above the Rs 50,000 e-Way Bill threshold (Rs 60,000) "
        "submits and commits on PostgreSQL: the Stock Ledger Entry count is "
        "unchanged across the e-Way Bill attempt and the Stock Entry is still "
        "docstatus 1 afterwards. The NIC/GSP call itself is SKIPPED, not faked, "
        "because no client credentials are configured in GST Settings on this "
        "credential-free staging site."
    ),
    "why_the_ewaybill_call_is_skipped_not_passed": (
        "A NIC outage or zero API credits must never look like a pass. The "
        "probe reports attempted=false with reason=no_client_credentials and "
        "records the skip explicitly. E-05 therefore PASSES on the decoupling "
        "contract (the GST path cannot undo custody) and SKIPS the network leg."
    ),
}

E06 = {
    "invoice_rows_note": (
        "invoice_rows counts the Sales Invoice rows the GSTR-1 item-wise query "
        "returns for the probe company and period. The probe's own B2B "
        "inter-state invoice is one of them (company_gstin 27AAACB1234E1ZB, "
        "place of supply 29-Karnataka, IGST 18% on a taxable value of 10,000)."
    ),
    "what_this_proves": (
        "india_compliance 16.12.0 has no 'GSTR-1' query report: the return is "
        "produced by the GST Return Log doctype, which drives GSTR1BooksData. "
        "The probe therefore exercises the real SQL path: "
        "GSTR1Invoices.get_invoices_for_item_wise_summary() and "
        "GSTR1BooksData.prepare_mapped_data(). Both run to completion on "
        "PostgreSQL 16 with no SQL error, and the books data returns the "
        "expected GSTR-1 categories."
    ),
}


def excerpt(source, gate, checks, extra):
	doc = {
		"checks": checks,
		"command": COMMAND,
		"company": source.get("company"),
		"failures": source.get("failures", []),
		"gate": gate,
		"provenance": source.get("provenance"),
		"site": source.get("site"),
		"skips": source.get("skips", []),
		"source_probe": SOURCE_PROBE,
		"status": source.get("status"),
	}
	doc.update(extra)
	return doc


def main():
	source = json.loads((RESULTS / "e-04-gst-invoice.json").read_text(encoding="utf-8"))
	checks = source.get("checks", {})

	e05_checks = {
		"E-05_ewaybill": checks.get("E-05_ewaybill"),
		"E-05_sle_committed": checks.get("E-05_sle_committed"),
		"E-05_stock_entry": checks.get("E-05_stock_entry"),
		"nic_credentials_present": source.get("nic_credentials_present"),
		"sandbox_mode": source.get("sandbox_mode"),
	}
	e06_checks = {
		"E-06_gstr1": checks.get("E-06_gstr1"),
		"sandbox_mode": source.get("sandbox_mode"),
	}

	(RESULTS / "e-05-stock-entry-eway.json").write_text(
		json.dumps(excerpt(source, "E-05", e05_checks, E05), indent=2, sort_keys=True) + "\n",
		encoding="utf-8",
	)
	(RESULTS / "e-06-gstr1.json").write_text(
		json.dumps(excerpt(source, "E-06", e06_checks, E06), indent=2, sort_keys=True) + "\n",
		encoding="utf-8",
	)
	print("wrote e-05-stock-entry-eway.json and e-06-gstr1.json from e-04-gst-invoice.json")


if __name__ == "__main__":
	main()
