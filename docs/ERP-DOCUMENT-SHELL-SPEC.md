# ERPNext document shell — implementation spec (Phase 2+)

This spec closes the gap between **displaying** ERPNext documents and **matching Desk behavior**: tabs, totals, connections, timeline, comments, and item-driven defaults in child tables.

**Constraints (unchanged):** All ERPNext access via BFF under `/api/erpnext/*`, `requireAuth()` on every route, no credentials in the browser, server-only `ERNEXT_*` env.

---

## Current baseline (facts in repo)

- `groupFieldsIntoSections` in `src/lib/erpnext/field-layout.ts` **skips `Tab Break`** (`LAYOUT_SKIP`), so tab structure is lost.
- `DocDetail` has a **placeholder** for linked docs + timeline; no Connections / Version / Comment integration.
- `ERPForm` renders **Section Break + Column Break** in a flat scroll; no tab bar.
- Child table **validation** and **Link search** exist; **item_code → fetch defaults** does not.

---

## 1. Tab Break rendering (`ERPForm`) — priority: P0

### Goal

Render meta fields grouped by **`fieldtype: "Tab Break"`** with `label` as tab titles (e.g. Details, Terms, More Info, Connections). Within each tab, reuse existing **Section / Column** grouping (same rules as today).

### Meta rules

- Iterate `meta.fields` in order.
- On **`Tab Break`**: start a new tab; tab label = `field.label` or `"Tab"`.
- **`Connections`** tab: if label matches ERPNext convention (e.g. `"Connections"`) or a dedicated flag exists in meta, optionally inject **Connections** content (see §2) into that tab *or* render as last tab with embedded component — product decision: **embed `ConnectionsPanel` in the tab whose label is Connections**, else add Connections as an extra tab only when links exist.

### UI

- Sticky **horizontal tab bar** under the document header (or directly above form body).
- Active tab state: URL hash optional (`#terms`) — nice-to-have; default to local state.
- **Mobile:** scrollable tab row or dropdown — match existing Tailwind patterns.

### Tasks

1. Add `groupFieldsIntoTabs(fields: DocField[]): { label: string; sections: SectionGroup[] }[]` (or equivalent) in `field-layout.ts` — **do not** skip Tab Break in this path; nest `groupFieldsIntoSections` per tab slice.
2. Refactor `ERPForm` to map tabs → sections grid (reuse `FieldBlock` / table full-width rules).
3. Ensure **Table** fields still span full width within their tab.

### Acceptance

- Opening **Sales Order** / **Purchase Order** shows multiple tabs matching Desk order when meta includes Tab Breaks.
- No duplicate fields; field order matches meta order within each tab.

---

## 2. Connections tab — priority: P0

### Goal

Show linked documents grouped by DocType with counts, e.g. `Purchase Receipt (2)`, each linking to our app’s detail route when mapped.

### ERPNext APIs (verify on target version)

Primary (Desk-style):

- `GET` or `POST` `/api/method/frappe.desk.form.load.get_document_links` with `doctype`, `name` (and any required args per site version).

Fallback if method unavailable:

- For each known link field or from `get_doc_links` response shape, query `GET /api/resource/{LinkedDocType}` with `filters` on link fields pointing to this document — **less ideal**; prefer official method.

### BFF

- `GET /api/erpnext/document-links?doctype=...&name=...`
  - Server calls Frappe method with `ERPNextClient.postMethodPath` or dedicated axios call to `/api/method/...`.
  - Returns normalized JSON: `{ groups: { doctype: string; count: number; items: { name: string; title?: string }[] }[] }`.

### UI

- `ConnectionsPanel` component: list of DocTypes with count; expandable or direct links.
- **Routing:** map DocType → `/dashboard/{module}/{slug}/[name]` — maintain a small config map for known DocTypes; unknown types link to generic `/dashboard/document?doctype=&name=` if implemented later.

### Acceptance

- PO detail shows linked PRs, PI, PE when ERPNext returns links.
- 401/403 from ERPNext show error toast, not empty silence.

---

## 3. Activity + Comments — priority: P1

### Goal

Replace placeholder with:

- **Timeline** mixing: Version history (field changes), workflow-style messages (if available), and **Comment** rows.
- **Comments:** list + add comment.

### Data sources

| Source | DocType | Typical filters |
|--------|---------|-----------------|
| Comments | `Comment` | `reference_doctype`, `reference_name` |
| Versions | `Version` | `ref_doctype`, `docname` (confirm field names in your ERPNext version) |

### BFF

- `GET /api/erpnext/document-comments?reference_doctype=...&reference_name=...`
- `GET /api/erpnext/document-versions?...` (or single merged `GET /api/erpnext/document-activity?...`)
- `POST /api/erpnext/document-comment` (body: `{ reference_doctype, reference_name, content }`) → creates `Comment` via REST API.

### UI

- `ActivityTimeline` + `CommentComposer` at bottom of `DocDetail` (or inside **Connections** tab only if Desk does that — default: **below form**, full width).

### Acceptance

- User can post a comment; list refreshes.
- Version rows show “who / when / what changed” when API returns usable data.

---

## 4. Totals block (read-only currency) — priority: P1

### Goal

Surface **server-calculated** totals (`grand_total`, `rounded_total`, `in_words`, taxes, etc.) as **read-only**, visually distinct, right-aligned block — typically **after** items table in the same tab.

### Heuristics

- Fields with `read_only: 1` and `fieldtype` in `Currency`, `Float`, `Data` (for `in_words`) and labels/fieldnames suggesting totals — **or** a fixed allowlist per parent DocType in config.
- Safer approach: **meta-driven**: in the tab that contains the items table, collect all **read-only** `Currency`/`Float` fields **after** the items `Table` field in meta order, render as **TotalsBlock** (not as editable inputs).

### UI

- Right-aligned column, monospace or tabular nums, currency formatting via `Intl` or existing helper.
- **Never** submit edits to these fields from the client (or strip on save if accidentally present).

### Acceptance

- SO/PO show grand total / taxes / in words like Desk, non-editable.

---

## 5. Item fetch-on-set (child tables) — priority: P1–P2

### Goal

When user sets **`item_code`** (or equivalent) in a **Sales Order Item** / **Purchase Order Item** row, call ERPNext to pull defaults: rate, UOM, warehouse, description, etc.

### API

- `POST /api/method/frappe.client.get_value` with `doctype`, `filters`, `fieldname` — **or** `GET` item document via existing `/api/erpnext/document?doctype=Item&name=...` with limited `fields`.
- **BFF:** `GET /api/erpnext/item-defaults?item_code=...` returning a DTO mapping to child row fields.

### UI

- In `ChildTableGrid` or row handler: on `item_code` blur/change, debounce, fetch, merge into row (respect read-only columns from meta).

### Acceptance

- Changing item line fills rate/UOM/warehouse from Item master when ERPNext returns them.

---

## Implementation order (single sprint plan)

1. **Tab Break** (`field-layout` + `ERPForm`) — unblocks correct layout for all else.
2. **Totals block** — quick win once tabs exist (often same tab as items).
3. **Connections** BFF + panel.
4. **Comments + activity** BFF + timeline + composer.
5. **Item fetch-on-set** (child table integration).

---

## Testing checklist

- [ ] Sales Order: multiple tabs; items table in correct tab; totals read-only after save.
- [ ] Purchase Order: Connections shows linked docs; links navigate.
- [ ] Comment: create → appears in list; session expiry shows `erpFetch` behavior.
- [ ] No ERPNext URL or keys in Network tab.

---

## Master prompt (for next coding session)

Copy everything below the line into a new agent session:

---

**You are implementing the ERPNext document shell per `saas/docs/ERP-DOCUMENT-SHELL-SPEC.md`.**

**Stack:** Next.js 16 App Router, existing BFF at `src/app/api/erpnext/`, `ERPNextClient` in `src/lib/erpnext/client.ts`, `ERPForm` / `DocDetail` in `src/components/erp/`.

**Do in order:**

1. **Tab Breaks:** Stop skipping `Tab Break` in layout. Add tab grouping in `field-layout.ts` and render a tab bar in `ERPForm` so fields match Desk tab structure. Section/Column logic applies *inside* each tab.

2. **Totals block:** After the items `Table` in the relevant tab, render read-only Currency/Float/`in_words` fields from meta (`read_only` + types) in a right-aligned totals strip; ensure saves do not treat these as user-editable.

3. **Connections:** Add `GET /api/erpnext/document-links` calling `frappe.desk.form.load.get_document_links` (or documented fallback), normalize response, add `ConnectionsPanel`, embed in Connections tab or DocDetail section per spec.

4. **Activity + Comments:** BFF routes for Comment list/create and Version (or merged activity); replace DocDetail placeholder with `ActivityTimeline` + `CommentComposer`; use `erpFetch` on the client.

5. **Item defaults:** `GET /api/erpnext/item-defaults` (or method wrapper) and wire `ChildTableGrid` / `item_code` column to merge defaults into row.

**Constraints:** `requireAuth()` on all new routes; no credentials client-side; TypeScript types for new responses; run `npm run build` before finishing.

---

## Custom module `fieldSchema` (Phase 10)

Draft DocType fields stored in Neon `CustomDocType.fieldSchema` before publish to ERPNext:

```ts
type FieldSchemaEntry = {
  id: string;         // stable identity minted in the builder; survives renames
  name: string;       // fieldname (snake_case)
  label: string;
  type: "text" | "number" | "select" | "link" | "date" | "checkbox" | "textarea" | "currency" | "table";
  required?: boolean;
  inListView?: boolean;
  options?: string;   // Select: "A\nB" or Link/Table: "Customer"
  fields?: FieldSchemaEntry[];  // table only: the child's own fields (one level deep)
  childDoctype?: string;        // table only, server-owned: the pinned child DocType name
  publishedName?: string;       // server-owned: fieldname currently live in ERPNext
};
type FieldSchema = FieldSchemaEntry[];
```

Publish maps types to ERPNext fieldtypes (`text→Data`, `number→Float`, `table→Table`). Runtime forms use `GET /api/erpnext/doctype-meta` after publish.

### Nested objects (`table`)

A `table` entry is a repeating set of rows. Publish synthesises a Frappe child DocType
(`<parent-doctype>-<field-slug>`, `istable: 1`) **before** the parent, then points a `Table` field at
it. The child name is pinned into `childDoctype` so later publishes reuse it instead of minting an
orphan. Nesting is one level deep: `parseFieldSchema` drops a `table` inside a `table`.

Records are ordinary Frappe child rows (`parent`, `parentfield`, `parenttype`), so `ChildTableGrid`
renders and edits them with no custom code. The `Table` field itself claims no column on the parent.

### Republish semantics

Publish diffs the stored schema against live `tabDocField` rows using `publishedName`, then writes:

| Change | What happens to stored data |
| --- | --- |
| Add | New column |
| Rename | New column added, values copied row-by-row via `frappe.client.bulk_update`, old **definition** dropped. The old **column** is left behind: Frappe's `MariaDBTable.alter()` emits only `ADD`/`MODIFY`, never `DROP`. |
| Delete | Definition dropped; column and its values stay. Re-adding the same fieldname reattaches them, so a delete is reversible while the column is untouched. |
| Retype | `MODIFY COLUMN` in place |
| Reorder | `idx` rewritten |
| Nothing changed | **Zero** writes — the diff also mirrors Frappe's `set_default_in_list_view` so an untouched DocType does not look dirty |

Two names cannot change once published: the DocType itself and a nested object's **slot name**,
because stored child rows reference the slot by `parentfield`. Rename the *label* instead; every
field inside the nested object renames freely.

Deleting a field whose column still holds values asks for confirmation first —
`GET /api/modules/custom/:id/doctypes/:dtId/impact` returns rows-per-field-id.

---

## Module access control (Phase 11)

### Team-level access

- `TeamMember.moduleAccess` in Postgres: `null` → all registry modules; `string[]` → restrict sidebar and routes to listed slugs.
- Enforced server-side in:
  - `getModuleRegistryForSession` — filters `registry.modules`
  - Dashboard layout — `filterHubsByAccess` on resolved hubs
  - `resolveDocRoute` / `assertModuleRouteAccess` — `notFound()` when slug not permitted

### Module customization (`ModuleConfig`)

- Per-tenant overrides for **core** module slugs (`sales`, `buying`, `stock`, `crm`): `label`, `subtitle`, `isVisible`, `order`, `icon`, `color`.
- `defaultListFields` / `hiddenFormFields` stored for future list/form overrides (Week 3+ wiring in `ERPList` / document shell).
- Admin UI: `/dashboard/settings/modules`; API: `PATCH /api/settings/modules/[slug]`.
- Merged in `getAllModuleHubsForTenant` before sidebar render.

---
