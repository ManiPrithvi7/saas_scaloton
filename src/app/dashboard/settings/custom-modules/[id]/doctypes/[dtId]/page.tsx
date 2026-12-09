import { notFound, redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getCustomModule } from "@/lib/modules/custom-modules";
import { orgIdFromSession } from "@/lib/settings/org-context";

type PageProps = { params: Promise<{ id: string; dtId: string }> };

export default async function CustomDocTypeRedirect({ params }: PageProps) {
  const { id, dtId } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const customModule = await getCustomModule(id, orgIdFromSession(session) ?? "org_default");
  if (!customModule) notFound();

  const doctype = customModule.doctypes.find((d) => d.id === dtId);
  if (!doctype) notFound();

  redirect(
    `/dashboard/settings/modules/${encodeURIComponent(customModule.slug)}/entities/${encodeURIComponent(doctype.slug)}/fields`
  );
}
