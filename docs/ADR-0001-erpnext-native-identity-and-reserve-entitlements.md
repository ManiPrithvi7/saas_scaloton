# ADR-0001: ERPNext-native identity, company admin, and reserve entitlements

- **Status:** Accepted; Contract v2 rules frozen for implementation (2026-12-09). Implementation is staged; see §7. Evidence status remains NOT IMPLEMENTED / NOT TESTED.
- **Supersedes:** the v1 `sync_membership(source_member_id, source_revision, entitlement)` model for identity and reserve membership.
- **Related:** `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md` §6A (Contract v2), `docs/HEADLESS-RUNBOOK.md` (Team module).
- **Scope:** FlowOS BFF/UI in this repository, plus the frozen contract for the separate `reserve_governance` Frappe app. The Frappe app is not in this repository.

---

## 1. Context

The earlier audit found that FlowOS and ERPNext were both claiming ownership of team identity and reserve authority. The concrete failures were:

| ID | Failure | Evidence |
|---|---|---|
| B1 | Tenant `org_admin` is mapped to ERPNext `System Manager` on a shared site, defeating company isolation. | `src/lib/team/roles.ts:59-87`, `src/lib/auth/require-system-manager.ts:14-22` |
| B2 | BFF company scoping and native `User Permission` are treated as alternatives rather than layers. | `src/lib/erpnext/org-scope.ts:98-125` |
| B3 | `User.enabled = 0` alone does not revoke FlowOS JWTs (30 days), local password login, snapshots, or cached decisions. | `src/lib/auth.ts:421`, `src/lib/auth/session-snapshot.ts` |
| B4 | `source_revision` came from `TeamMember.updatedAt`, which does not change when an entitlement changes. | `src/app/api/settings/reserves/route.ts:122` |
| B5 | `TeamMember` also owns `moduleAccess`, `department`, and invite lifecycle state, so it cannot simply be deleted. | `prisma/schema.prisma:44-67`, `src/lib/team/module-access.ts`, `src/app/api/board/route.ts:119-141` |
| B6 | Company creation and Reserve Settings provisioning are not part of signup and are not retried when ERP is unavailable. | `src/lib/settings/erp-setup.ts:70,102-146`, `src/lib/auth.ts:188-190,379-381` |
| B7 | Membership writes through `save_settings` can be lost or can overwrite settings. | `src/app/api/settings/reserves/route.ts:74-79` |
| B8 | `listERPNextUsers()` is global, not company-scoped. | `src/lib/team/erpnext-sync.ts:190-199` |
| B9 | Role synchronization is append-only, so a downgrade can leave `System Manager` behind. | `src/lib/team/erpnext-sync.ts:72-84` |
| B10 | The handoff contract is frozen and v1, but FlowOS needs a different membership model. | `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md:5,87,170` |

The root cause is split-brain state: FlowOS tried to own entitlement state it could not authoritatively know, while ERPNext owned the identity and permission state that actually decided access.

---

## 2. Decision

ERPNext is authoritative for:

- `User` identity and `enabled` state
- native base `Role` assignments
- `User Permission(allow="Company", for_value=<company>)`
- reserve entitlements in `Reserve Settings` membership rows

FlowOS remains authoritative for:

- the local login/session projection (`User`, `TeamMember`)
- `moduleAccess`, `department`, and invite lifecycle state
- the BFF/UI presentation layer

FlowOS must **not** add `is_hod`, `is_operator`, `is_receiver`, or `is_reserve_admin` to Prisma.

### D1. Two-tier admin separation

- **Platform Admin (`System Manager`):** held only by the internal ops/provisioning identity used by `getServiceERPNextClient()`. Owns app installation, custom DocType/Workflow publishing, and cross-tenant provisioning. Never assigned to tenant users.
- **Tenant `org_admin` (`Company Admin`):** a scoped role profile without `System Manager`, for example `Company Admin`, `Sales Master Manager`, `Purchase Master Manager`, `Stock Manager`, `Accounts Manager`, bound by `User Permission(allow="Company", for_value=<company>, apply_to_all_doctypes=1)`.
- **FlowOS base roles:** remain `org_admin | manager | member` in `src/lib/team/roles.ts`.
- **Reserve duties:** `is_hod`, `is_operator`, `is_receiver`, `is_reserve_admin` remain per-company boolean entitlements inside `Reserve Settings`, not FlowOS roles.

### D2. Isolation is defense-in-depth

`User Permission` is an additional native layer, not the only boundary. Keep the BFF company filters (`appendCompanyScopeFilter`, `docInCompanyScope`) and keep them in front of every read. `User Permission` does not cover global masters, service-account calls, `ignore_permissions=True`, raw SQL, or every report path. Every reserve DocType must carry a `company` field.

### D3. Reserve Settings owns entitlements

The `Reserve Settings` membership child table stores one row per ERPNext `User` per company:

| Field | Type | Rule |
|---|---|---|
| `erp_user` | Link `User` | Required; enabled; not `Administrator`/`Guest`; must have a Company `User Permission`. |
| `full_name` | Data | Display cache; refreshed from `User.full_name`. |
| `is_hod` | Check | Boolean. |
| `is_operator` | Check | Boolean. |
| `is_receiver` | Check | Boolean. |
| `is_reserve_admin` | Check | Boolean. |
| `active` | Check | Boolean; inactive rows do not count for activation or authorization. |

There is no `source_member_id` in Contract v2. The ERPNext `User` is the key.

### D4. Contract v2 methods

| Method | Verb | Purpose |
|---|---|---|
| `get_settings(company)` | GET | Returns settings plus `memberships`. |
| `save_settings(company, expected_revision, configuration)` | POST | Updates `enabled`, `expiry_hours`, `recipients`, `pools` only. Never touches `memberships`. |
| `set_user_entitlements(company, erp_user, flags, expected_revision, operation_key)` | POST | Creates/updates/removes one membership row and writes an immutable audit entry. |
| `sync_membership(...)` | POST | Deprecated in v2; removed after migration evidence. |

`set_user_entitlements` is an interactive command: it must be called with the caller's ERP identity so the Frappe controller can enforce the tenant Company Admin / `is_reserve_admin` gate. The service identity is only for `ensureTenantErpBootstrap` and initial provisioning. If the BFF calls membership writes with the service key, the extension cannot distinguish one tenant admin from another and the audit actor becomes the service account.

### D5. Concurrency

`expected_revision` is compared against `Reserve Settings.modified` (or an explicit integer `revision` field) under a row lock on `Reserve Settings`. Mismatch returns HTTP `409` / `STALE_REVISION`. `operation_key` is unique per `(company, operation_key)`; same key and same request returns the committed result, changed request returns a conflict.

### D6. Activation and deactivation invariants

While `Reserve Settings.enabled = 1`, the controller must reject any save or entitlement change that would leave:

- fewer than one enabled `User` with `is_hod = 1`, or
- fewer than one enabled `User` with `is_operator = 1` **or** `is_receiver = 1`.

The same guard applies when toggling `enabled` from `0` to `1`. Setting `is_hod = 0` or `active = 0` on the last active HOD while enabled is rejected.

### D7. Tenant bootstrap

Add an idempotent `ensureTenantErpBootstrap(orgId)` that ensures:

1. `Company` exists.
2. The owner's ERPNext `User` exists with scoped Company Admin roles (not `System Manager`).
3. `User Permission(allow="Company", for_value=company)` exists.
4. `Reserve Settings` exists with `enabled = 0` and zero membership rows.

Trigger best-effort on signup and synchronously on `saveOrgErpSettings()`. If ERP is unavailable, leave a durable retry marker; do not create a half-provisioned tenant silently.

### D8. Removal and revocation order

**Remove from company:**

1. `set_user_entitlements` with all flags `false` / `active = 0`.
2. Delete the `User Permission` for that company.
3. Invalidate FlowOS `session-snapshot`.
4. Mark local `TeamMember.status = "inactive"`.

**Global account disable** only when the user has no remaining active organizations:

1. `User.enabled = 0`.
2. Rotate/revoke ERP API keys.
3. Invalidate FlowOS JWT/session snapshot.
4. Block local login in `auth.ts` if the local projection is inactive.

### D9. Company-scoped user lookup

Add `listCompanyErpUsers(company)` that queries `User Permission` filtered by `allow = "Company"` and `for_value = company`, joins active `User` details, and never calls unscoped `listERPNextUsers()`. This is the only source the reserve settings UI may use for the member picker.

### D10. Managed role synchronization

`syncErpnextUserRoles()` must diff managed roles, add missing ones, and remove managed roles that are no longer desired. It must preserve roles granted outside FlowOS, and it must not be used to remove the last platform `System Manager`. Wire it into `updateTeamMember()`.

### D11. `TeamMember` is a projection

`TeamMember` remains for `userId`, `orgId`, `role`, `status`, `moduleAccess`, `department`, `erpnextUserId`, and invite state. It is a local projection, not the authority for ERP identity or reserve entitlements. The dashboard/sidebar/route guard/board may continue to read it.

---

## 3. Contract v2 authorization matrix

| Operation | Platform Admin | Tenant `org_admin` / Company Admin | `is_reserve_admin` | HOD | Operator | Receiver | Ordinary member |
|---|---|---|---|---|---|---|---|
| Install/migrate extension | yes | no | no | no | no | no | no |
| Publish custom DocType/Workflow | yes | no | no | no | no | no | no |
| `get_settings` | yes | yes | yes | yes (read) | yes (read) | yes (read) | yes (company read) |
| `save_settings` | yes | yes | yes | no | no | no | no |
| `set_user_entitlements` | yes | yes | yes | no | no | no | no |
| `execute` approve/reassign/override | no | no | no | yes | no | no | no |
| `execute` dispatch | no | no | no | no | yes | no | no |
| `execute` receive | no | no | no | no | no | yes | no |

The FlowOS BFF and the Frappe controller must both enforce this matrix. A global role, JWT, or caller-supplied `company` is insufficient.

---

## 4. Contract v2 errors

| Code | HTTP | Meaning |
|---|---|---|
| `UNAUTHENTICATED` | 401 | No usable caller identity. |
| `FORBIDDEN` | 403 | Caller lacks company/admin/entitlement authority. |
| `NOT_FOUND` | 404 | Company, user, or membership not visible to caller. |
| `STALE_REVISION` | 409 | `expected_revision` does not match the locked document. |
| `IDEMPOTENCY_CONFLICT` | 409 | Same `operation_key` with a different request. |
| `INVALID_INPUT` | 422 | Unknown field, invalid flag, invalid target user, duplicate membership. |
| `LAST_HOD` | 409 | Change would leave an enabled company with no active HOD. |
| `LAST_APPROVER` | 409 | Change would leave an enabled company with no operator/receiver. |
| `UNAVAILABLE` | 503 | ERPNext unreachable or transaction outcome unknown. |

Existing v1 error mappings remain valid. `LAST_HOD`/`LAST_APPROVER` may be represented as `INVALID_INPUT` if the extension team prefers not to add codes, but the conflict must be explicit and must not be retried blindly.

---

## 5. Consequences

### Positive

- Entitlements have one authority and one revision.
- Removing a user can revoke reserve authority before the local projection changes.
- The UI can render actual state instead of guessing `"none"`.
- Role downgrades can be made correct.
- Company isolation gains a native layer instead of only BFF filters.
- `TeamMember` stops pretending to be the source of truth for ERP access.

### Negative / risks

- `User Permission` behavior must be verified on the target Frappe version, especially for `System Manager`, custom DocTypes, reports, and child tables.
- `enabled = 0` does not revoke FlowOS JWTs; explicit local denial is still required.
- Team management becomes dependent on ERP availability.
- Removing `System Manager` from tenant `org_admin` breaks custom module/workflow publishing until the platform-admin path exists.
- Backfill is required for existing `TeamMember` rows, ERP users, and permissions.
- The service account used for provisioning must be least-privilege and audited.

---

## 6. Alternatives considered

1. **Add reserve flags to Prisma `TeamMember`.** Rejected: recreates split-brain state and reintroduces stale revisions.
2. **Keep `sync_membership` and add flags to the payload.** Rejected: still keyed by a Prisma identity and still needs a local entitlement store for reads.
3. **Use only `User Permission` for isolation and remove BFF scoping.** Rejected: global masters, service keys, raw SQL, and `ignore_permissions` escape it.
4. **Keep `System Manager` for tenant admins and rely on `User Permission`.** Rejected: a role that can manage users/permissions cannot be the tenant boundary.
5. **Delete `TeamMember` entirely.** Rejected for now: `moduleAccess`, `department`, invite state, and FlowOS login identity need a home; a projection is cheaper and safer.

---

## 7. Implementation staging

### Step 1 — Build blocker (done)

- Fixed the malformed `refill_supplier` conditional in `src/components/settings/ReserveSettings.tsx`.
- Also corrected three pre-existing `buildLinkTargetOptions` call sites that passed `customModules` instead of `registry`.
- `npx tsc --noEmit` passes.

### Step 2 — Admin separation (done)

The platform-admin publishing path ships first; `System Manager` is no longer part of the tenant `org_admin` mapping. The code change set was:

- `src/lib/team/roles.ts:59-87`: remove `System Manager` from the tenant `org_admin` mapping; add the Company Admin profile.
- `src/lib/auth/require-system-manager.ts:14-22`: keep this as the **platform** gate, not an org-admin gate.
- `src/app/api/modules/custom/[id]/publish/route.ts:54`, `src/app/api/workflows/[slug]/publish/route.ts:25`, `src/app/api/workflows/[slug]/route.ts:85`: confirm they are platform-only after the change.
- `src/lib/settings/erp-setup.ts`: create/ensure the Company Admin `Role` if the extension requires a custom role.
- Tests/docs: update `tests/team-erpnext-sync.spec.ts` and `docs/HEADLESS-RUNBOOK.md`, which currently disagree with the code.

Gate: tenant admins must not lose publishing until a platform-admin path is available. **Gate met:** publishing runs only through `isPlatformAdmin()` and the service identity.

### Step 3 — Contract v2 (this ADR)

- This ADR plus `docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md` §6A.
- The Frappe team builds and tests against §6A. The FlowOS BFF/UI now implement the v2 client side (parsers, validation, caller-bound writes, guards); the Frappe app itself remains unimplemented and untested until staging evidence exists.

### Step 4 — ERP extension

- Add the membership fields and audit log.
- Implement `get_settings`, `save_settings`, `set_user_entitlements`.
- Add activation/deactivation invariants, row locks, revision checks, and target validation.
- Protect membership fields from generic REST/Desk edits.
- Add staging evidence.

### Step 5 — Tenant bootstrap (done)

- `ensureTenantErpBootstrap(orgId)` lives in `src/lib/settings/erp-setup.ts`.
- Called best-effort from signup and synchronously from `saveOrgErpSettings()`.
- Retry state is persisted under `organization.settings.erpBootstrap`; reconciliation is still manual.

### Step 6 — BFF (done)

- `ReserveSettings` types/parsers read `memberships` from both v1 and v2 envelopes.
- `PUT /api/settings/reserves` calls caller-bound `set_user_entitlements`.
- `listCompanyErpUsers(company)` is the only tenant-facing user source.
- Role sync is wired into `updateTeamMember()`.
- The two-level removal sequence lives in `src/lib/team/offboarding.ts` and is wired into `DELETE /api/team/members/[id]`.

### Step 7 — UI (done)

- `/dashboard/settings/reserves` is registered in `SettingsNav.tsx` and `access-shared.ts`.
- The screen loads live membership state.
- Four duty checkboxes (plus `active`), a company-scoped user picker, and last-HOD/last-approver messages are in place.
- An “Assign Reserve Roles” link from Team is still open.

### Step 8 — Migration and quarantine

- Backfill existing `TeamMember` rows to ERP `User` / `User Permission`.
- Backfill existing (empty) entitlements or document that none exist.
- Quarantine `/api/team/sync-erpnext` and `scripts/bootstrap-team.ts` behind CLI-only maintenance.
- Remove v1 `sync_membership` only after migration evidence.

### Step 9 — Boundary tests (partial)

Pure-function coverage now exists for role diffs, platform-admin allowlists, entitlement validation, activation, last-HOD/last-approver, and v1/v2 membership parsing. Live boundaries — cross-company denial, service-key bypass, disabled-user cookie/API-key replay — still require staging evidence.

---

## 8. Open questions / gates

1. Does the target Frappe version apply `User Permission` to `System Manager`? Treat “no” as the default until proven.
2. Does `User.enabled = 0` invalidate existing API keys and active sessions on the target version?
3. Is a custom `Company Admin` role required, or can the four standard manager roles suffice?
4. Which service identity is allowed to create `User`/`User Permission`, and how is it audited?
5. Where do `moduleAccess` and `department` live long-term: ERP custom fields or a FlowOS projection?
6. How is multi-org membership resolved while `resolveMembershipForLogin()` rejects more than one active membership?
7. What is the backfill and rollback plan for existing tenants?

Contract v2 is not implemented or tested until the Frappe team returns staging evidence against the approved target.
