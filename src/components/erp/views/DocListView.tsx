"use client";

import { ERPList } from "../ERPList";
import { ErpErrorBoundary } from "../ErpErrorBoundary";
import type { ResolvedDocRoute } from "@/lib/erpnext/resolve-route";

export type DocListViewProps = ResolvedDocRoute;

export function DocListView({
  doctype,
  listTitle,
  listSubtitle,
  newHref,
  moduleHref,
  moduleLabel,
  moduleSlug,
  doctypeSlug,
  listFields,
}: DocListViewProps) {
  return (
    <ErpErrorBoundary fallbackTitle={`Could not load ${listTitle}`}>
      <ERPList
        doctype={doctype}
        title={listTitle}
        subtitle={listSubtitle}
        newHref={newHref}
        moduleSlug={moduleSlug}
        doctypeSlug={doctypeSlug}
        listFieldNames={listFields}
        backHref={moduleHref}
        backLabel={`← Back to ${moduleLabel}`}
      />
    </ErpErrorBoundary>
  );
}
