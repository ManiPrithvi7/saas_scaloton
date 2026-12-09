import type { DocField } from "@/types/erpnext-meta";

export interface SectionGroup {
  /** Section Break fieldname — stable id for sectionOrder */
  id?: string;
  label?: string;
  collapsible?: boolean;
  left: DocField[];
  right: DocField[];
}

export type SectionBreakMeta = {
  id: string;
  label: string;
};

/** Section Break fields in layout order (for settings UI). */
export function extractSectionBreaks(fields: DocField[]): SectionBreakMeta[] {
  const out: SectionBreakMeta[] = [];
  for (const f of fields) {
    if (f.fieldtype !== "Section Break") continue;
    out.push({
      id: f.fieldname,
      label: f.label?.trim() || f.fieldname,
    });
  }
  return out;
}

/** Reorder grouped sections using Section Break fieldnames from DocTypeConfig. */
export function applySectionOrder(
  sections: SectionGroup[],
  order: string[] | null | undefined
): SectionGroup[] {
  if (!order?.length) return sections;
  const rank = new Map(order.map((id, i) => [id, i]));
  // A section with no Section Break (the "Top of form" group) has no id to order by,
  // so it stays first; unknown ids sink to the end rather than disappearing.
  const rankOf = (s: SectionGroup) => (s.id ? (rank.get(s.id) ?? order.length) : -1);
  return [...sections].sort((a, b) => rankOf(a) - rankOf(b));
}

const LAYOUT_SKIP = new Set(["Tab Break", "Button"]);

/**
 * Group fields into ERPNext-like sections with left/right columns after Column Break.
 */
export function groupFieldsIntoSections(fields: DocField[]): SectionGroup[] {
  const sections: SectionGroup[] = [];
  let current: SectionGroup = { left: [], right: [] };
  let column: "left" | "right" = "left";

  const pushField = (f: DocField) => {
    if (LAYOUT_SKIP.has(f.fieldtype)) return;
    current[column].push(f);
  };

  for (const f of fields) {
    if (f.fieldtype === "Section Break") {
      if (current.left.length || current.right.length) {
        sections.push(current);
      }
      current = {
        id: f.fieldname,
        label: f.label || undefined,
        collapsible: Boolean(f.collapsible),
        left: [],
        right: [],
      };
      column = "left";
      continue;
    }
    if (f.fieldtype === "Column Break") {
      column = "right";
      continue;
    }
    pushField(f);
  }
  if (current.left.length || current.right.length) {
    sections.push(current);
  }
  return sections;
}

/** Fields to show in list view from meta */
export function listViewFields(fields: DocField[]): DocField[] {
  return fields.filter((f) => {
    if (f.hidden) return false;
    if (f.fieldtype === "Section Break" || f.fieldtype === "Column Break" || f.fieldtype === "Tab Break") {
      return false;
    }
    return Boolean(f.in_list_view);
  });
}

export interface TabGroup {
  label: string;
  sections: SectionGroup[];
}

/**
 * Group fields by Tab Break, then Section/Column within each tab.
 */
export function groupFieldsIntoTabs(fields: DocField[]): TabGroup[] {
  const tabs: TabGroup[] = [];
  let currentTab: TabGroup = { label: "Details", sections: [] };
  let slice: DocField[] = [];

  const flushSlice = () => {
    if (slice.length) {
      currentTab.sections.push(...groupFieldsIntoSections(slice));
      slice = [];
    }
  };

  const flushTab = () => {
    flushSlice();
    if (currentTab.sections.length) tabs.push(currentTab);
  };

  for (const f of fields) {
    if (f.fieldtype === "Tab Break") {
      flushTab();
      currentTab = { label: f.label?.trim() || "Tab", sections: [] };
      continue;
    }
    slice.push(f);
  }
  flushTab();
  return tabs.length ? tabs : [{ label: "Details", sections: groupFieldsIntoSections(fields) }];
}

/** Default list columns when no in_list_view — name + common */
export function defaultListFields(fields: DocField[]): string[] {
  const names = listViewFields(fields).map((f) => f.fieldname);
  if (names.length) return [...new Set(["name", ...names.filter((n) => n !== "name")])];
  return ["name", "modified"];
}
