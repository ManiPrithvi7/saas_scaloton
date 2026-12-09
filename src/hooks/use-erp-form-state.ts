"use client";

import { useCallback, useReducer, type Dispatch } from "react";
import { validateErpDocFieldsWithZod, validateErpDocWithZod } from "@/lib/erpnext/erp-doc-schema";
import type { DocField, DoctypeMeta, ErpDocument } from "@/types/erpnext-meta";

export type ErpFormState = {
  doc: ErpDocument;
  fieldErrors: Record<string, string>;
  tableRowErrors: Record<string, Record<number, Record<string, string>>>;
};

type ErpFormAction =
  | { type: "SET_DOC"; doc: ErpDocument }
  | { type: "SET_FIELD"; fieldname: string; value: unknown }
  | { type: "SET_FIELD_ERRORS"; fieldErrors: Record<string, string> }
  | { type: "MERGE_FIELD_ERRORS"; fieldErrors: Record<string, string> }
  | { type: "CLEAR_FIELD_ERRORS"; fieldnames: string[] }
  | { type: "SET_TABLE_ROW_ERRORS"; tableRowErrors: Record<string, Record<number, Record<string, string>>> }
  | { type: "MERGE_TABLE_ROW_ERRORS"; tableRowErrors: Record<string, Record<number, Record<string, string>>> }
  | { type: "CLEAR_TABLE_ROW_ERRORS"; tableFieldnames: string[] }
  | { type: "RESET"; doc: ErpDocument };

function erpFormReducer(state: ErpFormState, action: ErpFormAction): ErpFormState {
  switch (action.type) {
    case "SET_DOC":
      return { ...state, doc: action.doc };
    case "SET_FIELD": {
      const nextDoc = { ...state.doc, [action.fieldname]: action.value };
      if (!state.fieldErrors[action.fieldname]) {
        return { ...state, doc: nextDoc };
      }
      const nextErrors = { ...state.fieldErrors };
      delete nextErrors[action.fieldname];
      return { ...state, doc: nextDoc, fieldErrors: nextErrors };
    }
    case "SET_FIELD_ERRORS":
      return { ...state, fieldErrors: action.fieldErrors };
    case "MERGE_FIELD_ERRORS":
      return { ...state, fieldErrors: { ...state.fieldErrors, ...action.fieldErrors } };
    case "CLEAR_FIELD_ERRORS": {
      const next = { ...state.fieldErrors };
      for (const name of action.fieldnames) delete next[name];
      return { ...state, fieldErrors: next };
    }
    case "SET_TABLE_ROW_ERRORS":
      return { ...state, tableRowErrors: action.tableRowErrors };
    case "MERGE_TABLE_ROW_ERRORS":
      return { ...state, tableRowErrors: { ...state.tableRowErrors, ...action.tableRowErrors } };
    case "CLEAR_TABLE_ROW_ERRORS": {
      const next = { ...state.tableRowErrors };
      for (const name of action.tableFieldnames) delete next[name];
      return { ...state, tableRowErrors: next };
    }
    case "RESET":
      return {
        doc: action.doc,
        fieldErrors: {},
        tableRowErrors: {},
      };
    default:
      return state;
  }
}

export function useErpFormState(initialDoc: ErpDocument) {
  const [state, dispatch] = useReducer(erpFormReducer, {
    doc: initialDoc,
    fieldErrors: {},
    tableRowErrors: {},
  });

  const setDoc = useCallback((doc: ErpDocument) => {
    dispatch({ type: "SET_DOC", doc });
  }, []);

  const setField = useCallback((fieldname: string, value: unknown) => {
    dispatch({ type: "SET_FIELD", fieldname, value });
  }, []);

  const resetForm = useCallback((doc: ErpDocument) => {
    dispatch({ type: "RESET", doc });
  }, []);

  const validateAll = useCallback(
    (doctype: string, meta: DoctypeMeta) => {
      const { valid, fieldErrors } = validateErpDocWithZod(doctype, meta, state.doc);
      dispatch({ type: "SET_FIELD_ERRORS", fieldErrors });
      return valid;
    },
    [state.doc]
  );

  const validateFields = useCallback(
    (doctype: string, fields: DocField[]) => {
      const { valid, fieldErrors } = validateErpDocFieldsWithZod(doctype, state.doc, fields);
      dispatch({ type: "MERGE_FIELD_ERRORS", fieldErrors });
      return { valid, fieldErrors };
    },
    [state.doc]
  );

  return {
    ...state,
    dispatch,
    setDoc,
    setField,
    resetForm,
    validateAll,
    validateFields,
  };
}

export type ErpFormDispatch = Dispatch<ErpFormAction>;
