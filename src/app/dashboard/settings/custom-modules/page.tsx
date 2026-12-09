import { redirect } from "next/navigation";

export default function CustomModulesListRedirect() {
  redirect("/dashboard/settings/modules");
}
