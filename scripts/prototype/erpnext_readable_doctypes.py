"""
Prototype: one-request readable-DocType probe that preserves Frappe's own
permission evaluation.

Install target (a reviewed step on the ERP host, NOT performed by this repo):
    <app>/api/readable_doctypes.py
    -> callable at /api/method/<app>.api.readable_doctypes.readable_doctypes

Why this shape:
  - It runs as frappe.session.user, the principal the request already
    authenticated as. It cannot be told to evaluate someone else's permissions,
    so it is not an impersonation or enumeration primitive.
  - It calls frappe.has_permission(), the same function the Desk and the REST
    API use, so role permissions, User Permissions, DocPerm rows, if_owner
    rules and permission hooks all apply unchanged.
  - It never passes ignore_permissions and never reads tabDocPerm directly,
    because reading rules is not the same as evaluating them.
  - Guest is rejected; the method is for an authenticated app identity only.
"""

import frappe

MAX_DOCTYPES = 1000


@frappe.whitelist(methods=["POST"])
def readable_doctypes(doctypes=None):
    user = frappe.session.user
    if not user or user == "Guest":
        frappe.throw("Not permitted", frappe.PermissionError)

    if doctypes is None:
        doctypes = frappe.get_all(
            "DocType",
            filters=[
                ["istable", "=", 0],
                ["issingle", "=", 0],
                ["module", "is", "set"],
            ],
            pluck="name",
            order_by="name asc",
            limit_page_length=0,
        )

    if not isinstance(doctypes, (list, tuple)):
        frappe.throw("doctypes must be a list of DocType names", frappe.ValidationError)
    if len(doctypes) > MAX_DOCTYPES:
        frappe.throw(
            "doctypes must contain at most %s names" % MAX_DOCTYPES,
            frappe.ValidationError,
        )

    names = []
    seen = set()
    for dt in doctypes:
        if not isinstance(dt, str) or not dt or dt in seen:
            continue
        seen.add(dt)
        names.append(dt)

    allowed = [dt for dt in names if frappe.has_permission(dt, "read")]

    return {
        "user": user,
        "checked": len(names),
        "count": len(allowed),
        "allowed": allowed,
    }
