import { test, expect } from "@playwright/test";
import {
  isFieldReadOnly,
  isNewDocument,
  writableControlFieldtype,
} from "../src/lib/erpnext/field-readonly";
import type { DocField, ErpDocument } from "../src/types/erpnext-meta";

test.describe("field-readonly", () => {
  test("isNewDocument detects __islocal and empty name", () => {
    expect(isNewDocument({ __islocal: 1 })).toBe(true);
    expect(isNewDocument({ name: "" })).toBe(true);
    expect(isNewDocument({ name: "CUST-0001" })).toBe(false);
  });

  test("Read Only fieldtype is editable on create", () => {
    const field: DocField = {
      fieldname: "mobile_no",
      fieldtype: "Read Only",
      fetch_from: "customer_primary_contact.mobile_no",
      options: "Phone",
    };
    const doc: ErpDocument = { __islocal: 1 };
    expect(isFieldReadOnly(field, doc, { isCreate: true })).toBe(false);
    expect(isFieldReadOnly(field, { name: "CUST-1" }, { isCreate: false })).toBe(true);
  });

  test("read_only_depends_on overrides static read_only", () => {
    const field: DocField = {
      fieldname: "tax_id",
      fieldtype: "Data",
      read_only: 1,
      read_only_depends_on: "eval:doc.customer_type=='Company'",
    };
    expect(isFieldReadOnly(field, { customer_type: "Individual" })).toBe(false);
    expect(isFieldReadOnly(field, { customer_type: "Company" })).toBe(true);
  });

  test("read_only Text Editor is editable on create", () => {
    const field: DocField = {
      fieldname: "primary_address",
      fieldtype: "Text Editor",
      read_only: 1,
    };
    expect(isFieldReadOnly(field, { __islocal: 1 }, { isCreate: true })).toBe(false);
    expect(isFieldReadOnly(field, { name: "CUST-1" })).toBe(true);
  });

  test("read_only Link without fetch_from is editable on create", () => {
    const field: DocField = {
      fieldname: "lead_name",
      fieldtype: "Link",
      read_only: 1,
      options: "Lead",
    };
    expect(isFieldReadOnly(field, { __islocal: 1 }, { isCreate: true })).toBe(false);
  });

  test("read_only Link with fetch_from stays read-only on create", () => {
    const field: DocField = {
      fieldname: "customer_name",
      fieldtype: "Link",
      read_only: 1,
      fetch_from: "customer.name",
      options: "Customer",
    };
    expect(isFieldReadOnly(field, { __islocal: 1 }, { isCreate: true })).toBe(true);
  });

  test("writableControlFieldtype maps Read Only phone fields", () => {
    const field: DocField = { fieldname: "mobile_no", fieldtype: "Read Only", options: "Phone" };
    expect(writableControlFieldtype(field)).toBe("Phone");
  });
});
