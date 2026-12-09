import type { DocField, ErpDocument } from "@/types/erpnext-meta";
import { fieldDisplayName } from "@/lib/ux/terms";

export interface ChildTableValidationResult {
  valid: boolean;
  /** rowIndex -> fieldname -> message */
  rowErrors: Record<number, Record<string, string>>;
}

function isTruthyReqd(reqd: unknown): boolean {
  return reqd === 1 || reqd === true;
}

function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string" && v.trim() === "") return true;
  return false;
}

/**
 * Validates required fields on child table rows using child DocField meta.
 */
export function validateChildTableRows(
  rows: ErpDocument[],
  childFields: DocField[]
): ChildTableValidationResult {
  const reqdFields = childFields.filter((f) => isTruthyReqd(f.reqd) && !f.hidden);
  const rowErrors: Record<number, Record<string, string>> = {};

  rows.forEach((row, idx) => {
    for (const f of reqdFields) {
      if (f.fieldtype === "Check") continue;
      const v = row[f.fieldname];
      if (isEmpty(v)) {
        if (!rowErrors[idx]) rowErrors[idx] = {};
        rowErrors[idx][f.fieldname] = `${fieldDisplayName(f)} is required`;
      }
    }
  });

  return {
    valid: Object.keys(rowErrors).length === 0,
    rowErrors,
  };
}
