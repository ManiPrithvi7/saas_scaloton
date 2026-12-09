#!/usr/bin/env node
/**
 * Read-only replica of the module-registry build (src/lib/erpnext/module-registry.ts)
 * with per-probe tracing. Answers P1 of the registry/authorization audit:
 *
 *   - one build id spanning every probe
 *   - per probe: build id, ERP site, authenticated ERP user, DocType, docname,
 *     perm_type, HTTP status, actual boolean, duration (ms)
 *   - summary: candidate count, distinctness, duplicates, allowed/denied,
 *     status histogram, p50/p95, wall time, candidate-set hash
 *
 * It performs the same reads a cold page load performs: one DocType list
 * (392 rows) followed by one read-probe per candidate (388). No writes.
 *
 * Secrets are read from .env.local and never printed. The auth header is built
 * in memory only; trace records contain no credentials.
 *
 * Usage:
 *   node scripts/trace-registry-build.mjs [--out <file>] [--limit <n>]
 *
 *   --limit <n>   probe only the first N candidates (smoke test); summary marks
 *                 the build as truncated and it must not be compared to a full run.
 */
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

// Frappe framework DocTypes the registry deliberately excludes.
const EXCLUDED_REGISTRY_DOCTYPES = new Set(["DocType", "User", "File", "Workspace"]);
const CONCURRENCY = 16;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(scriptDir, "..");

function loadEnvLocal() {
  const envPath = join(appDir, ".env.local");
  // Node >= 20.12: loads KEY=VALUE lines into process.env without dumping them.
  try {
    process.loadEnvFile(envPath);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    console.error(`warn: ${envPath} not found; relying on the ambient environment`);
  }
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  loadEnvLocal();

  const baseURL = (process.env.ERNEXT_URL ?? "").replace(/\/$/, "");
  const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";
  // PROBE_API_KEY/SECRET let an audit run as a restricted ERP identity without
  // ever putting key material on the command line.
  const apiKey = process.env.PROBE_API_KEY ?? process.env.ERNEXT_API_KEY ?? "";
  const apiSecret = process.env.PROBE_API_SECRET ?? process.env.ERNEXT_API_SECRET ?? "";
  const timeoutMs = Number(process.env.ERNEXT_TIMEOUT_MS ?? 30_000);

  if (!baseURL || !apiKey || !apiSecret) {
    console.error("fatal: ERNEXT_URL / ERNEXT_API_KEY / ERNEXT_API_SECRET must be set");
    process.exit(2);
  }

  const authHeader = "Basic " + Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
  const siteHost = new URL(baseURL).host;

  const buildId = randomUUID();
  const startedAt = new Date();
  const outArg = argValue("--out");
  const outPath = outArg ? resolve(outArg) : `/tmp/registry-build-trace-${buildId}.ndjson`;
  const limitArg = Number(argValue("--limit"));
  const probeLimit = Number.isFinite(limitArg) && limitArg > 0 ? limitArg : Infinity;
  const truncated = probeLimit !== Infinity;

  const records = [];

  async function erf(path, init = {}) {
    const res = await fetch(`${baseURL}${path}`, {
      ...init,
      headers: {
        Authorization: authHeader,
        "X-Frappe-Site-Name": siteName,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res;
  }

  // --- 1. Who is the resolved credential, really? --------------------------
  let erpUser = "<unknown>";
  {
    const res = await erf("/api/method/frappe.auth.get_logged_user", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    erpUser = typeof body?.message === "string" ? body.message : `<http ${res.status}>`;
  }

  const base = {
    buildId,
    site: siteName,
    siteHost,
    erpUser,
  };

  // --- 2. DocType list (exact query from buildRegistryFromErp) --------------
  const listQuery = new URLSearchParams({
    limit_page_length: "500",
    limit: "500",
    fields: JSON.stringify(["name", "module", "description"]),
    filters: JSON.stringify([
      ["istable", "=", 0],
      ["issingle", "=", 0],
      ["module", "is", "set"],
    ]),
  });

  const listRes = await erf(`/api/v2/document/DocType?${listQuery.toString()}`);
  const listBodyText = await listRes.text();
  let rows = [];
  try {
    const parsed = JSON.parse(listBodyText);
    rows = Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed?.data?.data) ? parsed.data.data : [];
  } catch {
    // leave rows empty; summary will show zero candidates and non-200 status
  }

  const allNames = rows.map((r) => r?.name).filter(Boolean);
  const candidates = allNames.filter((n) => !EXCLUDED_REGISTRY_DOCTYPES.has(n));
  const probeSet = candidates.slice(0, probeLimit);

  const candidateSetSha1 = createHash("sha1")
    .update([...new Set(candidates)].sort().join("\u0000"))
    .digest("hex");

  // --- 3. One read-probe per candidate, bounded pool ------------------------
  const probeStartedAt = Date.now();
  let cursor = 0;

  async function probeOne(doctype) {
    const t0 = performance.now();
    let status = 0;
    let allowed = false;
    let error;
    try {
      const res = await erf("/api/method/frappe.client.has_permission", {
        method: "POST",
        body: JSON.stringify({ doctype, docname: "", perm_type: "read" }),
      });
      status = res.status;
      const body = await res.json().catch(() => ({}));
      allowed = Boolean(body?.message?.has_permission);
      if (status !== 200) error = body?.exc_type ?? body?.exception ?? `http ${status}`;
    } catch (err) {
      error = err?.name === "TimeoutError" ? "timeout" : err?.code ?? err?.message ?? "network";
    }
    const ms = Math.round(performance.now() - t0);
    const rec = {
      ...base,
      ts: new Date().toISOString(),
      doctype,
      docname: "",
      permType: "read",
      status,
      allowed,
      ms,
      ...(error ? { error } : {}),
    };
    records.push(rec);
    return rec;
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, probeSet.length) }, async () => {
      while (cursor < probeSet.length) {
        const dt = probeSet[cursor++];
        await probeOne(dt);
      }
    })
  );
  const probeWallMs = Date.now() - probeStartedAt;

  // --- 4. Emit trace + summary ---------------------------------------------
  writeFileSync(outPath, records.map((r) => JSON.stringify(r)).join("\n") + "\n");

  const durations = records.map((r) => r.ms).sort((a, b) => a - b);
  const statusHistogram = {};
  for (const r of records) statusHistogram[r.status] = (statusHistogram[r.status] ?? 0) + 1;
  const allowedCount = records.filter((r) => r.allowed).length;
  const denied = records.filter((r) => !r.allowed);
  const distinctCandidates = new Set(candidates).size;
  const duplicateCandidates = candidates.length - distinctCandidates;
  const errored = records.filter((r) => r.status === 0 || r.status >= 500 || r.status === 429 || r.status === 408);

  const summary = {
    buildId,
    site: siteName,
    siteHost,
    erpUser,
    truncated,
    listStatus: listRes.status,
    listByteLength: Buffer.byteLength(listBodyText),
    candidateCount: candidates.length,
    distinctCandidates,
    duplicateCandidates,
    probesIssued: records.length,
    allowedCount,
    deniedCount: denied.length,
    deniedSample: denied.slice(0, 10).map((r) => ({ doctype: r.doctype, status: r.status, error: r.error })),
    transientCount: errored.length,
    statusHistogram,
    ms: { p50: percentile(durations, 50), p95: percentile(durations, 95), max: durations.at(-1) ?? 0 },
    probeWallMs,
    totalWallMs: Date.now() - startedAt.getTime(),
    candidateSetSha1,
    tracePath: outPath,
  };

  console.log(JSON.stringify(summary, null, 2));

  const bad = denied.length > 0 || statusHistogram["200"] !== records.length;
  process.exitCode = bad ? 1 : 0;
}

main().catch((err) => {
  console.error("fatal:", err?.message ?? err);
  process.exit(2);
});
