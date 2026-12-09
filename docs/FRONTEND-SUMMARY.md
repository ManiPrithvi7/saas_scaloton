# SaaS Frontend — Detailed Summary

This document describes the **Next.js (App Router) frontend** in the `saas/` directory: what exists today, the shared ERP document shell, and what remains for production headless cutover.

**Last updated:** June 2026 (post Sprint 0–3 implementation pass).

---

## 1. Current state (as of June 2026)

### Stack

| Layer | Technology |
|--------|------------|
| Framework | **Next.js 16** (App Router) |
| UI | **React 19**, **Tailwind CSS v4** (`@tailwindcss/postcss`) |
| Auth | **NextAuth v4** (Credentials, JWT sessions) |
| Toasts | **Sonner** (`toast.success` / `toast.error` on save, submit, bulk actions) |
| HTTP (browser) | `fetch` / `erpFetch` → same-origin `/api/*` |
| HTTP (server → ERPNext) | `axios` via `src/lib/erpnext/client-factory.ts` (never in the browser) |

**Design goal:** Custom FlowOS UI with ERPNext Desk parity where needed, while **ERPNext stays API-only**.

### Typography (`app/layout.tsx`)

| Role | Font | CSS variable |
|------|------|----------------|
| Body | **DM Sans** | `--font-sans` |
| Display / headings | **Fraunces** | `--font-display` |
| Numeric / mono | **DM Mono** | `--font-mono` |

Geist is **not** used. Do not reference Geist in new docs or components.

### Design tokens (`app/globals.css`)

FlowOS uses **CSS variables**, not raw `zinc-*` palette classes:

| Token | Purpose |
|-------|---------|
| `--bg`, `--surface`, `--surface-2`, `--surface-3` | Page and card backgrounds |
| `--text-primary`, `--text-secondary`, `--text-tertiary` | Text hierarchy |
| `--accent`, `--accent-hover`, `--accent-light` | Primary actions |
| `--border`, `--border-strong` | Borders |
| `--success`, `--warning`, `--danger` (+ `-bg` variants) | Status colours |
| `--radius`, `--radius-sm`, `--shadow`, `--shadow-md` | Shape and elevation |

Shared primitives (prefer these over ad-hoc Tailwind):

- `.fo-card`, `.fo-card-header`, `.fo-card-body`
- `.fo-input`
- `.fo-btn`, `.fo-btn-primary`

Example: `className="fo-card p-4"` and `bg-[var(--bg)]`, not `bg-zinc-50` / `border-zinc-200`.

### Authentication — upgraded, not production-final

> **Warning:** Auth is **better than MVP** but **not production-ready** until an external user store replaces the file adapter.

| Aspect | Status |
|--------|--------|
| Session gate | NextAuth required for `/dashboard/*` and `/api/erpnext/*` |
| User identity | Per-email user id (no longer hardcoded `id: "1"`) |
| User store | **File-based** `.data/users.json` via `src/lib/users/store.ts` — dev/staging adapter |
| ERPNext linkage | Login attempts `syncErpnextUserForFlowUser` → ERPNext login + API key generation |
| Session fields | `erpnextUserId`, `roles[]` in JWT/session |
| Service account | Fallback when user has no API keys; disable in prod with `ALLOW_SERVICE_ACCOUNT_FALLBACK=false` |

Set `REQUIRE_ERPNEXT_LOGIN=true` to reject sign-in when ERPNext credentials fail.

### Security hardening (Sprint 0 — implemented)

| Control | Location |
|---------|----------|
| Doctype allowlist | `src/lib/erpnext/permitted-doctypes.ts` + registry (`assertPermittedDoctypeForSession`) → 403 on `User`, `DocType`, etc. |
| Rate limiting | `src/middleware.ts` — 100 req/min per user, 200 per IP (LRU; Upstash optional) |
| Param validation | `src/lib/erpnext/validate-params.ts` |
| Audit logs | `src/lib/erpnext/audit.ts` — JSON mutation lines on stdout |
| File proxy | Path prefix allowlist + optional `has_permission` check |

See `docs/HEADLESS-RUNBOOK.md` for ops and cutover.

### Create vs detail parity

| Route type | Pattern | Count |
|------------|---------|-------|
| **List** | `<ERPList doctype="…" />` | 14 |
| **Detail** | `<DocDetail doctype="…" name={id} />` | 14 |
| **Create** | `<DocCreate doctype="…" />` via `DocCreateView` | 14 (dynamic routes) |

All DocType URLs are served by **3 dynamic route files** + shared views (`DocListView`, `DocCreateView`, `DocDetailView`). Static per-DocType `page.tsx` files were removed in Phase 9.

### Directory map (`src/`)

```
saas/src/
├── app/
│   ├── layout.tsx              # DM Sans / Fraunces / DM Mono + Providers
│   ├── globals.css             # FlowOS tokens + .fo-* primitives
│   ├── middleware.ts           # Rate limit on /api/erpnext/*
│   ├── api/auth/               # NextAuth + sync-erpnext-user
│   ├── api/erpnext/            # BFF routes (document, meta, connections, workflow, …)
│   └── dashboard/              # [module]/[doctype] dynamic routes + home
├── components/
│   ├── erp/                    # Document shell (see §2)
│   ├── erp/views/              # DocListView, DocCreateView, DocDetailView
│   ├── dashboard/ModuleDashboard.tsx
│   ├── dashboard/DynamicSidebar.tsx
│   ├── settings/             # Admin tree: ModuleDetail, EntityConfig, FieldDualList,
│   │                         #   FormLayoutEditor, DefaultsEditor
│   ├── admin/                # Custom module/entity builders + publish
│   ├── ui/DataTable.tsx
│   ├── providers.tsx           # SessionProvider + Sonner Toaster
│   ├── sign-in-form.tsx
│   └── sign-up-form.tsx
├── lib/
│   ├── auth.ts                 # NextAuth + ERPNext sync on login
│   ├── auth/permissions.ts     # Permission cache (1h LRU)
│   ├── users/store.ts          # File-based user store adapter
│   ├── ux/terms.ts             # Business wording: "entity", field display names
│   ├── settings/               # settings-tree, resolve-doctype-ui, doctype-config, erp-setup
│   └── erpnext/                # client-factory, document-handler, field-layout, …
└── types/
    ├── next-auth.d.ts
    └── erpnext-meta.ts
```

---

## 2. Shared UI shell (mature components)

These components power **list** and **detail** flows today and **create** via `DocCreate`.

### Document shell (`components/erp/`)

| Component | Role |
|-----------|------|
| **`ERPList`** | Meta-driven columns, search, sort, pagination, column picker, bulk submit/cancel/delete |
| **`DocDetail`** | Load meta + doc, `ERPForm`, save/submit/cancel/delete, print, attachments |
| **`DocCreate`** | Empty doc from meta defaults → POST → redirect to detail |
| **`ERPForm`** | Section/column layout; **tabs** when `NEXT_PUBLIC_USE_TABS` ≠ `false` |
| **`ChildTableGrid`** | Meta-driven child table; qty×rate; item fetch-on-set |
| **`LinkFieldSearch`** | Desk-style link field typeahead |
| **`TotalsBlock`** | Net / tax / grand total / in words (INR) |
| **`DocConnections`** | Linked documents panel |
| **`AttachmentsPanel`** | Upload / list / delete attachments |
| **`PermissionProvider`** | `canRead` / `canWrite` / `canCreate` / `canDelete` / `canSubmit` |
| **`UnsavedChangesProvider`** | Blocks same-origin navigation when form is dirty |
| **`ErpErrorBoundary`** | Catches render errors in meta-driven views |
| **`ErpSkeletons`** | `ListSkeleton`, `DetailSkeleton` loading states |
| **`DocStatusBadge`** | `docstatus` or `workflow_state` badge |

### Other shared UI

| Component | Role |
|-----------|------|
| **`DataTable`** | Generic table; used inside `ERPList` |
| **`ModuleDashboard`** | Module hub: trend chart, KPI cards, navigation cards |

### Dashboard chrome (`app/dashboard/layout.tsx`)

- Server-side session guard → redirect to `/` if unauthenticated
- **Server-rendered sidebar** from `GET /api/erpnext/modules` registry (`DynamicSidebar`)
- Top bar: app title, user email, sign out
- `UnsavedChangesProvider` wraps main content

---

## 3. Routing overview (Phase 9 — dynamic)

### Public

| Path | Purpose |
|------|---------|
| `/` | Sign-in |
| `/signup` | Sign-up → credentials flow |

### Dynamic DocType routes

Three route files handle all DocTypes (14 core + custom from registry):

| File | Renders |
|------|---------|
| `dashboard/[module]/[doctype]/page.tsx` | `DocListView` → `ERPList` |
| `dashboard/[module]/[doctype]/new/page.tsx` | `DocCreateView` → `DocCreate` |
| `dashboard/[module]/[doctype]/[id]/page.tsx` | `DocDetailView` → `DocDetail` |

- **Slug map:** `src/lib/erpnext/slugs.ts` + `core-doc-routes.ts` (14 core URLs unchanged)
- **Registry:** `src/lib/erpnext/module-registry.ts` — DocType meta API, 15m cache per user
- **Resolution:** `resolve-route.ts` → `notFound()` on invalid slug
- **Pre-render:** `generateStaticParams` from `CORE_STATIC_PARAMS` for 14 core list/new pages

Module hubs: `dashboard/[module]/page.tsx` — registry-driven `ModuleHubView`.

### Admin settings tree (`dashboard/settings/(admin)/modules/`)

One hierarchy for org admins — ERPNext "DocType" is shown as **entity**, and no
ERP internals (`snake_case`, `Link`, `Data`) reach the screen:

| Path | Level |
|------|-------|
| `settings/modules` | every module (core, ERPNext-discovered, app-created, drafts) |
| `settings/modules/new` | create an app-owned module |
| `settings/modules/{slug}` | one module: identity + its entities + publish |
| `settings/modules/{slug}/entities/new` | create an entity inside it |
| `settings/modules/{slug}/entities/{entity}` | Table columns / Form layout / Defaults tabs |
| `settings/modules/{slug}/entities/{entity}/fields` | field builder (app-created entities) |

`src/lib/settings/settings-tree.ts` resolves session → registry → module → entity for
all of them; `settings/doctypes` and `settings/custom-modules*` redirect into the tree.
Presentation settings are stored in `DocTypeConfig` under the **ERPNext DocType name** and
are never written back to ERPNext — only the explicit Publish button touches ERPNext
(`DocType` / `Module Def`), and pressing it again pushes edited fields.

**Rollback:** `git revert` the commit that deleted static `page.tsx` files (see `docs/HEADLESS-RUNBOOK.md`).

---

## 4. BFF pattern (browser → ERPNext)

Browser **never** holds ERPNext API keys.

```
Page → fetch("/api/erpnext/…") → requireAuth() → getERPNextClientForSession()
     → per-user API key (or service-account fallback) → ERPNext REST
```

### Key API routes

| Route | Purpose |
|-------|---------|
| `document` | Generic CRUD (`?doctype=&name=`) |
| `doctype-meta` | Field definitions (cached 24h) |
| `link-search` | Link field typeahead (cached 5m) |
| `document-action` | Submit / cancel |
| `document/connections` | Linked docs |
| `document/workflow` | Workflow state + transitions |
| `permissions` | Per-doctype permission flags |
| `method/get-item-details` | Item defaults for child tables |
| `method/get-dashboard-kpis` | Module hub KPIs (per-module contract) |
| `modules` | Per-user module registry (DocType meta, 15m cache) |
| `print`, `file-proxy`, `upload` | Documents and files |

Per-doctype routes (`sales-order`, `customer`, …) remain for list defaults; generic `document` handles `DocCreate` POST.

**Health:** `GET /api/health/erpnext` — server-side connectivity check (no auth).

---

## 5. Styling conventions

- **Prefer FlowOS tokens** and `.fo-*` classes over legacy `zinc-*` utilities.
- **Responsive:** `sm:grid-cols-2`, `overflow-x-auto` on tables.
- **Dark mode:** `prefers-color-scheme: dark` overrides in `globals.css` (no manual toggle yet).

```tsx
// Good
<div className="fo-card p-4 text-[var(--text-primary)]">

// Avoid in new code
<div className="rounded-md border border-zinc-200 bg-white dark:bg-zinc-900">
```

---

## 6. Remaining work (production cutover)

| Area | Status |
|------|--------|
| Postgres user store | **Implemented** — Prisma adapter when `DATABASE_URL` set; file fallback for dev |
| `ALLOW_SERVICE_ACCOUNT_FALLBACK=false` | Set in `.env.staging.example`; enable in deployed staging |
| Upstash Redis rate limiter | **Implemented** — async middleware; fail-closed in production |
| Headless ERPNext Docker | **Scaffold** — `infra/headless-erpnext/`; deploy to staging |
| VPN desk fallback | Documented in runbook + infra README; deploy ops task |
| List virtualization | **Implemented** — `@tanstack/react-virtual` in `DataTable` when rows > 50 |
| Tax template auto-inject | **Implemented** — `get-taxes-and-charges` BFF + `ERPForm` Link hook |
| Load test + pen test | Checklist in `docs/GOLIVE-CHECKLIST.md`; execute before prod |

---

## 7. Build, lint, env

| Command | Purpose |
|---------|---------|
| `npm run dev` | Dev server (port 3000) |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run test:e2e` | Playwright (includes allowlist smoke tests) |

**Frontend-relevant env:**

| Variable | Purpose |
|----------|---------|
| `NEXTAUTH_SECRET`, `NEXTAUTH_URL` | Session |
| `ERNEXT_URL`, `ERNEXT_API_KEY`, `ERNEXT_API_SECRET` | ERPNext (server only) |
| `ALLOW_SERVICE_ACCOUNT_FALLBACK` | `false` in production |
| `REQUIRE_ERPNEXT_LOGIN` | Reject login if ERPNext sync fails |
| `USER_STORE_PATH` | File store location (default `.data/users.json`) |
| `USER_SECRET_ENCRYPTION_KEY` | Encrypt per-user API secrets |
| `NEXT_PUBLIC_USE_TABS` | `false` to flatten forms (rollback) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Optional Redis rate limiter |

---

## 8. Related documentation

| Doc | Contents |
|-----|----------|
| `saas/README.md` | Setup, Docker sibling, health check |
| `docs/ERP-DOCUMENT-SHELL-SPEC.md` | Tabs, totals, connections spec |
| `docs/HEADLESS-RUNBOOK.md` | Security, cutover, rollback, monitoring |
| `.specify/memory/constitution.md` | Project rules |

---

## 9. Summary

The frontend is a **Next.js App Router** app with a **mature document shell** (`ERPList`, `DocDetail`, `DocCreate`, `ERPForm`) and **FlowOS design tokens** (DM Sans / Fraunces, `.fo-*` primitives). All **14 create routes** use meta-driven `DocCreate`. **Sprint 0 security** (allowlist, rate limit, audit) is in code. **Auth** uses a file-based user store with ERPNext sync — replace with a real DB before production. **Infra cutover and hardening** remain in Sprints 4–6.
