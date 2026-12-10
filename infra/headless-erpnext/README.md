# Headless ERPNext Staging Infra

Minimal, resource-capped Docker stack for the single-org ERPNext deployment.

| Service | Purpose |
|---------|---------|
| **db** | ERPNext primary database — **PostgreSQL 16** (customers, invoices, stock, GL) |
| **redis** | Frappe cache + background job queue (required, not replaceable with Upstash) |
| **backend** | Frappe/ERPNext application + REST API |
| **configurator** | one-shot: writes `common_site_config.json` into the shared sites volume |
| **scheduler / worker-short / worker-default / worker-long** | behind the `workers` profile |

`india_compliance` (the client-owned GST app, branch `version-16`) is installed
into the image at build time — it is not a separate service.

**Not included** (handled elsewhere):

| Removed | Replaced by |
|---------|-------------|
| `postgres` in the FlowOS app | Neon (`DATABASE_URL` in FlowOS `.env`) |
| `nginx` | Direct port `8081` for local dev; use Cloudflare/ALB in production for `/desk` blocking |

Optional production proxy config is kept in [`nginx.conf`](./nginx.conf) if you want to re-add an ingress layer later.

## Topology

| Host | Role |
|------|------|
| `staging-app.flowos.com` | Next.js FlowOS |
| `staging-erp.flowos.com` | This stack (ERPNext API on :8081) |
| `desk.flowos.com` (VPN) | Full desk fallback for finance |

## Image pin and the PostgreSQL portability patch

The base image is pinned by **digest**, because `frappe/erpnext` tags are
re-published:

```
frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481
```

ERPNext 16.63.0 + Frappe 16.65.0.

ERPNext v16 targets MariaDB and contains six classes of constructs that are
invalid on PostgreSQL 16. They are fixed by a **SQL-portability-only,
exact-match patch** applied at image build time by
[`patches/postgres-portability/apply_patches.py`](./patches/postgres-portability/apply_patches.py)
— 23 replacements across 13 files in three apps. The patch fails the build if
the upstream source does not match, so an unpatched image cannot ship by
accident. The waiver is recorded in
[`docs/ADR-0002-postgres-portability-patch.md`](../../docs/ADR-0002-postgres-portability-patch.md),
and the measurements are in `phase0/results/`.

Two images are built from the same pinned digest:

| Build arg | Image | Purpose |
|---|---|---|
| `APPLY_POSTGRES_PATCHES=1` (default) | `flowos/erpnext:16.63.0-ic-pg1` | **production** — patched |
| `APPLY_POSTGRES_PATCHES=0` | `flowos/erpnext:16.63.0-ic` | **baseline only** — produces the A/B evidence. **Never deploy it.** |

Swap arms by changing the image of the one stack:

```bash
cd infra/headless-erpnext
ERPNEXT_IMAGE=flowos/erpnext:16.63.0-ic     docker compose up -d backend   # unpatched
ERPNEXT_IMAGE=flowos/erpnext:16.63.0-ic-pg1 docker compose up -d backend   # patched
```

## Race-safe entrypoint

[`entrypoint.sh`](./entrypoint.sh) replaces the upstream `frappe/erpnext`
entrypoint, which is **not safe** when several containers share the `sites`
volume and start at the same time — which is exactly what `docker compose up -d`
does here (backend + scheduler + 3 workers all run it against one shared
volume).

The upstream entrypoint does `rm -rf "$ASSETS_PATH"; ln -s "$BAKED_PATH"
"$ASSETS_PATH"`. `ln -s` treats an existing symlink-to-directory as a
directory, so a concurrent start writes `sites/assets/assets` **inside** the
baked assets tree instead of replacing the link. The second container then
dies with

```
ln: failed to create symbolic link '.../sites/assets/assets': File exists
```

and, because the entrypoint runs under `set -e`, it exits 1 and never starts.
The symptom is silent and load-bearing: the `default` queue stops being
consumed, so the reserve expiry SLA stalls rather than failing loudly.

The replacement builds the link under a private temporary name and moves it
into place with `rename(2)`, which replaces an existing symlink atomically and
never dereferences it. Measured with a 12-way concurrent-start test: the
upstream logic fails 10 of 12 and leaves a self-referential symlink behind;
the replacement succeeds 12 of 12 and leaves nothing behind.

It is installed into **both** A/B arms unconditionally — it is a
deployment-harness fix, not the portability patch under test, so it must not be
the only difference between the two arms.

## Quick start

```bash
cd infra/headless-erpnext
./stack.sh up                              # db + redis + backend + configurator
./bootstrap-site.sh frontend admin         # first run only (~5 min)
```

ERPNext is exposed at **http://localhost:8081** (host `8081` → container `8000`).

The `frappe/erpnext` image starts Gunicorn but **does not create a site automatically**. Without `bootstrap-site.sh` you will see `frontend does not exist` on API calls.

Verify:

```bash
curl -H "X-Frappe-Site-Name: frontend" http://localhost:8081/api/method/ping
# {"message":"pong"}
```

Copy the printed `ERNEXT_API_KEY` / `ERNEXT_API_SECRET` into `saas/.env`, restart `npm run dev`, then **sign in again** so per-user API keys are stored in Neon.

## Helper script

`stack.sh` keeps the stack small and explicit. **This machine also runs other
applications and their test suites** — a stray `bun test` once grew to 27 GB
and took the whole host down. Never remove the `mem_limit` / `cpus` caps in
`docker-compose.yml`.

```bash
./stack.sh up            # db + redis + backend              (~1.7 GB cap)
./stack.sh up-workers    # + scheduler + 3 workers            (~3.1 GB cap)
./stack.sh status        # services + live memory use
./stack.sh probe probe1_gl_rollback.py
./stack.sh logs backend
./stack.sh down          # stop everything (keep data)
```

The phase0 probes all execute inside the backend process, so `up` (without the
workers) is enough for every probe **except** the E-07 scheduler evidence.

## Resource budget

| Service | Memory | CPUs |
|---|---|---|
| db | 512 MB | 1.0 |
| redis | 128 MB | 0.5 |
| configurator | 384 MB | 0.5 |
| backend | 1024 MB | 2.0 |
| scheduler | 384 MB | 0.5 |
| worker-short | 256 MB | 0.5 |
| worker-default | 384 MB | 0.5 |
| worker-long | 384 MB | 0.5 |
| **maximum** | **~3.1 GB** | **5.5** |

Check `free -h` before starting the workers profile.

## Bootstrap ERPNext site (manual)

Alternatively per [Frappe docker docs](https://github.com/frappe/frappe_docker):

```bash
docker compose exec backend bench new-site frontend \
  --db-host db \
  --db-type postgres \
  --db-root-password admin \
  --admin-password admin \
  --install-app erpnext \
  --set-default
```

Then generate Administrator API keys and configure company + tax template for E2E testing.

## FlowOS env (staging)

```env
DATABASE_URL=<your-neon-connection-string>
ERNEXT_URL=http://localhost:8081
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
            └→ ERPNext (:8081)
                  ├→ PostgreSQL 16 (ERP business data)
                  └→ Redis        (Frappe cache + queue)
```

## Smoke checklist

- [ ] `GET /api/method/ping` returns 200
- [ ] FlowOS `GET /api/health/erpnext` green
- [ ] Customer + Sales Order CRUD via FlowOS
- [ ] PDF print: `download_pdf` for a test doc returns 200 (`host_name` must be `http://127.0.0.1:8000` — set by `bootstrap-site.sh`)
- [ ] (Production) `/desk` blocked at edge proxy if exposing ERPNext publicly

## VPN desk fallback

Deploy a second ingress (or VPN-only route) to `desk.flowos.com` with full `/desk` access. Document rollback in `docs/HEADLESS-RUNBOOK.md` — target <15 min.

## Archived

The retired `v16.62.0` candidate stack lives in [`archive/`](./archive/). It
must not be used again — this is the only ERPNext stack for this project.
