# FlowOS Verification Log

**Date:** June 2026  
**Purpose:** Validate Sprint 0–3 claims before production cutover.

## Go/No-Go gate

| Gate | Result | Notes |
|------|--------|-------|
| DocCreate on all 14 `/new` pages | **PASS** | All import `DocCreate`; thin wrappers |
| ChildTableGrid item fetch-on-set | **PASS (partial)** | `get-item-details` on `item_code` change; child Link search not wired |
| If either broken → stop Postgres/infra | **GO** | Core create + item fetch functional |

## Core checks (6)

| # | Check | Result | Evidence |
|---|-------|--------|----------|
| 1 | DocCreate on 14 `/new` pages | **PASS** | 14 files grep `DocCreate` |
| 2 | Item fetch-on-set | **PASS (partial)** | `ChildTableGrid.tsx` → `POST get-item-details` |
| 3 | TotalsBlock accuracy | **DEFERRED** | Requires tax template inject (Phase 4) + staging ERP |
| 4 | Rate limit 429 | **PASS (single-instance)** | `middleware.ts` LRU 100/user/min |
| 5 | File-proxy IDOR | **FAIL → FIXED** | Required `doctype`+`docname`; Phase 2 |
| 6 | DOMPurify HTML fields | **PASS** | `ERPForm.tsx` L79–86, `fieldtype=HTML` only |

## Additional checks (4)

| # | Check | Result | Notes |
|---|-------|--------|-------|
| 7 | Tab feature flag | **PASS** | `NEXT_PUBLIC_USE_TABS` + `groupFieldsIntoTabs()` in `ERPForm` |
| 8 | DOMPurify scope | **PASS (scoped)** | Only `HTML` fieldtype; `Text Editor` not implemented in renderer |
| 9 | ERPNext naming series | **PASS** | `DocCreate` POST omits `name`; ERPNext auto-names on create |
| 10 | PermissionProvider loading | **FAIL → FIXED** | Default deny-while-loading in Phase 5 |

## Security route gaps (Phase 0 fixes)

| Route | Issue | Fix status |
|-------|-------|------------|
| `document-attachments` | Service client, no allowlist | **FIXED** |
| `attachment/[id]` DELETE | No parent permission | **FIXED** |
| `sales-order` | Service client bypass | **FIXED** |

## Phase 9 — dynamic routing

| # | Check | Result | Notes |
|---|-------|--------|-------|
| 11 | Slug round-trip (14 core) | **PASS** | `tests/slugs.spec.ts` — no collisions, `new` reserved |
| 12 | Registry excludes istable/User/DocType | **PASS** | `tests/modules-registry.spec.ts` |
| 13 | Invalid slug → 404 | **PASS** | `tests/dynamic-routes.spec.ts` |
| 14 | `/api/erpnext/modules` shape | **PASS** | Core DocTypes under `sales`, lookup helpers separate |
| 15 | Static pages deleted | **PASS** | 46 `page.tsx` removed; dynamic routes serve core URLs |
| 16 | `generateStaticParams` (14 core) | **PASS** | Build output shows SSG for list/new routes |

## Playwright coverage

| Suite | Tests |
|-------|-------|
| `security-allowlist.spec.ts` | Unauth 401/403, auth User 403, rate limit 429, file-proxy 400/403 |
| `permissions.spec.ts` | Read-only / sales user button gating (requires staging creds) |
| `slugs.spec.ts` | Core slug round-trip, collision detection |
| `modules-registry.spec.ts` | Permission filter, excluded DocTypes, module grouping |
| `dynamic-routes.spec.ts` | 404 on invalid slug, modules API, core list route |
| `team-roles.spec.ts` | Role hierarchy, ERPNext role mapping |
| `team-module-access.spec.ts` | Hub/registry filter by moduleAccess |
| `team-credentials.spec.ts` | userId/password generation format |
| `module-config.spec.ts` | ModuleConfig hub merge and visibility |
| `team-erpnext-sync.spec.ts` | FlowOS → ERPNext role mapping |

## Phase 11 checks

| # | Check | Result | Notes |
|---|-------|--------|-------|
| 11 | Invite creates User + TeamMember + ERPNext User | **MANUAL** | POST `/api/team/members`; verify console credentials |
| 12 | Login ID or email sign-in | **PASS** | `findUserByLogin` in auth |
| 13 | Open signup blocked | **PASS** | `/signup` redirects; authorize rejects unknown users |
| 14 | Module access route guard | **PASS** | `assertModuleRouteAccess` in `resolveDocRoute` |
| 15 | ModuleConfig sidebar merge | **PASS** | `getAllModuleHubsForTenant` + settings UI |

## Sign-off

- [ ] Phase 0 complete
- [ ] Phase 1 Postgres migrated
- [ ] Phase 2 `ALLOW_SERVICE_ACCOUNT_FALLBACK=false` in staging
- [ ] Phase 3 staging ERP smoke green
- [ ] Phase 4 tax E2E matches Desk
