import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getErpCredentialState } from "@/lib/users/credential-state";

/** GET /api/erpnext/credentials — provisioning state for the signed-in user. */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const userId = session.user.id ?? session.user.email ?? "anonymous";
  const state = await getErpCredentialState(userId);
  return NextResponse.json({ state, canUseErp: state === "provisioned" });
}
