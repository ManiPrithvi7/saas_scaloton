import { getAppSession } from "@/lib/auth";
import { ModuleSettings } from "@/components/settings/ModuleSettings";
import { listSettingsModules } from "@/lib/settings/settings-tree";

export default async function ModulesSettingsPage() {
  const session = await getAppSession();
  const modules = await listSettingsModules(session!);

  return <ModuleSettings modules={modules} />;
}
