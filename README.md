# SaaS + ERPNext (API-only)

Next.js application that implements your custom UI and business logic while using **ERPNext as an unmodified backend** via its REST API.

## Architecture

- **Data flow**: User → Next.js Frontend → Next.js API Routes → ERPNext REST API → ERPNext DB
- **ERPNext**: Run separately (e.g. Docker on a VPS). Never modify its source; use API only.
- **This repo**: All proprietary code (UI, auth, API proxy, validation) lives here.

## Setup

1. **Environment**
   - Copy `.env.example` to `.env.local`
   - Set `ERNEXT_URL`, `ERNEXT_API_KEY`, `ERNEXT_API_SECRET` (from your ERPNext instance)
   - Set `NEXTAUTH_SECRET` (e.g. `openssl rand -base64 32`)
   - Optional: `DATABASE_URL` for your own user DB

2. **Install and run**
   ```bash
   npm install
   npm run dev
   ```
   App: http://localhost:3000

3. **Health check**
   - `GET /api/health/erpnext` – checks connectivity to ERPNext (server-side only)

## Detail pages (DocDetail)

All document detail pages under `src/app/dashboard/**/[id]/page.tsx` are thin wrappers around the shared `DocDetail` component. This means detail pages consistently support:

- Save (draft)
- Submit / Cancel (when the DocType is submittable)
- Print (PDF)
- Attachments (upload/delete while draft)

## File downloads (private/relative URLs)

ERPNext `File.file_url` values are often **relative** (e.g. `/files/...`) and may be **private**. To avoid exposing ERPNext credentials to the browser, the UI opens attachments via:

- `GET /api/erpnext/file-proxy?path=<file_url>`

This endpoint authenticates server-side (service account) and streams the file back with `Content-Disposition: inline`.

## Full ERP implementation

- **Investigation & plan:** [../docs/ERPNext-Full-Implementation-Investigation.md](../docs/ERPNext-Full-Implementation-Investigation.md) – ERPNext scope, API patterns, phased plan, and improvements for implementing the full ERP in this app.

## Spec-driven development

- Use **Spec Kit** from this directory: `/speckit.specify`, `/speckit.plan`, `/speckit.tasks`, `/speckit.implement`
- Constitution: `.specify/memory/constitution.md`
- Root repo `.cursorrules` and plan: see parent directory

## Structure

- `src/app/api/erpnext/` – proxy endpoints to ERPNext (e.g. `sales-order`, …)
- `src/app/api/auth/` – NextAuth
- `src/lib/erpnext/client.ts` – ERPNext REST client (server-only)
- `src/app/dashboard/` – protected dashboard and module pages

### Frontend documentation

- **[docs/FRONTEND-SUMMARY.md](./docs/FRONTEND-SUMMARY.md)** — detailed overview of the Next.js frontend: `src/app`, `src/components`, routing, auth, ERPNext API usage, and UI patterns.

## ERPNext (sibling)

ERPNext runs in the **sibling directory** `../erpnext/` (Docker). See [erpnext/README.md](../erpnext/README.md) to start it and create an API user, then set `ERNEXT_URL`, `ERNEXT_API_KEY`, `ERNEXT_API_SECRET` in `.env.local`.

### Quick start (run both app + ERPNext)

1. **Start ERPNext** (first time can take 5–10 minutes for site creation):
   ```bash
   cd erpnext
   docker compose up -d
   docker compose logs -f create-site   # wait until site "frontend" is created
   ```
2. **Open ERPNext UI**: http://localhost:8080 → log in as `Administrator` / `admin`.
3. **Create API keys**: Setup → Users and Permissions → User → open **Administrator** → **API Access** → **Generate Keys**. Copy API Key and API Secret.
4. **Configure SaaS** in `saas/.env.local`:
   ```bash
   ERNEXT_URL=http://localhost:8080
   ERNEXT_API_KEY=<paste API Key>
   ERNEXT_API_SECRET=<paste API Secret>
   ERNEXT_SITE_NAME=frontend
   ```
5. **Run SaaS**: `cd saas && npm run dev` → http://localhost:3000. Check health: http://localhost:3000/api/health/erpnext (should return `{"ok":true}`).

## E2E tests (Playwright)

1. Start the app (and ERPNext):

```bash
cd saas
npm run dev
```

2. Install browser binaries (first time only):

```bash
cd saas
npx playwright install
```

3. Run the smoke test:

```bash
cd saas
npm run test:e2e
```

The main smoke test is `tests/sales-order.spec.ts` (Sales Order → attachment upload/open via file proxy → submit → cancel). It will **auto-skip** if `/api/health/erpnext` is not OK.

### Troubleshooting: 502 or "ERPNext unreachable"

If dashboard pages (Customer, Sales Order, etc.) return **502** or "Invalid credentials"/connection errors:

- **ERPNext not running**: Run `docker compose up -d` in `erpnext/` and wait for `create-site` to finish (`docker compose logs -f create-site`).
- **Wrong URL**: Ensure `ERNEXT_URL` in `saas/.env.local` is exactly where ERPNext is (e.g. `http://localhost:8080` with no trailing slash). Restart `npm run dev` after changing `.env.local`.
- **Missing or wrong API keys**: In ERPNext, generate API Key + API Secret for the user (e.g. Administrator) and set `ERNEXT_API_KEY` and `ERNEXT_API_SECRET` in `saas/.env.local`.
- **Health check**: `GET http://localhost:3000/api/health/erpnext` returns details when ERPNext is unreachable (e.g. connection refused).

## Deployment

- **Next.js**: Vercel or custom server (`npm run build && npm run start`)
- **ERPNext**: Run `docker compose up -d` in `erpnext/` on a VPS, or use managed (e.g. Frappe Cloud)
