import { redirect, notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { DocDetailView } from "@/components/erp";
import { CORE_STATIC_PARAMS } from "@/lib/erpnext/core-doc-routes";
import { resolveDocRoute } from "@/lib/erpnext/resolve-route";
import { isReservedSlug } from "@/lib/erpnext/slugs";
import { getOrgAccountingPreferences } from "@/lib/settings/accounting-preferences";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { orgUserLinkCacheScope } from "@/lib/team/org-member-users";

export async function generateStaticParams() {
  return [];
}

export default async function DynamicDocDetailPage({
  params,
}: {
  params: Promise<{ module: string; doctype: string; id: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const { module, doctype, id } = await params;
  if (!id || isReservedSlug(id)) notFound();

  const resolved = await resolveDocRoute(session, module, doctype);
  if (!resolved) notFound();

  const orgId = orgIdFromSession(session) ?? "org_default";
  const prefs = await getOrgAccountingPreferences(orgId);
  const compliance = {
    eInvoicing: Boolean(prefs.enableEInvoicing),
    eWayBill: Boolean(prefs.enableEWayBill),
  };

  return (
    <DocDetailView
      {...resolved}
      name={decodeURIComponent(id)}
      compliance={compliance}
      orgLinkCacheScope={orgUserLinkCacheScope(session)}
    />
  );
}
