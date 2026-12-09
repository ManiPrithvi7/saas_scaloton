import { z } from "zod";
import { isFieldRequired, isFieldVisible } from "@/lib/erpnext/form-step-validation";
import { validateDocFieldFormats } from "@/lib/erpnext/field-validation";
import { fieldDisplayName } from "@/lib/ux/terms";
import type { DocField, DoctypeMeta, ErpDocument } from "@/types/erpnext-meta";

const LAYOUT_ONLY = new Set([
  "Section Break",
  "Column Break",
  "Tab Break",
  "Button",
  "Heading",
  "HTML",
  "Table",
]);

function zodIssuesToFieldErrors(issues: z.ZodIssue[]): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

function refineRequiredFields(
  doctype: string,
  data: ErpDocument,
  fields: DocField[],
  docForDepends: ErpDocument,
  ctx: z.RefinementCtx
): void {
  for (const field of fields) {
    if (LAYOUT_ONLY.has(field.fieldtype)) continue;
    if (!isFieldVisible(field, docForDepends)) continue;
    if (!isFieldRequired(field, docForDepends)) continue;
    const v = data[field.fieldname];
    if (v === undefined || v === null || v === "") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field.fieldname],
        message: `${fieldDisplayName(field)} is required`,
      });
    }
  }

  const formatErrors = validateDocFieldFormats(doctype, data, fields);
  for (const [fieldname, message] of Object.entries(formatErrors)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [fieldname],
      message,
    });
  }
}

/**
 * Dynamic Zod schema for ERP document forms — validates required visible fields
 * and shared format rules against the current doc state (depends_on aware).
 */
export function buildErpDocZodSchema(doctype: string, meta: DoctypeMeta, doc: ErpDocument) {
  return z.custom<ErpDocument>().superRefine((data, ctx) => {
    refineRequiredFields(doctype, data, meta.fields, doc, ctx);
  });
}

/** Run Zod validation and return fieldname -> error message map. */
export function validateErpDocWithZod(
  doctype: string,
  meta: DoctypeMeta,
  doc: ErpDocument
): { valid: boolean; fieldErrors: Record<string, string> } {
  const result = buildErpDocZodSchema(doctype, meta, doc).safeParse(doc);
  if (result.success) return { valid: true, fieldErrors: {} };
  return { valid: false, fieldErrors: zodIssuesToFieldErrors(result.error.issues) };
}

/** Validate a subset of fields (e.g. current wizard tab). */
export function validateErpDocFieldsWithZod(
  doctype: string,
  doc: ErpDocument,
  tabFields: DocField[]
): { valid: boolean; fieldErrors: Record<string, string> } {
  const schema = z.custom<ErpDocument>().superRefine((data, ctx) => {
    refineRequiredFields(doctype, data, tabFields, doc, ctx);
  });
  const result = schema.safeParse(doc);
  if (result.success) return { valid: true, fieldErrors: {} };
  return { valid: false, fieldErrors: zodIssuesToFieldErrors(result.error.issues) };
}
