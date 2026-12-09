import { redirect } from "next/navigation";

/** Entity configuration now lives inside the module it belongs to. */
export default function DocTypesSettingsRedirect() {
  redirect("/dashboard/settings/modules");
}
