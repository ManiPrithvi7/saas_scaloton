# Baseline evidence — ERPNext 16.9.1 / Frappe 16.11.0

These files were measured on the isolated `rgp` harness at
`/home/statsnapp/Documents/ammantapsERP/phase0` on 2026-12-09 and copied here
verbatim so the pinned PostgreSQL stack in this repository has a real baseline
to compare against. They are **not** results from `infra/headless-erpnext`.

Provenance:

- Harness README: `/home/statsnapp/Documents/ammantapsERP/phase0/README.md`
- `00-versions.txt` records the image/DB digests:
  `frappe/erpnext@sha256:c4c18c81…317eefed` (Frappe 16.11.0 / ERPNext 16.9.1),
  `postgres:16-alpine` (PostgreSQL 16.11).
- The harness set `Company.enable_perpetual_inventory = 0` on the probe company
  only because of the GL blocker in `e-03`; probes 2-4 therefore do **not**
  prove GL behaviour.

The headline baseline finding is `e-03-postgres-gl-blocker.md`: on that pin,
**no GL row can be written at all**, because `validate_against_pcv()` emits
`SELECT MAX(period_end_date) … ORDER BY "creation"`, which PostgreSQL rejects.

Do not cite these files as evidence for the newer pin. `phase0/results/e-03-*`
and `e-04-*` in this directory's parent are the re-run against
`infra/headless-erpnext`.
