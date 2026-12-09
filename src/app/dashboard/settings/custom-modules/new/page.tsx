import { redirect } from "next/navigation";

export default function NewCustomModuleRedirect() {
  redirect("/dashboard/settings/modules/new");
}
