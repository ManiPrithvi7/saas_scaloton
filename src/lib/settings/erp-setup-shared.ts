export type OrgErpSettings = {
  companyName?: string;
  companyAbbr?: string;
  country?: string;
  defaultCurrency?: string;
  defaultPriceList?: string;
  defaultCustomerGroup?: string;
  defaultTerritory?: string;
  defaultBankAccount?: string;
};

/** Accounting & module preferences (stored under organization.settings.accounting). */
export type OrgAccountingPreferences = {
  // Feature toggles
  enableEInvoicing?: boolean;
  enableEWayBill?: boolean;
  trackMultiCurrency?: boolean;
  // Transaction defaults
  defaultBankAccount?: string;
  defaultPaymentClearingAccount?: string;
  cgstAccount?: string;
  sgstAccount?: string;
  igstAccount?: string;
  // NEFT / CMS file export config
  bankFormat?: string; // bank-file adapter key: hdfc | icici | sbi
  corporateId?: string;
};

export const LINK_SETUP_HINTS: Record<string, { label: string; field: keyof OrgErpSettings }> = {
  "Customer Group": { label: "customer groups", field: "defaultCustomerGroup" },
  Territory: { label: "territories", field: "defaultTerritory" },
  Currency: { label: "currencies", field: "defaultCurrency" },
  Company: { label: "companies", field: "companyName" },
  "Price List": { label: "price lists", field: "defaultPriceList" },
  "Bank Account": { label: "bank accounts", field: "defaultBankAccount" },
};
