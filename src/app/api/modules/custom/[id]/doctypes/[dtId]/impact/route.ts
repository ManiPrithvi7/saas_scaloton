import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isPostgresStoreEnabled } from "@/lib/users/db";
import { getERPNextClientForSession } from "@/lib/erpnext/client";
import { countFieldUsage } from "@/lib/erpnext/doctype-sync";
import { getCustomModule } from "@/lib/modules/custom-modules";
import { orgIdFromSessionOrDefault, requireSession } from "@/lib/modules/api-auth";
import { orgIdFromSession } from "@/lib/settings/org-context";
import { parseFieldSchema, type FieldImpact } from "@/types/custom-module";

type RouteParams = { params: Promise<{ id: string; dtId: string }> };

/**
 * Row counts behind every published field, so the builder can say how much a rename or removal
 * touches. Keyed by field id because that is the only thing that survives a rename.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const session = await requireSession(request);
  if (session instanceof NextResponse) return session;

  if (!isPostgresStoreEnabled()) return NextResponse.json({});

  const { id, dtId } = await params;
  const orgId = orgIdFromSession(session) ?? orgIdFromSessionOrDefault(session);
  const module = await getCustomModule(id, orgId);
  if (!module) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const doctype = module.doctypes.find((d) => d.id === dtId);
  if (!doctype) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!doctype.erpnextDoctype) return NextResponse.json({});

  const client = await getERPNextClientForSession(session);
  const impact: FieldImpact = {};

  for (const entry of parseFieldSchema(doctype.fieldSchema)) {
    if (entry.type === "table") {
      if (!entry.childDoctype) continue;
      for (const child of entry.fields ?? []) {
        impact[child.id] = await countFieldUsage(client, entry.childDoctype, child.name, doctype.erpnextDoctype);
      }
      impact[entry.id] = await countFieldUsage(client, entry.childDoctype, "name", doctype.erpnextDoctype);
      continue;
    }
    impact[entry.id] = await countFieldUsage(client, doctype.erpnextDoctype, entry.name);
  }

  return NextResponse.json(impact);
}
