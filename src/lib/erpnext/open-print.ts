"use client";

import { toast } from "sonner";
import { erpFetch } from "@/lib/erpnext/erp-fetch";

function printPdfBlob(blob: Blob): void {
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  iframe.title = "Print";
  iframe.src = blobUrl;

  const cleanup = () => {
    URL.revokeObjectURL(blobUrl);
    iframe.remove();
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.open(blobUrl, "_blank");
    }
    // ponytail: revoke after print dialog closes is ideal; 60s is safe ceiling
    setTimeout(cleanup, 60_000);
  };

  document.body.appendChild(iframe);
}

export async function openErpPrint(doctype: string, name: string, format?: string): Promise<void> {
  const params = new URLSearchParams({ doctype, name });
  if (format) params.set("format", format);
  try {
    const res = await erpFetch(`/api/erpnext/print?${params}`);
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(j?.error ?? "Print failed");
    }
    const blob = await res.blob();
    if (!blob.type.includes("pdf") && blob.size < 5) {
      throw new Error("Print failed: empty response");
    }
    printPdfBlob(blob);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
  }
}
