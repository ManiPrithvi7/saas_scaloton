import { redirect } from "next/navigation";
import { getAppSession } from "@/lib/auth";
import { validateNameParam } from "@/lib/erpnext/validate-params";
import { ReserveReleaseView } from "@/components/reserves/ReserveReleaseView";

export default async function ReserveReleasePage({ params }: { params: Promise<{ name: string }> }) {
  const session = await getAppSession();
  if (!session) redirect("/");

  const { name } = await params;
  const checked = validateNameParam(decodeURIComponent(name));
  if (!checked.ok) redirect("/dashboard/board");

  return <ReserveReleaseView name={checked.name} />;
}
