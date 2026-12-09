"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";

type Ctx = {
  /** Register whether the current view has unsaved edits (any doc form). */
  setDirty: (dirty: boolean) => void;
  /** Programmatic navigation after user confirms (or when not dirty). */
  pushWithGuard: (href: string) => void;
};

const UnsavedChangesContext = createContext<Ctx | null>(null);

const MESSAGE = "You have unsaved changes. Leave this page?";

/**
 * Soft-navigation guard for App Router: internal `<Link>` clicks do not fire
 * `beforeunload`. We capture same-origin navigations and confirm when dirty.
 */
export function UnsavedChangesProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const dirtyRef = useRef(false);
  const [, bump] = useState(0);
  const setDirty = useCallback((d: boolean) => {
    dirtyRef.current = d;
    bump((x) => x + 1);
  }, []);

  const pushWithGuard = useCallback(
    (href: string) => {
      if (dirtyRef.current && typeof window !== "undefined") {
        if (!window.confirm(MESSAGE)) return;
      }
      router.push(href);
    },
    [router]
  );

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented) return;
      const el = (e.target as Element | null)?.closest?.("a[href]");
      if (!el || !(el instanceof HTMLAnchorElement)) return;
      if (el.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = el.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      if (href.startsWith("mailto:") || href.startsWith("tel:")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.origin);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!window.confirm(MESSAGE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const value = useMemo(() => ({ setDirty, pushWithGuard }), [setDirty, pushWithGuard]);

  return <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>;
}

export function useUnsavedChanges(): Ctx {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) {
    return {
      setDirty: () => {},
      pushWithGuard: (href: string) => {
        if (typeof window !== "undefined") window.location.href = href;
      },
    };
  }
  return ctx;
}
