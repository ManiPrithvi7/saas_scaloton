import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { requireAuth } from "@/lib/erpnext/api-handler";
import { getERPNextClientForSession } from "@/lib/erpnext/client";
import { guardDoctypeAndNameForSession } from "@/lib/erpnext/guard-doctype";

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const guarded = await guardDoctypeAndNameForSession(
    request.nextUrl.searchParams.get("doctype"),
    request.nextUrl.searchParams.get("name"),
    session
  );
  if (guarded instanceof NextResponse) return guarded;

  try {
    const client = await getERPNextClientForSession(session);
    const raw = await client.postMethodPath<unknown>(
      "frappe.desk.form.load.get_document_links",
      { doctype: guarded.doctype, name: guarded.name }
    );
    const groups = normalizeLinks(raw);
    return NextResponse.json({ groups });
  } catch {
    const groups = await fallbackLinks(guarded.doctype, guarded.name, session);
    return NextResponse.json({ groups });
  }
}

async function fallbackLinks(
  doctype: string,
  name: string,
  session: Session
): Promise<{ doctype: string; count: number; items: { name: string; title?: string }[] }[]> {
  try {
    const client = await getERPNextClientForSession(session);
    const meta = await client.getDoctypeMeta<{
      fields?: { fieldname: string; fieldtype: string; options?: string }[];
    }>(doctype);
    const linkFields = (meta?.fields ?? []).filter(
      (f) =>
        (f.fieldtype === "Link" || f.fieldtype === "Dynamic Link") &&
        f.options &&
        f.options !== doctype
    );
    const results = await Promise.allSettled(
      linkFields.map(async (f) => {
        if (f.fieldtype === "Dynamic Link") return [];
        const linkedDoctype = f.options!;
        const res = await client.list<{ name: string }>(linkedDoctype, {
          fields: ["name"],
          filters: [[f.fieldname, "=", name]],
          limit_page_length: 50,
        });
        return res.data.map((r) => ({ name: r.name }));
      })
    );
    return results
      .map((r, i) => {
        if (r.status !== "fulfilled") return null;
        const items = r.value;
        if (items.length === 0) return null;
        return { doctype: linkFields[i].options!, count: items.length, items };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  } catch {
    return [];
  }
}

function normalizeLinks(raw: unknown): { doctype: string; count: number; items: { name: string; title?: string }[] }[] {
  if (!raw || typeof raw !== "object") return [];
  const entries = Object.entries(raw as Record<string, unknown>);
  return entries.map(([doctype, val]) => {
    const items = Array.isArray(val)
      ? val.map((row) => {
          if (typeof row === "string") return { name: row };
          const r = row as { name?: string; title?: string };
          return { name: String(r.name ?? ""), title: r.title ? String(r.title) : undefined };
        })
      : [];
    return { doctype, count: items.length, items: items.filter((i) => i.name) };
  });
}
