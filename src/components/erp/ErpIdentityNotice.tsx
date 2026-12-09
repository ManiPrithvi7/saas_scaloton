/**
 * For a page that lists something it can only learn from ERPNext, when the signed-in
 * account has no API key pair to ask with. Not an error state: the login worked, the
 * session is valid, and the settings that change this live elsewhere, so the page
 * renders the gap instead of throwing.
 */
export function ErpIdentityNotice({ children }: { children?: React.ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-sm)] border border-[var(--warning)] bg-[var(--warning-bg)] px-4 py-3 text-[12.5px] leading-relaxed text-[var(--warning)]"
    >
      {children ??
        "This account has no ERPNext API credentials, so nothing stored in the ERP can be listed here."}
    </div>
  );
}
