/**
 * Canonical routes for the 14 core DocTypes — URLs must stay identical post-cutover.
 */

export type CoreDocRoute = {
  doctype: string;
  moduleSlug: string;
  doctypeSlug: string;
  moduleLabel: string;
  erpModule: string;
  listTitle: string;
  listSubtitle?: string;
};

/** Reserved slug for the synthetic bucket hub of uncategorized DocTypes. */
export const OTHER_HUB_SLUG = "other";

export const CORE_DOC_ROUTES: CoreDocRoute[] = [
  { doctype: "Customer", moduleSlug: "sales", doctypeSlug: "customer", moduleLabel: "Sales", erpModule: "Selling", listTitle: "Customers", listSubtitle: "Customer master data" },
  { doctype: "Quotation", moduleSlug: "sales", doctypeSlug: "quotation", moduleLabel: "Sales", erpModule: "Selling", listTitle: "Quotations", listSubtitle: "Sales quotations" },
  { doctype: "Sales Order", moduleSlug: "sales", doctypeSlug: "sales-order", moduleLabel: "Sales", erpModule: "Selling", listTitle: "Sales Orders", listSubtitle: "List and manage sales orders from ERPNext" },
  { doctype: "Delivery Note", moduleSlug: "sales", doctypeSlug: "delivery-note", moduleLabel: "Sales", erpModule: "Stock", listTitle: "Delivery Notes", listSubtitle: "Outbound deliveries" },
  { doctype: "Sales Invoice", moduleSlug: "sales", doctypeSlug: "sales-invoice", moduleLabel: "Sales", erpModule: "Accounts", listTitle: "Sales Invoices", listSubtitle: "Customer invoices" },
  { doctype: "Supplier", moduleSlug: "buying", doctypeSlug: "supplier", moduleLabel: "Buying", erpModule: "Buying", listTitle: "Suppliers", listSubtitle: "Supplier master data" },
  { doctype: "Material Request", moduleSlug: "buying", doctypeSlug: "material-request", moduleLabel: "Buying", erpModule: "Stock", listTitle: "Material Requests", listSubtitle: "Internal material requests" },
  { doctype: "Purchase Order", moduleSlug: "buying", doctypeSlug: "purchase-order", moduleLabel: "Buying", erpModule: "Buying", listTitle: "Purchase Orders", listSubtitle: "Supplier purchase orders" },
  { doctype: "Purchase Receipt", moduleSlug: "buying", doctypeSlug: "purchase-receipt", moduleLabel: "Buying", erpModule: "Stock", listTitle: "Purchase Receipts", listSubtitle: "Goods received from suppliers" },
  { doctype: "Item", moduleSlug: "stock", doctypeSlug: "item", moduleLabel: "Stock", erpModule: "Stock", listTitle: "Items", listSubtitle: "Product and service items" },
  { doctype: "Warehouse", moduleSlug: "stock", doctypeSlug: "warehouse", moduleLabel: "Stock", erpModule: "Stock", listTitle: "Warehouses", listSubtitle: "Storage locations" },
  { doctype: "Stock Entry", moduleSlug: "stock", doctypeSlug: "stock-entry", moduleLabel: "Stock", erpModule: "Stock", listTitle: "Stock Entries", listSubtitle: "Stock movements" },
  { doctype: "Lead", moduleSlug: "crm", doctypeSlug: "lead", moduleLabel: "CRM", erpModule: "CRM", listTitle: "Leads", listSubtitle: "Sales leads" },
  { doctype: "Opportunity", moduleSlug: "crm", doctypeSlug: "opportunity", moduleLabel: "CRM", erpModule: "CRM", listTitle: "Opportunities", listSubtitle: "Sales opportunities" },
  { doctype: "Account", moduleSlug: "accounts", doctypeSlug: "chart-of-accounts", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Chart of Accounts", listSubtitle: "Ledger accounts, types, and categories" },
  { doctype: "Journal Entry", moduleSlug: "accounts", doctypeSlug: "journal-entry", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Journal Entries", listSubtitle: "Manual double-entry postings" },
  { doctype: "Payment Entry", moduleSlug: "accounts", doctypeSlug: "payment-entry", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Payment Entries", listSubtitle: "Customer and supplier payments" },
  { doctype: "Purchase Invoice", moduleSlug: "accounts", doctypeSlug: "purchase-invoice", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Purchase Invoices", listSubtitle: "Supplier bills and payables" },
  { doctype: "Bank", moduleSlug: "accounts", doctypeSlug: "bank", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Banks", listSubtitle: "Bank master records" },
  { doctype: "Bank Account", moduleSlug: "accounts", doctypeSlug: "bank-account", moduleLabel: "Accounts", erpModule: "Accounts", listTitle: "Bank Accounts", listSubtitle: "Company and party bank accounts" },
];

export const LOOKUP_HELPERS = ["Company", "Currency", "UOM", "Price List"] as const;

export const LOOKUP_HELPER_SET = new Set<string>(LOOKUP_HELPERS);

export const CORE_DOCTYPE_SET = new Set(CORE_DOC_ROUTES.map((r) => r.doctype));

const coreByDoctype = new Map(CORE_DOC_ROUTES.map((r) => [r.doctype, r]));
const coreBySlug = new Map(
  CORE_DOC_ROUTES.map((r) => [`${r.moduleSlug}/${r.doctypeSlug}`, r])
);

export function getCoreDocRoute(doctype: string): CoreDocRoute | undefined {
  return coreByDoctype.get(doctype);
}

export function getCoreDocRouteBySlug(moduleSlug: string, doctypeSlug: string): CoreDocRoute | undefined {
  return coreBySlug.get(`${moduleSlug}/${doctypeSlug}`);
}

/** For generateStaticParams on dynamic routes */
export const CORE_STATIC_PARAMS = CORE_DOC_ROUTES.map(({ moduleSlug, doctypeSlug }) => ({
  module: moduleSlug,
  doctype: doctypeSlug,
}));

export const MODULE_HUBS = [
  { slug: "sales", label: "Sales", subtitle: "Customers, quotations, orders, and invoices." },
  { slug: "buying", label: "Buying", subtitle: "Suppliers, requests, and purchase orders." },
  { slug: "stock", label: "Stock", subtitle: "Items, warehouses, and stock movements." },
  { slug: "crm", label: "CRM", subtitle: "Leads and opportunities." },
  { slug: "accounts", label: "Accounts", subtitle: "Chart of accounts, journals, payments, and banking." },
] as const;

export const CORE_MODULE_SLUGS = new Set<string>(MODULE_HUBS.map((h) => h.slug));

export const EXCLUDED_REGISTRY_DOCTYPES = new Set(["DocType", "User", "File", "Workspace"]);

/**
 * Frappe framework / system modules that should never surface as business
 * navigation hubs. DocTypes from these modules stay readable (link search,
 * API allowlist) but are kept out of the sidebar to avoid flooding it.
 * Matched exactly against the raw ERPNext module name (never substring).
 */
export const EXCLUDED_MODULES = new Set<string>([
  "Core",
  "Custom",
  "Website",
  "Email",
  "Printing",
  "Integrations",
  "Automation",
  "Workflow",
  "Contacts",
  "Communication",
  "Social",
  "Desk",
  "Geo",
  "Bulk Update",
  "Data Migration",
  "Event Streaming",
  "Telephony",
  "Recorder",
  "Utilities",
]);

/**
 * Presentation metadata for commonly-discovered ERPNext business modules.
 * Keyed by the raw ERPNext module name. Optional - discovered modules without
 * an entry fall back to the raw module name as their label.
 */
export const MODULE_HUB_META: Record<
  string,
  { label?: string; subtitle?: string; icon?: string }
> = {
  HR: { label: "Human Resources", subtitle: "Employees, attendance, and leave.", icon: "Users" },
  Payroll: { label: "Payroll", subtitle: "Salary structures and payslips.", icon: "Wallet" },
  Manufacturing: { label: "Manufacturing", subtitle: "BOMs, work orders, and job cards.", icon: "Factory" },
  Projects: { label: "Projects", subtitle: "Projects, tasks, and timesheets.", icon: "ClipboardList" },
  Assets: { label: "Assets", subtitle: "Fixed assets and maintenance.", icon: "Boxes" },
  Support: { label: "Support", subtitle: "Issues and service tickets.", icon: "LifeBuoy" },
  Quality: { label: "Quality", subtitle: "Quality inspections and procedures.", icon: "BadgeCheck" },
  Subcontracting: { label: "Subcontracting", subtitle: "Subcontracting orders and receipts.", icon: "Handshake" },
  Loan: { label: "Loans", subtitle: "Loan applications and disbursements.", icon: "Banknote" },
  Setup: { label: "Setup", subtitle: "Master data and configuration.", icon: "Settings" },
};
