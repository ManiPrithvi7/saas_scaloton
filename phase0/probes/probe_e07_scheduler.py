"""E-07 — worker / scheduler / cron infrastructure probe.

The handoff (§7) requires the deployment team to "establish aligned
backend/scheduler/short/default workers ... Verify clocks, scheduler
enablement/tick, queue connectivity and migrations. Do not assume cron alone
ensures minute execution."

This probe measures those facts on the running stack. It is a plain script, not
an IPython cell, because `bench console` splits piped stdin on blank lines and
cannot hold a `try/except/finally` block together.

It prints exactly one JSON object.

Usage (inside the backend container):

    cd /home/frappe/frappe-bench/sites && \
      /home/frappe/frappe-bench/env/bin/python - < probe_e07_scheduler.py

Options (environment variables, because the probe is normally piped on stdin
and therefore cannot rely on argv):
    PROBE_OBSERVE_SECONDS   how long to watch the live scheduler (default 420)
    PROBE_NO_REMEDIATE=1    do not enable the scheduler / create the probe job
"""

import json
import os
import sys
import time
import traceback
from collections import Counter

import frappe
import frappe.utils

# The provenance block is prepended to this script by
# phase0/probes/run_probe.sh. It records the exact image tag/digest, the
# Postgres version, the app versions and the DETECTED state of the
# PostgreSQL portability patch, so the evidence file is self-describing.
try:
	provenance
except NameError:  # pragma: no cover - only when run without the runner
	def provenance():
		return {
			"provenance_error": (
				"probe was run without the provenance block; use "
				"phase0/probes/run_probe.sh"
			)
		}

SITE = os.environ.get("PROBE_SITE", "frontend")
PROBE_JOB_NAME = "E07 Probe 1-Minute Cron"
# Harmless built-in method used as the scheduled job's callable. It is already
# a standard Scheduled Job Type in every Frappe install, performs no external
# calls, and writes nothing outside the site. The observable side effect of a
# successful run is the Scheduled Job Log row created because create_log = 1.
PROBE_METHOD = "frappe.model.utils.user_settings.sync_user_settings"

OBSERVE_SECONDS = int(os.environ.get("PROBE_OBSERVE_SECONDS", "420"))
REMEDIATE = os.environ.get("PROBE_NO_REMEDIATE", "0") != "1"


def _redis():
    from frappe.utils.background_jobs import get_redis_conn

    return get_redis_conn()


def _qname(qtype):
    from frappe.utils.background_jobs import generate_qname

    return generate_qname(qtype)


def _worker_registry():
    """Map Redis queue name -> list of worker ids currently registered on it."""
    conn = _redis()
    registry = {}
    for key in conn.scan_iter("rq:worker:*"):
        queues = (conn.hget(key, "queues") or b"").decode()
        if isinstance(queues, str):
            queues = [q.strip() for q in queues.split(",") if q.strip()]
        for q in queues:
            registry.setdefault(q, []).append(key.decode())
    return registry


def _queue_depths():
    conn = _redis()
    depths = {}
    for key in conn.scan_iter("rq:queue:*"):
        key = key.decode() if isinstance(key, bytes) else key
        # Not every rq:queue:* key is a list: RQ also stores queue registry
        # entries under that prefix. LLEN on a non-list raises WRONGTYPE.
        try:
            if conn.type(key) != "list":
                continue
            depths[key] = conn.llen(key)
        except Exception:
            continue
    return depths


def _job_type_inventory():
    from frappe.core.doctype.scheduled_job_type.scheduled_job_type import ScheduledJobType

    rows = frappe.db.get_all(
        "Scheduled Job Type",
        fields=[
            "name",
            "method",
            "frequency",
            "cron_format",
            "stopped",
            "create_log",
            "last_execution",
        ],
        limit=1000,
    )
    by_queue = Counter()
    for r in rows:
        # get_queue_name(): "long" for Long/Maintenance frequencies, else "default"
        freq = r.frequency or ""
        by_queue["long" if ("Long" in freq or "Maintenance" in freq) else "default"] += 1
    return {
        "total": len(rows),
        "by_frequency": dict(Counter(r.frequency for r in rows)),
        "by_effective_queue": dict(by_queue),
        "create_log_1": sum(1 for r in rows if r.create_log),
        "create_log_0": sum(1 for r in rows if not r.create_log),
        "with_last_execution": sum(1 for r in rows if r.last_execution),
        "never_executed": sum(1 for r in rows if not r.last_execution),
        "custom_cron_rows": sum(1 for r in rows if r.frequency == "Cron"),
    }


def _scheduler_config():
    from frappe.utils.scheduler import DEFAULT_SCHEDULER_TICK, get_scheduler_tick

    common = {}
    path = f"/home/frappe/frappe-bench/sites/common_site_config.json"
    if os.path.exists(path):
        with open(path) as f:
            common = json.load(f)
    return {
        "common_site_config_scheduler_tick_interval": common.get("scheduler_tick_interval"),
        "default_scheduler_tick_seconds": DEFAULT_SCHEDULER_TICK,
        "effective_scheduler_tick_seconds": get_scheduler_tick(),
        "scheduler_tick_is_minute_resolution": get_scheduler_tick() <= 60,
    }


def _scheduler_state():
    from frappe.utils.scheduler import is_scheduler_disabled, is_scheduler_inactive

    return {
        "system_settings_enable_scheduler": frappe.db.get_single_value(
            "System Settings", "enable_scheduler"
        ),
        "is_scheduler_inactive": is_scheduler_inactive(verbose=False),
        "is_scheduler_disabled": is_scheduler_disabled(verbose=False),
        "disable_scheduler_conf": frappe.get_conf().get("disable_scheduler"),
        "pause_scheduler_conf": frappe.get_conf().get("pause_scheduler"),
        "maintenance_mode_conf": frappe.get_conf().get("maintenance_mode"),
    }


def _valid_queues():
    from frappe.utils.background_jobs import get_queues_timeout

    return list(get_queues_timeout())


def _find_probe_job():
    """Locate the probe's Scheduled Job Type row.

    The doctype uses hash autonaming (autoname is unset, title_field is
    `method`), so the generated name is not `PROBE_JOB_NAME`. Identify the row
    by its method + 1-minute cron instead.
    """
    names = frappe.db.get_all(
        "Scheduled Job Type",
        filters={
            "method": PROBE_METHOD,
            "frequency": "Cron",
            "cron_format": "* * * * *",
        },
        fields=["name", "creation"],
        order_by="creation desc",
        limit=5,
    )
    return names[0]["name"] if names else None


def _cleanup_probe_job():
    """Remove the probe's Scheduled Job Type row and its log rows."""
    removed = []
    sj = _find_probe_job()
    if sj:
        frappe.db.delete("Scheduled Job Log", {"scheduled_job_type": sj})
        frappe.delete_doc("Scheduled Job Type", sj, force=True, ignore_permissions=True)
        removed.append(f"Scheduled Job Type {sj}")
    frappe.db.commit()
    return removed


def _create_probe_job():
    """Create the probe's Scheduled Job Type: 1-minute cron, create_log = 1."""
    existing = _find_probe_job()
    if existing:
        frappe.delete_doc("Scheduled Job Type", existing, force=True, ignore_permissions=True)
        frappe.db.commit()

    doc = frappe.new_doc("Scheduled Job Type")
    doc.method = PROBE_METHOD
    doc.frequency = "Cron"
    doc.cron_format = "* * * * *"
    doc.create_log = 1
    doc.stopped = 0
    doc.insert(ignore_permissions=True)
    frappe.db.commit()

    doc = frappe.get_doc("Scheduled Job Type", doc.name)
    return {
        "name": doc.name,
        "method": doc.method,
        "frequency": doc.frequency,
        "cron_format": doc.cron_format,
        "create_log": doc.create_log,
        "stopped": doc.stopped,
        "effective_queue": doc.get_queue_name(),
        "next_execution": str(doc.get_next_execution()),
    }


def _fetch_job(job_id):
    from frappe.utils.background_jobs import get_job

    return get_job(job_id)


def _measure_forced_enqueue(job_name):
    """Force-enqueue the probe job and measure enqueue -> start -> end lag."""
    doc = frappe.get_doc("Scheduled Job Type", job_name)
    rq_job_id = doc.rq_job_id  # "scheduled_job||<Scheduled Job Type name>"
    frappe.db.commit()
    enqueued_at = time.time()
    did_enqueue = doc.enqueue(force=True)
    frappe.db.commit()

    result = {
        "rq_job_id": rq_job_id,
        "enqueue_returned": did_enqueue,
        "worker_consumed": False,
    }
    if not did_enqueue:
        result["error"] = "enqueue() returned False"
        return result

    deadline = time.time() + 90
    job = None
    while time.time() < deadline:
        job = _fetch_job(rq_job_id)
        if job is not None and getattr(job, "ended_at", None):
            break
        time.sleep(0.5)

    if job is None:
        result["error"] = "job not visible in Redis within 90s"
        return result

    def ts(v):
        return v.isoformat() if v else None

    result.update(
        {
            "origin_queue": job.origin,
            "worker_name": job.worker_name,
            "status": job.get_status(),
            "enqueued_at": ts(getattr(job, "enqueued_at", None)),
            "started_at": ts(getattr(job, "started_at", None)),
            "ended_at": ts(getattr(job, "ended_at", None)),
            "probe_enqueue_call_at": time.strftime(
                "%Y-%m-%dT%H:%M:%S", time.gmtime(enqueued_at)
            ),
            "lag_enqueue_to_start_s": (
                (job.started_at.timestamp() - enqueued_at)
                if getattr(job, "started_at", None)
                else None
            ),
            "lag_start_to_end_s": (
                (job.ended_at - job.started_at).total_seconds()
                if getattr(job, "ended_at", None) and getattr(job, "started_at", None)
                else None
            ),
            "lag_enqueue_to_end_s": (
                (job.ended_at.timestamp() - enqueued_at)
                if getattr(job, "ended_at", None)
                else None
            ),
        }
    )
    result["worker_consumed"] = bool(getattr(job, "ended_at", None))
    return result


def _observe_live_scheduler(sj, seconds):
    """Watch the real scheduler fire the 1-minute cron and measure intervals."""
    log_count_before = frappe.db.count("Scheduled Job Log", {"scheduled_job_type": sj})

    firings = []
    seen_last = frappe.db.get_value("Scheduled Job Type", sj, "last_execution")
    start = time.time()
    deadline = start + seconds
    while time.time() < deadline:
        now_last = frappe.db.get_value("Scheduled Job Type", sj, "last_execution")
        if now_last and now_last != seen_last:
            seen_last = now_last
            firings.append(
                {
                    "last_execution": str(now_last),
                    "observed_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()),
                    "seconds_since_previous": (
                        firings[-1]["seconds_since_previous"]
                        if firings
                        else round(time.time() - start, 1)
                    ),
                }
            )
        time.sleep(2)

    log_count_after = frappe.db.count("Scheduled Job Log", {"scheduled_job_type": sj})
    intervals = []
    for i in range(1, len(firings)):
        a = frappe.utils.get_datetime(firings[i - 1]["last_execution"])
        b = frappe.utils.get_datetime(firings[i]["last_execution"])
        intervals.append(round((b - a).total_seconds(), 1))

    return {
        "observation_seconds": seconds,
        "firings_observed": len(firings),
        "firing_timestamps": [f["last_execution"] for f in firings],
        "intervals_between_firings_s": intervals,
        "requested_cron": "* * * * *",
        "requested_interval_s": 60,
        "actual_interval_s": intervals,
        "scheduler_log_rows_created": log_count_after - log_count_before,
    }


def _queue_coverage():
    valid = _valid_queues()
    workers = _worker_registry()
    depths = _queue_depths()
    bench_id = _qname("default").split(":")[0]

    coverage = []
    for q in valid:
        full = f"{bench_id}:{q}"
        consumer_ids = workers.get(full, [])
        depth = depths.get(f"rq:queue:{full}", 0)
        stuck = []
        if depth and not consumer_ids:
            conn = _redis()
            from rq.job import Job

            for jid in conn.lrange(f"rq:queue:{full}", 0, 9):
                jid = jid.decode() if isinstance(jid, bytes) else jid
                try:
                    # The Redis key already carries the "<site>||" prefix, so
                    # fetch it directly rather than through frappe's
                    # get_job(), which would prefix the site a second time.
                    j = Job.fetch(jid, connection=conn)
                except Exception:
                    j = None
                if j is not None:
                    stuck.append(
                        {
                            "job_id": jid,
                            "method": getattr(j, "description", "")[:200],
                            "enqueued_at": str(getattr(j, "enqueued_at", None)),
                            "age_s": (
                                round(time.time() - j.enqueued_at.timestamp(), 1)
                                if getattr(j, "enqueued_at", None)
                                else None
                            ),
                        }
                    )
        coverage.append(
            {
                "queue": q,
                "redis_key": f"rq:queue:{full}",
                "registered_consumers": len(consumer_ids),
                "queued_depth": depth,
                "has_consumer": bool(consumer_ids),
                "stuck_jobs": stuck,
            }
        )
    return {
        "valid_queues": valid,
        "queues": coverage,
        "unconsumed_queues": [c["queue"] for c in coverage if not c["has_consumer"]],
        "queues_with_backlog": [
            c["queue"] for c in coverage if c["queued_depth"] and not c["has_consumer"]
        ],
    }


def main():
    result = {
        "probe": "E-07 worker/scheduler/cron infrastructure",
        "site": SITE,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "status": "FAIL",
        "error": None,
        "checks": {},
        "failures": [],
        "skips": [],
    }

    try:
        frappe.init(site=SITE)
        frappe.connect()
        frappe.flags.in_test = True

        # Captured while the DB connection is still alive: `provenance()`
        # runs `SELECT version()` to record the exact PostgreSQL version.
        result["provenance"] = provenance()

        result["checks"]["valid_queues"] = _valid_queues()
        result["checks"]["scheduler_config_before"] = _scheduler_config()
        result["checks"]["scheduler_state_before"] = _scheduler_state()
        result["checks"]["job_type_inventory_before"] = _job_type_inventory()
        result["checks"]["queue_coverage_before"] = _queue_coverage()
        result["checks"]["scheduled_job_log_rows_before"] = frappe.db.count(
            "Scheduled Job Log"
        )

        if REMEDIATE:
            # Remediation 1: the scheduler is inert unless
            # System Settings.enable_scheduler is set. A fresh site has it
            # unset (DocType default '0'), so the scheduler process ticks but
            # enqueues nothing.
            frappe.db.set_single_value("System Settings", "enable_scheduler", 1)
            frappe.db.commit()
            result["checks"]["scheduler_state_after_enable"] = _scheduler_state()

            # Remediation 2: create the probe's 1-minute cron job.
            probe_job = _create_probe_job()
            result["checks"]["probe_job_type"] = probe_job

            # Forced enqueue: deterministic measurement of queue -> worker lag.
            result["checks"]["forced_enqueue"] = _measure_forced_enqueue(
                probe_job["name"]
            )

            # Live scheduler: does the real scheduler actually fire it, and at
            # what interval?
            result["checks"]["live_scheduler"] = _observe_live_scheduler(
                probe_job["name"], OBSERVE_SECONDS
            )
        else:
            sj = _find_probe_job()
            if sj:
                result["checks"]["live_scheduler"] = _observe_live_scheduler(
                    sj, OBSERVE_SECONDS
                )

        result["checks"]["job_type_inventory_after"] = _job_type_inventory()
        result["checks"]["queue_coverage_after"] = _queue_coverage()
        result["checks"]["scheduled_job_log_rows_after"] = frappe.db.count(
            "Scheduled Job Log"
        )
        result["checks"]["scheduler_config_after"] = _scheduler_config()
        result["checks"]["scheduler_state_after"] = _scheduler_state()

        # ---- verdict -------------------------------------------------------
        failures = result["failures"]
        cov = result["checks"]["queue_coverage_after"]
        if cov["unconsumed_queues"]:
            failures.append(
                f"queues with no registered worker: {cov['unconsumed_queues']}"
            )
        if cov["queues_with_backlog"]:
            failures.append(
                f"queues with unconsumed backlog: {cov['queues_with_backlog']}"
            )

        state = result["checks"]["scheduler_state_after"]
        if not state["system_settings_enable_scheduler"]:
            failures.append("System Settings.enable_scheduler is not enabled")

        if REMEDIATE:
            fe = result["checks"]["forced_enqueue"]
            if not fe.get("worker_consumed"):
                failures.append(
                    f"probe job was not consumed by a worker: {fe.get('error')}"
                )
            elif fe.get("origin_queue") != _qname("default"):
                failures.append(
                    f"probe job ran on {fe.get('origin_queue')}, expected the default queue"
                )

            live = result["checks"]["live_scheduler"]
            if live["firings_observed"] == 0:
                failures.append(
                    "the live scheduler never fired the 1-minute cron during the "
                    f"{OBSERVE_SECONDS}s observation window"
                )
            else:
                # A 60s scheduler tick driving a 60s cron can produce a
                # worst-case interval of ~120s (the job's next_execution is the
                # minute boundary after the previous run, and the scheduler
                # only picks it up on the next tick). The default 240s tick
                # produces ~240s intervals. 130s separates the two regimes.
                worst = max(live["intervals_between_firings_s"] or [0])
                if worst > 130:
                    failures.append(
                        f"1-minute cron fired at up to {worst}s intervals; the "
                        "scheduler tick resolution does not support minute execution"
                    )
            if live["scheduler_log_rows_created"] == 0:
                failures.append(
                    "create_log = 1 produced no Scheduled Job Log rows"
                )

        inv = result["checks"]["job_type_inventory_after"]
        if inv["with_last_execution"] == 0 and inv["total"] > 0:
            failures.append(
                "no Scheduled Job Type has ever recorded a last_execution"
            )

        # ---- cleanup -------------------------------------------------------
        if REMEDIATE:
            result["checks"]["cleanup"] = _cleanup_probe_job()

        result["status"] = "PASS" if not failures else "FAIL"

    except Exception as exc:  # noqa: BLE001
        result["status"] = "FAIL"
        result["error"] = f"{type(exc).__name__}: {exc}\n{traceback.format_exc()}"
        try:
            frappe.db.rollback()
        except Exception:
            pass
    finally:
        try:
            frappe.destroy()
        except Exception:
            pass

    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
