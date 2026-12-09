# Headless ERPNext Staging Infra

Minimal Docker stack for local/staging ERPNext. Three services only:

| Service | Purpose |
|---------|---------|
| **mariadb** | ERPNext primary database (customers, invoices, stock, GL) |
| **redis** | Frappe cache + background job queue (required, not replaceable with Upstash) |
| **erpnext** | Frappe/ERPNext application + REST API |

**Not included** (handled elsewhere):

| Removed | Replaced by |
|---------|-------------|
| `postgres` | Neon (`DATABASE_URL` in FlowOS `.env`) |
| `nginx` | Direct port `8080` for local dev; use Cloudflare/ALB in production for `/desk` blocking |

Optional production proxy config is kept in [`nginx.conf`](./nginx.conf) if you want to re-add an ingress layer later.

## Topology

| Host | Role |
|------|------|
| `staging-app.flowos.com` | Next.js FlowOS |
| `staging-erp.flowos.com` | This stack (ERPNext API on :8080) |
| `desk.flowos.com` (VPN) | Full desk fallback for finance |

## Quick start

```bash
cd infra/headless-erpnext
docker compose up -d
./bootstrap-site.sh frontend admin   # first run only (~5 min)
```

ERPNext is exposed at **http://localhost:8080** (host `8080` → container `8000`).

The `frappe/erpnext` image starts Gunicorn but **does not create a site automatically**. Without `bootstrap-site.sh` you will see `frontend does not exist` on API calls.

Verify:

```bash
curl -H "X-Frappe-Site-Name: frontend" http://localhost:8080/api/method/ping
# {"message":"pong"}
```

Copy the printed `ERNEXT_API_KEY` / `ERNEXT_API_SECRET` into `saas/.env`, restart `npm run dev`, then **sign in again** so per-user API keys are stored in Neon.

## Bootstrap ERPNext site (manual)

Alternatively per [Frappe docker docs](https://github.com/frappe/frappe_docker):

```bash
docker compose exec erpnext bench new-site frontend \
  --db-host mariadb \
  --mariadb-user-host-login-scope='%' \
  --db-root-password admin \
  --admin-password admin \
  --install-app erpnext \
  --set-default
```

Then generate Administrator API keys and configure company + tax template for E2E testing.

## FlowOS env (staging)

```env
DATABASE_URL=<your-neon-connection-string>
ERNEXT_URL=http://localhost:8080
ERNEXT_API_KEY=<from-erpnext>
ERNEXT_API_SECRET=<from-erpnext>
ALLOW_SERVICE_ACCOUNT_FALLBACK=false
REQUIRE_ERPNEXT_LOGIN=true
USER_SECRET_ENCRYPTION_KEY=<32-byte-secret>
UPSTASH_REDIS_REST_URL=<optional-rate-limiting>
UPSTASH_REDIS_REST_TOKEN=<optional-rate-limiting>
```

## Architecture

```
Browser → Next.js (:3000)
            ├→ Neon Postgres     (app users, encrypted API keys)
            ├→ Upstash Redis     (Next.js /api/erpnext rate limits)
            └→ ERPNext (:8080)
                  ├→ MariaDB     (ERP business data)
                  └→ Redis       (Frappe cache + queue)
```

## Smoke checklist

- [ ] `GET /api/method/ping` returns 200
- [ ] FlowOS `GET /api/health/erpnext` green
- [ ] Customer + Sales Order CRUD via FlowOS
- [ ] PDF print: `download_pdf` for a test doc returns 200 (`host_name` must be `http://127.0.0.1:8000` — set by `bootstrap-site.sh`)
- [ ] (Production) `/desk` blocked at edge proxy if exposing ERPNext publicly

## VPN desk fallback

Deploy a second ingress (or VPN-only route) to `desk.flowos.com` with full `/desk` access. Document rollback in `docs/HEADLESS-RUNBOOK.md` — target <15 min.
