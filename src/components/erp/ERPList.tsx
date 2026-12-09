"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { erpFetch } from "@/lib/erpnext/erp-fetch";
import { openErpPrint } from "@/lib/erpnext/open-print";
import { DataTable, TableLink, type Column, type TableSortState } from "@/components/ui/DataTable";
import { defaultListFields } from "@/lib/erpnext/field-layout";
import { buildDocHref } from "@/lib/erpnext/slugs";
import { normalizeDoctypeMeta, type DocField, type ErpDocument } from "@/types/erpnext-meta";
import { fieldDisplayName } from "@/lib/ux/terms";
import { ListSkeleton } from "@/components/erp/ErpSkeletons";
import { PermissionProvider, usePermissions } from "@/components/erp/PermissionProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageToolbar } from "@/components/ui/PageToolbar";
import { DocStatusBadge, PaymentStatusBadge } from "./DocStatusBadge";
import { DocActionsMenu } from "./DocActionsMenu";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export interface ERPListProps {
  doctype: string;
  title: string;
  subtitle?: string;
  newHref: string;
  moduleSlug: string;
  doctypeSlug: string;
  backHref?: string;
  backLabel?: string;
  /** Org-level list column override from DocTypeConfig / ModuleConfig */
  listFieldNames?: string[] | null;
}

function formatCellValue(field: DocField, raw: unknown): React.ReactNode {
  if (raw === null || raw === undefined || raw === "") return "—";
  if (field.fieldtype === "Check") return raw ? "Yes" : "No";
  return String(raw);
}

function isSortableField(f: DocField): boolean {
  return [
    "Data",
    "Date",
    "Int",
    "Float",
    "Currency",
    "Percent",
    "Datetime",
    "Check",
    "Select",
    "Link",
    "Read Only",
    "Small Text",
    "Dynamic Link",
  ].includes(f.fieldtype);
}

function RowActionsMenu({
  editHref,
  onPrint,
  onDelete,
}: {
  editHref: string;
  onPrint: () => void;
  onDelete: () => void;
}) {
  return (
    <DocActionsMenu
      items={[
        { type: "link", label: "Edit", href: editHref },
        { type: "button", label: "Print", onClick: onPrint },
        { type: "button", label: "Delete", onClick: onDelete, danger: true },
      ]}
    />
  );
}

function ERPListInner({
  doctype,
  title,
  subtitle,
  newHref,
  moduleSlug,
  doctypeSlug,
  backHref,
  backLabel,
  listFieldNames,
}: ERPListProps) {
  const { canCreate, canDelete, canSubmit } = usePermissions();
  const rowHref = useCallback(
    (name: string) => buildDocHref(moduleSlug, doctypeSlug, name),
    [moduleSlug, doctypeSlug]
  );
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  let pageSize = Number.parseInt(searchParams.get("pageSize") || "20", 10) || 20;
  if (!PAGE_SIZE_OPTIONS.includes(pageSize as (typeof PAGE_SIZE_OPTIONS)[number])) {
    pageSize = 20;
  }

  const sortBy = searchParams.get("sortBy") || "modified";
  const sortOrderParam = searchParams.get("sortOrder");
  const sortOrder: "asc" | "desc" = sortOrderParam === "asc" ? "asc" : "desc";
  const search = searchParams.get("search") ?? "";

  const filtersParam = searchParams.get("filters");
  const extraFilters = useMemo((): (string | number | boolean | null)[][] => {
    if (!filtersParam) return [];
    try {
      const parsed = JSON.parse(filtersParam) as unknown;
      return Array.isArray(parsed) ? (parsed as (string | number | boolean | null)[][]) : [];
    } catch {
      return [];
    }
  }, [filtersParam]);

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const p = new URLSearchParams(searchParams.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") p.delete(k);
        else p.set(k, v);
      }
      const qs = p.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    },
    [pathname, router, searchParams]
  );

  const [searchInput, setSearchInput] = useState(search);
  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      if (next === search.trim()) return;
      setParams({ search: next || null, page: "1" });
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, search, setParams]);

  const storageKey = `flowos:list-cols:${doctype}`;
  const [metaFields, setMetaFields] = useState<DocField[]>([]);
  const [visibleKeys, setVisibleKeys] = useState<string[] | null>(null);
  const [rows, setRows] = useState<ErpDocument[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkWorking, setBulkWorking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    erpFetch(`/api/erpnext/doctype-meta?doctype=${encodeURIComponent(doctype)}`)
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
  }, [doctype]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
          setVisibleKeys(parsed);
          return;
        }
      }
    } catch {
      /* ignore */
    }
    setVisibleKeys(null);
  }, [storageKey]);

  const fieldNames = useMemo(() => {
    if (listFieldNames?.length) {
      const allowed = new Set(metaFields.map((f) => f.fieldname));
      const picked = listFieldNames.filter((k) => allowed.has(k));
      if (picked.length) return picked;
    }
    return defaultListFields(metaFields);
  }, [metaFields, listFieldNames]);

  const effectiveFieldNames = useMemo(() => {
    if (!visibleKeys?.length) return fieldNames;
    const allowed = new Set(visibleKeys);
    const merged = fieldNames.filter((k) => allowed.has(k));
    return merged.length ? merged : fieldNames;
  }, [fieldNames, visibleKeys]);

  const persistVisibleKeys = useCallback(
    (keys: string[]) => {
      setVisibleKeys(keys);
      try {
        localStorage.setItem(storageKey, JSON.stringify(keys));
      } catch {
        /* ignore */
      }
    },
    [storageKey]
  );

  const toggleColumnVisibility = useCallback(
    (key: string, show: boolean) => {
      const base = fieldNames;
      const current = visibleKeys ?? base;
      const setCol = new Set(current);
      if (show) setCol.add(key);
      else setCol.delete(key);
      const next = base.filter((k) => setCol.has(k));
      persistVisibleKeys(next.length ? next : base);
    },
    [fieldNames, visibleKeys, persistVisibleKeys]
  );

  const orderBy = `${sortBy} ${sortOrder}`;

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: (string | number | boolean | null)[][] = [...extraFilters];
      if (search.trim()) {
        filters.push(["name", "like", `%${search.trim()}%`]);
      }
      const params = new URLSearchParams({
        doctype,
        limit_page_length: String(pageSize),
        limit_start: String((page - 1) * pageSize),
        order_by: orderBy,
        fields: JSON.stringify(effectiveFieldNames),
      });
      if (filters.length) params.set("filters", JSON.stringify(filters));
      const res = await erpFetch(`/api/erpnext/document?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? res.statusText);
      setRows(Array.isArray(json.data) ? json.data : []);
      setTotal(typeof json.total === "number" ? json.total : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [doctype, page, pageSize, orderBy, effectiveFieldNames, search, extraFilters]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const listColumns = useMemo((): DocField[] => {
    const byName = new Map(metaFields.map((f) => [f.fieldname, f]));
    return effectiveFieldNames
      .map((n) => byName.get(n))
      .filter((f): f is DocField => Boolean(f));
  }, [metaFields, effectiveFieldNames]);

  const sortState: TableSortState | null = useMemo(
    () => ({ column: sortBy, direction: sortOrder }),
    [sortBy, sortOrder]
  );

  const onSortColumn = useCallback(
    (column: string) => {
      if (column === sortBy) {
        setParams({ sortOrder: sortOrder === "asc" ? "desc" : "asc", page: "1" });
      } else {
        setParams({ sortBy: column, sortOrder: "asc", page: "1" });
      }
    },
    [setParams, sortBy, sortOrder]
  );

  const columns: Column<ErpDocument>[] = useMemo(() => {
    const base: Column<ErpDocument>[] = listColumns.map((f) => ({
      key: f.fieldname,
      label: fieldDisplayName(f),
      sortable: isSortableField(f),
      render: (row) => {
        if (f.fieldname === "name") {
          const n = String(row.name ?? "");
          return <TableLink href={rowHref(n)}>{n}</TableLink>;
        }
        if (f.fieldname === "docstatus") {
          return <DocStatusBadge docstatus={Number(row.docstatus)} />;
        }
        if (f.fieldname === "status" && typeof row.status === "string") {
          const s = row.status.toLowerCase();
          if (s.includes("paid") || s.includes("unpaid") || s.includes("overdue")) {
            return <PaymentStatusBadge status={row.status} />;
          }
          return formatCellValue(f, row[f.fieldname]);
        }
        return formatCellValue(f, row[f.fieldname]);
      },
    }));
    if (base.length === 0) {
      return [
        {
          key: "name",
          label: "Name",
          sortable: true,
          render: (row) => {
            const n = String(row.name ?? "");
            return <TableLink href={rowHref(n)}>{n}</TableLink>;
          },
        },
        { key: "modified", label: "Last updated", sortable: true },
      ];
    }
    return base;
  }, [listColumns, rowHref]);

  const toggleSel = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = (select: boolean, ids: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (select) ids.forEach((id) => next.add(id));
      else ids.forEach((id) => next.delete(id));
      return next;
    });
  };

  const runBulk = async (action: "delete" | "submit" | "cancel") => {
    if (selectedIds.size === 0) {
      toast.message("Select at least one row");
      return;
    }
    setBulkWorking(true);
    try {
      const ids = [...selectedIds];
      for (const docName of ids) {
        if (action === "delete") {
          const res = await erpFetch(
            `/api/erpnext/document?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(docName)}`,
            { method: "DELETE" }
          );
          const j = await res.json();
          if (!res.ok) throw new Error(j?.error ?? docName);
        } else {
          const res = await erpFetch("/api/erpnext/document-action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, doctype, name: docName }),
          });
          const j = await res.json();
          if (!res.ok) throw new Error(j?.error ?? docName);
        }
      }
      setRows((prev) =>
        prev.map((row) => {
          const r = row as ErpDocument & { name?: string };
          const id = String(r.name ?? "");
          if (!selectedIds.has(id)) return row;
          if (action === "delete") return row;
          return { ...row, docstatus: action === "submit" ? 1 : 2 };
        })
      );
      toast.success(`Bulk ${action} completed`);
      setSelectedIds(new Set());
      await loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBulkWorking(false);
    }
  };

  const deleteOne = async (docName: string) => {
    if (!confirm(`Delete ${docName}?`)) return;
    try {
      const res = await erpFetch(
        `/api/erpnext/document?doctype=${encodeURIComponent(doctype)}&name=${encodeURIComponent(docName)}`,
        { method: "DELETE" }
      );
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Delete failed");
      toast.success("Deleted");
      await loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const totalPages = total != null ? Math.ceil(total / pageSize) : null;

  return (
    <div>
      <PageHeader
        title={title}
        description={subtitle}
        actions={
          canCreate && newHref ? (
            <Link
              href={newHref}
              className="fo-btn fo-btn-primary px-4 py-2 text-center text-sm"
            >
              + New {title.replace(/s$/, "")}
            </Link>
          ) : null
        }
      />

      <PageToolbar
        ariaLabel="List controls"
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
              Rows
              <select
                value={pageSize}
                onChange={(e) => setParams({ pageSize: e.target.value, page: "1" })}
                className="fo-input w-auto px-2 py-1.5 text-sm"
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>

            <details className="relative [&_summary::-webkit-details-marker]:hidden">
              <summary className="cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)]">
                Columns
              </summary>
              <div className="absolute right-0 z-50 mt-1 max-h-64 min-w-[12rem] overflow-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-md)]">
                {fieldNames.map((key) => {
                  const shown = effectiveFieldNames.includes(key);
                  return (
                    <label key={key} className="flex cursor-pointer items-center gap-2 px-2 py-1 text-sm hover:bg-[var(--surface-2)]">
                      <input
                        type="checkbox"
                        checked={shown}
                        onChange={(e) => toggleColumnVisibility(key, e.target.checked)}
                      />
                      {key}
                    </label>
                  );
                })}
              </div>
            </details>
          </>
        }
      >
        <input
          type="search"
          placeholder="Search by name…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="fo-input w-full max-w-md sm:w-80"
          aria-label="Search list"
        />
      </PageToolbar>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {canSubmit ? (
            <>
              <button
                type="button"
                disabled={bulkWorking || selectedIds.size === 0}
                onClick={() => runBulk("submit")}
                className="fo-btn px-3 py-1.5 text-sm disabled:opacity-50"
              >
                Submit selected
              </button>
              <button
                type="button"
                disabled={bulkWorking || selectedIds.size === 0}
                onClick={() => runBulk("cancel")}
                className="fo-btn px-3 py-1.5 text-sm disabled:opacity-50"
              >
                Cancel selected
              </button>
            </>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              disabled={bulkWorking || selectedIds.size === 0}
              onClick={() => runBulk("delete")}
              className="fo-btn px-3 py-1.5 text-sm disabled:opacity-50"
              style={{ borderColor: "var(--danger)", color: "var(--danger)" }}
            >
              Delete selected
            </button>
          ) : null}
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)] shadow-[var(--shadow)]">
          {error}
        </div>
      )}

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => String(r.name ?? "")}
        emptyMessage="No records found."
        loading={loading}
        loadingSkeletonRows={5}
        sortState={sortState}
        onSortColumn={onSortColumn}
        actionsColumn={{
          render: (row) => {
            const n = String(row.name ?? "");
            return (
              <RowActionsMenu
                editHref={`${rowHref(n)}?edit=1`}
                onPrint={() => void openErpPrint(doctype, n)}
                onDelete={() => void deleteOne(n)}
              />
            );
          },
        }}
        selection={{
          selectedIds,
          onToggle: toggleSel,
          onToggleAll: toggleAll,
          idFromRow: (r) => String(r.name ?? ""),
        }}
      />

      {totalPages != null && totalPages >= 1 && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-[var(--text-secondary)]">
            Page {page} of {Math.max(1, totalPages)}
            {total != null ? ` (${total} total)` : ""}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setParams({ page: String(Math.max(1, page - 1)) })}
              disabled={page <= 1}
              className="fo-btn px-3 py-1 text-sm disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setParams({ page: String(Math.min(totalPages, page + 1)) })}
              disabled={page >= totalPages}
              className="fo-btn px-3 py-1 text-sm disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {backHref ? (
        <div className="mt-6">
          <Link href={backHref} className="text-sm text-[var(--accent)] hover:underline">
            {backLabel ?? "← Back"}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export function ERPList(props: ERPListProps) {
  return (
    <PermissionProvider doctype={props.doctype}>
      <Suspense fallback={<ListSkeleton rows={5} />}>
        <ERPListInner {...props} />
      </Suspense>
    </PermissionProvider>
  );
}
