"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { DoctypePermissions } from "@/lib/auth/permissions";
import { erpFetch } from "@/lib/erpnext/erp-fetch";

type PermissionContextValue = {
  loading: boolean;
  permissions: DoctypePermissions | null;
  canRead: boolean;
  canWrite: boolean;
  canCreate: boolean;
  canDelete: boolean;
  canSubmit: boolean;
};

const DENY_ALL: DoctypePermissions = {
  read: false,
  write: false,
  create: false,
  delete: false,
  submit: false,
};

/** When permissions API is unavailable, allow list/create UI (ERPNext still enforces server-side). */
const FALLBACK_UI: DoctypePermissions = {
  read: true,
  write: true,
  create: true,
  delete: false,
  submit: false,
};

function isDoctypePermissions(data: unknown): data is DoctypePermissions {
  return (
    typeof data === "object" &&
    data !== null &&
    typeof (data as DoctypePermissions).read === "boolean" &&
    typeof (data as DoctypePermissions).create === "boolean"
  );
}

const PermissionContext = createContext<PermissionContextValue>({
  loading: true,
  permissions: null,
  canRead: false,
  canWrite: false,
  canCreate: false,
  canDelete: false,
  canSubmit: false,
});

export function PermissionProvider({
  doctype,
  children,
}: {
  doctype: string;
  children: ReactNode;
}) {
  const [loading, setLoading] = useState(true);
  const [permissions, setPermissions] = useState<DoctypePermissions | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void erpFetch(`/api/erpnext/permissions?doctype=${encodeURIComponent(doctype)}`, {
      notifyOn401: false,
    })
      .then(async (r) => {
        const data: unknown = await r.json();
        if (!cancelled) {
          setPermissions(isDoctypePermissions(data) ? data : FALLBACK_UI);
        }
      })
      .catch(() => {
        if (!cancelled) setPermissions(FALLBACK_UI);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [doctype]);

  const perms = loading ? FALLBACK_UI : (permissions ?? FALLBACK_UI);
  const value: PermissionContextValue = {
    loading,
    permissions: perms,
    canRead: perms.read,
    canWrite: perms.write,
    canCreate: perms.create,
    canDelete: perms.delete,
    canSubmit: perms.submit,
  };

  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
}

export function usePermissions() {
  return useContext(PermissionContext);
}
