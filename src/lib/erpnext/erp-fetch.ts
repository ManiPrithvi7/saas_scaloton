"use client";

import { toast } from "sonner";

export interface ErpFetchOptions extends RequestInit {
  /** When false, skip 401 toast (default true) */
  notifyOn401?: boolean;
}

/**
 * Fetch wrapper for `/api/erpnext/*` calls from the browser.
 * Surfaces session expiry instead of failing silently.
 */
export async function erpFetch(input: string | URL, init?: ErpFetchOptions): Promise<Response> {
  const { notifyOn401 = true, ...rest } = init ?? {};
  const res = await fetch(input, { credentials: "same-origin", ...rest });
  if (res.status === 401 && notifyOn401 && typeof window !== "undefined") {
    const sessionRes = await fetch("/api/auth/session", { credentials: "same-origin" });
    const session = (await sessionRes.json().catch(() => null)) as {
      user?: { id?: string; email?: string | null };
    } | null;
    const signedIn = Boolean(session?.user?.id ?? session?.user?.email);
    if (!signedIn) {
      toast.error("Session expired — sign in again to keep working.");
      setTimeout(() => {
        window.location.href = "/";
      }, 1500);
    }
  }
  return res;
}
