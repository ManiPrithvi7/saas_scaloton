import { getAppSession } from "@/lib/auth";
import { AssistantView } from "@/components/assistant/AssistantView";

/**
 * AI Assistant page. Auth is enforced by the dashboard layout; the session is
 * read only to personalize the greeting (name is nullable — the view falls back).
 */
export default async function AssistantPage() {
  const session = await getAppSession();
  const name = session?.user?.name ?? null;
  return <AssistantView name={name} />;
}
