import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import { assertPermittedDoctypeForSession } from "@/lib/erpnext/permitted-doctypes";
import { validateDoctypeParam, validateNameParam } from "@/lib/erpnext/validate-params";

export async function guardDoctypeForSession(doctype: string | null, session: Session) {
  const dt = validateDoctypeParam(doctype);
  if (!dt.ok) return NextResponse.json({ error: dt.error }, { status: dt.status });
  const permitted = await assertPermittedDoctypeForSession(session, dt.doctype);
  if (!permitted.ok) return NextResponse.json({ error: permitted.error }, { status: permitted.status });
  return { doctype: permitted.doctype };
}

export async function guardDoctypeAndNameForSession(
  doctype: string | null,
  name: string | null,
  session: Session
) {
  const dt = await guardDoctypeForSession(doctype, session);
  if (dt instanceof NextResponse) return dt;
  const nm = validateNameParam(name);
  if (!nm.ok) return NextResponse.json({ error: nm.error }, { status: nm.status });
  return { doctype: dt.doctype, name: nm.name };
}
