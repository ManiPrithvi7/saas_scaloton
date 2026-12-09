import { redirect } from "next/navigation";

type PageProps = { params: Promise<{ id: string }> };

export default async function AdminEditCustomModuleRedirect({ params }: PageProps) {
  const { id } = await params;
  redirect(`/dashboard/settings/custom-modules/${id}`);
}
