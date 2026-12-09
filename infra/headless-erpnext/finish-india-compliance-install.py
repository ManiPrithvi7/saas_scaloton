"""Complete an interrupted `india_compliance` install on PostgreSQL 16.

Frappe 16.20.0's `create_desktop_icons_from_installed_apps()` calls
`frappe.db.exists("Desktop Icon", [{"icon_type": "App"}, {"app": app}])`.
On PostgreSQL a list of dicts is evaluated as a conjunction, so the check
returns None even though India Compliance already owns icons. The generic
icon builder then inserts a second `Desktop Icon` named "India Compliance",
which violates the primary key and aborts the install transaction. MariaDB
tolerates the shape this code was written for.

This script is harness-only: it suppresses that one generic icon step for the
duration of the forced re-install, then leaves the real fixtures in place.
Never bake it into a release image. The correct production fix is upstream
(use a single dict filter or `or_filters`).

Usage (inside the backend container):

    cd /home/frappe/frappe-bench/sites
    /home/frappe/frappe-bench/env/bin/python /path/to/finish-india-compliance-install.py [site]
"""

import sys

import frappe
import frappe.desk.doctype.desktop_icon.desktop_icon as desktop_icon

SITE = sys.argv[1] if len(sys.argv) > 1 else "frontend"


def _skip_generic_app_icons() -> None:
    """The app's own Desktop Icon fixtures are already present."""
    return None


frappe.init(site=SITE)
frappe.connect()

desktop_icon.create_desktop_icons_from_installed_apps = _skip_generic_app_icons

from frappe.installer import install_app  # noqa: E402

install_app("india_compliance", force=True)
frappe.db.commit()

print("india_compliance install completed")
