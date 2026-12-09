import { DocCreate } from "../DocCreate";
import type { FormFieldOptions } from "@/lib/erpnext/form-select-options";
import type { ResolvedDocRoute } from "@/lib/erpnext/resolve-route";
import type { DoctypeMeta, ErpDocument } from "@/types/erpnext-meta";

export type DocCreateViewProps = ResolvedDocRoute & {
  initialMeta?: DoctypeMeta;
  initialDoc?: ErpDocument;
  fieldOptions?: FormFieldOptions;
  childFieldOptions?: Record<string, FormFieldOptions>;
  orgLinkCacheScope?: string;
};

export function DocCreateView({
  doctype,
  listHref,
  moduleLabel,
  moduleHref,
  doctypeLabel,
  defaultValues,
  hiddenFields,
  sectionOrder,
  initialMeta,
  initialDoc,
  fieldOptions,
  childFieldOptions,
  orgLinkCacheScope,
}: DocCreateViewProps) {
  return (
    <DocCreate
      doctype={doctype}
      listHref={listHref}
      moduleLabel={moduleLabel}
      moduleHref={moduleHref}
      doctypeLabel={doctypeLabel}
      initialOverrides={defaultValues ?? undefined}
      hiddenFieldNames={hiddenFields}
      sectionOrder={sectionOrder}
      initialMeta={initialMeta}
      initialDoc={initialDoc}
      fieldOptions={fieldOptions}
      childFieldOptions={childFieldOptions}
      orgLinkCacheScope={orgLinkCacheScope}
    />
  );
}
