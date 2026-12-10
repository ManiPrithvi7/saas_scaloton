# E-09 — rollback drill: **PASS**, 53 s against a 15-minute budget

Measured on the production stack, 2026-12-10.

| Component | Value |
|---|---|
| image | `flowos/erpnext:16.63.0-ic-pg1` |
| image digest | `sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b` |
| base image | `frappe/erpnext:v16.63.0@sha256:95a1e2d942905bfa87929cbec7559e50e76a99a8ad5b771e92f1dbd4c499c481` |
| site | `frontend` (db `_877df444413cd4d4`, role `_877df444413cd4d4`) |
| Frappe / ERPNext / india_compliance | 16.65.0 / 16.63.0 / 16.12.0 |
| database | PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) |
| **total** | **53 s** (budget 900 s) |

Machine-readable evidence: [`e-09-rollback.json`](e-09-rollback.json).
Drill script: [`infra/headless-erpnext/scripts/rollback-drill.sh`](../../infra/headless-erpnext/scripts/rollback-drill.sh).

## What the drill proves

A backup that was never restored is not a backup. This drill has two
independent legs and **both** must complete inside the budget:

- **Leg A — image rollback.** Stop the writers, redeploy the whole stack on
  the pinned known-good image, wait until the site answers API calls again.
  This is the leg that matters when a bad image is what caused the incident.
- **Leg B — database restore.** `pg_dump` the live site database, restore it
  into a **scratch** database, and verify the restored copy against the live
  one — by row count *and* by booting Frappe against it, so the result is
  proven to be a working site rather than a pile of tables.

The live database is never touched. The scratch database
(`_877df444413cd4d4_e09restore`) and the scratch site directory
(`e09-restore.localhost`) are left behind for inspection; the site directory
is removed at the end of the drill.

## Leg A — image rollback: **PASS**, 39 s

```
[A] quiescing writers (scheduler + workers) at t+10s
[A] writers stopped at t+20s
[A] redeploying on the known-good image at t+20s
[A] containers recreated at t+35s
[A] site answered API 200 at t+39s
[A] LEG A duration: 39s
[A] LEG A RESULT: PASS
```

All five containers (backend, scheduler, worker-short, worker-default,
worker-long) are recreated concurrently, which also exercises the race-safe
entrypoint on every restart.

## Leg B — backup and restore: **PASS**, 5 s

```
[B] pg_dump started at t+39s
[B] pg_dump finished at t+40s
[B] dump_bytes: 3400549
[B] dump_sha256: 421cb1aae40b1d5e9e2884e8703d735cded15ab8ecd7f17791eaf0f0d9e69724
[B] restoring into the scratch database at t+40s
[B] pg_restore finished at t+42s
[B] confirming the site's database role owns the restored tables:
[B]   _877df444413cd4d4|819
[B] comparing row counts (live vs restored):
[B]   tabGL Entry: live=102 restored=102 MATCH
[B]   tabStock Ledger Entry: live=51 restored=51 MATCH
[B]   tabSales Invoice: live=10 restored=10 MATCH
[B]   tabItem: live=2 restored=2 MATCH
[B]   tabCompany: live=2 restored=2 MATCH
[B]   tabAccount: live=233 restored=233 MATCH
[B] booting Frappe against the restored database
[B]   site: e09-restore.localhost
[B]   frappe: 16.65.0
[B]   apps: ['frappe', 'erpnext', 'india_compliance']
[B]   db_name: _877df444413cd4d4_e09restore
[B]   company: GL Probe Co
[B]   gl_rows: 102
[B]   sle_rows: 51
[B]   items: 2
[B]   accounts: 233
[B] LEG B duration: 5s
[B] LEG B RESULT: PASS
```

The dump is a **custom-format** (`-Fc`) dump of the whole site database, so
it can be restored selectively (`pg_restore --table ...`) as well as whole.

## Two harness defects found while running this drill

Both were in the drill script, not in the backup or the restore — but both
would have made a *successful* restore look like a *failed* one, which is
worth recording:

1. **The scratch site directory was missing `logs/`.** Frappe opens a log
   file per site the moment it connects, so the first boot attempt died with
   `FileNotFoundError: .../sites/e09-restore.localhost/logs/database.log`
   before it ever reached the database. A scratch site now gets the same
   skeleton a real site has (`logs/`, `public/files`, `private/files/`,
   `config/`).

2. **`pg_restore --no-owner` made `postgres` the owner of the restored
   tables.** The restored site then connected as its own database role and
   got `permission denied for table tabDefaultValue` — a restore that was
   completely correct, read as a restore that had failed. The restore now
   passes `--role=<site db role>` so the objects are owned by the role the
   site connects as; the drill asserts that ownership explicitly (819 tables)
   before booting Frappe.

## Result

```
=== TOTAL: 53s (budget 900s) ===
RESULT: PASS - rollback completed in 53s, inside the 900s budget
```

## Remaining work before this is a production runbook

The drill proves the mechanism works. It does not yet prove the *process*:

- The drill restores into a scratch database; the production runbook needs a
  decision on which database the real site is restored into, and how the
  switchover is made (the site config's `db_name`).
- `pg_dump` is taken while the writers are stopped. For a live site with
  real traffic, a dump of a quiesced site is the correct trade — but the
  runbook has to say how the quiesce is performed (a maintenance window, a
  `writelock`, or a read-only transaction) and how long the window may be.
- The drill does not exercise a *rollback* of the database (restoring the
  live database over a corrupted one), only a restore into a scratch
  database. The destructive path needs its own drill before it is trusted.
