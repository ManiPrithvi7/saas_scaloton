"use client";

import { DocDetail } from "../DocDetail";
import { ErpErrorBoundary } from "../ErpErrorBoundary";
import type { ResolvedDocRoute } from "@/lib/erpnext/resolve-route";

export type DocComplianceFlags = {
  eInvoicing: boolean;
  eWayBill: boolean;
};

export type DocDetailViewProps = ResolvedDocRoute & {
  name: string;
  compliance?: DocComplianceFlags;
  orgLinkCacheScope?: string;
};

export function DocDetailView({
  doctype,
  name,
  listHref,
  moduleLabel,
  moduleHref,
  doctypeLabel,
  hiddenFields,
  sectionOrder,
  compliance,
  orgLinkCacheScope,
}: DocDetailViewProps) {
  return (
    <ErpErrorBoundary fallbackTitle={`${doctypeLabel} page error`}>
      <DocDetail
        doctype={doctype}
        name={name}
        listHref={listHref}
        moduleLabel={moduleLabel}
        moduleHref={moduleHref}
        doctypeLabel={doctypeLabel}
        hiddenFieldNames={hiddenFields}
        sectionOrder={sectionOrder}
        compliance={compliance}
        orgLinkCacheScope={orgLinkCacheScope}
      />
    </ErpErrorBoundary>
  );
}
