/**
 * Typed shapes for common ERPNext documents (partial — extend as you migrate DocTypes).
 * API payloads remain `ErpDocument` at runtime; use these for casts where helpful.
 */

/** Customer (Selling) — tighten identity fields for safer casts */
export interface CustomerDoc {
  doctype: "Customer";
  name: string;
  /** ERPNext requires a display name on create */
  customer_name: string;
  customer_type?: string;
  customer_group?: string;
  territory?: string;
  mobile_no?: string;
  email_id?: string;
  docstatus?: number;
  modified?: string;
  owner?: string;
  [key: string]: unknown;
}

/** Sales Order item row */
export interface SalesOrderItemRow {
  name?: string;
  item_code?: string;
  item_name?: string;
  qty?: number;
  rate?: number;
  amount?: number;
  [key: string]: unknown;
}

export interface SalesOrderDoc {
  doctype: "Sales Order";
  name: string;
  customer: string;
  transaction_date?: string;
  items?: SalesOrderItemRow[];
  docstatus?: number;
  grand_total?: number;
  status?: string;
  modified?: string;
  [key: string]: unknown;
}

/** Stock Item */
export interface ItemDoc {
  doctype: "Item";
  name: string;
  item_name: string;
  item_group?: string;
  stock_uom?: string;
  is_stock_item?: 0 | 1;
  docstatus?: number;
  modified?: string;
  [key: string]: unknown;
}
