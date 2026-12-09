import { redirect, notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { DocCreateView } from "@/components/erp";
import { CORE_STATIC_PARAMS } from "@/lib/erpnext/core-doc-routes";
import { loadCreateFormData } from "@/lib/erpnext/form-select-options";
import { resolveDocRoute } from "@/lib/erpnext/resolve-route";
import { orgUserLinkCacheScope } from "@/lib/team/org-member-users";

export async function generateStaticParams() {
  return CORE_STATIC_PARAMS;
}

export default async function DynamicDocCreatePage({
  params,
}: {
  params: Promise<{ module: string; doctype: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const { module, doctype } = await params;
  const resolved = await resolveDocRoute(session, module, doctype);
  if (!resolved) notFound();

  const formData = await loadCreateFormData(
    session,
    resolved.doctype,
    (resolved.defaultValues as Record<string, unknown> | null) ?? {}
  );

  return (
    <DocCreateView
      {...resolved}
      initialMeta={formData.meta}
      initialDoc={formData.doc}
      fieldOptions={formData.fieldOptions}
      childFieldOptions={formData.childFieldOptions}
      orgLinkCacheScope={orgUserLinkCacheScope(session)}
    />
  );
}
