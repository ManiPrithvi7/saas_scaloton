"use client";

import { useEffect, useMemo, useState } from "react";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { isFieldReadOnly, isNewDocument } from "@/lib/erpnext/field-readonly";
import type { FormFieldOptions } from "@/lib/erpnext/form-select-options";
import { normalizeDoctypeMeta, type DocField, type ErpDocument } from "@/types/erpnext-meta";
import { fieldDisplayName } from "@/lib/ux/terms";

interface ChildTableGridProps {
  childDoctype: string;
  rows: ErpDocument[];
  onChange: (rows: ErpDocument[]) => void;
  readOnly?: boolean;
  /** Parent doc context for item fetch-on-set */
  parentDoc?: ErpDocument;
  parentDoctype?: string;
  /** row index -> fieldname -> validation message */
  cellErrors?: Record<number, Record<string, string>>;
  /** SSR-resolved select / link options for child fields */
  fieldOptions?: FormFieldOptions;
}

function editableChildFields(fields: DocField[]): DocField[] {
  return fields.filter(
    (f) =>
      !["Section Break", "Column Break", "Tab Break", "HTML", "Heading", "Button", "Table"].includes(
        f.fieldtype
      ) && !f.hidden
  );
}

/** Standard selling / buying line tables: Amount = Qty × Rate */
const LINE_AMOUNT_DOCTYPES = new Set([
  "Sales Order Item",
  "Quotation Item",
  "Delivery Note Item",
  "Sales Invoice Item",
  "Purchase Order Item",
]);

function applyQtyRateAmount(childDoctype: string, rows: ErpDocument[]): ErpDocument[] {
  if (!LINE_AMOUNT_DOCTYPES.has(childDoctype)) return rows;
  let changed = false;
  const next = rows.map((r) => {
    const qty = Number(r.qty ?? 0);
    const rate = Number(r.rate ?? 0);
    const amount = qty * rate;
    const prev = Number(r.amount ?? 0);
    if (Math.abs(prev - amount) < 1e-6) return r;
    changed = true;
    return { ...r, amount };
  });
  return changed ? next : rows;
}

export function ChildTableGrid({
  childDoctype,
  rows,
  onChange,
  readOnly,
  parentDoc,
  parentDoctype,
  cellErrors,
  fieldOptions,
}: ChildTableGridProps) {
  const [metaFields, setMetaFields] = useState<DocField[]>([]);
  const [dirtyRates, setDirtyRates] = useState<Record<number, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ doctype: childDoctype });
    if (parentDoctype?.trim()) params.set("parentDoctype", parentDoctype.trim());
    erpFetch(`/api/erpnext/doctype-meta?${params}`)
      .then((r) => r.json())
      .then((raw) => {
        if (!cancelled) setMetaFields(normalizeDoctypeMeta(raw).fields);
      })
      .catch(() => {
        if (!cancelled) setMetaFields([]);
      });
    return () => {
      cancelled = true;
    };
  }, [childDoctype, parentDoctype]);

  const columns = useMemo(() => editableChildFields(metaFields).slice(0, 12), [metaFields]);

  const commit = (next: ErpDocument[]) => {
    onChange(applyQtyRateAmount(childDoctype, next));
  };

  const fetchItemDetails = async (idx: number, itemCode: string) => {
    if (!itemCode.trim()) return;
    try {
      const res = await erpFetch("/api/erpnext/method/get-item-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_code: itemCode,
          doctype: parentDoctype,
          customer: parentDoc?.customer,
          supplier: parentDoc?.supplier,
          price_list: parentDoc?.selling_price_list ?? parentDoc?.buying_price_list,
          transaction_date: parentDoc?.transaction_date,
          uom: rows[idx]?.uom,
          qty: rows[idx]?.qty ?? 1,
        }),
      });
      const details = await res.json();
      if (!res.ok) return;
      const next = rows.map((r, i) => {
        if (i !== idx) return r;
        const patch: ErpDocument = { ...r, item_code: itemCode };
        if (details.item_name) patch.item_name = details.item_name;
        if (details.description) patch.description = details.description;
        if (details.uom) patch.uom = details.uom;
        if (details.stock_uom) patch.stock_uom = details.stock_uom;
        if (!dirtyRates[idx] && details.rate != null) patch.rate = details.rate;
        return patch;
      });
      commit(next);
    } catch {
      /* ignore */
    }
  };

  const updateCell = (idx: number, fieldname: string, val: unknown) => {
    if (fieldname === "rate") {
      setDirtyRates((prev) => ({ ...prev, [idx]: true }));
    }
    const next = rows.map((r, i) => (i === idx ? { ...r, [fieldname]: val } : r));
    commit(next);
    if (fieldname === "item_code" && typeof val === "string") {
      void fetchItemDetails(idx, val);
    }
  };

  const addRow = () => {
    const blank: ErpDocument = { doctype: childDoctype };
    for (const c of columns) {
      if (c.default) blank[c.fieldname] = c.default;
    }
    commit([...rows, blank]);
  };

  const removeRow = (idx: number) => {
    commit(rows.filter((_, i) => i !== idx));
  };

  const lineTotal = useMemo(() => {
    if (!LINE_AMOUNT_DOCTYPES.has(childDoctype)) return null;
    return rows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
  }, [childDoctype, rows]);

  if (columns.length === 0 && metaFields.length === 0) {
    return (
      <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--text-tertiary)] shadow-[var(--shadow)]">
        Loading child table…
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)]">
      <table className="min-w-full divide-y divide-[var(--border)] text-sm">
        <thead>
          <tr className="bg-[var(--surface-2)]">
            {!readOnly && <th className="w-10 px-2 py-2" />}
            {columns.map((c) => (
              <th key={c.fieldname} className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)]">
                {fieldDisplayName(c)}
                {c.reqd ? <span className="text-red-500"> *</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {rows.map((row, idx) => (
            <tr key={idx}>
              {!readOnly && (
                <td className="px-2 py-1">
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    className="text-xs text-[var(--danger)] hover:underline"
                  >
                    Remove
                  </button>
                </td>
              )}
              {columns.map((c) => (
                <td key={c.fieldname} className="px-2 py-1 align-top">
                  <ChildCell
                    field={c}
                    value={row[c.fieldname]}
                    readOnly={readOnly}
                    parentDoc={parentDoc}
                    fieldOptions={fieldOptions}
                    error={cellErrors?.[idx]?.[c.fieldname]}
                    onChange={(v) => updateCell(idx, c.fieldname, v)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <div className="border-t border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
          <button
            type="button"
            onClick={addRow}
            className="text-sm font-medium text-[var(--accent)] hover:underline"
          >
            Add row
          </button>
        </div>
      )}
      {lineTotal != null && (
        <div className="flex justify-end border-t border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm font-medium text-[var(--text-primary)]">
          Total amount:&nbsp;
          <span className="tabular-nums">
            {lineTotal.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      )}
    </div>
  );
}

function selectOptionsForChildField(field: DocField, fieldOptions?: FormFieldOptions): string[] {
  const fromSsr = fieldOptions?.select[field.fieldname];
  if (fromSsr && fromSsr.length > 0) return fromSsr;
  return (field.options ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

function ChildCell({
  field,
  value,
  readOnly,
  parentDoc,
  fieldOptions,
  error,
  onChange,
}: {
  field: DocField;
  value: unknown;
  readOnly?: boolean;
  parentDoc?: ErpDocument;
  fieldOptions?: FormFieldOptions;
  error?: string;
  onChange: (v: unknown) => void;
}) {
  const common =
    "w-full min-w-[120px] rounded-[var(--radius-sm)] border px-2 py-1 text-sm bg-[var(--surface-2)] " +
    (error ? "border-red-500 " : "border-[var(--border)] ");
  const isCreate = parentDoc ? isNewDocument(parentDoc) : false;
  const cellReadOnly = isFieldReadOnly(field, parentDoc ?? {}, {
    formReadOnly: readOnly,
    isCreate,
  });
  const ro = cellReadOnly ? "bg-[var(--surface-3)] cursor-not-allowed text-[var(--text-secondary)]" : "";

  if (field.fieldtype === "Check") {
    return (
      <div className="space-y-0.5">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={cellReadOnly}
          onChange={(e) => onChange(e.target.checked ? 1 : 0)}
          title={error}
        />
        {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
      </div>
    );
  }
  if (field.fieldtype === "Select" && field.options) {
    const opts = selectOptionsForChildField(field, fieldOptions);
    return (
      <select
        value={String(value ?? "")}
        disabled={cellReadOnly}
        onChange={(e) => onChange(e.target.value)}
        className={`${common} ${ro}`}
        title={error}
      >
        <option value="">—</option>
        {opts.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (field.fieldtype === "Link") {
    const linkOpts = fieldOptions?.link[field.fieldname];
    if (linkOpts?.length && !cellReadOnly) {
      return (
        <select
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          className={`${common} ${ro}`}
          title={error}
        >
          <option value="">—</option>
          {linkOpts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
  }
  if (field.fieldtype === "Int" || field.fieldtype === "Float" || field.fieldtype === "Currency") {
    return (
      <div className="space-y-0.5">
        <input
          type="number"
          value={value === null || value === undefined ? "" : String(value)}
          readOnly={cellReadOnly}
          onChange={(e) => {
            const v = e.target.value;
            onChange(field.fieldtype === "Int" ? parseInt(v, 10) || 0 : parseFloat(v) || 0);
          }}
          className={`${common} ${ro}`}
          title={error}
        />
        {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
      </div>
    );
  }
  return (
    <div className="space-y-0.5">
      <input
        type="text"
        value={value === null || value === undefined ? "" : String(value)}
        readOnly={cellReadOnly}
        onChange={(e) => onChange(e.target.value)}
        className={`${common} ${ro}`}
        title={error}
      />
      {error ? <p className="text-xs text-[var(--danger)]">{error}</p> : null}
    </div>
  );
}
