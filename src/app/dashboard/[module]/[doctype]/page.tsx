import { redirect, notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { DocListView } from "@/components/erp";
import { CORE_STATIC_PARAMS } from "@/lib/erpnext/core-doc-routes";
import { resolveDocRoute } from "@/lib/erpnext/resolve-route";

export async function generateStaticParams() {
  return CORE_STATIC_PARAMS;
}

export default async function DynamicDocListPage({
  params,
}: {
  params: Promise<{ module: string; doctype: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");

  const { module, doctype } = await params;
  const resolved = await resolveDocRoute(session, module, doctype);
  if (!resolved) notFound();

  return <DocListView {...resolved} />;
}
