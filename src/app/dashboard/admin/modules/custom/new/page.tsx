import { redirect } from "next/navigation";

export default function AdminNewCustomModuleRedirect() {
  redirect("/dashboard/settings/custom-modules/new");
}
