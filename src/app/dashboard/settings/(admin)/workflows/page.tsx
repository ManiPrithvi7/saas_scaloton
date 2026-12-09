import { getAppSession } from "@/lib/auth";
import { WorkflowList } from "@/components/settings/WorkflowList";
import { orgIdFromSessionOrDefault } from "@/lib/modules/api-auth";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { listWorkflows } from "@/lib/workflow/authoring";

export default async function WorkflowsSettingsPage() {
  const session = await getAppSession();
  const orgId = orgIdFromSessionOrDefault(session!);
  const workflows = isPostgresStoreEnabled() ? await listWorkflows(orgId) : [];

  return <WorkflowList workflows={workflows} />;
}
