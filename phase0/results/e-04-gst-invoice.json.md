# E-04 — BLOCKED: `india_compliance` 16.12.0 is incompatible with the pinned ERPNext 16.21.1

> **SUPERSEDED (2026-12-10) — historical record, kept for the reasoning.**
>
> The incompatibility measured below was resolved by **raising the pin** to
> ERPNext `>= v16.24.0` (the production pin is now `v16.63.0`, pinned by
> digest), because `india_compliance` 16.12.0 calls
> `get_round_off_applicable_accounts(company, account_list, doc)` and the
> `doc` parameter only exists from ERPNext v16.24.0.
>
> The pin raise alone was **not** sufficient: E-04 then failed on the same
> PostgreSQL `GROUP BY` blocker as E-03, and once that was patched it failed
> again on the GSTR-1 queries inside `india_compliance` (blocker E).
>
> | | |
> |---|---|
> | Current status | E-04 **PASS**, E-05 **PASS_WITH_SKIPS**, E-06 **PASS** |
> | Evidence | `e-04-gst-invoice.json`, `e-05-stock-entry-eway.json`, `e-06-gstr1.json` |
> | Full inventory | [`e-03c-postgres-inventory.md`](e-03c-postgres-inventory.md) |
>
> One thing this file's measurement got right and is worth keeping: the
> failure was a **pure API-shape mismatch between two released apps**, not a
> Postgres error and not a fixture problem — and the probe's fixture work
> later had to make sure it was not a *false* pass either (see the fixture
> notes in `phase0/README.md`).

**Status: FAIL (a different failure from E-03, and it happens first).**

| Component | Value |
|---|---|
| image | `flowos/erpnext:16.21.1-ic` (base `frappe/erpnext:v16.21.1` @ `sha256:56da9de0e007290a7ccbf8eedbcbe8c6ee826d82f9dd14a7582809e75e4859d5`) |
| Frappe / ERPNext / india_compliance | 16.20.0 / 16.21.1 / 16.12.0 (`version-16`, commit `78587ee`) |
| database | PostgreSQL 16 |
| site | `frontend` (`db_type=postgres`) |
| `GST Settings.sandbox_mode` | `1` (confirmed read back by the probe) |
| command | `docker compose exec -T backend bash -c 'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -' < phase0/probes/probe_gst_invoice.py` |

## Result

The probe gets **past** GST Settings, past the GSTIN check digit, past the HSN
master and tax-category resolution, and then fails inside tax calculation:

```
TypeError: get_round_off_applicable_accounts() takes 2 positional arguments but 3 were given
```

This is a **pure API-shape mismatch between two released apps**, not a Postgres
error and not a fixture problem.

## Mechanism

`india_compliance` imports ERPNext's round-off helper and calls it with three
arguments:

- `india_compliance/gst_india/utils/taxes_controller.py:5`
  ```python
  from erpnext.controllers.taxes_and_totals import (
      get_round_off_applicable_accounts as fetch_round_off_accounts,
  ...
  ```
- the call passes `company`, `account_list` **and** `doc`.

ERPNext 16.21.1 defines it with two parameters only:

- `erpnext/controllers/taxes_and_totals.py:1230` (v16.21.1)
  ```python
  def get_round_off_applicable_accounts(company, account_list):
  ```

The third parameter was added in **ERPNext v16.24.0**:

- `erpnext/controllers/taxes_and_totals.py:1458` (v16.62.0)
  ```python
  def get_round_off_applicable_accounts(
      company: str, account_list: list | str, doc: str | dict | Document | None = None
  ):
  ```

Bisected across the upstream tags:

| tag | `doc` parameter present |
|---|---|
| v16.21.1 | no |
| v16.22.0 | no |
| v16.23.0 | no |
| v16.23.1 | no |
| **v16.24.0** | **yes** |
| v16.26.0 – v16.62.0 | yes |

So **`india_compliance` 16.12.0 requires ERPNext >= v16.24.0**, and the plan's
pinned `v16.21.1` is **below that floor**.

## Why nothing warned at install time

`india_compliance`'s `pyproject.toml` declares:

```toml
[tool.bench.frappe-dependencies]
frappe = ">=16.0.0,<17.0.0"
erpnext = ">=16.0.0,<17.0.0"
```

The range admits every v16 minor, including one that predates the helper's
signature change. `bench get-app` / `install-app` therefore installs the
incompatible combination without a warning, and the failure only surfaces at
runtime, on the first document whose taxes are calculated — which for this
project is the very first GST Sales Invoice.

## Consequence

The pinned stack cannot compute GST taxes at all, so:

- **E-04** (B2B GST Sales Invoice submit) — blocked before submit.
- **E-05** (`> ₹50,000` Stock Entry / e-Way Bill path) — blocked, because the
  Stock Entry also runs through the same tax controller.
- **E-06** (GSTR-1 report query) — blocked, because the report reads the tax
  fields that were never populated.

None of these can be reported as "PASS_WITH_SKIPS": a SKIP is reserved for a
*credentialed* NIC call that cannot be made, not for a missing API parameter.

## Interaction with E-03

This is a **second, independent** constraint on the pin, and the two pull in
opposite directions:

| Constraint | Requirement |
|---|---|
| `india_compliance` 16.12.0 (E-04) | ERPNext **>= 16.24.0** |
| PostgreSQL PCV aggregate (E-03) | `order_by=None` — **in no released tag, including v16.62.0** |

Raising the pin to `v16.24.0`+ satisfies E-04 but **cannot** satisfy E-03.
Lowering it to satisfy neither is already the current state. This is why the
E-03 fix cannot be deferred as "just use a newer image" — the newest image
satisfies the GST constraint and still fails the GL one.

See `e-03-gl-rollback.json.md` for the E-03 measurement and the decision options.

## Probe fixture notes (for re-runs)

These were established while getting the probe to the tax-calculation stage and
are recorded so the next run does not rediscover them:

- `Installed Application` stores the app name in **`app_name`**, not
  `application_name`. `frappe.get_installed_apps()` is the simpler check.
- `Item.gst_hsn_code` is a **Link to the `GST HSN Code` master**, not free text,
  and the code must be **6 or 8 digits** (`GST Settings.validate_hsn_code = 1`
  by default). The master has to exist before the Item.
- GSTIN check digits use the **mod-36** algorithm with the factor sequence
  **1, 2, 1, 2…** — the opposite starting factor from the more commonly cited
  variant. `india_compliance.gst_india.utils.validate_gstin_check_digit` is the
  authority. The probe uses `27AAACB1234E1ZB` (company, Maharashtra) and
  `29AAACB1234E1Z7` (customer, Karnataka), which are inter-state so IGST applies.
- `Customer.customer_primary_address` and `Address.links` are mutually
  link-validated, so the Customer is created first, then the Address, then the
  customer's primary address is set.
- A bare install ships **no `Tax Category`**; it has to be created before a
  Sales Taxes and Charges Template can reference it.
