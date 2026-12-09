"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { erpFetch } from "@/lib/erpnext/erp-fetch";

interface FileRow {
  name: string;
  file_name?: string;
  file_url?: string;
  is_private?: number | boolean;
}

function buildFileHref(fileUrl?: string): string | null {
  if (!fileUrl) return null;
  return `/api/erpnext/file-proxy?path=${encodeURIComponent(fileUrl)}`;
}

export function AttachmentsPanel({
  doctype,
  docname,
  canMutate,
}: {
  doctype: string;
  docname: string;
  /** When false, hide upload/delete (e.g. submitted/cancelled docs) */
  canMutate: boolean;
}) {
  const [files, setFiles] = useState<FileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await erpFetch(
        `/api/erpnext/document-attachments?doctype=${encodeURIComponent(doctype)}&docname=${encodeURIComponent(docname)}`
      );
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Could not load attachments");
      setFiles(Array.isArray(j.data) ? j.data : []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [doctype, docname]);

  useEffect(() => {
    void load();
  }, [load]);

  const onPickFile = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file || !canMutate) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("doctype", doctype);
      fd.append("docname", docname);
      const res = await erpFetch("/api/erpnext/upload", {
        method: "POST",
        body: fd,
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Upload failed");
      toast.success("File uploaded");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const remove = async (fileId: string) => {
    if (!canMutate) return;
    if (!confirm("Remove this attachment?")) return;
    try {
      const res = await erpFetch(`/api/erpnext/attachment/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error ?? "Delete failed");
      toast.success("Attachment removed");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="mb-10 fo-card p-4">
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
          Attachments
        </h2>
        {canMutate ? (
          <label className="inline-flex cursor-pointer items-center fo-btn px-3 py-1.5 text-sm font-medium">
            {uploading ? "Uploading…" : "Upload file"}
            <input
              type="file"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => void onPickFile(e.target.files)}
            />
          </label>
        ) : (
          <p className="text-xs text-[var(--text-tertiary)]">Read-only while submitted/cancelled.</p>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-[var(--text-tertiary)]">Loading…</p>
      ) : files.length === 0 ? (
        <p className="text-sm text-[var(--text-tertiary)]">No attachments yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {files.map((f) => (
            <li key={f.name} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="font-medium text-[var(--text-primary)]">{f.file_name ?? f.name}</span>
              <div className="flex items-center gap-2">
                {buildFileHref(f.file_url) ? (
                  <a
                    href={buildFileHref(f.file_url) ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--accent)] hover:underline"
                  >
                    Open
                  </a>
                ) : null}
                {canMutate ? (
                  <button
                    type="button"
                    onClick={() => void remove(f.name)}
                    className="text-[var(--danger)] hover:underline"
                  >
                    Delete
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
