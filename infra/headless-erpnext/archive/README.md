# Archived — the v16.62.0 candidate stack (retired 2026-12-10)

These three files built a **second** ERPNext stack, on its own project name
(`flowos-erpnext-candidate`), its own port (`8082`) and its own volumes, to
measure the `frappe/erpnext:v16.62.0` candidate image.

They are **retired and must not be used again**:

- `docker-compose.yml` in the parent directory states the single-stack rule:
  *"This is the ONLY ERPNext stack for this project. Do not run a second copy
  alongside it: two stacks means two databases to migrate and two sets of
  fixtures to keep in sync, and the earlier duplicate stack cost a full
  re-bootstrap of the site."*
- The candidate pin (`v16.62.0`) was **superseded** by `v16.63.0`, pinned by
  digest. `frappe/erpnext` tags are re-published, and `v16.62.0` had been
  re-published 19 hours before measurement with a Frappe/ERPNext version skew
  (Frappe 16.63.1 → 16.65.0 while ERPNext stayed at 16.62.0).
- The A/B evidence that the candidate stack was built for is now produced by
  **swapping the image of the one stack**, not by running a second stack:

  ```bash
  cd infra/headless-erpnext
  ERPNEXT_IMAGE=flowos/erpnext:16.63.0-ic     docker compose up -d backend   # unpatched baseline
  ERPNEXT_IMAGE=flowos/erpnext:16.63.0-ic-pg1 docker compose up -d backend   # patched, production
  ```

The files are kept verbatim so the measurement in
`phase0/results/e-03b-candidate-16.62.0.md` stays reproducible.
