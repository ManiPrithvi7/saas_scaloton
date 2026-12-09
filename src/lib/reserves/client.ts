/**
 * Server-only facade over the `reserve_governance.reserves.api` contract frozen in
 * docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md. Only the seven documented methods are
 * reachable; nothing here decides allocation, authority or stock.
 *
 * NOT VERIFIED against an installed extension: no staging site has been probed, so
 * every field reader below degrades to null instead of throwing when the payload
 * differs. The UI has to stay usable when the app answers partially.
 */

import axios from "axios";
import type { ERPNextClientInstance } from "@/lib/erpnext/client";
import { ErpTransientError, isTransientErpFailure } from "@/lib/erpnext/client-factory";

const API = "reserve_governance.reserves.api";

export const RESERVE_DOCTYPE = "Reserve Release";

export const RESERVE_METHODS = {
  getInbox: `${API}.get_inbox`,
  getRelease: `${API}.get_release`,
  getPools: `${API}.get_pools`,
  getOperation: `${API}.get_operation`,
  execute: `${API}.execute`,
  getSettings: `${API}.get_settings`,
  saveSettings: `${API}.save_settings`,
  setUserEntitlements: `${API}.set_user_entitlements`,
  /** @deprecated Contract v1; removed after migration evidence. */
  syncMembership: `${API}.sync_membership`,
} as const;

export type ReserveErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "STALE_REVISION"
  | "IDEMPOTENCY_CONFLICT"
  | "DEADLINE_PASSED"
  | "RETRYABLE_CONFLICT"
  | "INVALID_INPUT"
  | "UNAVAILABLE";

export type ReserveError = {
  code: ReserveErrorCode;
  status: number;
  message: string;
  retryable: boolean;
};

const CODE_BY_STATUS: Record<number, ReserveErrorCode> = {
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "RETRYABLE_CONFLICT",
  422: "INVALID_INPUT",
};

const KNOWN_CODES: ReserveErrorCode[] = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "STALE_REVISION",
  "IDEMPOTENCY_CONFLICT",
  "DEADLINE_PASSED",
  "RETRYABLE_CONFLICT",
  "INVALID_INPUT",
  "UNAVAILABLE",
];

/** A Frappe traceback in the browser is disclosure, not a diagnostic. */
const MAX_MESSAGE_LEN = 200;

/** Frappe frames a crash as header, `File "..."` lines, then the message last. */
const TRACEBACK_LINE_RE = /^(traceback \(most recent call last\):|file "|\.{3}|raise |[\w.]+(error|exception):)/i;

function sanitize(raw: string): string {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !TRACEBACK_LINE_RE.test(line) && !/^\d+$/.test(line));
  const cleaned = (lines[lines.length - 1] ?? "")
    .replace(/^"|"$/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/'(?:Administrator|Guest)'/i, "the site user")
    .trim();
  return (cleaned || "The reserve service answered with nothing readable.").slice(0, MAX_MESSAGE_LEN);
}

function machineCode(body: unknown): ReserveErrorCode | null {
  if (!body || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  const nested = row.error;
  const candidates = [
    typeof nested === "object" && nested ? (nested as Record<string, unknown>).code : null,
    row.code,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const upper = candidate.toUpperCase();
    if (KNOWN_CODES.includes(upper as ReserveErrorCode)) return upper as ReserveErrorCode;
  }
  return null;
}

/**
 * Native Frappe HTTP codes need not match the BFF contract, so a machine code in
 * the body wins and the status is only a fallback. 409 without a code stays
 * retryable-but-unproven: the caller may retry only after reloading state.
 */
export function toReserveError(err: unknown): ReserveError {
  if (err instanceof ErpTransientError) {
    return { code: "UNAVAILABLE", status: 503, message: sanitize(err.message), retryable: true };
  }
  const status = axios.isAxiosError(err) ? (err.response?.status ?? 0) : 0;
  if (!status || isTransientErpFailure(err)) {
    return {
      code: "UNAVAILABLE",
      status: 503,
      message: "ERPNext is unreachable, so no reserve change was confirmed.",
      retryable: true,
    };
  }
  const code = machineCode(axios.isAxiosError(err) ? err.response?.data : null) ??
    CODE_BY_STATUS[status] ??
    (status >= 500 ? "UNAVAILABLE" : "INVALID_INPUT");
  const bodyMessage = axios.isAxiosError(err) ? err.response?.data : null;
  const message =
    typeof (bodyMessage as { message?: unknown } | null)?.message === "string"
      ? sanitize(String((bodyMessage as { message: string }).message))
      : sanitize(err instanceof Error ? err.message : "");
  return {
    code,
    status: code === "UNAVAILABLE" ? 503 : status,
    message,
    retryable: code === "UNAVAILABLE" || code === "RETRYABLE_CONFLICT",
  };
}

export type ReserveNativeRef = { doctype: string; name: string };

export type ReserveVendorComparison = {
  pool: string;
  rank: number | null;
  utilizationPct: string | null;
  freeAvailableKg: string | null;
  baselineKg: string | null;
  eligible: boolean;
  reason: string | null;
  isRecommendation: boolean;
};

export type ReserveBlocker = { code: string; detail: string | null };

export type ReserveInboxItem = {
  name: string;
  state: string | null;
  revision: number | null;
  salesOrder: string | null;
  customer: string | null;
  itemCode: string | null;
  itemName: string | null;
  requiredKg: string | null;
  pool: string | null;
  expiresAt: string | null;
  owner: string | null;
  modified: string | null;
  /** Server-authorized actions for this caller — never derived in the browser. */
  actions: string[];
};

export type ReserveRelease = ReserveInboxItem & {
  blockers: ReserveBlocker[];
  sourceRows: { salesOrderItem: string | null; qtyKg: string | null }[];
  comparisons: ReserveVendorComparison[];
  actions: string[];
  nativeRefs: ReserveNativeRef[];
};

export type ReservePool = {
  name: string;
  vendor: string | null;
  itemCode: string | null;
  baselineKg: string | null;
  freeAvailableKg: string | null;
  heldKg: string | null;
  committedKg: string | null;
  transitKg: string | null;
  utilizationPct: string | null;
  eligible: boolean;
  reason: string | null;
  lastAllocatedAt: string | null;
};

export type ReserveOperation = {
  operationKey: string;
  state: string | null;
  revision: number | null;
  nativeRefs: ReserveNativeRef[];
  data: Unknown;
};

export type ReserveEnvelope<T> = {
  revision: number | null;
  operationKey: string | null;
  state: string | null;
  nativeRefs: ReserveNativeRef[];
  data: T;
  nextCursor: string | null;
};

type Unknown = Record<string, unknown>;

function asRecord(value: unknown): Unknown {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Unknown) : {};
}

function rows(value: unknown): Unknown[] {
  return Array.isArray(value) ? value.filter((r): r is Unknown => Boolean(r && typeof r === "object")) : [];
}

function text(row: Unknown, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function int(row: Unknown, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Math.trunc(Number(value));
  }
  return null;
}

function flag(row: Unknown, key: string, whenAbsent: boolean): boolean {
  const value = row[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return !["", "0", "no", "false"].includes(value.toLowerCase());
  return whenAbsent;
}

function refs(row: Unknown): ReserveNativeRef[] {
  return rows(row.native_refs)
    .map((r) => ({ doctype: text(r, "doctype") ?? "", name: text(r, "name") ?? "" }))
    .filter((r) => r.doctype && r.name);
}

/** Actions arrive as bare strings or as objects naming the action. */
function stringList(row: Unknown, key: string): string[] {
  const raw = Array.isArray(row[key]) ? (row[key] as unknown[]) : [];
  return raw
    .map((entry) => (typeof entry === "string" ? entry : text(asRecord(entry), "action", "name", "email")))
    .filter((entry): entry is string => Boolean(entry));
}

function parseInboxRow(row: Unknown): ReserveInboxItem | null {
  const name = text(row, "name");
  if (!name) return null;
  return {
    name,
    state: text(row, "state", "workflow_state"),
    revision: int(row, "revision"),
    salesOrder: text(row, "sales_order"),
    customer: text(row, "customer"),
    itemCode: text(row, "item_code"),
    itemName: text(row, "item_name"),
    requiredKg: text(row, "required_kg", "qty_kg"),
    pool: text(row, "pool", "recommended_pool"),
    expiresAt: text(row, "expires_at", "deadline"),
    owner: text(row, "owner"),
    modified: text(row, "modified"),
    actions: stringList(row, "actions"),
  };
}

function parseComparison(row: Unknown, rank: number | null, recommendedPool: string | null): ReserveVendorComparison {
  return {
    pool: text(row, "pool") ?? "",
    rank: int(row, "rank", "score_rank") ?? rank,
    utilizationPct: text(row, "utilization_pct", "score"),
    freeAvailableKg: text(row, "free_available_kg"),
    baselineKg: text(row, "baseline_kg"),
    eligible: flag(row, "eligible", true),
    reason: text(row, "reason", "exclusion_reason"),
    isRecommendation: Boolean(recommendedPool) && text(row, "pool") === recommendedPool,
  };
}

export function parseRelease(row: Unknown): ReserveRelease | null {
  const base = parseInboxRow(row);
  if (!base) return null;
  const recommendedPool = text(row, "pool", "recommended_pool");
  const comparisonRows = rows(row.comparisons);
  return {
    ...base,
    blockers: rows(row.blockers).map((b) => ({ code: text(b, "code") ?? "BLOCKER", detail: text(b, "detail", "message") })),
    sourceRows: rows(row.source_rows).map((s) => ({
      salesOrderItem: text(s, "sales_order_item"),
      qtyKg: text(s, "qty_kg"),
    })),
    comparisons: comparisonRows.length
      ? comparisonRows.map((c, i) => parseComparison(c, i + 1, recommendedPool))
      : base.pool
        ? [parseComparison({ pool: base.pool, utilization_pct: text(row, "utilization_pct") }, 1, base.pool)]
        : [],
    nativeRefs: refs(row),
  };
}

export function parsePool(row: Unknown): ReservePool | null {
  const name = text(row, "pool", "name");
  if (!name) return null;
  return {
    name,
    vendor: text(row, "vendor", "supplier"),
    itemCode: text(row, "item_code"),
    baselineKg: text(row, "baseline_kg"),
    freeAvailableKg: text(row, "free_available_kg"),
    heldKg: text(row, "held_kg"),
    committedKg: text(row, "committed_kg"),
    transitKg: text(row, "transit_kg"),
    utilizationPct: text(row, "utilization_pct"),
    eligible: flag(row, "eligible", true),
    reason: text(row, "reason"),
    lastAllocatedAt: text(row, "last_allocated_at"),
  };
}

function wrap<T>(message: unknown, data: T): ReserveEnvelope<T> {
  const row = asRecord(message);
  return {
    revision: int(row, "revision"),
    operationKey: text(row, "operation_key"),
    state: text(row, "state"),
    nativeRefs: refs(row),
    data,
    nextCursor: text(row, "next_cursor"),
  };
}

export type ReserveMembership = {
  /** Native ERPNext `User.name`; Contract v2 has no `source_member_id`. */
  erpUser: string;
  fullName: string | null;
  isHod: boolean;
  isOperator: boolean;
  isReceiver: boolean;
  isReserveAdmin: boolean;
  active: boolean;
};

function parseMembership(row: Unknown): ReserveMembership | null {
  const erpUser = text(row, "erp_user", "user", "email");
  if (!erpUser) return null;
  return {
    erpUser,
    fullName: text(row, "full_name", "name"),
    isHod: flag(row, "is_hod", false),
    isOperator: flag(row, "is_operator", false),
    isReceiver: flag(row, "is_receiver", false),
    isReserveAdmin: flag(row, "is_reserve_admin", false),
    active: flag(row, "active", true),
  };
}

export type ReserveSettings = {
  company: string | null;
  enabled: boolean;
  expiryHours: number | null;
  scrapWarehouse: string | null;
  lossAccount: string | null;
  recipients: string[];
  pools: ReservePool[];
  memberships: ReserveMembership[];
};

export async function fetchInbox(
  client: ERPNextClientInstance,
  params: { company: string; limit: number; cursor: string | null }
): Promise<ReserveEnvelope<ReserveInboxItem[]>> {
  const message = await client.getMethodPath<unknown>(RESERVE_METHODS.getInbox, {
    company: params.company,
    limit: params.limit,
    ...(params.cursor ? { cursor: params.cursor } : {}),
  });
  return wrap(message, rows(asRecord(message).data).map(parseInboxRow).filter((i): i is ReserveInboxItem => i !== null));
}

export async function fetchRelease(
  client: ERPNextClientInstance,
  releaseName: string
): Promise<ReserveEnvelope<ReserveRelease | null>> {
  const message = asRecord(await client.getMethodPath<unknown>(RESERVE_METHODS.getRelease, { release_name: releaseName }));
  // Release fields may ride inside `data` or alongside the envelope keys.
  const release = parseRelease({ ...message, ...asRecord(message.data) });
  return wrap(message, release);
}

export async function fetchPools(
  client: ERPNextClientInstance,
  params: { company: string; itemCode: string | null }
): Promise<ReserveEnvelope<ReservePool[]>> {
  const message = await client.getMethodPath<unknown>(RESERVE_METHODS.getPools, {
    company: params.company,
    ...(params.itemCode ? { item_code: params.itemCode } : {}),
  });
  const row = asRecord(message);
  const pools = rows(Array.isArray(row.data) ? row.data : row.pools);
  return wrap(message, pools.map(parsePool).filter((p): p is ReservePool => p !== null));
}

export async function fetchOperation(
  client: ERPNextClientInstance,
  operationKey: string
): Promise<ReserveEnvelope<ReserveOperation>> {
  const message = await client.getMethodPath<unknown>(RESERVE_METHODS.getOperation, { operation_key: operationKey });
  const row = asRecord(message);
  const data = asRecord(row.data);
  return wrap(message, {
    operationKey: text(row, "operation_key") ?? operationKey,
    state: text(row, "state"),
    revision: int(row, "revision"),
    nativeRefs: refs(row),
    data,
  });
}

export async function fetchSettings(
  client: ERPNextClientInstance,
  company: string
): Promise<ReserveEnvelope<ReserveSettings>> {
  const message = await client.getMethodPath<unknown>(RESERVE_METHODS.getSettings, { company });
  const envelope = asRecord(message);
  const data = asRecord(envelope.data);
  // v2 nests `settings` and `memberships` under `data`; v1 put the fields beside
  // `data`. Both are accepted so the screen keeps working during the cutover.
  const settingsRow = asRecord(data.settings);
  const configuration = asRecord(settingsRow.configuration ?? data.configuration);
  const merged = { ...envelope, ...data, ...settingsRow, ...configuration };

  const membershipSource = Array.isArray(data.memberships)
    ? data.memberships
    : Array.isArray(settingsRow.memberships)
      ? settingsRow.memberships
      : Array.isArray(merged.memberships)
        ? merged.memberships
        : [];

  return wrap(message, {
    company: text(merged, "company"),
    enabled: flag(merged, "enabled", false),
    expiryHours: int(merged, "expiry_hours"),
    scrapWarehouse: text(merged, "scrap_warehouse"),
    lossAccount: text(merged, "loss_account"),
    recipients: stringList(merged, "recipients"),
    pools: rows(Array.isArray(merged.pools) ? merged.pools : [])
      .map(parsePool)
      .filter((p): p is ReservePool => p !== null),
    memberships: rows(membershipSource)
      .map(parseMembership)
      .filter((m): m is ReserveMembership => m !== null),
  });
}

export type ExecuteRequest = {
  release_name: string;
  action: string;
  operation_key: string;
  expected_revision: number | null;
  payload: Record<string, unknown>;
};

/** The committed result of a command, or the conflict that stopped it. */
export async function postExecute(client: ERPNextClientInstance, body: ExecuteRequest) {
  const message = await client.postMethodPath<unknown>(RESERVE_METHODS.execute, { ...body });
  return wrap(message, asRecord(asRecord(message).data));
}

export async function postSaveSettings(
  client: ERPNextClientInstance,
  body: { company: string; expected_revision: number | null; configuration: Record<string, unknown> }
) {
  const message = await client.postMethodPath<unknown>(RESERVE_METHODS.saveSettings, { ...body });
  return wrap(message, asRecord(asRecord(message).data));
}

export async function postSetUserEntitlements(
  client: ERPNextClientInstance,
  body: {
    company: string;
    erp_user: string;
    flags: {
      is_hod: boolean;
      is_operator: boolean;
      is_receiver: boolean;
      is_reserve_admin: boolean;
      active: boolean;
    };
    expected_revision: number | null;
    operation_key: string;
  }
) {
  const message = await client.postMethodPath<unknown>(RESERVE_METHODS.setUserEntitlements, {
    ...body,
  });
  return wrap(message, asRecord(asRecord(message).data));
}

/** @deprecated Contract v1. Use `postSetUserEntitlements` for v2 writers. */
export async function postSyncMembership(
  client: ERPNextClientInstance,
  body: { company: string; source_member_id: string; source_revision: string; entitlement: string }
) {
  const message = await client.postMethodPath<unknown>(RESERVE_METHODS.syncMembership, { ...body });
  return wrap(message, asRecord(asRecord(message).data));
}
