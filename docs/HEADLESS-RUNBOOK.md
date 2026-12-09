# FlowOS Headless ERPNext Runbook

## Architecture

- **Public:** `app.flowos.com` — Next.js FlowOS (sole UI)
- **Internal:** `erp.flowos.com` — ERPNext API only (`/api/*`, `/files/*`); `/desk` blocked from `0.0.0.0/0`
- **VPN:** `desk.flowos.com` — full ERPNext desk for finance reports (rollback fallback)
- **BFF:** `/api/erpnext/*` — all ERPNext access; credentials never in browser

## Infra

Deploy stack from [`infra/headless-erpnext/`](../infra/headless-erpnext/README.md):

```bash
cd infra/headless-erpnext && docker compose up -d
```

Staging smoke checklist: see `infra/headless-erpnext/README.md`.

## Environment

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | Postgres user store (required staging/prod) |
| `ERNEXT_URL` | ERPNext site URL |
| `ERNEXT_API_KEY` / `ERNEXT_API_SECRET` | Service account (fallback only when enabled) |
| `ALLOW_SERVICE_ACCOUNT_FALLBACK` | Set `false` in staging and production |
| `REQUIRE_ERPNEXT_LOGIN` | Set `true` in staging and production |
| `NEXTAUTH_SECRET` | Session signing |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated emails allowed to publish custom DocTypes/Workflows (internal ops only) |
| `PLATFORM_ADMIN_USER_IDS` | Comma-separated FlowOS user ids allowed to publish, used when email matching is not enough |
| `USER_SECRET_ENCRYPTION_KEY` | Encrypt per-user API secrets at rest |
| `USER_STORE_PATH` | File store fallback when `DATABASE_URL` unset (dev only) |
| `UPSTASH_REDIS_REST_URL` / `TOKEN` | Redis rate limiter (multi-instance) |
| `NEXT_PUBLIC_USE_TABS` | Set `false` to flatten forms |

Copy `.env.staging.example` for staging cutover.

## Dynamic routing (Phase 9)

- **Registry:** `GET /api/erpnext/modules` — DocType meta grouped by module; cache key `modules:{erpnextUserId}`, TTL 15m
- **Routes:** `dashboard/[module]/[doctype]` (+ `/new`, `/[id]`) — 14 core slugs unchanged
- **Custom DocType (ERPNext desk):** Create in ERPNext → appears in registry after cache refresh (max 15m) or `POST /api/erpnext/modules/invalidate`
- **Custom modules (FlowOS builder, Phase 10):** Inside the settings tree below. A tenant `org_admin` drafts in Neon; **Publish to ERPNext** requires **Platform Admin** (`PLATFORM_ADMIN_EMAILS` / `PLATFORM_ADMIN_USER_IDS`) and executes as the service identity, not the tenant user. A Platform Admin publishes → merged into registry sidebar. Re-pressing **Publish to ERPNext** sends edited fields to the same DocType (the ERP write is an upsert); a published entity whose local fields are newer shows "field changes not published". Requires `developer_mode` on ERPNext site (set by `erpnext/scripts/bootstrap-minimal.sh`). Draft fields may include a **nested object** (`type: "table"`), which publish turns into a Frappe child DocType — see *Nested objects* in `ERP-DOCUMENT-SHELL-SPEC.md`. Republish propagates adds, renames, deletes, retypes and reorders; renames copy values across and leave the old column orphaned.
- **Settings hub (Phase 11+):** One hierarchy, `Settings > Modules > <module> > <entity> > Configure`:
  - **Team** — `/dashboard/settings/team` (org_admin + manager)
  - **Modules** — `/dashboard/settings/modules` (org_admin), one card per module
  - **Module** — `/dashboard/settings/modules/{slug}` — its entities, plus `+ Add entity` and publish for app-created modules
  - **Entity** — `/dashboard/settings/modules/{slug}/entities/{entity}` (org_admin) — tabs: Table columns, Form layout, Defaults
  - **Entity fields** — `…/entities/{entity}/fields` — the field builder for app-created entities
  - `/dashboard/settings/doctypes` and `/dashboard/settings/custom-modules*` redirect into the tree.
- **Presentation config storage:** `DocTypeConfig` is keyed by the **ERPNext DocType name** (`Customer`, or the published `{orgSlug}-{entitySlug}` for custom entities) and is never written back to ERPNext. `ModuleConfig.defaultListFields` / `hiddenFormFields` stay read-only fallbacks; sections themselves can be ordered, not created, because a Section Break is ERPNext schema.
- **Rollback:** `git revert <commit-that-deleted-static-pages>` restores static `page.tsx` files

## Organization model

- **Multi-org schema:** `Organization`, `TeamMember.orgId`, `ModuleConfig.orgId`, `CustomModule.orgId`, `DocTypeConfig.orgId`
- **Signup:** Creates org + `org_admin` membership; JWT carries `orgId`, `orgRole`, `activeOrgId`
- **Default org:** Existing data backfilled to `org_default` (slug `default`) via migration + `scripts/seed-org.ts`
- **Org switching:** Deferred; schema supports multiple memberships per user
- **Legacy sessions:** Users without `orgId` in JWT must sign in again

## Team module (Phase 11)

### Invite flow

1. Org admin POST `/api/team/members` with `{ email, name, role, moduleAccess? }`
2. System generates `usr_{hex}` userId + random password
3. Creates Neon `User`, `TeamMember` (status `pending`), ERPNext `User`, and API keys
4. Dev: credentials printed to server stdout; prod: set `TEAM_EMAIL_ENABLED=true` when SMTP is wired
5. User signs in at `/` with Login ID + password; first login sets status → `active`

### Roles

| FlowOS | ERPNext roles |
|--------|---------------|
| org_admin | Company Admin, Sales Master Manager, Purchase Master Manager, Stock Manager, Accounts Manager |
| manager | Sales Manager, Purchase Manager, Stock Manager, Accounts Manager |
| member | Sales User, Purchase User, Stock User, Accounts User |

`org_admin` **must not** receive `System Manager`. That role is reserved for the
Platform Admin/provisioning service identity, which is the only identity that may
publish custom DocTypes and Workflows. A tenant admin who needs publishing help
goes through the Platform Admin path.

Role synchronization is a diff: changing `org_admin -> manager -> member` removes
the managed roles that are no longer desired and preserves roles granted outside
FlowOS (including `System Manager`, which is a migration concern, not a tenant
role change).

### Bootstrap existing admins

```bash
npx tsx scripts/seed-org.ts
npx tsx scripts/bootstrap-team.ts
```

Creates `TeamMember { role: org_admin }` for existing users with ERPNext System Manager when org has no team rows. First System Manager login also auto-bootstraps via `ensureBootstrapAdmin`.

### Module access

- `TeamMember.moduleAccess`: `null` = all modules; non-empty array = sidebar + route restriction
- Enforced in `getModuleRegistryForSession`, dashboard layout hub filter, and `resolveDocRoute`

### API routes

| Route | Auth |
|-------|------|
| `GET/POST /api/team/members` | org_admin / manager |
| `GET/PATCH/DELETE /api/team/members/[id]` | org_admin / manager + hierarchy |
| `POST /api/team/members/[id]/reset-password` | org_admin / manager |
| `POST /api/team/sync-erpnext` | org_admin + System Manager (legacy; quarantine in Contract v2) |
| `POST /api/modules/custom/[id]/publish` | Platform Admin (tenant scope verified, service-identity write) |
| `POST /api/workflows/[slug]/publish` | Platform Admin (tenant scope verified, service-identity write) |
| `GET/PATCH/DELETE /api/settings/modules` | org_admin |
| `GET/POST/PATCH/DELETE /api/settings/doctypes` | org_admin |
| `GET/PATCH/PUT /api/settings/reserves` | org_admin; `PATCH` writes configuration, `PUT` is a caller-bound `set_user_entitlements` |

### Reserve governance (Contract v2)

- `ensureTenantErpBootstrap(orgId)` is idempotent and runs best-effort at signup and on every `saveOrgErpSettings()`: Company, owner `User` with the scoped Company Admin profile, `User Permission(allow="Company")`, and an inactive `Reserve Settings`. Failures are recorded under the organization's `settings.erpBootstrap` for retry.
- The reserves screen reads `get_settings(company)` including `memberships`; the user picker is `listCompanyErpUsers(company)`, rooted in the Company `User Permission` and never the global `User` list.
- `PATCH` writes only `configuration` through `save_settings` and refuses to enable routing without one active HOD and one active operator or receiver. `PUT` writes one membership through `set_user_entitlements` with the caller's ERP identity, `expected_revision` and an `operation_key`; the last active HOD/approver cannot be removed while routing is on.
- Removing a team member clears reserve entitlements, deletes the Company `User Permission`, invalidates the FlowOS snapshot, then marks the local membership inactive. `User.enabled = 0` is set only when no other active or pending organization remains.

## Security controls

1. **Doctype allowlist** — registry-based `assertPermittedDoctypeForSession` (+ lookup helpers: Company, Currency, UOM, Price List)
2. **Rate limiting** — `src/middleware.ts` (100/user/min, 200/IP/min; Upstash async when configured)
3. **Audit logs** — JSON lines `{type: "erp_mutation", ...}` on stdout
4. **File proxy** — requires `doctype` + `docname`; path prefix allowlist; `has_permission` read check
5. **Credentials** — `getCredentialsOrThrow()`; no service-account bypass in permissions/upload/file-proxy

## Auth migration

1. `npx prisma migrate dev` — create Postgres `User` table
2. `npm run users:migrate` — backfill `.data/users.json` (encrypts secrets on import)
3. Users log in via NextAuth → bcrypt verify → ERPNext sync → per-user API keys
4. Set `ALLOW_SERVICE_ACCOUNT_FALLBACK=false`
5. Force re-login for all users

## Rollback drill (<15 min target)

1. Re-enable VPN access to `desk.flowos.com` (full `/desk`)
2. Set DNS for `app.flowos.com` to maintenance page
3. Restore ERPNext volume snapshot if needed
4. Verify finance can run GL / Stock Balance reports on VPN desk

## Monitoring

- ERPNext: `GET /api/method/ping` — p95 < 2s, 5xx < 1%
- BFF audit logs: filter `type=erp_mutation` — must include distinct `userId`
- Uptime: `app.flowos.com` + ERPNext ping
- See `docs/GOLIVE-CHECKLIST.md` for pen test and load test

## Load test (go-live)

50 concurrent users creating Sales Orders for 1 hour; p95 < 2s, zero 5xx.
