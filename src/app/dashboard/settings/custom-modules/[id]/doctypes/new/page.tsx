import { notFound, redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { getCustomModule } from "@/lib/modules/custom-modules";
import { orgIdFromSession } from "@/lib/settings/org-context";

type PageProps = { params: Promise<{ id: string }> };

export default async function NewCustomDocTypeRedirect({ params }: PageProps) {
  const { id } = await params;
  const session = await getAppSession();
  if (!session) notFound();

  const customModule = await getCustomModule(id, orgIdFromSession(session) ?? "org_default");
  if (!customModule) notFound();

  redirect(
    `/dashboard/settings/modules/${encodeURIComponent(customModule.slug)}/entities/new`
  );
}
