export {
  createERPNextClient,
  ErpTransientError,
  fetchDoctypeMetaForSession,
  getCredentialsOrThrow,
  getERPNextClientForSession,
  getServiceERPNextClient,
  isTransientErpFailure,
  MissingErpnextCredentialsError,
  default,
  type ERPNextClientContext,
  type ERPNextClientInstance,
  type ERPNextCredentials,
  type ListParams,
  type ListResponse,
} from "@/lib/erpnext/client-factory";

import serviceClient from "@/lib/erpnext/client-factory";

/** @deprecated Prefer getERPNextClientForSession(session) for per-user credentials */
export const ERPNextClient = serviceClient;
