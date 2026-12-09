# syntax=docker/dockerfile:1
#
# Pinned ERPNext for the FlowOS reserve-governance staging stack.
#
# E-03 gate: PostgreSQL 16 needs the upstream GROUP BY fixes that landed after
# ERPNext 16.21.1 (validate_against_pcv / QueryPaymentLedger). Do not lower this
# tag without re-running phase0/probes/probe1_gl_rollback.py.
ARG ERPNEXT_VERSION=v16.21.1
FROM frappe/erpnext:${ERPNEXT_VERSION}

USER frappe
WORKDIR /home/frappe/frappe-bench

# Client-owned GST compliance. The Frappe app is named `india_compliance`
# (repository: resilient-tech/india-compliance). The v16 branch is the only
# supported line for this ERPNext version.
RUN bench get-app https://github.com/resilient-tech/india-compliance --branch version-16

# Assets are built once here so backend/scheduler/workers share one immutable
# image. A missing build would make the first GST page load build at runtime.
RUN bench build --app india_compliance
