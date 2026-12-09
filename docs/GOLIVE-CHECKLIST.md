# Go-Live Checklist

## Pre-cutover

- [ ] `docs/VERIFICATION-LOG.md` — all Phase 0 checks pass
- [ ] Postgres user store migrated (`scripts/migrate-users.ts`)
- [ ] `ALLOW_SERVICE_ACCOUNT_FALLBACK=false` in staging and production
- [ ] `REQUIRE_ERPNEXT_LOGIN=true`
- [ ] Per-user API keys in audit logs (`type=erp_mutation`)

## Security

- [ ] Authenticated `GET document?doctype=User` → 403
- [ ] File-proxy requires `doctype` + `docname`
- [ ] Attachment DELETE checks parent-doc `write` permission
- [ ] Pen test: IDOR on `document?doctype=`, file-proxy path traversal

## Infra

- [ ] Headless ERPNext deployed (`infra/headless-erpnext`)
- [ ] `/desk` blocked publicly; VPN desk reachable
- [ ] Upstash Redis rate limiter enabled (multi-instance)
- [ ] Audit logs shipped to monitoring (stdout → aggregator)

## Functional

- [ ] Tax template auto-inject E2E (SO grand total vs Desk)
- [ ] Permission E2E (`tests/permissions.spec.ts` with staging creds)
- [ ] Rollback drill: VPN desk in <15 min

## Load test

```bash
# 50 concurrent users creating Sales Orders for 1 hour
# Target: p95 < 2s, zero 5xx
autocannon -c 50 -d 3600 -m POST \
  -H "Cookie: <session>" \
  -b '{"customer":"...","company":"..."}' \
  http://localhost:3000/api/erpnext/document?doctype=Sales%20Order
```

## Monitoring alerts

| Signal | Threshold |
|--------|-----------|
| ERPNext ping p95 | < 2s |
| BFF 5xx rate | < 1% |
| Rate limit 429 spike | investigate |
| `erp_mutation` audit gap | alert if missing userId |
