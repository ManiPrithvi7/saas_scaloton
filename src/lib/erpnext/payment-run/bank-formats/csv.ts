/** Minimal CSV serialization shared by bank-file adapters. */

function escapeCell(value: string | number): string {
  const s = String(value ?? "");
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(headers: string[], rows: (string | number)[][]): string {
  const lines = [headers.map(escapeCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(","));
  }
  // CRLF line endings: most Indian corporate-banking CMS portals expect them.
  return lines.join("\r\n") + "\r\n";
}

export function formatAmount(amount: number): string {
  return amount.toFixed(2);
}

export function formatDateDdMmYyyy(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}
