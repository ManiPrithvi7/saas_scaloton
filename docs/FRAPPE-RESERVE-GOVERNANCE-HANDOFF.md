# Frappe Reserve Governance — Implementation and Installation Handoff

## 1. Status, ownership and gates

**SPECIFICATION ONLY — NOT IMPLEMENTED / NOT TESTED here.** This document supplies no installed artifact, executable patch or application. No live probes, migrations, deployments or tests were performed. The current deployment is externally managed; this handoff authorizes no production changes.

**Contract version:** v1 (the only implemented contract) plus **v2 draft in §6A**. Contract v2 changes identity and membership authority from FlowOS Prisma to native ERPNext `User`, `Role`, `User Permission` and the `Reserve Settings` membership child table. Until the separate Frappe team returns staging evidence against §6A, v1 remains the compatibility baseline and v2 is not implementation authorization. The decision record is `docs/ADR-0001-erpnext-native-identity-and-reserve-entitlements.md`.

| Owner | Responsibility |
|---|---|
| Separate Frappe team/repository | Custom `reserve_governance` app, images, native stock/procurement, permissions, scheduler/workers, installation, migrations, evidence and rollback. |
| FlowOS team/this repository | Frontend/BFF and integration tests, only after the extension is installed and verified on an approved target. |
| Deployment owner/accountant | Target/change approval, inventory ownership, cutover and signed accounting treatment. |

**Installation** means code/schema are present, initially inactive. **Activation** enables approved company/SKU routing after business gates. **Integration readiness** requires the evidence package below; successful installation alone is insufficient. Use the deployment team's existing tooling, not this repository's minimal Compose. A local v15 image tag is not runtime-version evidence.

All request/command examples below are **NOT RUN** and grant no execution approval.

## 2. Fixed business policy

- Use a Frappe extension plus FlowOS; unchanged ERPNext/Frappe core, no Server Scripts or duplicate BFF allocation engine.
- Material remains the same stock SKU, measured in kg. Support multiple SKUs, with baseline, usage, fairness and episodes per company/vendor/SKU. Confirm company-owned stock in vendor custody; supplier-owned consignment blocks this design.
- Apply only to activated companies and governed items. Orders without governed items retain existing behavior. For participating Sales Orders, sum stock-row kg using native decimal precision/UOM conversion, aggregate repeated SKUs and preserve source rows. Exclude non-stock services; reject unconvertible quantities, never guess customer-order weight.
- Total **>10 kg** creates a native Purchase Material Request (MR), atomically with SO submission; no reserve holds. **<=10 kg** uses reserve allocation.
- Require positive baselines. Rank eligible, sufficient-stock vendors by `(1 - freeAvailableKg / baselineKg) * 100`, lowest first, then oldest successful allocation, then stable pool ID. Preserve negative utilization for above-baseline surplus. Select independently per SKU; never automatically split one SKU across vendors.
- Acquire the entire waiting reserve cohort or nothing: A=5 kg available/B=4 kg unavailable on a 9 kg order means neither held, no timer and no fairness update. After B replenishment or explicit HOD external override, retry the remaining cohort atomically using fresh scores and a shared allocation time/four-hour deadline. Recommendations while waiting are informational.
- After acquisition, approvals are independent per SKU. Only explicitly designated, company-scoped HOD members approve/reassign/override; manager/admin status is insufficient. No automatic deadline extension.

## 3. Native records and stock topology

Implement five parent DocTypes, their required children and one protected, shared Reserve Release Workflow:

| DocType | Required ownership/state |
|---|---|
| Reserve Settings | Per-company activation, SLA, warehouses/accounts/services/recipients; **v2** membership child keyed by native ERPNext `User` with `is_hod`, `is_operator`, `is_receiver`, `is_reserve_admin` and `active` booleans. No `source_member_id` in v2; the native `User` is the identity. Contract v1's `source_member_id`/`source_revision` model is deprecated by §6A. |
| Reserve Pool | Unique company/vendor/SKU; positive baseline, warehouse links, last allocation, processing SLA/service/rate, configured refill supplier/terms and episode latch; **no stock balances**. |
| Reserve Release | Submitted SO revision/SKU, source-row children, kg, state/revision, recommendation, immutable routing/decision snapshots, deadline and native references. |
| Reserve Operation | Unique company/key, request hash, actor, revision, decision and committed result. |
| Reserve Outbox | Unique event, recipients/payload, native delivery references, retries/attempts. |

Derive remaining quantities from submitted native movements/deliveries, never a balance side table. Protect fields from generic edits; SO exposes read-only release links/routing summary, including Mixed. Holds/snapshots belong to SKU tasks, not warehouse-global or order-global fields.

Each vendor has logical Available/Held/Committed custody warehouses and vendor-specific Transit. Factory Reserved protects order attribution; configure approved scrap warehouse and loss accounts. Logical transfers are not shipment. Baseline configuration never creates stock: reconcile existing quantities and use approved native cutover entries.

## 4. Lifecycle requirements

SO hooks must govern Desk, API and imports through the same service. Holds use **submitted native Material Transfers**, never draft entries or Stock Reservation Entries (SREs).

| Transition | Atomic requirements |
|---|---|
| Waiting cohort | Short SKU: Needs Supply; siblings: Waiting for Sibling Supply. Null expiry, unchanged fairness. Lock/re-score the whole cohort; all holds succeed or all roll back. Snapshot all ten vendor comparisons/exclusions per SKU. |
| Approve | Held → Committed; processor non-stock service PO and instruction outbox intent. Approved/Committed is not Dispatched. |
| Reassign and approve | Reason and eligible target required. **One Stock Entry, two transfer rows:** old Held → old Available; new Available → new Committed. Vendor/snapshot/service PO/state commit together; failure preserves original hold/deadline. |
| External override | Release Held if present, create SKU Purchase MR and mark External Purchase atomically. Waiting tasks have nothing to release. Remaining cohort requires fresh retry. |
| Expire | Independent transaction per overdue pending task: Held → Available, mark Expired. Waiting/null-deadline tasks do not expire. Late approval fails even with a stopped scheduler; approval/expiry cannot both win. |

An expired task needs explicit cohort retry; committed/dispatched/external siblings are not re-held. Waiting never pauses an existing deadline. Same-SKU processing is service procurement plus native stock movements, not a fake BOM/Subcontracting Order or stock receipt from the service PO.

After approval/reassignment, evaluate affected pools under their locks at >=80% utilization. Holds count allocated capacity, not physical consumption. Once per pool/episode create company-admin ToDo/in-app and email intent plus draft refill PO, recording remaining kg, deficit and outstanding coverage. Link existing coverage instead of duplicating it. Refill supplier is configured, not inferred from processor, and may be the same business. Only linked, submitted replenishment receipt bringing utilization below 80% rearms; expiry/reassignment do not. Handle receipt/refill cancellation and replenishment retries without duplicate coverage.

Operators dispatch partial/full committed kg to that vendor's Transit. Receivers record actual kg per dispatch into Factory Reserved. Partial receipt is **not loss**; only explicit dispatch finalization books recoverable scrap to inventory and irreversible loss through native Material Issue/approved loss account. Accepted receipt, scrap/loss and state commit together:

`dispatched = received + recoverable scrap + booked loss + outstanding`

Reject unexplained over-receipt/over-dispatch. Preserve protected native SO Delivery Note or stock-updating Sales Invoice fulfillment, including returns and duplicate-delivery prevention. Block SO cancellation/amendment until committed/transit/received obligations are properly reversed; never erase submitted history.

## 5. Transaction, bypass and authorization contract

- Native stock/procurement submissions, state, idempotency receipt and outbox share one database transaction. No intermediate commits or external HTTP. Exceptions must roll back SLE/GL where applicable.
- Verify the global lock order on the installed release, including parent SO, complete waiting cohort, all candidate pools and native resources. Serialize same-order attempts; lock pools deterministically by company/SKU/vendor **before native posting locks on every writer**, including receipt/cancel hooks. Re-read after locking; reentrant paths cannot invert ordering. This reduces deadlocks, not proves freedom. Retry confirmed rolled-back deadlocks with the same key; resolve uncertain commits by lookup.
- At locked decision time reject stale `expected_revision`, revalidate parent SO revision/status and all cohort/task states, then check current stock and server deadline. Selecting one task never authorizes stale sibling allocation.
- Protect managed warehouses/state against REST, Desk, imports, generic workflow calls, reconciliation, stock-updating invoices, returns and cancellations. Trusted internal context cannot be client-supplied. Operation/outbox records are not user-writable. Existing competing SRE/manual reservations or negative-stock permission block activation.
- Require current company membership **and native per-user permissions** on every linked object. Global roles, JWT and supplied company/org IDs are insufficient. Interactive commands use the caller's ERP key and fail closed without it; no Administrator fallback. Keys stay server-side, never browser-visible.
- Trusted provisioning alone synchronizes scoped memberships and reserve entitlements. **v2:** every membership write is keyed by native `User`, checked against the `Reserve Settings` revision under a row lock, audited, and rejected when it would leave an enabled company without an active HOD or an active operator/receiver. Revoke reserve entitlements and the company `User Permission` before reporting removal complete, then invalidate authorization caches. Preserve legitimate extension entitlements during base-role sync. Workers use narrow audited expiry/recovery authority, not human HOD approval; retain originating/executing identities.
- Authorize company/release/operation access before returning cached results. Same key/hash returns committed success; changed request conflicts. Failed transactions leave no success receipt. Commit outbox first; after-commit enqueue is only a hint. Recovery sweeps deduplicate native ToDo/PO/email-queue records; external email is not exactly-once guaranteed.

## 6. Required API contract — not existing endpoints

Implement these fixed methods under `reserve_governance.reserves.api`. Confirm GET/POST and authentication behavior on the supported Frappe version; prohibit arbitrary RPC names/bodies.

| Verb | Method signature |
|---|---|
| GET | `get_inbox(company, limit, cursor)` |
| GET | `get_release(release_name)` |
| GET | `get_pools(company, item_code)` |
| GET | `get_operation(operation_key)` |
| POST | `execute(release_name, action, operation_key, expected_revision, payload)` |
| POST | `save_settings(company, expected_revision, configuration)` |
| POST | `sync_membership(company, source_member_id, source_revision, entitlement)` — **v1; deprecated by §6A** |

**Contract v2 replacement:** §6A defines `set_user_entitlements(company, erp_user, flags, expected_revision, operation_key)`, extends `get_settings` to return `memberships`, and narrows `save_settings` so it never writes membership rows. v1 clients must not call v2-only fields; v2 clients must not call the deprecated `sync_membership`.

Reads return authorized summaries/actions/pagination, release original/live comparisons, stock-derived pools or committed operations respectively. Settings require scoped company-admin authority and validated schema fields; membership requires trusted provisioning, native user, active flag and scoped HOD/operator/receiver/admin entitlements. Neither accepts arbitrary roles or document writes. Resolve operation company from trusted caller scope; deny ambiguous lookup and hide unauthorized names.

Freeze success results inside native `message`: `status` (`ok`), `revision` (integer; null for collections), `operation_key` (null outside operations), `state` (null where inapplicable), `native_refs` (doctype/name array), and method-specific `data`; inbox adds `next_cursor`. Use decimal kg strings and timezone-qualified deadlines. Operation lookup returns the committed command result. Release detail includes revision, blockers, deadline and authorized actions.

Allowed `execute` actions/payloads:

| Action | Payload |
|---|---|
| `approve`, `retry_cohort` | Empty object; retry always revalidates the whole waiting cohort. |
| `reassign_and_approve` | `target_pool`, nonempty `reason`. |
| `override_external` | Nonempty `reason`. |
| `dispatch` | Positive `qty_kg`. |
| `receive` | `dispatch_ref`, `received_kg`, `finalize`; finalization additionally validates `scrap_kg`, `loss_kg`, discrepancy reason. |

Reject unknown fields/actions; validate quantities, company links, entitlement and current state. Expiry is internal only.

**Synthetic examples — NOT RUN.** Server-side authentication header: `Authorization: token ${ERP_API_KEY}:${ERP_API_SECRET}`. No real host or credentials are supplied.

```text
GET /api/method/reserve_governance.reserves.api.get_release?release_name=SYN-REL-1
POST /api/method/reserve_governance.reserves.api.execute
```

```json
{"release_name":"SYN-REL-1","action":"approve","operation_key":"SYN-OP-1","expected_revision":3,"payload":{}}
```

```json
{"message":{"status":"ok","revision":4,"operation_key":"SYN-OP-1","state":"Approved / Committed","native_refs":[{"doctype":"Stock Entry","name":"SYN-STE-1"},{"doctype":"Purchase Order","name":"SYN-PO-1"}],"data":{}}}
```

Chosen **BFF error contract**, machine code → HTTP: `UNAUTHENTICATED` → 401; `FORBIDDEN` → 403; `NOT_FOUND` (including hidden resources) → 404; `STALE_REVISION`/`IDEMPOTENCY_CONFLICT`/`DEADLINE_PASSED`/`RETRYABLE_CONFLICT` → 409; `INVALID_INPUT` → 422; `UNAVAILABLE` → 503. Native Frappe exception HTTP codes may differ: require machine-code mapping and sanitize internals; retryable only after confirmed rollback. Example normalized BFF error, **NOT RUN**:

```json
{"error":{"code":"STALE_REVISION","message":"Reload the release.","retryable":false}}
```

### 6.1 Field names the FlowOS UI binds — FlowOS-side expectation, unconfirmed

The integration in `src/lib/reserves/` was written against §6 before any staging site existed, so the names below are what FlowOS reads today. Accept, rename or reject each item; a rename is a one-line change in `src/lib/reserves/client.ts`, which degrades to a blank field rather than an error when a name is absent. **Nothing here has been run against an installed extension.**

**Eighth method required:** `get_settings(company)` (GET), returning the envelope with `revision` and `data` as
`{ company, enabled, expiry_hours, scrap_warehouse, loss_account, recipients[], pools[], memberships[] }` in v2. v1 readers ignore `memberships`; §6A.4 defines the v2 membership row. The FlowOS BFF now parses both v1 and v2 envelopes, but no extension has answered this contract yet.
`save_settings` alone leaves the admin screen unable to read what it is about to overwrite. FlowOS deliberately refuses to render an editable form while this method is unanswered, because a blank form saved over a live configuration would erase every baseline. Until it exists, reserve configuration cannot be managed from FlowOS.

`pools[]` rows and `get_pools` items are read as
`name, vendor, item_code, baseline_kg, free_available_kg, held_kg, committed_kg, transit_kg, utilization_pct, eligible, reason, last_allocated_at`.

Inbox rows and release detail are read as
`name, state, revision, sales_order, customer, item_code, item_name, required_kg, pool, expires_at, owner, modified, actions[]`.
Release detail additionally reads `blockers[]` (`code`, `detail`/`message`), `source_rows[]` (`sales_order_item`, `qty_kg`), `comparisons[]` (`pool`, `rank`, `utilization_pct`, `free_available_kg`, `baseline_kg`, `eligible`, `reason`, and `pool`/`name` matching the recommended pool) and `actions[]` either as strings or as objects carrying `action`.

Conventions FlowOS depends on:

- `state` is the authoritative lifecycle label (§4 names, e.g. `Pending HOD Approval`, `Approved / Committed`, `Needs Supply`, `Waiting for Sibling Supply`, `Expired`, `External Purchase`). An unrecognized state still renders and is placed in the Upcoming row rather than dropped.
- `actions[]` is the *only* source of enabled buttons. FlowOS derives no permission from `orgRole`, the JWT or state names.
- `expires_at` is null for a waiting release and must stay null: the UI shows no countdown and no retry promise for stock it does not hold.
- Every quantity is a decimal kg string; FlowOS does not re-scale, round or convert units.
- `sync_membership` (v1) accepts `entitlement` in `none|hod|operator|receiver|admin`, where `none` is the revoke. A removed member is synced with `none` before FlowOS reports the removal complete. **v2 deprecates this bullet; use §6A.**
- Error bodies carry the machine code in `code` or `error.code` at any HTTP status; FlowOS prefers it over the status and sanitizes every message to a single line before display.

## 6A. Contract v2 — ERP-native identity and reserve membership (DRAFT — NOT IMPLEMENTED / NOT TESTED)

Contract v2 moves the authority for identity, base roles and reserve entitlements into ERPNext. FlowOS remains the UI/BFF and a local session projection. The decision record is `docs/ADR-0001-erpnext-native-identity-and-reserve-entitlements.md`.

### 6A.1 Compatibility and status

- v1 remains the only implemented contract. v2 is a draft for the separate Frappe team and FlowOS implementation work.
- All v1 read/execute methods remain valid: `get_inbox`, `get_release`, `get_pools`, `get_operation`, `execute`.
- `get_settings` and `save_settings` keep their names but change shape and scope as below.
- `sync_membership` is **deprecated**. It must not be used by v2 clients and may be removed only after migration evidence.
- New method: `set_user_entitlements`.
- The v2 rules in this section are **frozen for implementation as of 2026-12-09**. The status remains DRAFT — NOT IMPLEMENTED / NOT TESTED until staging evidence is returned; that is an evidence gate, not permission to change the rules without a new contract version.

### 6A.2 Two-tier admin model

| Tier | ERPNext role | Holder | Authority |
|---|---|---|---|
| Platform Admin | `System Manager` | Internal ops/provisioning service identity only | App installation, migrations, custom DocType/Workflow publishing, cross-tenant provisioning |
| Tenant Company Admin | Company Admin profile **without** `System Manager` (for example Sales Master Manager, Purchase Master Manager, Stock Manager, Accounts Manager) | Tenant `org_admin` | Company-scoped settings and entitlement management |
| Reserve admin | `is_reserve_admin = 1` in `Reserve Settings` | Explicitly designated company member | Company-scoped settings and entitlement management |
| HOD / operator / receiver | `is_hod`, `is_operator`, `is_receiver` | Explicitly designated company member | Approve / dispatch / receive respectively |

`System Manager` must never be assigned to a tenant user. FlowOS base roles remain `org_admin | manager | member`; reserve duties are not FlowOS roles.

### 6A.3 Reserve Settings data model (v2)

Parent fields remain per-company activation, SLA, warehouses/accounts/services/recipients and pools. Add an explicit `revision` integer (or use `modified` as the revision) and the membership child table.

Membership child table (`Reserve Settings Membership`):

| Field | Type | Required | Rule |
|---|---|---|---|
| `erp_user` | Link `User` | yes | Native ERPNext `User`; enabled; not `Administrator`/`Guest`; must have an active Company `User Permission`. |
| `full_name` | Data | no | Display cache refreshed from `User.full_name`. |
| `is_hod` | Check | yes | Boolean. |
| `is_operator` | Check | yes | Boolean. |
| `is_receiver` | Check | yes | Boolean. |
| `is_reserve_admin` | Check | yes | Boolean. |
| `active` | Check | yes | Inactive rows do not count for activation or authorization. |

Constraints: unique `(company, erp_user)`; no `source_member_id`; no client-supplied arbitrary roles; membership rows are protected from generic Desk/REST edits outside the fixed methods.

Audit log (child table or separate DocType):

| Field | Rule |
|---|---|
| `actor` | The authenticated ERP user or audited service identity that made the change. |
| `target_user` | The `erp_user` whose flags changed. |
| `before_flags` / `after_flags` | Immutable snapshot of the four booleans plus `active`. |
| `operation_key` | Idempotency key supplied by the caller. |
| `timestamp` | Server time. |

### 6A.4 `get_settings(company)`

Returns the settings document **and** its membership rows. A company member may read; write authority is separate.

```json
{"message":{"status":"ok","revision":7,"data":{"settings":{"company":"ACME","enabled":0,"expiry_hours":4,"recipients":[],"pools":[]},"memberships":[{"erp_user":"ops@acme.example","full_name":"Ops Lead","is_hod":1,"is_operator":0,"is_receiver":0,"is_reserve_admin":0,"active":1}]}}}
```

The example is **NOT RUN**. `revision` is the value v2 clients send back as `expected_revision`.

### 6A.5 `save_settings(company, expected_revision, configuration)`

Updates `enabled`, `expiry_hours`, `scrap_warehouse`, `loss_account`, `recipients` and `pools` **only**. It never creates, updates or deletes membership rows. A stale `expected_revision` returns `STALE_REVISION`.

```json
{"company":"ACME","expected_revision":7,"configuration":{"enabled":1,"expiry_hours":4,"recipients":["store@acme.example"],"pools":[]}}
```

The example is **NOT RUN**.

Controller validation:

- Reject `enabled = 1` unless the company has at least one enabled `User` with `is_hod = 1` and at least one enabled `User` with `is_operator = 1` or `is_receiver = 1`.
- The same precondition applies when re-saving an already-enabled company; a settings save must not be able to strand active routing with zero approvers.
- Reject unknown fields and invalid pool/recipient values.

### 6A.6 `set_user_entitlements(company, erp_user, flags, expected_revision, operation_key)`

Creates, updates or deactivates one membership row and writes an immutable audit entry.

```json
{"company":"ACME","erp_user":"ops@acme.example","flags":{"is_hod":1,"is_operator":0,"is_receiver":0,"is_reserve_admin":0,"active":1},"expected_revision":7,"operation_key":"FO-ENT-ACME-0001"}
```

```json
{"message":{"status":"ok","revision":8,"operation_key":"FO-ENT-ACME-0001","data":{"membership":{"erp_user":"ops@acme.example","is_hod":1,"is_operator":0,"is_receiver":0,"is_reserve_admin":0,"active":1}}}}
```

The examples are **NOT RUN**.

Caller gate:

- The caller must be a Platform Admin, a Tenant Company Admin for `company`, or `is_reserve_admin = 1` for `company`.
- Both the FlowOS BFF and the Frappe controller must enforce this. Neither may trust a caller-supplied `company` alone.

Target validation:

- `erp_user` must exist, be `enabled = 1`, and not be `Administrator` or `Guest`.
- `erp_user` must possess an active `User Permission(allow="Company", for_value=company)`.
- `flags` must contain exactly the four duty booleans plus `active`; unknown fields and non-boolean values are rejected. `active = 0` revokes reserve authority without disabling the global `User`.
- A duplicate `(company, erp_user)` row is an `INVALID_INPUT`; update the existing row instead.

Invariant guard:

- Reject `is_hod = 0` or `active = 0` when `Reserve Settings.enabled = 1` and the target is the last remaining active HOD.
- Reject changes that would leave no active operator or receiver while enabled.
- `active = 0` revokes reserve authority but does not disable the global `User`.

Concurrency:

- Compare `expected_revision` against `Reserve Settings.modified` (or the explicit `revision` field) under a row lock on `Reserve Settings`.
- Mismatch returns HTTP `409` / `STALE_REVISION`.
- `operation_key` is unique per `(company, operation_key)`. Same key and same request returns the committed result; changed request returns `IDEMPOTENCY_CONFLICT`.
- Audit rows are immutable; failed transactions leave no success audit or membership change.

### 6A.7 Authorization and isolation

- Interactive reads and writes use the caller's ERP identity. `set_user_entitlements` is an interactive command and must be called with the caller's ERP key, not the service key, so the Frappe controller can enforce the tenant Company Admin / `is_reserve_admin` gate on the actual actor. The service identity is limited to `ensureTenantErpBootstrap` (Company, User, User Permission, inactive Reserve Settings) and must be least-privilege and audited; it must not become a data-read or membership-write bypass.
- `User Permission(allow="Company", for_value=<company>, apply_to_all_doctypes=1)` is an additional native layer, not the only boundary. Keep FlowOS BFF company filters (`appendCompanyScopeFilter`, `docInCompanyScope`) in front of every read.
- `User Permission` does not cover global masters (`Item`, `Customer`, `Supplier`, `UOM`, `Currency`, `Price List`), service-account calls, `ignore_permissions=True`, raw SQL or every report path.
- A tenant user with no Company `User Permission` must be treated as unprovisioned, not as unrestricted. Provisioning must create the permission before the user can transact.
- Every reserve DocType must carry a `company` field and deny ambiguous company lookup.

### 6A.8 Removal and revocation order

**Remove from company:**

1. Call `set_user_entitlements` with all flags `false` and `active = 0`.
2. Delete the `User Permission` for that company.
3. Invalidate FlowOS `session-snapshot`.
4. Mark the local `TeamMember.status = "inactive"`.

**Global account disable** only when the user has no remaining active organizations:

1. Set `User.enabled = 0`.
2. Rotate/revoke ERP API keys.
3. Invalidate the FlowOS JWT/session snapshot.
4. Block local login in `auth.ts` when the local projection is inactive.

`User.enabled = 0` alone does not revoke a FlowOS JWT (30-day lifetime), a local password login, a cached snapshot, or necessarily an existing API key. The FlowOS-side steps are mandatory, not optional.

### 6A.9 Tenant bootstrap

`ensureTenantErpBootstrap(orgId)` is idempotent and ensures:

1. `Company` exists.
2. The owner's ERPNext `User` exists with the scoped Company Admin profile (not `System Manager`).
3. `User Permission(allow="Company", for_value=company)` exists.
4. `Reserve Settings` exists with `enabled = 0` and zero membership rows.

Trigger best-effort on signup and synchronously on `saveOrgErpSettings()`. If ERP is unavailable, persist a retry marker; do not create a silent half-provisioned tenant. Never auto-populate membership rows from ERPNext `User` records.

### 6A.10 Company-scoped user lookup

The reserve settings UI may only use `listCompanyErpUsers(company)`, which queries `User Permission` by `allow = "Company"` and `for_value = company`, joins active `User` details, and returns only that company's users. Do not expose unscoped `listERPNextUsers()` to tenant admins; on a shared site it enumerates other tenants' identities.

### 6A.11 Managed role synchronization

`syncErpnextUserRoles()` must:

- diff a FlowOS-managed role allowlist against the user's current roles;
- add missing managed roles;
- remove managed roles that are no longer desired;
- preserve roles granted outside FlowOS;
- never remove the last platform `System Manager` as part of a tenant downgrade;
- be called when a FlowOS role changes, not only at invite/provision time.

Tenant `org_admin` must not receive `System Manager`. Publishing custom DocTypes/Workflows remains a Platform Admin operation.

### 6A.12 Migration from v1

1. Backfill every `TeamMember.erpnextUserId` to a native `User` and Company `User Permission`.
2. Create inactive `Reserve Settings` for existing companies with zero membership rows.
3. Do not invent entitlements. If FlowOS has no persisted entitlement, the migration result is “none granted.”
4. Keep `sync_membership` temporarily for old clients; route new clients to `set_user_entitlements`.
5. Remove `sync_membership`, `/api/team/sync-erpnext` and `scripts/bootstrap-team.ts` only after backfill and staging evidence.
6. Roll back by restoring the v1 contract and frozen configuration; never activate routing while membership is uncertain.

### 6A.13 Errors

v1 mappings remain. v2 adds:

| Code | HTTP | Meaning |
|---|---|---|
| `STALE_REVISION` | 409 | `expected_revision` does not match the locked document. |
| `IDEMPOTENCY_CONFLICT` | 409 | Same `operation_key`, different request. |
| `LAST_HOD` | 409 | Change would leave an enabled company with no active HOD. |
| `LAST_APPROVER` | 409 | Change would leave an enabled company with no active operator/receiver. |
| `INVALID_INPUT` | 422 | Unknown field, invalid flag, invalid target user, duplicate membership. |

If the extension prefers not to add `LAST_HOD`/`LAST_APPROVER`, it may return `INVALID_INPUT`, but the conflict must be explicit and must not be retried blindly.

### 6A.14 Diff from v1

| v1 | v2 |
|---|---|
| `sync_membership(company, source_member_id, source_revision, entitlement)` | `set_user_entitlements(company, erp_user, flags, expected_revision, operation_key)` |
| One `entitlement` enum (`none`, `hod`, `operator`, `receiver`, `admin`) | Four independent booleans plus `active` |
| Membership keyed by FlowOS `source_member_id` | Membership keyed by native ERPNext `User` |
| `get_settings` returned settings/pools/recipients | `get_settings` returns `memberships` too |
| `save_settings` scope for membership was unspecified | `save_settings` never touches membership |
| Revision derived from FlowOS `TeamMember.updatedAt` | Revision derived from the ERPNext document under a row lock |
| No activation precondition | Enabled requires ≥1 active HOD and ≥1 active operator/receiver |
| No last-HOD/last-approver guard | Removal guard while enabled |
| No entitlement audit | Immutable actor/target/before/after/operation audit |
| Tenant `org_admin` effectively mapped to `System Manager` | Tenant Company Admin without `System Manager`; platform admin is separate |

## 7. Phase 0 — blocking feasibility/accounting gate

Before full five-DocType packaging, the Frappe team must obtain approval for isolated staging, test data/receivers and proposed changes. Record exact Frappe/ERPNext/app versions, image digest, database isolation, UOM/batch/serial settings, valuation/ownership, accounts and licensing/compatibility.

Using their deployment tooling, establish aligned backend/scheduler/short/default workers; consume long jobs if actual native workloads use them. Verify clocks, scheduler enablement/tick, queue connectivity and migrations. Do not assume cron alone ensures minute execution.

A minimal, authenticated, fixture-scoped staging probe—not a production module, secret-exposing endpoint or broad method caller—must demonstrate:

1. Commit fixture stock/original hold first. Separate real POST submits the two-leg Stock Entry/operation marker then throws uncaught. Independent connection readback proves document, both legs, SLE, applicable GL and marker rollback, original hold intact; repeat success. If transfer generates no GL, use an accounting-appropriate case rather than claiming absent rows prove GL rollback.
2. Synchronized independent clients race 7+7 kg requests against the multiprocess backend with committed fixtures: preferred vendor has 10, second >=7; two distinct holds total 14, first retains 3. Sole-vendor case: exactly one succeeds. Capture contention/deadlocks and safe retries.
3. A5/B4 shortage: no holds/timers/fairness updates; replenishment and concurrent retries acquire once/shared deadline. Inject later-SKU failure to prove all-or-none.
4. Real minute scheduler/independent worker expiry: measure enqueue/start/release lag under idle/load, restart recovery and approval race—not mocked timers/direct expiry calls. Recover durable notification intent after missed enqueue without repeating stock.

**Written accountant selection blocks Phase 1:** choose expense or capitalization, not an undecided dual-mode engine. PO posts no GL. Expense recognizes the service invoice without also capitalizing. Capitalization needs the exact supported native costing source, clearing/account mapping and no double cost; never assume LCV supports a non-stock service invoice. Evidence must cover actual received kg, partial receipts, loss, late fees/rate differences, returns/cancellation and raw valuation/SLE/GL.

**Phase 1 activation precondition (Contract v2):** `Reserve Settings.enabled = 1` must be rejected unless the company has at least one enabled `User` with `is_hod = 1` and at least one enabled `User` with `is_operator = 1` or `is_receiver = 1` in the `Reserve Settings` membership child table. The default ERPNext admin or a FlowOS `org_admin` role does not satisfy this by itself. While enabled, the last active HOD and the last active operator/receiver cannot be removed. `save_settings` must not write membership rows; `set_user_entitlements` owns them under `expected_revision` and a row lock.

Stop for unsafe target, unsupported costing, partial rollback, incompatible locks/reservations, absent queues/sign-off or required core changes. Obtain explicit continuation approval; later repeat probes against actual production controllers/hooks.

## 8. Installation, verification and return handoff

After Phase 0 approval, the separate team implements/tests the extension, native fixtures, idempotent migrations, constraints, hooks and permissions in its repository. Repeated setup must not duplicate masters or initialize stock. Remove probe endpoints/fixtures from release images.

Runbook tasks: rehearse backup/restore; pin matching code/images across services; install **inactive** using existing tooling; migrate normal native fixtures; verify scheduler/queues, caller permissions, staging SMTP and rollback; reconcile existing stock/SREs/open orders/legacy holds with an explicit historical-order cutover decision. No automatic replay. Obtain separate approval for live changes and activation; never expose governed stock without guards.

Optional command templates, **NOT RUN**; only the deployment team on its approved isolated site, with required app code installed and change approval. Replace the quoted site placeholder with the confirmed staging site; no new environment variable is required. Version/app output must match the pinned release; migration must finish successfully and tests must pass without safety cases being skipped. On failure, stop and return the error/evidence rather than activating routing.

```bash
bench version
bench --site '<approved-test-site>' list-apps
bench --site '<approved-test-site>' migrate
bench --site '<approved-test-site>' run-tests --app reserve_governance
```

### Must-pass evidence checklist

- [ ] **Original UAT 1 — boundary:** 10.00 kg reserves; 10.01 kg creates Purchase MR. Verify decimal/UOM/multi-row totals and service exclusions.
- [ ] **Original UAT 2 — concurrency:** concurrent 7+7 kg against a preferred vendor with 10 kg selects a different eligible vendor for the second allocation. Repeat the sole-vendor shortage case; no negative or duplicate hold.
- [ ] **Original UAT 3 — HOD reassignment:** one two-leg transfer changes vendor and commits the service PO/state together; injected failure preserves the old hold. Test ordinary approval, external override and unauthorized HOD actions too.
- [ ] **Original UAT 4 — 80% latch:** 75→82→88% produces one alert/refill episode; receipt below 80 rearms; cancellation/retries and outstanding coverage are safe.
- [ ] **Original UAT 5 — expiry:** pending approval past its four-hour deadline releases through the real scheduler/worker; late approval fails and an approval/expiry race has one outcome. Shortened probe fixtures do not replace verification of the configured production SLA.
- [ ] Fair selection includes ten-vendor snapshots, ties, surplus and independent vendor choice by SKU. Whole-cohort shortage/replenishment/override has no premature holds, shared acquired deadlines and atomic rollback on final-SKU failure.
- [ ] Instruction → dispatch → partial/final actual receipt → protected customer fulfillment; loss/scrap/returns/cancellation and accountant-approved GL. Quantity/valuation reconciliation counts no receipt or fee twice.
- [ ] Actual extension-controller scheduler races, crashes, lost response, deadlock, missed enqueue/email outage: no duplicated stock/procurement or unconsumed queue backlog.
- [ ] Cross-company API/Desk/import, forged movements, generic state edits, revoked HOD and unauthorized operation lookup denied.
- [ ] **v2 admin separation:** a tenant `org_admin` has the Company Admin profile and a Company `User Permission`, has no `System Manager`, cannot publish custom DocTypes/Workflows, and cannot see another company. A user with no Company `User Permission` is denied rather than unrestricted.
- [ ] **v2 membership read/write:** `get_settings` returns `revision` and `memberships`; `save_settings` never adds/removes membership rows; `set_user_entitlements` rejects stale `expected_revision`, duplicate `(company, erp_user)`, `Administrator`/`Guest`, a disabled target, a target without the Company `User Permission`, and unknown flag fields.
- [ ] **v2 activation:** `enabled = 1` with zero active HOD is rejected; zero active operator/receiver is rejected; the last active HOD and last active operator/receiver cannot be removed while enabled.
- [ ] **v2 removal:** removing a member revokes reserve flags/`active`, deletes the Company `User Permission`, invalidates the FlowOS snapshot, and only then marks the local projection inactive. Global `User.enabled = 0` happens only when no active organization remains.
- [ ] **v2 revocation is real:** a disabled user cannot use an existing FlowOS JWT, a local password login, a previously issued ERP API key, or a cached reserve action.
- [ ] **v2 role sync:** a downgrade removes FlowOS-managed roles, preserves roles granted outside FlowOS, and does not leave `System Manager` on a tenant user.
- [ ] **v2 user lookup:** the reserve settings member picker returns only users with a Company `User Permission` for the caller's company and does not enumerate other tenants.
- [ ] **v2 bootstrap:** `ensureTenantErpBootstrap` is idempotent, creates `Reserve Settings` inactive with zero memberships, and retries safely after an ERP outage.
- [ ] **v2 migration:** existing `TeamMember`/ERP identities are backfilled; v1 `sync_membership` remains compatible until removal; rollback restores the v1 contract without activating routing.

Return exact runtime/digest/app release, static JSON API examples/error mappings, passed tests with raw evidence, signed accounting and company/permission setup, staging SMTP/queue measurements, migration/restore results and blocked known issues. Only then resume FlowOS implementation/integration tests on the approved target, including browser journeys and existing board/workflow/SO regressions. Unavailable ERP is a blocker, not a passing skip; no fixed 15-day promise.

## 9. Rollback and acceptance status

Quiesce new routing while retaining hooks/workers; drain outbox/expiry safely, release pending holds through native entries and resolve/reverse committed/transit/received/procurement obligations. Reconcile stock/GL before rollback completion. Never uninstall guards while protected stock remains, restore over unreconciled live transactions, or wipe history.

**Acceptance: specification delivered only. Implementation, installation, activation and integration remain NOT IMPLEMENTED / NOT TESTED here.** Contract v2 (§6A) is a **draft** and does not change that status. Open gates: approved topology/version, ownership, accountant-selected costing, permission/cutover setup, measured feasibility, and Frappe-side evidence for v2 admin separation, membership revision locking, activation/deactivation guards and revocation. Production authorization and business acceptance remain outstanding.
