# SaaS + ERPNext (API-only) Constitution

## Core Principles

### I. Next.js Frontend + API-Only ERPNext
- This application is a **Next.js SaaS** (frontend + API routes). All proprietary code lives in this repo.
- **ERPNext** is a separate, **unmodified** service. We use only its **REST API**. No forking, no source changes – AGPL compliance via API-only usage.
- Data flow: User → Next.js UI → Next.js API routes → ERPNext REST API → ERPNext DB.

### II. Server-Only ERP Credentials
- `ERNEXT_URL`, `ERNEXT_API_KEY`, `ERNEXT_API_SECRET` are **never** exposed to the client. They are used only in server code (API routes, server components, server-only `lib/` modules).
- The ERPNext client (`lib/erpnext/client.ts`) must **never** be imported in client components.

### III. Spec-Driven Development
- Non-trivial features follow: **Spec → Plan → Tasks → Implement**. Use Spec Kit (`/speckit.specify`, `/speckit.plan`, `/speckit.tasks`, `/speckit.implement`) or OpenSpec (`/opsx:propose`, `/opsx:apply`).
- Each feature is broken into small components (API routes, UI pages, validation) and includes **E2E or high-level tests** for the main flows.

### IV. API Routes as the Integration Layer
- All ERPNext access goes through **Next.js API routes** (e.g. `app/api/erpnext/*`). The frontend calls these routes only.
- Custom business rules, validation, and mapping (front-end DTO ↔ ERPNext DocTypes) live in API routes, not in ERPNext.

### V. Auth and Protected Routes
- NextAuth handles sign-in. Users can be linked to ERPNext (e.g. `erpnext_customer_id`, `erpnext_employee_id`) in our own DB.
- `/dashboard/**` and all `/api/erpnext/**` routes require an authenticated session.

## Technology Stack
- **Frontend**: Next.js (App Router), React, TypeScript, Tailwind.
- **Auth**: NextAuth.js (credentials and/or other providers).
- **ERP**: ERPNext via REST API only (Docker instance, unmodified).
- **Data**: Optional own DB for users and app-specific data; ERPNext holds ERP data.

## Quality and Testing
- Every feature plan must include at least one **E2E or functional test** (happy path).
- Prefer real-world scenarios from the user as the canonical example for specs and tests.

## Governance
- Constitution aligns with repo root `.cursorrules`. Amendments should be documented and reflected in both.
- All implementation must comply with server-only use of ERP credentials and spec-driven workflows for new features.

**Version**: 1.0 | **Ratified**: 2025-03-16
