import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { erpErrorResponse, requireAuth } from "@/lib/erpnext/api-handler";
import { getModuleRegistryForSession } from "@/lib/erpnext/module-registry";

/**
 * GET /api/erpnext/modules
 * Returns the per-user module registry (DocType meta grouped by module).
 */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const registry = await getModuleRegistryForSession(session);
    return NextResponse.json(registry, {
      headers: registry.degraded ? { "X-Registry-Degraded": "true" } : undefined,
    });
  } catch (err) {
    const mapped = erpErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}
