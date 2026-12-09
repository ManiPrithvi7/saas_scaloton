import { redirect } from "next/navigation";

type PageProps = { params: Promise<{ id: string }> };

export default async function AdminNewCustomDocTypeRedirect({ params }: PageProps) {
  const { id } = await params;
  redirect(`/dashboard/settings/custom-modules/${id}/doctypes/new`);
}
