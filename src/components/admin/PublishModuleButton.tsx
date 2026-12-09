"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type ChildResult = {
  childDoctype: string;
  status: "created" | "updated" | "unchanged";
  adds: string[];
};

type DocResult = {
  id: string;
  name: string;
  ok: boolean;
  status: "published" | "unchanged" | "failed";
  error?: string;
  adds: string[];
  renames: { from: string; to: string }[];
  removes: string[];
  retypes: { fieldname: string; from: string; to: string }[];
  children: ChildResult[];
  rowsCopied: number;
  rowsFailed: number;
};

function changes(r: DocResult): string {
  const parts: string[] = [];
  if (r.adds.length) parts.push(`added ${r.adds.join(", ")}`);
  if (r.renames.length) parts.push(`renamed ${r.renames.map((x) => `${x.from}→${x.to}`).join(", ")}`);
  if (r.retypes.length) parts.push(`retyped ${r.retypes.map((x) => x.fieldname).join(", ")}`);
  if (r.removes.length) parts.push(`dropped ${r.removes.join(", ")}`);
  for (const child of r.children) {
    if (child.status !== "unchanged") {
      parts.push(`${child.childDoctype}: ${child.status}${child.adds.length ? ` (${child.adds.join(", ")})` : ""}`);
    }
  }
  if (r.rowsCopied) parts.push(`${r.rowsCopied} value${r.rowsCopied === 1 ? "" : "s"} copied`);
  if (r.rowsFailed) parts.push(`${r.rowsFailed} row${r.rowsFailed === 1 ? "" : "s"} could not be copied`);
  return parts.join(" · ");
}

export function PublishModuleButton({ moduleId }: { moduleId: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<DocResult[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const publish = async () => {
    setLoading(true);
    setMessage(null);
    setResults(null);
    try {
      const res = await fetch(`/api/modules/custom/${moduleId}/publish`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: DocResult[];
        error?: string;
      };
      if (res.status === 401 || res.status === 403 || !Array.isArray(data.results)) {
        setMessage(data.error ?? "Publish failed");
      } else {
        setResults(data.results);
        if (data.error) setMessage(data.error);
      }
      router.refresh();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2">
      <button type="button" className="fo-btn fo-btn-primary" disabled={loading} onClick={publish}>
        {loading ? "Publishing…" : "Publish to ERPNext"}
      </button>

      {message && <p className="text-sm text-red-700">{message}</p>}

      {results?.map((r) => (
        <div
          key={r.id}
          className={`text-sm border rounded-[var(--radius-sm)] px-3 py-2 ${
            r.status === "failed"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-secondary)]"
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="font-medium">{r.name}</span>
            <span className="text-xs uppercase tracking-wide">{r.status}</span>
          </div>
          {r.error ? <p className="mt-1 text-xs">{r.error}</p> : null}
          {!r.error && r.status === "unchanged" ? (
            <p className="text-xs">Already in sync — nothing written.</p>
          ) : null}
          {!r.error && r.status === "published" ? (
            <p className="mt-1 text-xs">{changes(r) || "Published"}</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}
