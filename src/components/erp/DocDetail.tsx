"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ERPForm } from "@/components/erp/ERPForm";
import { AttachmentsPanel } from "@/components/erp/AttachmentsPanel";
import { DocActionsMenu, type DocActionMenuItem } from "@/components/erp/DocActionsMenu";
import { DocConnections } from "@/components/erp/DocConnections";
import { ErpErrorBoundary } from "@/components/erp/ErpErrorBoundary";
import { DetailSkeleton } from "@/components/erp/ErpSkeletons";
import { DocStatusBadge } from "@/components/erp/DocStatusBadge";
import { PermissionProvider, usePermissions } from "@/components/erp/PermissionProvider";
import { PageHeader, type BreadcrumbItem } from "@/components/ui/PageHeader";
import { LoadingButton } from "@/components/ui/LoadingButton";
import { TotalsBlock } from "@/components/erp/TotalsBlock";
import { useUnsavedChanges } from "@/components/erp/UnsavedChangesProvider";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { openErpPrint } from "@/lib/erpnext/open-print";
import { snapshotNormalizedDoc } from "@/lib/erpnext/snapshot";
import { fetchChildFieldsFromBff, validateDocChildTables } from "@/lib/erpnext/validate-doc-child-tables";
import { validateDocFieldFormats } from "@/lib/erpnext/field-validation";
import { normalizeDoctypeMeta, type DoctypeMeta, type ErpDocument } from "@/types/erpnext-meta";

export interface DocDetailProps {
  doctype: string;
  name: string;
  listHref: string;
  /** Breadcrumb: e.g. "Sales" */
  moduleLabel?: string;
  moduleHref?: string;
  /** Shown in header */
  doctypeLabel?: string;
  hiddenFieldNames?: string[] | null;
  sectionOrder?: string[] | null;
  compliance?: { eInvoicing: boolean; eWayBill: boolean };
  orgLinkCacheScope?: string;
}

const E_INVOICE_DOCTYPES = new Set(["Sales Invoice"]);
const E_WAYBILL_DOCTYPES = new Set(["Sales Invoice", "Delivery Note"]);
const UNSAVED_MESSAGE = "You have unsaved changes. Leave this page?";

function DocDetailInner({
  doctype,
  name,
  listHref,
  moduleLabel,
  moduleHref,
  doctypeLabel,
  hiddenFieldNames,
  sectionOrder,
  compliance,
  orgLinkCacheScope,
}: DocDetailProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canWrite, canDelete, canSubmit } = usePermissions();
  const { setDirty } = useUnsavedChanges();
  const [meta, setMeta] = useState<DoctypeMeta | null>(null);
  const [doc, setDoc] = useState<ErpDocument | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [tableRowErrors, setTableRowErrors] = useState<
    Record<string, Record<number, Record<string, string>>>
  >({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [workflowState, setWorkflowState] = useState<string | null>(null);
  const [transitions, setTransitions] = useState<{ action: string; state: string; label?: string }[]>([]);
  const [stageHiddenFields, setStageHiddenFields] = useState<string[]>([]);
  const [workflowRunning, setWorkflowRunning] = useState(false);
  const [complianceRunning, setComplianceRunning] = useState<"e_invoice" | "e_waybill" | null>(null);
  const skipUnloadRef = useRef(false);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const [metaRes, docRes] = await Promise.all([
        erpFetch(`/api/erpnext/doctype-meta?doctype=${encodeURIComponent(doctype)}`),
        erpFetch(
          `/api/erpnext/document?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`
        ),
      ]);
      const metaJson = await metaRes.json();
      const docJson = await docRes.json();
      if (!metaRes.ok) throw new Error(metaJson?.error ?? "Could not load doctype meta");
      if (!docRes.ok) throw new Error(docJson?.error ?? "Could not load document");
      const normalized = normalizeDoctypeMeta(metaJson);
      setMeta(normalized);
      const d = docJson as ErpDocument;
      setDoc(d);
      setSavedSnapshot(snapshotNormalizedDoc(d));
      setTableRowErrors({});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setDoc(null);
      setMeta(null);
      setSavedSnapshot(null);
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [doctype, name]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    void erpFetch(
      `/api/erpnext/document/workflow?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`
    )
      .then((r) => r.json())
      .then((data) => {
        const state = typeof data.workflow_state === "string" ? data.workflow_state : null;
        const stageLabel = typeof data.stage?.label === "string" ? data.stage.label : null;
        setWorkflowState(stageLabel ?? state);
        setStageHiddenFields(Array.isArray(data.hiddenFields) ? data.hiddenFields : []);
        setTransitions(Array.isArray(data.transitions) ? data.transitions : []);
      })
      .catch(() => {
        setWorkflowState(null);
        setStageHiddenFields([]);
        setTransitions([]);
      });
  }, [doctype, name, reloadKey]);

  const docstatus = Number(doc?.docstatus ?? 0);
  const wantsEdit = searchParams.get("edit") === "1";
  const editing = wantsEdit && docstatus === 0 && canWrite;
  const formReadOnly = !editing;
  const effectiveHiddenFields = useMemo(
    () => (stageHiddenFields.length ? [...(hiddenFieldNames ?? []), ...stageHiddenFields] : hiddenFieldNames),
    [hiddenFieldNames, stageHiddenFields]
  );

  const dirty =
    editing &&
    doc != null &&
    savedSnapshot != null &&
    snapshotNormalizedDoc(doc) !== savedSnapshot;

  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);

  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      if (skipUnloadRef.current) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);

  const hasDocstatusField = Boolean(meta?.fields?.some((f) => f.fieldname === "docstatus"));
  const submittable =
    hasDocstatusField && meta?.is_submittable !== 0 && meta?.is_submittable !== false;

  const enterEdit = () => {
    router.replace(`${pathname}?edit=1`);
  };

  const exitEdit = useCallback(
    async (opts?: { reload?: boolean }) => {
      router.replace(pathname);
      setFieldErrors({});
      setTableRowErrors({});
      if (opts?.reload) await load({ silent: true });
    },
    [load, pathname, router]
  );

  const cancelEdit = () => {
    if (dirty && !window.confirm(UNSAVED_MESSAGE)) return;
    void exitEdit({ reload: true });
  };

  const validateChildTables = async (): Promise<boolean> => {
    if (!meta || !doc) return true;
    const { valid, byTable } = await validateDocChildTables(doc, meta.fields, (child) =>
      fetchChildFieldsFromBff(child, doctype)
    );
    if (!valid) {
      setTableRowErrors(byTable);
      toast.error("Fix required fields in child tables before continuing.");
      return false;
    }
    setTableRowErrors({});
    return true;
  };

  const save = async () => {
    if (!doc || saving) return;
    setSaving(true);
    try {
      if (meta) {
        const formatErrors = validateDocFieldFormats(doctype, doc, meta.fields);
        setFieldErrors(formatErrors);
        if (Object.keys(formatErrors).length > 0) {
          toast.error("Fix invalid fields before saving.");
          setSaving(false);
          return;
        }
      }
      const ok = await validateChildTables();
      if (!ok) {
        setSaving(false);
        return;
      }
      const res = await erpFetch(
        `/api/erpnext/document?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(doc),
        }
      );
      const j = await res.json();
      if (!res.ok) throw new Error(typeof j?.error === "string" ? j.error : "Save failed");
      toast.success("Saved");
      const next = j as ErpDocument;
      setDoc(next);
      setSavedSnapshot(snapshotNormalizedDoc(next));
      setTableRowErrors({});
      setFieldErrors({});
      await exitEdit();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const runWorkflow = async (action: string, label = action) => {
    setWorkflowRunning(true);
    try {
      const res = await erpFetch("/api/erpnext/document/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doctype, name, action }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Workflow action failed");
      toast.success(label);
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setWorkflowRunning(false);
    }
  };

  const runCompliance = async (action: "e_invoice" | "e_waybill") => {
    setComplianceRunning(action);
    try {
      const res = await erpFetch("/api/erpnext/india-compliance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, doctype, name }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Generation failed");
      toast.success(action === "e_invoice" ? "e-Invoice generated" : "e-Way Bill generated");
      await load({ silent: true });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setComplianceRunning(null);
    }
  };

  const runAction = async (action: "submit" | "cancel" | "delete") => {
    if (action === "delete") {
      if (!confirm(`Delete ${name}?`)) return;
      try {
        skipUnloadRef.current = true;
        const res = await erpFetch(
          `/api/erpnext/document?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(name)}`,
          { method: "DELETE" }
        );
        const j = await res.json();
        if (!res.ok) throw new Error(j?.error ?? "Delete failed");
        toast.success("Deleted");
        window.location.href = listHref;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
        skipUnloadRef.current = false;
      }
      return;
    }
    try {
      const res = await erpFetch("/api/erpnext/document-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, doctype, name }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? `${action} failed`);
      toast.success(action === "submit" ? "Submitted" : "Cancelled");
      await load({ silent: true });
      if (editing) await exitEdit();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const openPrint = () => {
    skipUnloadRef.current = true;
    void openErpPrint(doctype, name).finally(() => {
      setTimeout(() => {
        skipUnloadRef.current = false;
      }, 500);
    });
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  if (error || !doc || !meta) {
    return (
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--danger-bg)] p-6 shadow-[var(--shadow)]">
        <h2 className="text-lg font-semibold text-[var(--danger)]">Could not load document</h2>
        <p className="mt-2 text-sm text-[var(--text-primary)]/80">{error ?? "Not found"}</p>
        <Link href={listHref} className="mt-4 inline-block text-sm font-medium text-[var(--danger)] underline">
          Back to list
        </Link>
      </div>
    );
  }

  const title =
    (typeof doc.customer_name === "string" && doc.customer_name) ||
    (typeof doc.supplier_name === "string" && doc.supplier_name) ||
    (typeof doc.title === "string" && doc.title) ||
    String(doc.name ?? name);

  const breadcrumb: BreadcrumbItem[] = [
    ...(moduleLabel && moduleHref ? [{ label: moduleLabel, href: moduleHref }] : []),
    { label: doctypeLabel ?? doctype, href: listHref },
    { label: name },
  ];

  const menuItems: DocActionMenuItem[] = [
    { type: "button", label: "Print", onClick: openPrint },
  ];
  if (docstatus === 0 && canDelete) {
    menuItems.push({
      type: "button",
      label: "Delete",
      danger: true,
      onClick: () => void runAction("delete"),
    });
  }
  if (docstatus === 1 && submittable && canSubmit) {
    menuItems.push({
      type: "button",
      label: "Cancel",
      warning: true,
      onClick: () => void runAction("cancel"),
    });
  }

  return (
    <div>
      {dirty ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--text-primary)] shadow-[var(--shadow)]">
          <span>You have unsaved changes.</span>
          <LoadingButton
            type="button"
            loading={saving}
            loadingLabel="Saving…"
            onClick={() => void save()}
            className="fo-btn fo-btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
          >
            Save now
          </LoadingButton>
        </div>
      ) : null}

      <div className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-1 backdrop-blur">
        <PageHeader
          breadcrumb={breadcrumb}
          title={title}
          description={
            <span className="flex flex-wrap items-center gap-3">
              <DocStatusBadge docstatus={docstatus} workflowState={workflowState} />
              {typeof doc.modified === "string" ? <span>Modified: {doc.modified}</span> : null}
              {typeof doc.owner === "string" ? <span>Owner: {doc.owner}</span> : null}
            </span>
          }
          actions={
            <>
              {docstatus === 1 && compliance?.eInvoicing && E_INVOICE_DOCTYPES.has(doctype) ? (
                <button
                  type="button"
                  disabled={complianceRunning !== null}
                  onClick={() => void runCompliance("e_invoice")}
                  className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
                >
                  {complianceRunning === "e_invoice" ? "Generating…" : "Generate e-Invoice"}
                </button>
              ) : null}
              {docstatus === 1 && compliance?.eWayBill && E_WAYBILL_DOCTYPES.has(doctype) ? (
                <button
                  type="button"
                  disabled={complianceRunning !== null}
                  onClick={() => void runCompliance("e_waybill")}
                  className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
                >
                  {complianceRunning === "e_waybill" ? "Generating…" : "Generate e-Way Bill"}
                </button>
              ) : null}
              {!editing && docstatus === 0 && canWrite ? (
                <button type="button" onClick={enterEdit} className="fo-btn fo-btn-primary text-sm">
                  Edit
                </button>
              ) : null}
              {editing ? (
                <>
                  <LoadingButton
                    type="button"
                    loading={saving}
                    loadingLabel="Saving…"
                    onClick={() => void save()}
                    className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
                  >
                    Save
                  </LoadingButton>
                  <button
                    type="button"
                    onClick={cancelEdit}
                    disabled={saving}
                    className="fo-btn fo-btn-secondary text-sm disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </>
              ) : null}
              {editing &&
                canWrite &&
                transitions.map((t) => (
                  <button
                    key={t.action}
                    type="button"
                    disabled={workflowRunning}
                    onClick={() => void runWorkflow(t.action, t.label ?? t.action)}
                    className="fo-btn fo-btn-primary text-sm disabled:opacity-50"
                  >
                    {workflowRunning ? "…" : (t.label ?? t.action)}
                  </button>
                ))}
              {docstatus === 0 && submittable && canSubmit ? (
                <button
                  type="button"
                  onClick={() => void runAction("submit")}
                  className="fo-btn fo-btn-primary text-sm"
                >
                  Submit
                </button>
              ) : null}
              <DocActionsMenu
                items={menuItems}
                summaryClassName="fo-btn fo-btn-secondary text-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden"
                label="⋮"
              />
            </>
          }
        />
      </div>

      <ErpErrorBoundary
        fallbackTitle="Form rendering error"
        onRetry={() => setReloadKey((k) => k + 1)}
      >
        <ERPForm
          meta={meta}
          doc={doc}
          onChange={editing ? setDoc : () => {}}
          readOnly={formReadOnly}
          doctype={doctype}
          fieldErrors={fieldErrors}
          tableRowErrors={tableRowErrors}
          hiddenFieldNames={effectiveHiddenFields}
          sectionOrder={sectionOrder}
          orgLinkCacheScope={orgLinkCacheScope}
        />
      </ErpErrorBoundary>

      <TotalsBlock doc={doc} />

      <AttachmentsPanel
        doctype={doctype}
        docname={name}
        canMutate={editing && docstatus === 0 && canWrite}
      />

      <DocConnections
        doctype={doctype}
        name={name}
        onCreateLinked={
          doctype === "Sales Order"
            ? {
                label: "Create Delivery Note",
                href: `/dashboard/sales/delivery-note/new?against_sales_order=${encodeURIComponent(name)}`,
              }
            : undefined
        }
      />
    </div>
  );
}

export function DocDetail(props: DocDetailProps) {
  return (
    <PermissionProvider doctype={props.doctype}>
      <Suspense fallback={<DetailSkeleton />}>
        <DocDetailInner {...props} />
      </Suspense>
    </PermissionProvider>
  );
}
