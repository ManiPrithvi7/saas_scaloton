export const ORG_SCOPED_USER_LINK_DOCTYPE = "User";

/**
 * `User` link fields list this organization's members instead of every ERP user, so
 * option caches are keyed per org. This predicate has to live apart from
 * lib/team/org-member-users: that module loads Prisma at import time, and client
 * components such as ERPForm need only this comparison.
 */
export function isOrgScopedUserLink(doctype: string): boolean {
  return doctype.trim() === ORG_SCOPED_USER_LINK_DOCTYPE;
}
