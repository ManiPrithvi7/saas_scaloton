import { redirect } from "next/navigation";

type PageProps = { params: Promise<{ id: string; dtId: string }> };

export default async function AdminEditCustomDocTypeRedirect({ params }: PageProps) {
  const { id, dtId } = await params;
  redirect(`/dashboard/settings/custom-modules/${id}/doctypes/${dtId}`);
}
