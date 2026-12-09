import type { ErpDocument } from "@/types/erpnext-meta";

/**
 * Evaluates Frappe-style `depends_on` / `eval:` expressions (subset).
 * Supports: &&, ||, !, parentheses, doc.field, doc.field == / != / > / < / >= / <=,
 * string and number literals. Unknown constructs default to **visible (true)** so
 * fields are not accidentally hidden.
 */
export function evaluateDependsOn(expr: string | null | undefined, doc: ErpDocument): boolean {
  if (expr == null || String(expr).trim() === "") return true;
  const s = String(expr).trim();
  const evalPrefix = "eval:";
  if (!s.startsWith(evalPrefix)) {
    return true;
  }
  const inner = s.slice(evalPrefix.length).trim();
  try {
    return evalBooleanExpr(inner, doc);
  } catch {
    return true;
  }
}

function evalBooleanExpr(expr: string, doc: ErpDocument): boolean {
  const trimmed = expr.trim();
  if (trimmed === "") return true;

  // Parentheses wrapper
  if (trimmed.startsWith("(")) {
    const end = findMatchingParen(trimmed, 0);
    if (end === trimmed.length - 1) {
      return evalBooleanExpr(trimmed.slice(1, -1), doc);
    }
  }

  const andParts = splitTopLevel(trimmed, "&&");
  if (andParts.length > 1) {
    return andParts.every((p) => evalBooleanExpr(p.trim(), doc));
  }

  const orParts = splitTopLevel(trimmed, "||");
  if (orParts.length > 1) {
    return orParts.some((p) => evalBooleanExpr(p.trim(), doc));
  }

  return evalAtom(trimmed, doc);
}

function splitTopLevel(s: string, op: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if (depth === 0 && s.slice(i, i + op.length) === op) {
      out.push(buf);
      buf = "";
      i += op.length;
      continue;
    }
    buf += c;
    i++;
  }
  out.push(buf);
  return out.map((x) => x.trim()).filter((x) => x.length > 0);
}

function findMatchingParen(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === "(") depth++;
    if (s[i] === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function evalAtom(expr: string, doc: ErpDocument): boolean {
  const e = expr.trim();
  if (e === "true") return true;
  if (e === "false") return false;

  if (e.startsWith("!")) {
    return !evalAtom(e.slice(1).trim(), doc);
  }

  const cmp = /^(doc\.[a-zA-Z0-9_]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(e);

  if (cmp) {
    const fieldPath = cmp[1];
    const op = cmp[2];
    const rhsRaw = cmp[3].trim();
    const field = fieldPath.replace(/^doc\./, "");
    const lhs = doc[field];
    const rhs = parseRhs(rhsRaw);
    return compare(lhs, rhs, op);
  }

  const docOnly = /^doc\.([a-zA-Z0-9_]+)$/.exec(e);
  if (docOnly) {
    return truthy(doc[docOnly[1]]);
  }

  return true;
}

function compare(lhs: unknown, rhs: unknown, op: string): boolean {
  switch (op) {
    case "==":
      return valuesEqual(lhs, rhs);
    case "!=":
      return !valuesEqual(lhs, rhs);
    case ">":
      return num(lhs) > num(rhs);
    case "<":
      return num(lhs) < num(rhs);
    case ">=":
      return num(lhs) >= num(rhs);
    case "<=":
      return num(lhs) <= num(rhs);
    default:
      return true;
  }
}

function num(v: unknown): number {
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return Number.NaN;
}

function parseRhs(raw: string): unknown {
  const t = raw.trim();
  if (t === "true" || t === "__islocal") return true;
  if (t === "false") return false;
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  return String(a) === String(b);
}

function truthy(v: unknown): boolean {
  if (v === false || v === 0 || v === "0" || v === null || v === undefined) return false;
  if (typeof v === "string" && v.trim() === "") return false;
  return Boolean(v);
}
