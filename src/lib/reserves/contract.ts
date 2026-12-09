/**
 * Input rules for the reserve commands, mirroring the allowlist in
 * docs/FRAPPE-RESERVE-GOVERNANCE-HANDOFF.md §6. Unknown fields are rejected here so
 * a typo cannot reach the extension and read as a valid-but-different request.
 */

export const RESERVE_ACTIONS = [
  "approve",
  "retry_cohort",
  "reassign_and_approve",
  "override_external",
  "dispatch",
  "receive",
] as const;

export type ReserveAction = (typeof RESERVE_ACTIONS)[number];

/** @deprecated Contract v1 single-enum entitlement. v2 uses four independent booleans. */
export const RESERVE_ENTITLEMENTS = ["none", "hod", "operator", "receiver", "admin"] as const;

export const RESERVE_ENTITLEMENT_FLAGS = [
  "is_hod",
  "is_operator",
  "is_receiver",
  "is_reserve_admin",
  "active",
] as const;

export type ReserveEntitlementFlags = Record<
  (typeof RESERVE_ENTITLEMENT_FLAGS)[number],
  boolean
>;

export type ValidatedEntitlements = {
  erp_user: string;
  flags: ReserveEntitlementFlags;
  expected_revision: number | null;
  operation_key: string;
};

const MAX_ERPNEXT_USER_LEN = 254;

/**
 * Contract v2 `set_user_entitlements` body. The target is a native ERPNext
 * `User`; there is no `source_member_id`. Unknown fields and non-boolean flags are
 * rejected so a typo cannot silently grant or revoke the wrong duty.
 */
export function validateEntitlementsBody(raw: unknown): Validation<ValidatedEntitlements> {
  if (!isRecord(raw)) return { ok: false, status: 422, error: "Body must be an object" };
  const extra = unknownKeys(raw, ["erp_user", "flags", "expected_revision", "operation_key"]);
  if (extra.length) return { ok: false, status: 422, error: `Unexpected fields: ${extra.join(", ")}` };

  const erpUser = raw.erp_user;
  if (
    typeof erpUser !== "string" ||
    !erpUser.trim() ||
    erpUser.length > MAX_ERPNEXT_USER_LEN
  ) {
    return { ok: false, status: 422, error: "Invalid erp_user" };
  }

  if (!isRecord(raw.flags)) {
    return { ok: false, status: 422, error: "flags must be an object" };
  }
  const badFlags = unknownKeys(raw.flags, [...RESERVE_ENTITLEMENT_FLAGS]);
  if (badFlags.length) {
    return { ok: false, status: 422, error: `Unexpected flag fields: ${badFlags.join(", ")}` };
  }
  const flags = {} as ReserveEntitlementFlags;
  for (const key of RESERVE_ENTITLEMENT_FLAGS) {
    if (typeof raw.flags[key] !== "boolean") {
      return { ok: false, status: 422, error: `flags.${key} must be a boolean` };
    }
    flags[key] = raw.flags[key] as boolean;
  }

  const revision = raw.expected_revision;
  if (
    !(
      revision === null ||
      (typeof revision === "number" && Number.isInteger(revision) && revision >= 0)
    )
  ) {
    return { ok: false, status: 422, error: "expected_revision must be an integer or null" };
  }

  const operationKey = raw.operation_key;
  if (
    typeof operationKey !== "string" ||
    !OPERATION_KEY_RE.test(operationKey) ||
    operationKey.length < 8 ||
    operationKey.length > MAX_OPERATION_KEY_LEN
  ) {
    return { ok: false, status: 422, error: "Invalid operation_key" };
  }

  return {
    ok: true,
    value: {
      erp_user: erpUser.trim(),
      flags,
      expected_revision: (revision as number | null) ?? null,
      operation_key: operationKey,
    },
  };
}

/** Parsed membership row from `get_settings` (v2). Used by the UI guards. */
export type ReserveMembershipView = {
  erpUser: string;
  fullName: string | null;
  isHod: boolean;
  isOperator: boolean;
  isReceiver: boolean;
  isReserveAdmin: boolean;
  active: boolean;
};

export function countActiveApprovers(memberships: ReserveMembershipView[]): {
  hod: number;
  approver: number;
} {
  let hod = 0;
  let approver = 0;
  for (const membership of memberships) {
    if (!membership.active) continue;
    if (membership.isHod) hod += 1;
    if (membership.isOperator || membership.isReceiver) approver += 1;
  }
  return { hod, approver };
}

/** `null` when the company may be enabled; otherwise the reason it may not. */
export function activationProblem(
  memberships: ReserveMembershipView[]
): string | null {
  const { hod, approver } = countActiveApprovers(memberships);
  if (hod < 1) return "Enable at least one active HOD before turning on reserve routing.";
  if (approver < 1) {
    return "Enable at least one active operator or receiver before turning on reserve routing.";
  }
  return null;
}

/**
 * Local mirror of the last-HOD / last-approver invariant. The extension enforces
 * it under a row lock; this gives the admin immediate feedback and stops a doomed
 * request before it leaves the browser.
 */
export function entitlementChangeProblem(params: {
  memberships: ReserveMembershipView[];
  erpUser: string;
  nextFlags: ReserveEntitlementFlags;
  enabled: boolean;
}): string | null {
  if (!params.enabled) return null;

  const exists = params.memberships.some((m) => m.erpUser === params.erpUser);
  const nextMemberships = exists
    ? params.memberships.map((m) =>
        m.erpUser === params.erpUser
          ? {
              ...m,
              isHod: params.nextFlags.is_hod,
              isOperator: params.nextFlags.is_operator,
              isReceiver: params.nextFlags.is_receiver,
              isReserveAdmin: params.nextFlags.is_reserve_admin,
              active: params.nextFlags.active,
            }
          : m
      )
    : [
        ...params.memberships,
        {
          erpUser: params.erpUser,
          fullName: null,
          isHod: params.nextFlags.is_hod,
          isOperator: params.nextFlags.is_operator,
          isReceiver: params.nextFlags.is_receiver,
          isReserveAdmin: params.nextFlags.is_reserve_admin,
          active: params.nextFlags.active,
        },
      ];

  const { hod, approver } = countActiveApprovers(nextMemberships);
  if (hod < 1) {
    return "This change would leave the company with no active HOD while reserve routing is on.";
  }
  if (approver < 1) {
    return "This change would leave the company with no active operator or receiver while reserve routing is on.";
  }
  return null;
}

/**
 * Rows whose state the extension owns. Advancing them through the generic
 * `apply_workflow` path would move a card without moving stock, so FlowOS refuses
 * the request rather than relying on the site to have locked the DocType.
 */
export const RESERVE_PROTECTED_DOCTYPES = new Set([
  "Reserve Release",
  "Reserve Pool",
  "Reserve Settings",
  "Reserve Operation",
  "Reserve Outbox",
]);

export type ValidationError = { ok: false; status: number; error: string };
export type Validation<T> = { ok: true; value: T } | ValidationError;

const MAX_RELEASE_NAME_LEN = 140;
const MAX_OPERATION_KEY_LEN = 64;
const OPERATION_KEY_RE = /^[A-Za-z0-9._:-]+$/;
const DECORD_RE = /^\d+(\.\d{1,9})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unknownKeys(row: Record<string, unknown>, allowed: string[]): string[] {
  return Object.keys(row).filter((k) => !allowed.includes(k));
}

function nonEmpty(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value !== "string" || !value.trim()) return `${key} must be a non-empty string`;
  if (value.length > 1000) return `${key} is too long`;
  return null;
}

function decimal(value: unknown, key: string): string | null {
  if (typeof value !== "string" && typeof value !== "number") return `${key} must be a decimal kg value`;
  if (!DECORD_RE.test(String(value))) return `${key} must be a non-negative decimal`;
  return null;
}

/** Actions and their payloads are a closed set — no free-form document writes. */
export function validateExecutePayload(action: ReserveAction, payload: unknown): Validation<Record<string, unknown>> {
  if (!isRecord(payload)) return { ok: false, status: 422, error: "payload must be an object" };

  if (action === "approve" || action === "retry_cohort") {
    if (Object.keys(payload).length > 0) {
      return { ok: false, status: 422, error: `${action} takes an empty payload` };
    }
    return { ok: true, value: {} };
  }

  if (action === "override_external") {
    const reason = nonEmpty(payload, "reason");
    if (reason) return { ok: false, status: 422, error: reason };
    const extra = unknownKeys(payload, ["reason"]);
    if (extra.length) return { ok: false, status: 422, error: `Unexpected payload fields: ${extra.join(", ")}` };
    return { ok: true, value: { reason: String(payload.reason).trim() } };
  }

  if (action === "reassign_and_approve") {
    const pool = nonEmpty(payload, "target_pool");
    const reason = nonEmpty(payload, "reason");
    if (pool) return { ok: false, status: 422, error: pool };
    if (reason) return { ok: false, status: 422, error: reason };
    const extra = unknownKeys(payload, ["target_pool", "reason"]);
    if (extra.length) return { ok: false, status: 422, error: `Unexpected payload fields: ${extra.join(", ")}` };
    return { ok: true, value: { target_pool: String(payload.target_pool).trim(), reason: String(payload.reason).trim() } };
  }

  if (action === "dispatch") {
    const qty = decimal(payload.qty_kg, "qty_kg");
    if (qty) return { ok: false, status: 422, error: qty };
    if (Number(payload.qty_kg) <= 0) return { ok: false, status: 422, error: "qty_kg must be positive" };
    const extra = unknownKeys(payload, ["qty_kg"]);
    if (extra.length) return { ok: false, status: 422, error: `Unexpected payload fields: ${extra.join(", ")}` };
    return { ok: true, value: { qty_kg: String(payload.qty_kg) } };
  }

  const ref = nonEmpty(payload, "dispatch_ref");
  const received = decimal(payload.received_kg, "received_kg");
  if (ref) return { ok: false, status: 422, error: ref };
  if (received) return { ok: false, status: 422, error: received };
  if (typeof payload.finalize !== "boolean") return { ok: false, status: 422, error: "finalize must be a boolean" };

  const allowed = ["dispatch_ref", "received_kg", "finalize"];
  if (payload.finalize) allowed.push("scrap_kg", "loss_kg", "discrepancy_reason");
  const extra = unknownKeys(payload, allowed);
  if (extra.length) return { ok: false, status: 422, error: `Unexpected payload fields: ${extra.join(", ")}` };

  const value: Record<string, unknown> = {
    dispatch_ref: String(payload.dispatch_ref).trim(),
    received_kg: String(payload.received_kg),
    finalize: Boolean(payload.finalize),
  };
  if (payload.finalize) {
    for (const key of ["scrap_kg", "loss_kg"]) {
      const bad = decimal(payload[key], key);
      if (bad) return { ok: false, status: 422, error: bad };
    }
    const reason = nonEmpty(payload, "discrepancy_reason");
    if (reason) return { ok: false, status: 422, error: reason };
    value.scrap_kg = String(payload.scrap_kg);
    value.loss_kg = String(payload.loss_kg);
    value.discrepancy_reason = String(payload.discrepancy_reason).trim();
  }
  return { ok: true, value };
}

export type ValidatedExecute = {
  release_name: string;
  action: ReserveAction;
  operation_key: string;
  expected_revision: number | null;
  payload: Record<string, unknown>;
};

export function validateExecuteBody(raw: unknown): Validation<ValidatedExecute> {
  if (!isRecord(raw)) return { ok: false, status: 422, error: "Body must be an object" };
  const extra = unknownKeys(raw, ["release_name", "action", "operation_key", "expected_revision", "payload"]);
  if (extra.length) return { ok: false, status: 422, error: `Unexpected fields: ${extra.join(", ")}` };

  const releaseName = raw.release_name;
  if (typeof releaseName !== "string" || !releaseName.trim() || releaseName.length > MAX_RELEASE_NAME_LEN) {
    return { ok: false, status: 422, error: "Invalid release_name" };
  }
  const action = raw.action;
  if (typeof action !== "string" || !RESERVE_ACTIONS.includes(action as ReserveAction)) {
    return { ok: false, status: 422, error: "Unknown action" };
  }
  const operationKey = raw.operation_key;
  if (
    typeof operationKey !== "string" ||
    !OPERATION_KEY_RE.test(operationKey) ||
    operationKey.length < 8 ||
    operationKey.length > MAX_OPERATION_KEY_LEN
  ) {
    return { ok: false, status: 422, error: "Invalid operation_key" };
  }
  const revision = raw.expected_revision;
  if (!(revision === null || (typeof revision === "number" && Number.isInteger(revision) && revision >= 0))) {
    return { ok: false, status: 422, error: "expected_revision must be an integer or null" };
  }

  const payload = validateExecutePayload(action as ReserveAction, raw.payload ?? {});
  if (!payload.ok) return payload;
  return {
    ok: true,
    value: {
      release_name: releaseName.trim(),
      action: action as ReserveAction,
      operation_key: operationKey,
      expected_revision: (revision as number | null) ?? null,
      payload: payload.value,
    },
  };
}

export type ReserveConfiguration = {
  enabled: boolean;
  expiry_hours: number;
  scrap_warehouse?: string;
  loss_account?: string;
  recipients: string[];
  pools: {
    name?: string;
    supplier: string;
    item_code: string;
    baseline_kg: string;
    processing_service?: string;
    processing_rate?: string;
    refill_supplier?: string;
    active: boolean;
  }[];
};

/** Baselines and the SLA are the two values a typo could silently distort into bad rankings. */
export function validateSettingsBody(raw: unknown): Validation<{ expected_revision: number | null; configuration: ReserveConfiguration }> {
  if (!isRecord(raw)) return { ok: false, status: 422, error: "Body must be an object" };
  const extra = unknownKeys(raw, ["expected_revision", "configuration"]);
  if (extra.length) return { ok: false, status: 422, error: `Unexpected fields: ${extra.join(", ")}` };

  const revision = raw.expected_revision;
  if (revision !== null && !(typeof revision === "number" && Number.isInteger(revision) && revision >= 0)) {
    return { ok: false, status: 422, error: "expected_revision must be an integer or null" };
  }
  const row = raw.configuration;
  if (!isRecord(row)) return { ok: false, status: 422, error: "configuration must be an object" };
  const badConfigKeys = unknownKeys(row, ["enabled", "expiry_hours", "scrap_warehouse", "loss_account", "recipients", "pools"]);
  if (badConfigKeys.length) return { ok: false, status: 422, error: `Unexpected configuration fields: ${badConfigKeys.join(", ")}` };

  if (typeof row.enabled !== "boolean") return { ok: false, status: 422, error: "enabled must be a boolean" };
  const hours = row.expiry_hours;
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0 || hours > 720) {
    return { ok: false, status: 422, error: "expiry_hours must be between 0 and 720" };
  }
  const recipients = Array.isArray(row.recipients) ? row.recipients : null;
  if (!recipients || recipients.length > 20 || recipients.some((r) => typeof r !== "string" || !r.includes("@") || r.length > 254)) {
    return { ok: false, status: 422, error: "recipients must be up to 20 email addresses" };
  }
  const pools = Array.isArray(row.pools) ? row.pools : null;
  if (!pools || pools.length > 200) return { ok: false, status: 422, error: "pools must be an array of up to 200 entries" };

  const parsedPools: ReserveConfiguration["pools"] = [];
  for (const [index, pool] of pools.entries()) {
    if (!isRecord(pool)) return { ok: false, status: 422, error: `pools[${index}] must be an object` };
    const badPoolKeys = unknownKeys(pool, [
      "name", "supplier", "item_code", "baseline_kg", "processing_service", "processing_rate", "refill_supplier", "active",
    ]);
    if (badPoolKeys.length) return { ok: false, status: 422, error: `pools[${index}] has unexpected fields: ${badPoolKeys.join(", ")}` };
    for (const key of ["supplier", "item_code"]) {
      const bad = nonEmpty(pool, key);
      if (bad) return { ok: false, status: 422, error: `pools[${index}].${bad}` };
    }
    const baseline = decimal(pool.baseline_kg, `pools[${index}].baseline_kg`);
    if (baseline) return { ok: false, status: 422, error: baseline };
    if (Number(pool.baseline_kg) <= 0) return { ok: false, status: 422, error: `pools[${index}].baseline_kg must be positive` };
    if (typeof pool.active !== "boolean") return { ok: false, status: 422, error: `pools[${index}].active must be a boolean` };
    parsedPools.push({
      name: typeof pool.name === "string" && pool.name.trim() ? pool.name.trim() : undefined,
      supplier: String(pool.supplier).trim(),
      item_code: String(pool.item_code).trim(),
      baseline_kg: String(pool.baseline_kg),
      processing_service: typeof pool.processing_service === "string" ? pool.processing_service : undefined,
      processing_rate: pool.processing_rate === undefined ? undefined : String(pool.processing_rate),
      refill_supplier: typeof pool.refill_supplier === "string" ? pool.refill_supplier : undefined,
      active: pool.active,
    });
  }

  return {
    ok: true,
    value: {
      expected_revision: (revision as number | null) ?? null,
      configuration: {
        enabled: row.enabled,
        expiry_hours: hours,
        scrap_warehouse: typeof row.scrap_warehouse === "string" && row.scrap_warehouse.trim() ? row.scrap_warehouse.trim() : undefined,
        loss_account: typeof row.loss_account === "string" && row.loss_account.trim() ? row.loss_account.trim() : undefined,
        recipients: recipients as string[],
        pools: parsedPools,
      },
    },
  };
}

/**
 * One key per (release, action, revision) so a double click or a lost response
 * retries the same command instead of booking a second movement. `randomPart` comes
 * from the browser, which owns the retry; this module stays importable on both sides.
 */
export function operationKeyFor(
  releaseName: string,
  action: ReserveAction,
  revision: number | null,
  randomPart: string
): string {
  const clean = randomPart.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  return `FO-${releaseName.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 24)}-${action}-${revision ?? "new"}-${clean}`.slice(
    0,
    MAX_OPERATION_KEY_LEN
  );
}
