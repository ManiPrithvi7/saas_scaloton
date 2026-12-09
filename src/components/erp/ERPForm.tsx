"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "isomorphic-dompurify";
import { toast } from "sonner";
import { evaluateDependsOn } from "@/lib/erpnext/depends-on";
import {
  applySectionOrder,
  groupFieldsIntoSections,
  groupFieldsIntoTabs,
  type SectionGroup,
  type TabGroup,
} from "@/lib/erpnext/field-layout";
import {
  collectTabFields,
  isFieldVisible,
  tabHasVisibleFields,
  validateTabChildTables,
  validateTabStep,
} from "@/lib/erpnext/form-step-validation";
import { isFieldReadOnly, writableControlFieldtype } from "@/lib/erpnext/field-readonly";
import type { FormFieldOptions } from "@/lib/erpnext/form-select-options";
import { seedClientLinkOptionsFromNames } from "@/lib/erpnext/link-options-client-cache";
import { isOrgScopedUserLink } from "@/lib/team/link-scope";
import { applyTaxTemplateChange, isTaxTemplateField } from "@/lib/erpnext/tax-template";
import { parseLinkFilters, resolveLinkFilters, resolveRelationships } from "@/lib/erpnext/relationships";
import { fetchChildFieldsFromBff } from "@/lib/erpnext/validate-doc-child-tables";
import { entityDisplayName, fieldDisplayName } from "@/lib/ux/terms";
import type { DocField, DoctypeMeta, ErpDocument } from "@/types/erpnext-meta";
import { ChildTableGrid } from "./ChildTableGrid";
import { LinkFieldSearch } from "./LinkFieldSearch";
import { LoadingButton } from "@/components/ui/LoadingButton";

export interface ERPFormProps {
  /** Parent DocType (for future hooks / analytics) */
  doctype?: string;
  meta: DoctypeMeta;
  doc: ErpDocument;
  onChange: (next: ErpDocument) => void;
  readOnly?: boolean;
  /** fieldname -> error message */
  fieldErrors?: Record<string, string>;
  /** Table fieldname -> row index -> child fieldname -> message */
  tableRowErrors?: Record<string, Record<number, Record<string, string>>>;
  /** Org-level hidden fields from DocTypeConfig / ModuleConfig */
  hiddenFieldNames?: string[] | null;
  /** Section Break fieldnames in display order from DocTypeConfig */
  sectionOrder?: string[] | null;
  /** Tab-by-tab wizard for create flows */
  wizardMode?: boolean;
  /** New document create flow — enables editing fetched / Read Only fields */
  isCreate?: boolean;
  onWizardFieldErrors?: (errors: Record<string, string>) => void;
  onWizardClearFieldErrors?: (fieldnames: string[]) => void;
  onWizardTableRowErrors?: (errors: Record<string, Record<number, Record<string, string>>>) => void;
  onWizardClearTableRowErrors?: (tableFieldnames: string[]) => void;
  /** SSR-resolved select options (fieldname -> values) */
  fieldOptions?: FormFieldOptions;
  /** SSR-resolved options for child table DocTypes */
  childFieldOptions?: Record<string, FormFieldOptions>;
  /** Org-scoped link cache key for User fields (from session) */
  orgLinkCacheScope?: string;
  /** Create flow: save handler for wizard last step */
  onSave?: () => void;
  /** Mirrors parent saving state for wizard Save button */
  saveLoading?: boolean;
}

function isTruthyFlag(v: unknown): boolean {
  return v === 1 || v === true || v === "1";
}

function erpFieldAttr(fieldname: string) {
  return { "data-erp-field": fieldname };
}

function selectOptionsForField(field: DocField, fieldOptions?: FormFieldOptions): string[] {
  const fromSsr = fieldOptions?.select[field.fieldname];
  if (fromSsr && fromSsr.length > 0) return fromSsr;
  return (field.options ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

function linkOptionsForField(field: DocField, fieldOptions?: FormFieldOptions): string[] | undefined {
  const byField = fieldOptions?.link[field.fieldname];
  if (byField?.length) return byField;
  const linkDoctype = (field.options ?? "").trim();
  if (linkDoctype) {
    const byDoctype = fieldOptions?.linkByDoctype?.[linkDoctype];
    if (byDoctype?.length) return byDoctype;
  }
  return undefined;
}

function focusFirstFieldInTab(container: HTMLElement | null) {
  if (!container) return;
  const candidates = container.querySelectorAll<HTMLElement>("[data-erp-field]");
  for (const el of candidates) {
    if (el.closest("[hidden]")) continue;
    if (el.hasAttribute("disabled") || (el as HTMLInputElement).readOnly) continue;
    if (el.offsetParent === null) continue;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
    return;
  }
}

function findAdjacentTabWithFields(
  tabs: TabGroup[],
  fromIndex: number,
  doc: ErpDocument,
  direction: 1 | -1
): number {
  let i = fromIndex + direction;
  while (i >= 0 && i < tabs.length) {
    if (tabHasVisibleFields(tabs[i]!, doc)) return i;
    i += direction;
  }
  return fromIndex;
}

function FieldLabel({
  field,
  required,
}: {
  field: DocField;
  required: boolean;
}) {
  return (
    <label className="mb-1 block text-sm font-medium text-[var(--text-secondary)]">
      {fieldDisplayName(field)}
      {required ? <span className="text-red-500"> *</span> : null}
      {field.description ? (
        <span
          className="ml-1 font-normal text-[var(--text-tertiary)]"
          title={field.description}
          aria-label={field.description}
        >
          ⓘ
        </span>
      ) : null}
    </label>
  );
}

function renderControl(
  field: DocField,
  doc: ErpDocument,
  readOnly: boolean,
  onChange: (v: ErpDocument) => void,
  err?: string,
  tableRowErrors?: Record<string, Record<number, Record<string, string>>>,
  parentDoctype?: string,
  isCreate?: boolean,
  fieldOptions?: FormFieldOptions,
  childFieldOptions?: Record<string, FormFieldOptions>,
  orgLinkCacheScope?: string
) {
  const v = doc[field.fieldname];
  const req = isTruthyFlag(field.reqd);
  const ro = isFieldReadOnly(field, doc, { formReadOnly: readOnly, isCreate });
  const hasErr = Boolean(err);
  const set = (val: unknown) => onChange({ ...doc, [field.fieldname]: val });
  const fieldAttr = erpFieldAttr(field.fieldname);
  const controlFieldtype =
    field.fieldtype === "Read Only" && !ro ? writableControlFieldtype(field) : field.fieldtype;

  const baseInput =
    "fo-input " +
    (hasErr ? "border border-red-500 bg-[var(--surface)] " : "") +
    (ro ? "bg-[var(--surface-3)] cursor-not-allowed " : "");

  switch (controlFieldtype) {
    case "Heading":
      return (
        <h3 className="text-sm font-semibold text-[var(--text-primary)] col-span-full">
          {fieldDisplayName(field)}
        </h3>
      );
    case "HTML":
      return (
        <div
          className="prose prose-sm dark:prose-invert max-w-none col-span-full"
          dangerouslySetInnerHTML={{
            __html: DOMPurify.sanitize(String(field.options ?? "")),
          }}
        />
      );
    case "Check":
      return (
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-[var(--border-strong)]"
          checked={Boolean(v)}
          disabled={ro}
          onChange={(e) => set(e.target.checked ? 1 : 0)}
          {...fieldAttr}
        />
      );
    case "Int":
      return (
        <input
          type="number"
          step={1}
          className={baseInput}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(parseInt(e.target.value, 10) || 0)}
          {...fieldAttr}
        />
      );
    case "Float":
    case "Currency":
    case "Percent":
      return (
        <input
          type="number"
          step="any"
          className={baseInput}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(parseFloat(e.target.value) || 0)}
          {...fieldAttr}
        />
      );
    case "Date":
      return (
        <input
          type="date"
          className={baseInput}
          readOnly={ro}
          value={v ? String(v).slice(0, 10) : ""}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Datetime":
      return (
        <input
          type="datetime-local"
          className={baseInput}
          readOnly={ro}
          value={v ? String(v).slice(0, 16) : ""}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Time":
      return (
        <input
          type="time"
          className={baseInput}
          readOnly={ro}
          value={v ? String(v) : ""}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Text":
    case "Small Text":
      return (
        <textarea
          className={baseInput + " min-h-[72px]"}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Long Text":
    case "Code":
      return (
        <textarea
          className={baseInput + " min-h-[120px] font-mono text-xs"}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Select":
    case "Autocomplete": {
      const opts = selectOptionsForField(field, fieldOptions);
      return (
        <select
          className={baseInput}
          disabled={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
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
    case "Link": {
      const linkDoctype = (field.options ?? "").trim();
      const prefetched = linkOptionsForField(field, fieldOptions);
      if (!linkDoctype) {
        return (
          <input
            type="text"
            className={baseInput}
            readOnly={ro}
            value={v === null || v === undefined ? "" : String(v)}
            onChange={(e) => set(e.target.value)}
            {...fieldAttr}
          />
        );
      }
      // A prefetched list is a static <option> set, so it cannot honour a filter.
      if (prefetched && !ro && parseLinkFilters(field).length === 0) {
        return (
          <select
            className={baseInput}
            disabled={ro}
            value={v === null || v === undefined ? "" : String(v)}
            onChange={(e) => {
              const s = e.target.value;
              const next = { ...doc, [field.fieldname]: s };
              if (parentDoctype && isTaxTemplateField(field.fieldname) && s.trim()) {
                void applyTaxTemplateChange(parentDoctype, next, field.fieldname, s).then(onChange);
              } else {
                onChange(next);
              }
            }}
            {...fieldAttr}
          >
            <option value="">—</option>
            {prefetched.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        );
      }
      return (
        <LinkFieldSearch
          linkDoctype={linkDoctype}
          parentDoctype={parentDoctype}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(s) => {
            const next = { ...doc, [field.fieldname]: s };
            if (parentDoctype && isTaxTemplateField(field.fieldname) && s.trim()) {
              void applyTaxTemplateChange(parentDoctype, next, field.fieldname, s).then(onChange);
            } else {
              onChange(next);
            }
          }}
          readOnly={ro}
          required={req}
          hasError={hasErr}
          filters={resolveLinkFilters(field, doc)}
          dataErpField={field.fieldname}
          initialSuggestions={prefetched?.map((value) => ({ value }))}
          linkCacheScope={isOrgScopedUserLink(linkDoctype) ? orgLinkCacheScope : undefined}
        />
      );
    }
    case "Dynamic Link": {
      const optParts = (field.options ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
      const linkField = optParts[0];
      const linkDoctype = linkField ? String(doc[linkField] ?? "") : "";
      return (
        <div className="flex gap-2">
          <input
            type="text"
            className={baseInput + " flex-1"}
            readOnly={ro}
            placeholder={linkDoctype ? `Search ${entityDisplayName(linkDoctype)}…` : "Choose a type first"}
            value={v === null || v === undefined ? "" : String(v)}
            onChange={(e) => set(e.target.value)}
            {...fieldAttr}
          />
        </div>
      );
    }
    case "Table": {
      const childDoctype = (field.options ?? "").split("\n")[0]?.trim() ?? "";
      const tableRows = Array.isArray(v) ? (v as ErpDocument[]) : [];
      if (!childDoctype) {
        return <p className="text-sm text-amber-600">This table has no rows defined in your ERP yet.</p>;
      }
      return (
        <div {...fieldAttr}>
          <ChildTableGrid
            childDoctype={childDoctype}
            rows={tableRows}
            onChange={(rows) => set(rows)}
            readOnly={ro}
            parentDoc={doc}
            parentDoctype={parentDoctype}
            cellErrors={tableRowErrors?.[field.fieldname]}
            fieldOptions={childFieldOptions?.[childDoctype]}
          />
        </div>
      );
    }
    case "Table MultiSelect":
      return (
        <textarea
          className={baseInput + " min-h-[60px]"}
          readOnly={ro}
          placeholder="Bulk lists are edited from the list view, not here"
          value={typeof v === "string" ? v : JSON.stringify(v ?? [])}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Color":
      return (
        <input
          type="color"
          className="h-10 w-20 cursor-pointer rounded border border-[var(--border)] bg-[var(--surface)]"
          disabled={ro}
          value={typeof v === "string" && v.startsWith("#") ? v : "#000000"}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Attach":
    case "Attach Image":
      return (
        <div className="text-sm text-[var(--text-tertiary)]">
          File upload not wired — value: {v ? String(v) : "—"}
        </div>
      );
    case "Barcode":
    case "Geolocation":
    case "Rating":
    case "Signature":
      return (
        <input
          type="text"
          className={baseInput}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Read Only":
      return (
        <input
          type="text"
          className={baseInput}
          readOnly
          value={v === null || v === undefined ? "" : String(v)}
          {...fieldAttr}
        />
      );
    case "Text Editor":
      return (
        <textarea
          className={baseInput + " min-h-[120px]"}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
    case "Data":
    case "Phone":
    case "JSON":
    default:
      return (
        <input
          type="text"
          className={baseInput}
          readOnly={ro}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(e.target.value)}
          {...fieldAttr}
        />
      );
  }
}

function FieldBlock({
  field,
  doc,
  readOnly,
  onChange,
  fieldErrors,
  tableRowErrors,
  parentDoctype,
  isCreate,
  fieldOptions,
  childFieldOptions,
  orgLinkCacheScope,
}: {
  field: DocField;
  doc: ErpDocument;
  readOnly: boolean;
  onChange: (next: ErpDocument) => void;
  fieldErrors: Record<string, string>;
  tableRowErrors?: Record<string, Record<number, Record<string, string>>>;
  parentDoctype?: string;
  isCreate?: boolean;
  fieldOptions?: FormFieldOptions;
  childFieldOptions?: Record<string, FormFieldOptions>;
  orgLinkCacheScope?: string;
}) {
  return (
    <div>
      {field.fieldtype !== "Heading" && field.fieldtype !== "HTML" && field.fieldtype !== "Check" ? (
        <FieldLabel
          field={field}
          required={
            isTruthyFlag(field.reqd) && evaluateDependsOn(field.mandatory_depends_on ?? null, doc)
          }
        />
      ) : null}
      {field.fieldtype === "Check" ? (
        <div className="flex items-center gap-2">
          {renderControl(field, doc, readOnly, onChange, fieldErrors[field.fieldname], tableRowErrors, parentDoctype, isCreate, fieldOptions, childFieldOptions, orgLinkCacheScope)}
          <span className="text-sm text-[var(--text-secondary)]">{fieldDisplayName(field)}</span>
        </div>
      ) : (
        renderControl(field, doc, readOnly, onChange, fieldErrors[field.fieldname], tableRowErrors, parentDoctype, isCreate, fieldOptions, childFieldOptions, orgLinkCacheScope)
      )}
      {fieldErrors[field.fieldname] ? (
        <p className="mt-1 text-xs text-[var(--danger)]">{fieldErrors[field.fieldname]}</p>
      ) : null}
    </div>
  );
}

function SectionPanel({
  sec,
  si,
  doc,
  ro,
  onChange,
  fieldErrors,
  tableRowErrors,
  parentDoctype,
  isCreate,
  fieldOptions,
  childFieldOptions,
  orgLinkCacheScope,
}: {
  sec: SectionGroup;
  si: number;
  doc: ErpDocument;
  ro: boolean;
  onChange: (next: ErpDocument) => void;
  fieldErrors: Record<string, string>;
  tableRowErrors?: Record<string, Record<number, Record<string, string>>>;
  parentDoctype?: string;
  isCreate?: boolean;
  fieldOptions?: FormFieldOptions;
  childFieldOptions?: Record<string, FormFieldOptions>;
  orgLinkCacheScope?: string;
}) {
  const leftFields = sec.left.filter((f) => isFieldVisible(f, doc) && f.fieldtype !== "Table");
  const rightFields = sec.right.filter((f) => isFieldVisible(f, doc) && f.fieldtype !== "Table");
  const tableFields = [...sec.left, ...sec.right].filter((f) => isFieldVisible(f, doc) && f.fieldtype === "Table");
  return (
    <div key={si} className="fo-card p-4">
      {sec.label ? (
        <h2 className="mb-4 border-b border-[var(--border)] pb-2 text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--text-tertiary)]">
          {sec.label}
        </h2>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-4">
          {leftFields.map((field) => (
            <FieldBlock
              key={field.fieldname}
              field={field}
              doc={doc}
              readOnly={ro}
              onChange={onChange}
              fieldErrors={fieldErrors}
              tableRowErrors={tableRowErrors}
              parentDoctype={parentDoctype}
              isCreate={isCreate}
              fieldOptions={fieldOptions}
              childFieldOptions={childFieldOptions}
              orgLinkCacheScope={orgLinkCacheScope}
            />
          ))}
        </div>
        <div className="space-y-4">
          {rightFields.map((field) => (
            <FieldBlock
              key={field.fieldname}
              field={field}
              doc={doc}
              readOnly={ro}
              onChange={onChange}
              fieldErrors={fieldErrors}
              tableRowErrors={tableRowErrors}
              parentDoctype={parentDoctype}
              isCreate={isCreate}
              fieldOptions={fieldOptions}
              childFieldOptions={childFieldOptions}
              orgLinkCacheScope={orgLinkCacheScope}
            />
          ))}
        </div>
      </div>
      {tableFields.length > 0 ? (
        <div className="mt-6 space-y-6 border-t border-[var(--border)] pt-6">
          {tableFields.map((field) => (
            <div key={field.fieldname}>
              <FieldLabel
                field={field}
                required={
                  isTruthyFlag(field.reqd) &&
                  evaluateDependsOn(field.mandatory_depends_on ?? null, doc)
                }
              />
              {renderControl(field, doc, ro, onChange, fieldErrors[field.fieldname], tableRowErrors, parentDoctype, isCreate, fieldOptions, childFieldOptions, orgLinkCacheScope)}
              {fieldErrors[field.fieldname] ? (
                <p className="mt-1 text-xs text-[var(--danger)]">{fieldErrors[field.fieldname]}</p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const useTabs = process.env.NEXT_PUBLIC_USE_TABS !== "false";

export function ERPForm({
  meta,
  doc,
  onChange,
  readOnly,
  fieldErrors = {},
  tableRowErrors,
  doctype,
  hiddenFieldNames,
  sectionOrder,
  wizardMode = false,
  isCreate = false,
  onWizardFieldErrors,
  onWizardClearFieldErrors,
  onWizardTableRowErrors,
  onWizardClearTableRowErrors,
  fieldOptions,
  childFieldOptions,
  orgLinkCacheScope,
  onSave,
  saveLoading = false,
}: ERPFormProps) {
  const visibleFields = useMemo(() => {
    if (!hiddenFieldNames?.length) return meta.fields;
    const hidden = new Set(hiddenFieldNames);
    return meta.fields.filter((f) => !hidden.has(f.fieldname));
  }, [meta.fields, hiddenFieldNames]);

  const tabs = useMemo(() => {
    if (!useTabs) return null;
    const grouped = groupFieldsIntoTabs(visibleFields);
    if (!sectionOrder?.length) return grouped;
    return grouped.map((tab) => ({
      ...tab,
      sections: applySectionOrder(tab.sections, sectionOrder),
    }));
  }, [visibleFields, sectionOrder]);

  const sections = useMemo(() => {
    const grouped = groupFieldsIntoSections(visibleFields);
    return applySectionOrder(grouped, sectionOrder);
  }, [visibleFields, sectionOrder]);

  const [activeTab, setActiveTab] = useState(0);
  const [highestVisitedTab, setHighestVisitedTab] = useState(0);
  const [validatingStep, setValidatingStep] = useState(false);
  const tabBodyRef = useRef<HTMLDivElement>(null);
  const ro = readOnly ?? false;

  const wizardActive = Boolean(wizardMode && tabs && tabs.length > 1 && useTabs);

  useEffect(() => {
    if (!fieldOptions?.linkByDoctype) return;
    for (const [linkDoctype, names] of Object.entries(fieldOptions.linkByDoctype)) {
      const scope = isOrgScopedUserLink(linkDoctype) ? orgLinkCacheScope ?? "" : "";
      seedClientLinkOptionsFromNames(linkDoctype, names, doctype, scope);
    }
  }, [fieldOptions?.linkByDoctype, doctype, orgLinkCacheScope]);

  const tabWithError = useMemo(() => {
    if (!tabs) return -1;
    const errorFields = new Set(Object.keys(fieldErrors));
    for (let ti = 0; ti < tabs.length; ti++) {
      for (const sec of tabs[ti]!.sections) {
        for (const f of [...sec.left, ...sec.right]) {
          if (errorFields.has(f.fieldname)) return ti;
        }
      }
    }
    return -1;
  }, [tabs, fieldErrors]);

  useEffect(() => {
    if (!wizardActive || !tabs?.length) return;
    if (tabHasVisibleFields(tabs[0]!, doc)) return;
    const first = tabs.findIndex((t) => tabHasVisibleFields(t, doc));
    if (first > 0) {
      setActiveTab(first);
      setHighestVisitedTab(first);
    }
  }, [wizardActive, tabs, doc]);

  useEffect(() => {
    if (tabWithError >= 0) {
      setActiveTab(tabWithError);
      setHighestVisitedTab((h) => Math.max(h, tabWithError));
    }
  }, [tabWithError]);

  useEffect(() => {
    if (!wizardActive) return;
    const timer = window.setTimeout(() => focusFirstFieldInTab(tabBodyRef.current), 0);
    return () => window.clearTimeout(timer);
  }, [activeTab, wizardActive]);

  /** Tracks the newest doc so an async relationship patch cannot land on a stale base. */
  const latestDocRef = useRef(doc);
  useEffect(() => {
    latestDocRef.current = doc;
  }, [doc]);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const handleFieldChange = useCallback(
    (next: ErpDocument) => {
      const prev = latestDocRef.current;
      latestDocRef.current = next;
      onChange(next);
      void resolveRelationships(prev, next, visibleFields).then((result) => {
        if (!result) return;
        const live = latestDocRef.current;
        for (const [linkField, value] of Object.entries(result.dependOn)) {
          if (live[linkField] !== value) return;
        }
        onChangeRef.current({ ...live, ...result.patch });
      });
    },
    [onChange, visibleFields]
  );

  const renderSections = (list: SectionGroup[]) => (
    <div className="space-y-8">
      {list.map((sec, si) => (
        <SectionPanel
          key={si}
          sec={sec}
          si={si}
          doc={doc}
          ro={ro}
          onChange={handleFieldChange}
          fieldErrors={fieldErrors}
          tableRowErrors={tableRowErrors}
          parentDoctype={doctype}
          isCreate={isCreate}
          fieldOptions={fieldOptions}
          childFieldOptions={childFieldOptions}
          orgLinkCacheScope={orgLinkCacheScope}
        />
      ))}
    </div>
  );

  const goBack = useCallback(() => {
    if (!tabs || activeTab <= 0) return;
    const prev = findAdjacentTabWithFields(tabs, activeTab, doc, -1);
    if (prev < activeTab) setActiveTab(prev);
  }, [tabs, activeTab, doc]);

  const goNext = useCallback(async () => {
    if (!tabs || !doctype) return;
    const currentTab = tabs[activeTab];
    if (!currentTab) return;

    const tabFields = collectTabFields(currentTab);
    const tabFieldnames = tabFields.map((f) => f.fieldname);
    const tableFieldnames = tabFields.filter((f) => f.fieldtype === "Table").map((f) => f.fieldname);

    if (tabHasVisibleFields(currentTab, doc)) {
      const { valid, fieldErrors: stepErrors } = validateTabStep({
        doctype,
        doc,
        tabFields,
      });
      if (!valid) {
        onWizardFieldErrors?.(stepErrors);
        toast.error("Fix required fields on this tab.");
        return;
      }

      setValidatingStep(true);
      try {
        const { valid: tablesValid, byTable } = await validateTabChildTables(
          doc,
          tabFields,
          (child) => fetchChildFieldsFromBff(child, doctype)
        );
        if (!tablesValid) {
          onWizardTableRowErrors?.(byTable);
          toast.error("Fix required fields in child tables.");
          return;
        }
      } finally {
        setValidatingStep(false);
      }
    }

    onWizardClearFieldErrors?.(tabFieldnames);
    if (tableFieldnames.length) onWizardClearTableRowErrors?.(tableFieldnames);

    const next = findAdjacentTabWithFields(tabs, activeTab, doc, 1);
    if (next > activeTab) {
      setActiveTab(next);
      setHighestVisitedTab((h) => Math.max(h, next));
    }
  }, [
    tabs,
    doctype,
    activeTab,
    doc,
    onWizardFieldErrors,
    onWizardClearFieldErrors,
    onWizardTableRowErrors,
    onWizardClearTableRowErrors,
  ]);

  if (!tabs || tabs.length <= 1) {
    return renderSections(sections);
  }

  const isLastTab = activeTab >= tabs.length - 1;

  return (
    <div>
      {wizardActive ? (
        <div className="mb-4 space-y-2 border-b border-[var(--border)] pb-3">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Step {activeTab + 1} of {tabs.length} — {tabs[activeTab]?.label}
          </p>
          <div className="flex gap-1 overflow-x-auto md:flex-wrap">
            {tabs.map((tab, i) => (
              <button
                key={tab.label + i}
                type="button"
                disabled={i > highestVisitedTab}
                onClick={() => {
                  if (i <= highestVisitedTab) setActiveTab(i);
                }}
                className={
                  "shrink-0 rounded-[var(--radius-sm)] px-3 py-1 text-xs font-medium transition-colors " +
                  (activeTab === i
                    ? "bg-[var(--accent)] text-white"
                    : i <= highestVisitedTab
                      ? "bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      : "cursor-not-allowed bg-[var(--surface-2)] text-[var(--text-tertiary)] opacity-50")
                }
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mb-4 flex gap-1 overflow-x-auto border-b border-[var(--border)] pb-0 md:flex-wrap">
          {tabs.map((tab, i) => (
            <button
              key={tab.label + i}
              type="button"
              onClick={() => setActiveTab(i)}
              className={
                "shrink-0 border-b-2 px-4 py-2 text-sm font-medium transition-colors " +
                (activeTab === i
                  ? "border-[var(--accent)] text-[var(--accent)]"
                  : "border-transparent text-[var(--text-tertiary)] hover:text-[var(--text-primary)]")
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div ref={tabBodyRef} className="relative">
        {wizardActive
          ? tabs.map((tab, i) =>
              i <= highestVisitedTab ? (
                <div
                  key={tab.label + i}
                  hidden={i !== activeTab}
                  aria-hidden={i !== activeTab}
                >
                  {renderSections(tab.sections)}
                </div>
              ) : null
            )
          : renderSections(tabs[activeTab]?.sections ?? [])}
      </div>

      {wizardActive ? (
        <div className="mt-6 flex items-center justify-between border-t border-[var(--border)] pt-4">
          <button
            type="button"
            disabled={activeTab <= 0 || saveLoading}
            onClick={goBack}
            className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
          >
            Back
          </button>
          {!isLastTab ? (
            <LoadingButton
              type="button"
              loading={validatingStep}
              loadingLabel="Checking…"
              onClick={() => void goNext()}
              className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
            >
              Next
            </LoadingButton>
          ) : onSave ? (
            <LoadingButton
              type="button"
              loading={saveLoading}
              loadingLabel="Saving…"
              onClick={onSave}
              className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
            >
              Save
            </LoadingButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
