"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ERPForm } from "@/components/erp/ERPForm";
import { ErpErrorBoundary } from "@/components/erp/ErpErrorBoundary";
import { DetailSkeleton } from "@/components/erp/ErpSkeletons";
import { PermissionProvider, usePermissions } from "@/components/erp/PermissionProvider";
import { PageHeader, type BreadcrumbItem } from "@/components/ui/PageHeader";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { TotalsBlock } from "@/components/erp/TotalsBlock";
import { useUnsavedChanges } from "@/components/erp/UnsavedChangesProvider";
import { useErpFormState, type ErpFormDispatch } from "@/hooks/use-erp-form-state";
import { buildEmptyDocFromMeta } from "@/lib/erpnext/build-empty-doc";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { snapshotNormalizedDoc } from "@/lib/erpnext/snapshot";
import { fetchChildFieldsFromBff, validateDocChildTables } from "@/lib/erpnext/validate-doc-child-tables";
import type { FormFieldOptions } from "@/lib/erpnext/form-select-options";
import { normalizeDoctypeMeta, type DoctypeMeta, type ErpDocument } from "@/types/erpnext-meta";

export interface DocCreateProps {
  doctype: string;
  listHref: string;
  moduleLabel?: string;
  moduleHref?: string;
  doctypeLabel?: string;
  /** Query-param defaults merged into empty doc */
  initialOverrides?: ErpDocument;
  /** Org-level hidden fields from DocTypeConfig / ModuleConfig */
  hiddenFieldNames?: string[] | null;
  sectionOrder?: string[] | null;
  /** SSR: doctype meta from server */
  initialMeta?: DoctypeMeta;
  /** SSR: empty document from server */
  initialDoc?: ErpDocument;
  /** SSR: select / link option lists keyed by fieldname */
  fieldOptions?: FormFieldOptions;
  /** SSR: child table field options keyed by child DocType */
  childFieldOptions?: Record<string, FormFieldOptions>;
  /** Org-scoped link cache key for User fields */
  orgLinkCacheScope?: string;
}

export function DocCreate({
  doctype,
  listHref,
  moduleLabel,
  moduleHref,
  doctypeLabel,
  initialOverrides,
  hiddenFieldNames,
  sectionOrder,
  initialMeta,
  initialDoc,
  fieldOptions: fieldOptionsProp,
  childFieldOptions,
  orgLinkCacheScope,
}: DocCreateProps) {
  const router = useRouter();
  const { setDirty } = useUnsavedChanges();
  const hasSsrData = Boolean(initialMeta && initialDoc);
  const [meta, setMeta] = useState<DoctypeMeta | null>(initialMeta ?? null);
  const {
    doc,
    fieldErrors,
    tableRowErrors,
    setDoc,
    resetForm,
    validateAll,
    dispatch: formDispatch,
  } = useErpFormState(initialDoc ?? { __islocal: 1 });
  const [baseline, setBaseline] = useState<string | null>(
    initialDoc ? snapshotNormalizedDoc(initialDoc) : null
  );
  const [fieldOptions] = useState<FormFieldOptions>(
    fieldOptionsProp ?? { select: {}, link: {}, linkByDoctype: {} }
  );
  const [childOptions] = useState<Record<string, FormFieldOptions>>(childFieldOptions ?? {});
  const [loading, setLoading] = useState(!hasSsrData);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMeta = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await erpFetch(`/api/erpnext/doctype-meta?doctype=${encodeURIComponent(doctype)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "Could not load doctype meta");
      const normalized = normalizeDoctypeMeta(json);
      const empty = buildEmptyDocFromMeta(normalized, initialOverrides ?? {});
      setMeta(normalized);
      resetForm(empty);
      setBaseline(snapshotNormalizedDoc(empty));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setMeta(null);
      resetForm({ __islocal: 1 });
    } finally {
      setLoading(false);
    }
  }, [doctype, initialOverrides, resetForm]);

  useEffect(() => {
    if (hasSsrData) return;
    void loadMeta();
  }, [hasSsrData, loadMeta]);

  const dirty =
    meta != null && baseline != null && snapshotNormalizedDoc(doc) !== baseline;

  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);

  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);

  const validateMandatory = (): boolean => {
    if (!meta) return true;
    return validateAll(doctype, meta);
  };

  const save = async () => {
    if (!doc || !meta || saving) return;
    setSaving(true);
    try {
      if (!validateMandatory()) {
        toast.error("Fix required fields before saving.");
        setSaving(false);
        return;
      }
      const { valid, byTable } = await validateDocChildTables(doc, meta.fields, (child) =>
        fetchChildFieldsFromBff(child, doctype)
      );
      if (!valid) {
        formDispatch({ type: "SET_TABLE_ROW_ERRORS", tableRowErrors: byTable });
        toast.error("Fix required fields in child tables.");
        setSaving(false);
        return;
      }
      formDispatch({ type: "SET_TABLE_ROW_ERRORS", tableRowErrors: {} });
      const res = await erpFetch(`/api/erpnext/document?doctype=${encodeURIComponent(doctype)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(doc),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(typeof j?.error === "string" ? j.error : "Create failed");
      const created = j as ErpDocument;
      const newName = String(created.name ?? "");
      if (!newName) throw new Error("Created document has no name");
      toast.success("Created");
      router.push(`${listHref}/${encodeURIComponent(newName)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  if (loading) return <DetailSkeleton />;

  if (error || !meta) {
    return (
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--danger-bg)] p-6">
        <h2 className="text-lg font-semibold text-[var(--danger)]">Could not load form</h2>
        <p className="mt-2 text-sm">{error ?? "Unknown error"}</p>
        <Link href={listHref} className="mt-4 inline-block text-sm underline">
          Back to list
        </Link>
      </div>
    );
  }

  return (
    <PermissionProvider doctype={doctype}>
      <DocCreateInner
        doctype={doctype}
        doctypeLabel={doctypeLabel}
        listHref={listHref}
        moduleLabel={moduleLabel}
        moduleHref={moduleHref}
        doc={doc}
        meta={meta}
        saving={saving}
        fieldErrors={fieldErrors}
        tableRowErrors={tableRowErrors}
        hiddenFieldNames={hiddenFieldNames}
        sectionOrder={sectionOrder}
        fieldOptions={fieldOptions}
        childFieldOptions={childOptions}
        orgLinkCacheScope={orgLinkCacheScope}
        onSave={() => void save()}
        onChange={setDoc}
        onRetryMeta={() => void loadMeta()}
        onFieldErrorsChange={formDispatch}
        onTableRowErrorsChange={formDispatch}
      />
    </PermissionProvider>
  );
}

function DocCreateInner({
  doctype,
  doctypeLabel,
  listHref,
  moduleLabel,
  moduleHref,
  doc,
  meta,
  saving,
  fieldErrors,
  tableRowErrors,
  hiddenFieldNames,
  sectionOrder,
  fieldOptions,
  childFieldOptions,
  orgLinkCacheScope,
  onSave,
  onChange,
  onRetryMeta,
  onFieldErrorsChange,
  onTableRowErrorsChange,
}: {
  doctype: string;
  doctypeLabel?: string;
  listHref: string;
  moduleLabel?: string;
  moduleHref?: string;
  doc: ErpDocument;
  meta: DoctypeMeta;
  saving: boolean;
  fieldErrors: Record<string, string>;
  tableRowErrors: Record<string, Record<number, Record<string, string>>>;
  hiddenFieldNames?: string[] | null;
  sectionOrder?: string[] | null;
  fieldOptions: FormFieldOptions;
  childFieldOptions: Record<string, FormFieldOptions>;
  orgLinkCacheScope?: string;
  onSave: () => void;
  onChange: (d: ErpDocument) => void;
  onRetryMeta: () => void;
  onFieldErrorsChange: ErpFormDispatch;
  onTableRowErrorsChange: ErpFormDispatch;
}) {
  const { canCreate, loading: permsLoading } = usePermissions();

  const breadcrumb: BreadcrumbItem[] = [
    ...(moduleLabel && moduleHref ? [{ label: moduleLabel, href: moduleHref }] : []),
    { label: doctypeLabel ?? doctype, href: listHref },
    { label: "New" },
  ];

  return (
    <>
      <div className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-1 backdrop-blur">
        <PageHeader
          breadcrumb={breadcrumb}
          title={`New ${doctypeLabel ?? doctype}`}
          actions={
            <>
              <Link href={listHref} className="fo-btn fo-btn-secondary text-sm">
                Cancel
              </Link>
              {canCreate && !permsLoading ? (
                <LoadingButton
                  type="button"
                  loading={saving}
                  loadingLabel="Saving…"
                  onClick={onSave}
                  className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
                >
                  Save
                </LoadingButton>
              ) : !permsLoading ? (
                <span className="text-sm text-[var(--text-tertiary)]">No permission to create</span>
              ) : null}
            </>
          }
        />
      </div>

      <ErpErrorBoundary fallbackTitle="Form error" onRetry={onRetryMeta}>
        <ERPForm
          doctype={doctype}
          meta={meta}
          doc={doc}
          onChange={onChange}
          fieldErrors={fieldErrors}
          tableRowErrors={tableRowErrors}
          hiddenFieldNames={hiddenFieldNames}
          sectionOrder={sectionOrder}
          fieldOptions={fieldOptions}
          childFieldOptions={childFieldOptions}
          orgLinkCacheScope={orgLinkCacheScope}
          wizardMode
          isCreate
          onSave={canCreate && !permsLoading ? onSave : undefined}
          saveLoading={saving}
          onWizardFieldErrors={(errors) =>
            onFieldErrorsChange({ type: "MERGE_FIELD_ERRORS", fieldErrors: errors })
          }
          onWizardClearFieldErrors={(fieldnames) =>
            onFieldErrorsChange({ type: "CLEAR_FIELD_ERRORS", fieldnames })
          }
          onWizardTableRowErrors={(errors) =>
            onTableRowErrorsChange({ type: "MERGE_TABLE_ROW_ERRORS", tableRowErrors: errors })
          }
          onWizardClearTableRowErrors={(tableFieldnames) =>
            onTableRowErrorsChange({ type: "CLEAR_TABLE_ROW_ERRORS", tableFieldnames })
          }
        />
      </ErpErrorBoundary>

      <TotalsBlock doc={doc} />
    </>
  );
}
