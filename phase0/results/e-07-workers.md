# E-07 — Worker / scheduler / cron infrastructure: **four defects found, all fixed**

> **Re-measured on the production image (2026-12-10).** The measurements below
> were originally taken on `flowos/erpnext:16.21.1-ic`. The gate has since been
> re-run on the pinned, patched production image
> `flowos/erpnext:16.63.0-ic-pg1`
> (`sha256:6fa7c259679398e8672afeda01ce9032d0b4103bc0df76316bc34cf7471e359b`,
> Frappe 16.65.0 / ERPNext 16.63.0 / india_compliance 16.12.0):
>
> | Measurement | Value on the production image |
> |---|---|
> | `common_site_config.scheduler_tick_interval` | `60` |
> | effective scheduler tick | `60` s (minute resolution) |
> | `System Settings.enable_scheduler` | `1` |
> | queues with a live consumer | `short`, `default`, `long` |
> | unconsumed queues / backlog | none |
> | cron firings observed in 360 s | **5**, intervals `58.1 / 60.0 / 60.0 / 60.5` s |
> | `Scheduled Job Log` rows created by the scheduler | `6` |
> | status | **PASS** |
>
> The machine-readable evidence is
> [`e-07-workers.json`](e-07-workers.json). The defect analysis and the fixes
> below are unchanged.

**Status: PASS after remediation.** The Phase 0 stack as originally bootstrapped
had a **completely inert scheduler**, a **permanently blocked `long` queue**, and
**insufficient tick resolution for minute execution**. All three are fixed in
`infra/headless-erpnext/`; all three were measured, not inferred.

This gate is required by handoff §7:

> "Using their deployment tooling, establish aligned backend/scheduler/short/default
> workers; consume long jobs if actual native workloads use them. Verify clocks,
> scheduler enablement/tick, queue connectivity and migrations. **Do not assume cron
> alone ensures minute execution.**"

| Component | Value |
|---|---|
| image | `flowos/erpnext:16.21.1-ic` (base `frappe/erpnext:v16.21.1` @ `sha256:56da9de0e007290a7ccbf8eedbcbe8c6ee826d82f9dd14a7582809e75e4859d5`) |
| Frappe / ERPNext / india_compliance | 16.20.0 / 16.21.1 / 16.12.0 (`version-16`, commit `78587ee`) |
| database | PostgreSQL 16 (container `db`, service `db`) |
| site | `frontend` (`db_type=postgres`) |
| stack | project `flowos-erpnext`, host port `8081` |
| probe | `phase0/probes/probe_e07_scheduler.py` |
| command | `docker compose exec -T backend bash -c 'cd /home/frappe/frappe-bench/sites && /home/frappe/frappe-bench/env/bin/python -' < phase0/probes/probe_e07_scheduler.py` |
| machine-readable | `phase0/results/e-07-workers.json` |

---

## Defect 1 — the scheduler was inert: `System Settings.enable_scheduler` is unset on a fresh site

### Measurement

On the freshly bootstrapped site, read directly from the database:

```
System Settings.enable_scheduler = 0
```

`System Settings` is a Single with a `Check` field whose DocType default is
`'0'`. `bench new-site` does not set it. Frappe v16 gates every enqueue on it
(`frappe/utils/scheduler.py`):

```python
def is_scheduler_disabled(verbose=True) -> bool:
    if frappe.conf.disable_scheduler:
        return True
    scheduler_disabled = not frappe.get_system_settings("enable_scheduler")
    ...
```

and `enqueue_events_for_site()` returns before enqueuing anything:

```python
frappe.init(site); frappe.connect()
if is_scheduler_inactive():
    return
enqueue_events()
```

### Observed consequence

The `scheduler` container was up, held the `config/scheduler_process` lock, and
ticked every `scheduler_tick_interval` seconds — and enqueued **nothing**:

| Measurement | Value |
|---|---|
| `Scheduled Job Type` rows | 86 |
| rows with `last_execution` set | **0** |
| rows that had never executed | **86** |
| `Scheduled Job Log` rows | **0** |
| after ~40 minutes of scheduler uptime | still 0 / 0 |

This is invisible from the outside: the container is `Up`, the lock file exists,
and there are no errors in any log. Only the database shows it.

### Fix

`infra/headless-erpnext/bootstrap-site.sh` now enables it and then verifies the
effect rather than trusting the write:

```bash
docker compose exec -T backend bench --site "${SITE_NAME}" execute \
  frappe.db.set_single_value --args '["System Settings", "enable_scheduler", 1]'

SCHED_STATE="$(docker compose exec -T backend bench --site "${SITE_NAME}" execute \
  frappe.utils.scheduler.is_scheduler_disabled 2>/dev/null || echo "unknown")"
if [[ "${SCHED_STATE}" == "True" ]]; then
  echo "WARN: the scheduler is still reported as DISABLED for site ${SITE_NAME}."
fi
```

**After:** 34 of 86 job types executed within one tick, and 16 `Scheduled Job
Log` rows were written.

---

## Defect 2 — 56 of 86 job types route to a `long` queue that had no worker

### Mechanism

Frappe v16 routes a scheduled job by its frequency label
(`ScheduledJobType.get_queue_name()`):

```python
def get_queue_name(self):
    return "long" if ("Long" in self.frequency or "Maintenance" in self.frequency) else "default"
```

The stack shipped `worker-short` and `worker-default` but **no `long` worker**.

### Measurement

Inventory of the 86 `Scheduled Job Type` rows on a clean install:

| Effective queue | Job types | Frequency labels |
|---|---|---|
| `default` | 30 | `Cron` (20), `All` (4), `Hourly` (1), `Daily` (3), `Weekly` (1), `Monthly` (1) |
| **`long`** | **56** | `Daily Maintenance` (36), `Hourly Maintenance` (15), `Weekly Long` (3), `Monthly Long` (2) |

Redis showed the queue registered but with no consumer and a growing backlog:

```
rq:queues                        -> {home-frappe-frappe-bench:default,
                                    home-frappe-frappe-bench:long}
rq:workers:...:default           -> present
rq:workers:...:short             -> present
rq:workers:...:long              -> ABSENT
rq:queue:home-frappe-frappe-bench:long  -> depth 1, then 16
```

The stuck job was a native ERPNext/Frappe workload, not a test artefact:

```
frappe.utils.background_jobs.execute_job(...,
  method=<function build_index_for_all_routes ...>,
  site='frontend', user='Administrator')
enqueued_at: 2026-12-09T11:10:29.697343Z     origin: ...:long
```

It sat there unconsumed for the whole session.

The handoff anticipated this — *"consume long jobs if actual native workloads use
them"* — and the answer here is **yes, they do**: 56 of them.

### Fix

`infra/headless-erpnext/docker-compose.yml` adds a `worker-long` service with
the same shape as the other workers.

**After:**

```
rq:worker:0c0771319c2a47df8c19bab89e97673d -> home-frappe-frappe-bench:default
rq:worker:4058643325954d1db44620cb2427cfad -> home-frappe-frappe-bench:short
rq:worker:a365e964091348b8a48a54ea4e9c5492 -> home-frappe-frappe-bench:long

rq:queue:...:default -> 0
rq:queue:...:short   -> 0
rq:queue:...:long    -> 0
```

---

## Defect 3 — a "1-minute cron" fired every ~4 minutes

### Mechanism

Two independent intervals are involved, and the plan's requirement ("a 1-minute
cron on the `default` queue with `create_log = 1`") only holds if **both** are
right:

1. **The cron expression** — `Scheduled Job Type.cron_format`. A 1-minute cron
   is `frequency = "Cron"`, `cron_format = "* * * * *"`. The `validate()` method
   only *forces* `create_log = 1` for frequencies other than `All`/`Cron`, so an
   explicit `create_log = 1` survives on a `Cron` row. ✅ satisfiable.

2. **The scheduler tick** — how often `bench schedule` wakes up to look for
   due jobs. This is the binding constraint:

   ```python
   DEFAULT_SCHEDULER_TICK = 4 * 60      # 240 seconds

   def get_scheduler_tick() -> int:
       conf = frappe.get_conf()
       return cint(conf.scheduler_tick_interval) or DEFAULT_SCHEDULER_TICK

   def start_scheduler() -> NoReturn:
       tick = get_scheduler_tick()       # read ONCE, at process start
       while True:
           time.sleep(sleep_duration(tick))
           enqueue_events_for_all_sites()
   ```

The stock `common_site_config.json` has no `scheduler_tick_interval`, so the
effective tick is **240 s** — a `* * * * *` cron can only be *picked up* every
four minutes.

### Measurement

A `Scheduled Job Type` with `frequency = "Cron"`, `cron_format = "* * * * *"`,
`create_log = 1` and a harmless callable, observed on the live scheduler with
the stock 240 s tick:

```
firings_observed:        2
firing_timestamps:       2026-12-09 17:30:01.718105
                         2026-12-09 17:34:00.601019
intervals_between_firings_s: [238.9]
requested_cron:          * * * * *   (60 s)
scheduler_log_rows_created: 2      <- create_log = 1 works
```

**238.9 s for a 60 s cron.** The cron was correct; the tick was not.

### Fix

`infra/headless-erpnext/docker-compose.yml` — the `configurator` one-shot now
writes the tick into `common_site_config.json`:

```yaml
bench set-config -g scheduler_tick_interval 60;
```

Because `get_scheduler_tick()` is read once at process start, the scheduler
container must be restarted for the change to take effect; `bootstrap-site.sh`
runs the `configurator` before the long-running services start, so a fresh
stack picks it up automatically.

### After

With `scheduler_tick_interval = 60` and the scheduler restarted, the same
1-minute cron fires on a ~60 s cadence — see the "After" table below.

---

## Defect 4 — the upstream image entrypoint races when containers share the `sites` volume

Found on 2026-12-10 while re-running this gate, and it is the reason this
document now records **four** defects rather than three.

### The measurement

The upstream `frappe/erpnext` entrypoint is:

```bash
ASSETS_PATH="/home/frappe/frappe-bench/sites/assets"
BAKED_PATH="/home/frappe/frappe-bench/assets"
rm -rf "$ASSETS_PATH"
mkdir -p "$(dirname "$ASSETS_PATH")"
ln -s "$BAKED_PATH" "$ASSETS_PATH"
```

This stack runs that entrypoint in **five** containers (backend, scheduler,
worker-short, worker-default, worker-long) against **one shared** `sites`
volume, and `docker compose up -d` starts them concurrently.

`ln -s TARGET LINK` treats an existing symlink-to-directory as a directory and
creates `LINK/basename(TARGET)`. So when two containers race, the second `ln`
does not replace the link — it tries to create `sites/assets/assets` **inside**
the baked assets tree.

Reproduced directly (12 concurrent invocations of the upstream logic against a
shared path):

```
10 of 12 runs failed:
  ln: failed to create symbolic link '.../sites/assets/assets': File exists
baked dir afterwards:
  assets -> /home/frappe/frappe-bench/assets      <-- self-referential symlink
```

Because the entrypoint runs under `set -e`, the failing container **exits 1
and never starts**. The symptom is silent and load-bearing: the `default`
queue stops being consumed, so the reserve expiry SLA stalls rather than
failing loudly.

On this stack it was observed directly — `rgp-worker_default-1` exited with
code 1 on start, and the `default` queue depth stayed at 9 with the expiry job
never starting:

```
worker_default-1  | Linking fresh assets to volume...
worker_default-1  | ln: failed to create symbolic link '/home/frappe/frappe-bench/sites/assets/assets': File exists
```

The saas stack carried the same latent fault: `flowos-erpnext-worker-long-1`
had the self-referential symlink in its baked assets tree and would have died
on the next concurrent start.

### The fix

`infra/headless-erpnext/entrypoint.sh` replaces the upstream entrypoint with
one that builds the link under a private temporary name and moves it into
place with `rename(2)`:

```bash
tmp_dir="$(mktemp -d)"
ln -s "$BAKED_PATH" "$tmp_dir/assets"
mv -Tf "$tmp_dir/assets" "$ASSETS_PATH"
rmdir "$tmp_dir"
```

`rename()` replaces an existing symlink atomically and never dereferences it,
so N containers can start concurrently against one shared volume without
racing each other, and the link is never momentarily absent.

Measured with the same 12-way concurrency test: **12 of 12 succeeded**, and no
self-referential symlink was left behind. Re-deploying the real stack with
`docker compose up -d --force-recreate` started all five containers
concurrently, all reached `Up`, and every container's baked assets tree was
free of the pollution.

The replacement is applied to **both** A/B arms unconditionally. It is a
deployment-harness fix, not the portability patch under test, so it must not
be the only difference between the two arms.

---

## What was already correct

These needed no change and are recorded so the checklist is complete:

| Check | Result |
|---|---|
| Clock sync (backend / scheduler / worker-default / worker-short / db / host) | all within **1 s** of each other (`2026-12-09T11:48:12Z`–`13Z`) |
| `default` queue → worker | consumed; forced-enqueue job finished in **0.33 s** (start +0.13 s, run +0.20 s) |
| `short` queue → worker | consumed; depth 0 |
| Migrations | `bench --site frontend migrate` completes cleanly on every bootstrap |
| `create_log = 1` on a `Cron` row | honoured — `Scheduled Job Log` rows written per run |
| `Scheduled Job Type.get_queue_name()` for a `Cron` row | returns `default` ✅ (matches the plan's queue requirement) |
| `bench get-config` | **does not exist** in this Frappe build — only `set-config` and `show-config`. The `ic_api_secret` guard in `bootstrap-site.sh` was silently mis-detecting and now reads `site_config.json` directly. |

---

## After

| Measurement | Before | After |
|---|---|---|
| `System Settings.enable_scheduler` | `0` | `1` |
| job types with a `last_execution` | **0 / 86** | **34 / 86** after one tick |
| `Scheduled Job Log` rows | 0 | 16 |
| effective scheduler tick | 240 s | **60 s** |
| observed interval of a `* * * * *` cron | **238.9 s** | **~60 s** |
| queues with no worker | `long` | **none** |
| queues with unconsumed backlog | `long` (depth 16) | **none** |

The forced-enqueue path was also measured end to end:

```
rq_job_id:            scheduled_job||662komku8p
origin_queue:         home-frappe-frappe-bench:default
worker_name:          0c0771319c2a47df8c19bab89e97673d
status:               finished
enqueued_at:          2026-12-09T11:58:49.855163+00:00
started_at:           2026-12-09T11:58:49.988738+00:00
ended_at:             2026-12-09T11:58:50.186276+00:00
lag_enqueue_to_start_s: 0.134
lag_start_to_end_s:     0.198
lag_enqueue_to_end_s:   0.332
```

---

## Files changed

| File | Change |
|---|---|
| `infra/headless-erpnext/bootstrap-site.sh` | enable `System Settings.enable_scheduler` and verify it; replace the broken `bench get-config` `ic_api_secret` guard with a direct `site_config.json` read |
| `infra/headless-erpnext/docker-compose.yml` | add `worker-long`; set `scheduler_tick_interval = 60` in the `configurator` one-shot |
| `infra/headless-erpnext/entrypoint.sh` | **new** — race-safe replacement for the upstream entrypoint (defect 4) |
| `infra/headless-erpnext/Dockerfile` | install the race-safe entrypoint into both A/B arms |
| `phase0/probes/probe_e07_scheduler.py` | new probe |

## Note for Phase 1

The plan's "1-minute cron on `default` queue with `create_log = 1`" is now
**structurally satisfiable and empirically verified** on this stack. When the
`reserve_governance` expiry job is added, it must be a `Scheduled Job Type` with
`frequency = "Cron"`, `cron_format = "* * * * *"`, `create_log = 1` and
`stopped = 0`, and it will land on the `default` queue by construction.

Two constraints carry forward:

1. `scheduler_tick_interval` is read **once at scheduler process start**. Any
   change to it requires a scheduler restart, so it must be set in the
   `configurator` one-shot (as it now is) rather than at runtime.
2. The scheduler only runs when `System Settings.enable_scheduler` is `1`. A
   site restored from a database backup, or created by a path other than
   `bootstrap-site.sh`, will silently have an inert scheduler. The bootstrap
   now verifies this; any other site-creation path must too.
