import { test, expect } from "@playwright/test";
import { AxiosError, AxiosHeaders } from "axios";
import { ErpTransientError } from "../src/lib/erpnext/client-factory";
import { toReserveError } from "../src/lib/reserves/client";
import {
  RESERVE_ACTIONS,
  RESERVE_ENTITLEMENTS,
  operationKeyFor,
  validateExecuteBody,
  validateExecutePayload,
  validateSettingsBody,
} from "../src/lib/reserves/contract";

function response(status: number, data: unknown) {
  return {
    status,
    statusText: "",
    headers: {},
    config: { headers: new AxiosHeaders() },
    data,
  } as never;
}

function erpError(status: number, data: unknown) {
  return new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_RESPONSE", {} as never, {}, response(status, data));
}

function baseExecute(over: Record<string, unknown> = {}) {
  return {
    release_name: "RR-0007",
    action: "approve",
    operation_key: "FO-RR-0007-approve-3-abc123",
    expected_revision: 3,
    payload: {},
    ...over,
  };
}

test.describe("Reserve error envelope", () => {
  test("a machine code in the body wins over the HTTP status", () => {
    for (const [code, retryable] of [
      ["STALE_REVISION", false],
      ["IDEMPOTENCY_CONFLICT", false],
      ["DEADLINE_PASSED", false],
      ["RETRYABLE_CONFLICT", true],
    ] as const) {
      const mapped = toReserveError(erpError(409, { message: "Revision 3 is not current", code }));
      expect(mapped.code).toBe(code);
      expect(mapped.status).toBe(409);
      expect(mapped.retryable).toBe(retryable);
    }
  });

  test("a bare status still reads as an answer, not an outage", () => {
    expect(toReserveError(erpError(403, { _server_messages: '{"message":"no"}' })).code).toBe("FORBIDDEN");
    expect(toReserveError(erpError(404, {})).code).toBe("NOT_FOUND");
    expect(toReserveError(erpError(409, {})).code).toBe("RETRYABLE_CONFLICT");
    expect(toReserveError(erpError(422, {})).code).toBe("INVALID_INPUT");
    expect(toReserveError(erpError(500, {})).code).toBe("UNAVAILABLE");
  });

  test("no answer at all is UNAVAILABLE and never looks like a denial", () => {
    const mapped = toReserveError(new AxiosError("connect ECONNREFUSED", "ECONNREFUSED"));
    expect(mapped).toMatchObject({ code: "UNAVAILABLE", status: 503, retryable: true });
    const wrapped = toReserveError(new ErpTransientError("has_permission(Reserve Release, read) went unanswered"));
    expect(wrapped.code).toBe("UNAVAILABLE");
  });

  test("a Frappe traceback never reaches the browser whole", () => {
    const long = erpError(417, {
      message: [
        'Traceback (most recent call last):',
        '  File "/home/frappe/apps/reserve_governance/reserves/api.py", line 88, in execute',
        `<p>Holder 'Administrator' may not act on RR-0007</p>`,
        "KeyError: pool",
      ].join("\n"),
      exc: "KeyError('pool')",
    });
    const mapped = toReserveError(long);
    expect(mapped.message).not.toContain("Traceback");
    expect(mapped.message).not.toContain("api.py");
    expect(mapped.message).not.toContain("<p>");
    expect(mapped.message).not.toContain("Administrator");
    expect(mapped.message).toContain("may not act on RR-0007");
    expect(mapped.message.length).toBeLessThanOrEqual(200);
  });

  test("a one-line message survives untouched", () => {
    const mapped = toReserveError(
      erpError(409, { message: "The hold expired at 14:22, so this release cannot be approved." })
    );
    expect(mapped.message).toBe("The hold expired at 14:22, so this release cannot be approved.");
  });

  test("a body of nothing but frames still answers with a sentence", () => {
    const mapped = toReserveError(
      erpError(417, { message: 'Traceback (most recent call last):\n  File "/app/x.py", line 3\nKeyError: pool' })
    );
    expect(mapped.code).toBe("INVALID_INPUT");
    expect(mapped.message).toBe("The reserve service answered with nothing readable.");
  });

  test("an empty failure body still says nothing was confirmed", () => {
    expect(toReserveError(erpError(400, null)).message.length).toBeGreaterThan(0);
  });
});

test.describe("Reserve command validation", () => {
  test("the action list is closed", () => {
    expect(RESERVE_ACTIONS).toContain("reassign_and_approve");
    expect(validateExecuteBody(baseExecute({ action: "delete" })).ok).toBe(false);
    expect(validateExecuteBody(baseExecute()).ok).toBe(true);
  });

  test("unknown fields are rejected instead of ignored", () => {
    const bad = validateExecuteBody(baseExecute({ docstatus: 1 }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("docstatus");
  });

  test("the release name and revision cannot be blank or fractional", () => {
    expect(validateExecuteBody(baseExecute({ release_name: "  " })).ok).toBe(false);
    expect(validateExecuteBody(baseExecute({ expected_revision: 2.5 })).ok).toBe(false);
    expect(validateExecuteBody(baseExecute({ expected_revision: null })).ok).toBe(true);
  });

  test("approve and retry take no payload", () => {
    expect(validateExecutePayload("approve", {}).ok).toBe(true);
    expect(validateExecutePayload("retry_cohort", { target_pool: "RP-1" }).ok).toBe(false);
  });

  test("reassignment needs a destination and a reason", () => {
    expect(validateExecutePayload("reassign_and_approve", { target_pool: "RP-2", reason: "vendor at capacity" }).ok).toBe(true);
    expect(validateExecutePayload("reassign_and_approve", { reason: "too far" }).ok).toBe(false);
    expect(validateExecutePayload("reassign_and_approve", { target_pool: "RP-2" }).ok).toBe(false);
  });

  test("dispatch quantities are positive decimals", () => {
    for (const qty of ["0", "-4", "4.5.2", "abc", "", 4]) {
      const result = validateExecutePayload("dispatch", { qty_kg: qty });
      if (qty === 4) expect(result.ok).toBe(true);
      else expect(result.ok).toBe(false);
    }
  });

  test("scrap and loss only exist on a finalized receipt", () => {
    expect(
      validateExecutePayload("receive", { dispatch_ref: "SE-0001", received_kg: "3.8", finalize: false }).ok
    ).toBe(true);
    expect(
      validateExecutePayload("receive", { dispatch_ref: "SE-0001", received_kg: "3.8", finalize: false, scrap_kg: "0.1" }).ok
    ).toBe(false);
    const finalized = validateExecutePayload("receive", {
      dispatch_ref: "SE-0001",
      received_kg: "3.8",
      finalize: true,
      scrap_kg: "0.1",
      loss_kg: "0.1",
      discrepancy_reason: "moisture",
    });
    expect(finalized.ok).toBe(true);
    expect(validateExecutePayload("receive", { dispatch_ref: "SE-0001", received_kg: "3.8", finalize: true }).ok).toBe(false);
    expect(validateExecutePayload("receive", { dispatch_ref: "SE-0001", received_kg: "3.8" }).ok).toBe(false);
  });

  test("the settings body refuses the values that silently distort a ranking", () => {
    const config = {
      enabled: true,
      expiry_hours: 4,
      recipients: ["planning@acme.test"],
      pools: [{ supplier: "V-03", item_code: "WIRE-2.5", baseline_kg: "250", active: true }],
    };
    expect(validateSettingsBody({ expected_revision: 1, configuration: config }).ok).toBe(true);
    expect(validateSettingsBody({ expected_revision: 1, configuration: { ...config, expiry_hours: 0 } }).ok).toBe(false);
    expect(validateSettingsBody({ expected_revision: 1, configuration: { ...config, expiry_hours: 900 } }).ok).toBe(false);
    expect(validateSettingsBody({ expected_revision: 1, configuration: { ...config, recipients: ["not-an-email"] } }).ok).toBe(false);
    expect(
      validateSettingsBody({
        expected_revision: 1,
        configuration: { ...config, pools: [{ ...config.pools[0], baseline_kg: "0" }] },
      }).ok
    ).toBe(false);
    expect(
      validateSettingsBody({ expected_revision: 1, configuration: { ...config, currency: "INR" } }).ok
    ).toBe(false);
  });

  test("entitlements are the four the extension recognises, plus the revoke", () => {
    expect([...RESERVE_ENTITLEMENTS].sort()).toEqual(["admin", "hod", "none", "operator", "receiver"]);
  });
});

test.describe("Operation key ownership", () => {
  test("the same attempt always yields the same key", () => {
    const a = operationKeyFor("RR-0007", "approve", 3, "k7Xp2m");
    expect(a).toBe(operationKeyFor("RR-0007", "approve", 3, "k7Xp2m"));
    expect(a).not.toBe(operationKeyFor("RR-0007", "approve", 4, "k7Xp2m"));
  });

  test("a browser-generated key survives the server validator", () => {
    const key = operationKeyFor("RR-0007", "reassign_and_approve", null, "zz/1_2 3");
    expect(key.length).toBeLessThanOrEqual(64);
    const body = validateExecuteBody(
      baseExecute({ action: "reassign_and_approve", operation_key: key, expected_revision: null, payload: { target_pool: "RP-9", reason: "capacity" } })
    );
    expect(body.ok).toBe(true);
  });

  test("a document name cannot smuggle characters into the key", () => {
    const key = operationKeyFor("RR-0007`; rm -rf /", "approve", 1, "abc");
    expect(/^[A-Za-z0-9._:-]+$/.test(key)).toBe(true);
  });
});
