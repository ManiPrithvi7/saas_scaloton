import type { ErpDocument } from "@/types/erpnext-meta";

const TAX_TEMPLATE_FIELDS = new Set([
  "taxes_and_charges",
  "sales_taxes_and_charges",
  "purchase_taxes_and_charges",
]);

const DOCTYPE_TAX_TABLE: Record<string, string> = {
  "Sales Order": "taxes",
  "Sales Invoice": "taxes",
  "Delivery Note": "taxes",
  Quotation: "taxes",
  "Purchase Order": "taxes",
  "Purchase Invoice": "taxes",
};

const DOCTYPE_ITEM_TABLE: Record<string, string> = {
  "Sales Order": "items",
  "Sales Invoice": "items",
  "Delivery Note": "items",
  Quotation: "items",
  "Purchase Order": "items",
  "Purchase Invoice": "items",
};

export function isTaxTemplateField(fieldname: string): boolean {
  return TAX_TEMPLATE_FIELDS.has(fieldname);
}

export function getTaxChildTableField(doctype: string): string | null {
  return DOCTYPE_TAX_TABLE[doctype] ?? null;
}

export async function fetchTaxRowsForDoc(
  doctype: string,
  doc: ErpDocument,
  taxTemplate: string
): Promise<ErpDocument[] | null> {
  const itemsField = DOCTYPE_ITEM_TABLE[doctype] ?? "items";
  const items = Array.isArray(doc[itemsField]) ? doc[itemsField] : [];

  const res = await fetch("/api/erpnext/method/get-taxes-and-charges", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      doctype,
      tax_template: taxTemplate,
      company: doc.company,
      customer: doc.customer,
      supplier: doc.supplier,
      transaction_date: doc.transaction_date,
      items,
    }),
  });

  if (!res.ok) return null;
  const data = await res.json();
  if (Array.isArray(data?.taxes)) return data.taxes as ErpDocument[];
  if (Array.isArray(data)) return data as ErpDocument[];
  return null;
}

export async function applyTaxTemplateChange(
  doctype: string,
  doc: ErpDocument,
  fieldname: string,
  value: string
): Promise<ErpDocument> {
  const next = { ...doc, [fieldname]: value };
  if (!value.trim()) return next;

  const taxTable = getTaxChildTableField(doctype);
  if (!taxTable) return next;

  const rows = await fetchTaxRowsForDoc(doctype, next, value);
  if (!rows) return next;

  return { ...next, [taxTable]: rows };
}
