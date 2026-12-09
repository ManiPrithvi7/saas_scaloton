#!/usr/bin/env node
/**
 * Compare the current N-request registry build against the single-request
 * prototype (scripts/prototype/erpnext_readable_doctypes.py):
 *
 *   individual : reruns scripts/trace-registry-build.mjs (one read probe per
 *                DocType) or replays an existing NDJSON trace with --trace
 *   batch      : POSTs the candidate list to the prototype method once
 *
 * Equivalence is on the allowed SET, not on timing. A mismatch exits 1; a
 * method that is not installed exits 3 without pretending to have compared.
 *
 * Secrets: credentials come from .env.local (or PROBE_API_KEY / PROBE_API_SECRET
 * for a restricted identity) and are never printed.
 *
 * Usage:
 *   node scripts/prototype/compare-batch-vs-individual.mjs \
 *     [--trace /tmp/registry-build-full.ndjson] \
 *     [--method erpnext.api.readable_doctypes.readable_doctypes] \
 *     [--mode both|individual|batch] [--out /tmp/registry-compare.ndjson]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(scriptDir, "..", "..");
const traceScript = join(appDir, "scripts", "trace-registry-build.mjs");

const EXCLUDED_REGISTRY_DOCTYPES = new Set(["DocType", "User", "File", "Workspace"]);

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

function loadEnvLocal() {
  try {
    process.loadEnvFile(join(appDir, ".env.local"));
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
}

async function fetchCandidates(baseURL, authHeader, siteName, timeoutMs) {
  const q = new URLSearchParams({
    limit_page_length: "500",
    limit: "500",
    fields: JSON.stringify(["name", "module", "description"]),
    filters: JSON.stringify([
      ["istable", "=", 0],
      ["issingle", "=", 0],
      ["module", "is", "set"],
    ]),
  });
  const res = await fetch(`${baseURL}/api/v2/document/DocType?${q}`, {
    headers: { Authorization: authHeader, "X-Frappe-Site-Name": siteName },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => ({}));
  const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.data?.data) ? body.data.data : [];
  return rows
    .map((r) => r?.name)
    .filter((n) => n && !EXCLUDED_REGISTRY_DOCTYPES.has(n));
}

function readAllowedFromTrace(path) {
  const records = readFileSync(resolve(path), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return {
    erpUser: records[0]?.erpUser ?? "<unknown>",
    allowed: new Set(records.filter((r) => r.status === 200 && r.allowed).map((r) => r.doctype)),
    checked: records.length,
  };
}

function runIndividual(outPath, tracePath) {
  if (tracePath) {
    const t = readAllowedFromTrace(tracePath);
    return { source: `trace ${resolve(tracePath)}`, wallMs: null, ...t };
  }
  let stdout;
  try {
    stdout = execFileSync(process.execPath, [traceScript, "--out", outPath], {
      cwd: appDir,
      env: process.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      timeout: 10 * 60 * 1000,
    });
  } catch (err) {
    // The harness exits 1 when a probe is denied; that is a valid trace, not a crash.
    if (err.status === 1 && err.stdout) stdout = err.stdout;
    else throw err;
  }
  const summary = JSON.parse(stdout);
  const t = readAllowedFromTrace(outPath);
  return {
    source: "fresh run",
    wallMs: summary.probeWallMs,
    erpUser: summary.erpUser,
    allowed: t.allowed,
    checked: summary.probesIssued,
    summary,
  };
}

async function main() {
  loadEnvLocal();

  const baseURL = (process.env.ERNEXT_URL ?? "").replace(/\/$/, "");
  const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";
  const apiKey = process.env.PROBE_API_KEY ?? process.env.ERNEXT_API_KEY ?? "";
  const apiSecret = process.env.PROBE_API_SECRET ?? process.env.ERNEXT_API_SECRET ?? "";
  const timeoutMs = Number(process.env.ERNEXT_TIMEOUT_MS ?? 30_000);
  const mode = argValue("--mode") ?? "both";
  const method =
    argValue("--method") ?? "erpnext.api.readable_doctypes.readable_doctypes";
  const tracePath = argValue("--trace");
  const outPath = resolve(argValue("--out") ?? "/tmp/registry-compare.ndjson");

  if (!baseURL || !apiKey || !apiSecret) {
    console.error("fatal: ERNEXT_URL / ERNEXT_API_KEY / ERNEXT_API_SECRET must be set");
    process.exit(2);
  }
  if (!["both", "individual", "batch"].includes(mode)) {
    console.error("fatal: --mode must be both|individual|batch");
    process.exit(2);
  }

  const authHeader = "Basic " + Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");

  const candidates = await fetchCandidates(baseURL, authHeader, siteName, timeoutMs);

  let individual = null;
  if (mode !== "batch") {
    individual = runIndividual(outPath, tracePath);
  }

  let batch = null;
  if (mode !== "individual") {
    const t0 = performance.now();
    const res = await fetch(`${baseURL}/api/method/${method}`, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "X-Frappe-Site-Name": siteName,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ doctypes: candidates }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const wallMs = Math.round(performance.now() - t0);
    const body = await res.json().catch(() => ({}));
    // Frappe answers an unknown dotted path with 417 "Failed to get method";
    // a proxy or older route may answer 404/405. All mean "not installed".
    const notInstalled =
      res.status === 404 ||
      res.status === 405 ||
      res.status === 417 ||
      /Failed to get method/i.test(body?.exception ?? "");
    if (notInstalled) {
      console.log(
        JSON.stringify(
          {
            installed: false,
            status: res.status,
            method,
            note: "Prototype method is not installed on this ERP. Deploy the reviewed file, then rerun.",
            candidates: candidates.length,
            individual: individual
              ? { source: individual.source, checked: individual.checked, allowedCount: individual.allowed.size, wallMs: individual.wallMs }
              : null,
          },
          null,
          2
        )
      );
      process.exit(3);
    }
    if (!res.ok) {
      console.error(`fatal: batch call failed with HTTP ${res.status}: ${JSON.stringify(body).slice(0, 500)}`);
      process.exit(2);
    }
    const message = body?.message ?? {};
    batch = {
      status: res.status,
      wallMs,
      erpUser: message.user ?? "<unknown>",
      checked: message.checked,
      allowed: new Set(Array.isArray(message.allowed) ? message.allowed : []),
    };
  }

  const result = { installed: true, mode, candidates: candidates.length, individual, batch };

  if (individual && batch) {
    const onlyIndividual = [...individual.allowed].filter((d) => !batch.allowed.has(d));
    const onlyBatch = [...batch.allowed].filter((d) => !individual.allowed.has(d));
    result.equivalence = {
      equivalent: onlyIndividual.length === 0 && onlyBatch.length === 0,
      samePrincipal: individual.erpUser === batch.erpUser,
      individualCount: individual.allowed.size,
      batchCount: batch.allowed.size,
      onlyIndividual: onlyIndividual.slice(0, 20),
      onlyBatch: onlyBatch.slice(0, 20),
      latencyRatio:
        individual.wallMs && batch.wallMs ? Number((individual.wallMs / batch.wallMs).toFixed(1)) : null,
    };
    result.individual = { ...individual, allowed: [...individual.allowed].length };
    result.batch = { ...batch, allowed: [...batch.allowed].length };
  } else {
    result.individual = individual
      ? { source: individual.source, erpUser: individual.erpUser, checked: individual.checked, allowedCount: individual.allowed.size, wallMs: individual.wallMs }
      : null;
    result.batch = batch
      ? { erpUser: batch.erpUser, checked: batch.checked, allowedCount: batch.allowed.size, wallMs: batch.wallMs }
      : null;
  }

  console.log(JSON.stringify(result, null, 2));

  if (result.equivalence && !result.equivalence.equivalent) process.exitCode = 1;
}

main().catch((err) => {
  console.error("fatal:", err?.message ?? err);
  process.exit(2);
});
