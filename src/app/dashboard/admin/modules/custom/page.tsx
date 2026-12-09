import { redirect } from "next/navigation";

export default function AdminCustomModulesRedirect() {
  redirect("/dashboard/settings/custom-modules");
}
