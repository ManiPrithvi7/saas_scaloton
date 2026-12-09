/**
 * ERPNext REST API client factory – server-only.
 */

import axios, { type AxiosInstance } from "axios";
import type { Session } from "next-auth";
import { logErpMutation } from "@/lib/erpnext/audit";
import { getErpnextCredentials } from "@/lib/users/store";

const baseURL = process.env.ERNEXT_URL ?? "";
const serviceApiKey = process.env.ERNEXT_API_KEY ?? "";
const serviceApiSecret = process.env.ERNEXT_API_SECRET ?? "";
const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";
const requestTimeoutMs = Number(process.env.ERNEXT_TIMEOUT_MS ?? 30_000);
const preferV2DocumentApi = process.env.ERNEXT_USE_V2_DOCUMENT_API !== "false";

/**
 * Service-to-service credentials. Reachable only through the default export,
 * which provisioning, user sync, settings and health use after app-level access
 * checks. Interactive requests must resolve their own identity and fail closed;
 * see getCredentialsOrThrow. Point this at a least-privilege integration user,
 * not Administrator.
 */

export class MissingErpnextCredentialsError extends Error {
  readonly status = 403;
  readonly code = "erpnext_not_provisioned";

  constructor(userId: string) {
    super(`No ERPNext credentials for user ${userId}`);
    this.name = "MissingErpnextCredentialsError";
  }
}

/**
 * Frappe never answered - no connection, a timeout, or a 5xx/429. A denial it
 * actually sent is a different thing and must stay a denial; conflating the two is
 * how an outage turns into a shrunken sidebar that then caches for an hour.
 */
export class ErpTransientError extends Error {
  readonly status = 503;

  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ErpTransientError";
  }
}

/** 4xx other than the transient ones is Frappe answering "no", which is an answer. */
export function isTransientErpFailure(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return true;
  const status = err.response?.status;
  if (!status) return true;
  return status >= 500 || status === 408 || status === 429;
}

/**
 * Interactive requests resolve to the caller's own ERP identity or fail closed.
 * There is deliberately no service-account branch: silently answering as
 * Administrator is what collapsed per-user and per-organization isolation.
 * SecretDecryptError propagates for the same reason - a rotated key must not
 * read as "never provisioned".
 */
export async function getCredentialsOrThrow(userId: string): Promise<ERPNextCredentials> {
  const creds = await getErpnextCredentials(userId);
  if (!creds) {
    throw new MissingErpnextCredentialsError(userId);
  }
  return { apiKey: creds.apiKey, apiSecret: creds.apiSecret };
}

/** Frappe filters accept scalars and, for operators like `in`, an array value. */
export type ListFilterValue = string | number | boolean | null | (string | number)[];

export interface ListParams {
  fields?: string[];
  filters?: ListFilterValue[][];
  limit_page_length?: number;
  limit_start?: number;
  order_by?: string;
}

export interface ListResponse<T> {
  data: T[];
  total?: number;
}

export type ERPNextCredentials = {
  apiKey: string;
  apiSecret: string;
};

export type ERPNextClientContext = {
  userId: string;
  credentials: ERPNextCredentials;
};

/** Exported for unit tests */
export function buildQueryString(params: ListParams): string {
  const search = new URLSearchParams();
  if (params.limit_page_length != null) {
    search.set("limit_page_length", String(params.limit_page_length));
    // Measured on the live v16.9.1 site: V2 honours `limit`/`start` and ignores
    // the V1 names, so a list would otherwise come back unbounded and every page
    // would be page one. `limit=0` is not the V1 "everything" sentinel — it answers
    // with no rows at all — so 0 keeps the server's own default instead.
    if (params.limit_page_length > 0) search.set("limit", String(params.limit_page_length));
  }
  if (params.limit_start != null) {
    search.set("limit_start", String(params.limit_start));
    search.set("start", String(params.limit_start));
  }
  if (params.order_by) search.set("order_by", params.order_by);
  if (params.fields?.length) search.set("fields", JSON.stringify(params.fields));
  if (params.filters?.length) search.set("filters", JSON.stringify(params.filters));
  const q = search.toString();
  return q ? `?${q}` : "";
}

function parseV2Errors(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const errors = (body as { errors?: unknown }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const parts = errors
    .map((e) => {
      if (!e || typeof e !== "object") return null;
      const row = e as { type?: string; message?: string; title?: string };
      if (row.message) return row.message;
      if (row.title) return row.title;
      if (row.type) return row.type;
      return null;
    })
    .filter((x): x is string => Boolean(x));
  return parts.length ? parts.join("; ") : null;
}

function parseError(err: unknown): { status: number; message: string } {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status ?? 502;
    const body = err.response?.data;
    let msg: string;
    const v2Msg = parseV2Errors(body);
    if (v2Msg) {
      msg = v2Msg;
    } else if (typeof body?.message === "string") {
      msg = body.message;
    } else if (body?.exc_type && body?.exception) {
      msg = `${body.exc_type}: ${body.exception}`;
    } else if (err.response?.data instanceof ArrayBuffer) {
      try {
        const t = new TextDecoder().decode(err.response.data);
        msg = t.slice(0, 500) || err.message;
      } catch {
        msg = err.message ?? "Request failed";
      }
    } else if (typeof body === "string" && body.trim()) {
      msg = /<html[\s>]/i.test(body)
        ? `ERPNext internal server error (${status}). Check the ERPNext backend logs and database (DB_HOST) configuration.`
        : body.slice(0, 500);
    } else {
      msg = (body as { message?: string })?.message ?? err.message ?? "Request failed";
    }
    return { status: status >= 400 ? status : 502, message: msg };
  }
  const message = err instanceof Error ? err.message : "Unknown error";
  return { status: 502, message };
}

function shouldFallbackV2ToV1(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const st = err.response?.status;
  return st === 404 || st === 405;
}

function unwrapV2ListPayload(data: unknown): { rows: unknown[]; total?: number } {
  if (!data || typeof data !== "object") return { rows: [] };
  const o = data as Record<string, unknown>;
  const total =
    typeof o.total === "number"
      ? o.total
      : typeof o.total_count === "number"
        ? o.total_count
        : undefined;
  if (Array.isArray(o.data)) return { rows: o.data, total };
  const inner = o.data;
  if (inner && typeof inner === "object") {
    const d = inner as Record<string, unknown>;
    if (Array.isArray(d.data)) {
      return {
        rows: d.data,
        total: typeof d.total === "number" ? d.total : total,
      };
    }
  }
  return { rows: [] };
}

function unwrapV2Single<T>(data: unknown): T {
  if (data && typeof data === "object" && "data" in data && (data as { data: unknown }).data !== undefined) {
    return (data as { data: T }).data;
  }
  return data as T;
}

function makeClients(creds: ERPNextCredentials) {
  const auth = { username: creds.apiKey, password: creds.apiSecret };
  const common = {
    auth,
    headers: { "Content-Type": "application/json", "X-Frappe-Site-Name": siteName },
    timeout: requestTimeoutMs,
    // gunicorn (Python 3.14) emits a malformed header terminator on its raw 500
    // pages; the strict Node parser rejects them with HPE_INVALID_HEADER_TOKEN.
    // Lenient parsing lets us read the real upstream status/body instead.
    insecureHTTPParser: true,
  };
  const getClient = (): AxiosInstance =>
    axios.create({ baseURL: `${baseURL.replace(/\/$/, "")}/api/resource`, ...common });
  const getV2Client = (): AxiosInstance =>
    axios.create({ baseURL: `${baseURL.replace(/\/$/, "")}/api/v2`, ...common });
  const getRootClient = (): AxiosInstance =>
    axios.create({ baseURL: `${baseURL.replace(/\/$/, "")}`, ...common });
  return { getClient, getV2Client, getRootClient };
}

export function createERPNextClient(ctx: ERPNextClientContext) {
  const { userId, credentials } = ctx;
  const { getClient, getV2Client, getRootClient } = makeClients(credentials);

  async function listV2<T>(doctype: string, params: ListParams): Promise<ListResponse<T>> {
    const path = `/document/${encodeURIComponent(doctype)}${buildQueryString(params)}`;
    const { data } = await getV2Client().get<unknown>(path);
    const { rows, total } = unwrapV2ListPayload(data);
    return { data: Array.isArray(rows) ? (rows as T[]) : [], total };
  }

  async function getV2<T>(doctype: string, name: string): Promise<T> {
    const { data } = await getV2Client().get<unknown>(
      `/document/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`
    );
    return unwrapV2Single<T>(data);
  }

  async function createV2<T>(doctype: string, payload: Record<string, unknown>): Promise<T> {
    const { data } = await getV2Client().post<unknown>(`/document/${encodeURIComponent(doctype)}`, payload);
    return unwrapV2Single<T>(data);
  }

  async function updateV2<T>(doctype: string, name: string, payload: Record<string, unknown>): Promise<T> {
    const { data } = await getV2Client().put<unknown>(
      `/document/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
      payload
    );
    return unwrapV2Single<T>(data);
  }

  async function deleteV2(doctype: string, name: string): Promise<void> {
    await getV2Client().delete(`/document/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`);
  }

  async function listV1<T>(doctype: string, params: ListParams): Promise<ListResponse<T>> {
    const path = `/${encodeURIComponent(doctype)}${buildQueryString(params)}`;
    const { data } = await getClient().get<{ data: T[]; total?: number }>(path);
    return { data: Array.isArray(data?.data) ? data.data : [], total: data?.total };
  }

  async function getV1<T>(doctype: string, name: string): Promise<T> {
    const { data } = await getClient().get<{ data: T }>(`/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`);
    return data.data;
  }

  async function createV1<T>(doctype: string, payload: Record<string, unknown>): Promise<T> {
    const { data } = await getClient().post<{ data: T }>(`/${encodeURIComponent(doctype)}`, payload);
    return data.data;
  }

  async function updateV1<T>(doctype: string, name: string, payload: Record<string, unknown>): Promise<T> {
    const { data } = await getClient().put<{ data: T }>(
      `/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`,
      payload
    );
    return data.data;
  }

  async function deleteV1(doctype: string, name: string): Promise<void> {
    await getClient().delete(`/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`);
  }

  return {
    async list<T = unknown>(doctype: string, params: ListParams = {}): Promise<ListResponse<T>> {
      if (!preferV2DocumentApi) return listV1<T>(doctype, params);
      try {
        return await listV2<T>(doctype, params);
      } catch (err) {
        if (shouldFallbackV2ToV1(err)) return listV1<T>(doctype, params);
        throw err;
      }
    },

    async get<T = unknown>(doctype: string, name?: string): Promise<T> {
      if (name === undefined || name === "") {
        const { data } = await getClient().get<{ data: T }>(`/${encodeURIComponent(doctype)}`);
        return data.data;
      }
      if (!preferV2DocumentApi) return getV1<T>(doctype, name);
      try {
        return await getV2<T>(doctype, name);
      } catch (err) {
        if (shouldFallbackV2ToV1(err)) return getV1<T>(doctype, name);
        throw err;
      }
    },

    async create<T = unknown>(doctype: string, payload: Record<string, unknown>): Promise<T> {
      let result: T;
      if (!preferV2DocumentApi) result = await createV1<T>(doctype, payload);
      else {
        try {
          result = await createV2<T>(doctype, payload);
        } catch (err) {
          if (shouldFallbackV2ToV1(err)) result = await createV1<T>(doctype, payload);
          else throw err;
        }
      }
      const created = result as { name?: string };
      logErpMutation({ userId, doctype, name: created?.name, action: "create" });
      return result;
    },

    async update<T = unknown>(doctype: string, name: string, payload: Record<string, unknown>): Promise<T> {
      let result: T;
      if (!preferV2DocumentApi) result = await updateV1<T>(doctype, name, payload);
      else {
        try {
          result = await updateV2<T>(doctype, name, payload);
        } catch (err) {
          if (shouldFallbackV2ToV1(err)) result = await updateV1<T>(doctype, name, payload);
          else throw err;
        }
      }
      logErpMutation({ userId, doctype, name, action: "update" });
      return result;
    },

    async delete(doctype: string, name: string): Promise<void> {
      if (!preferV2DocumentApi) await deleteV1(doctype, name);
      else {
        try {
          await deleteV2(doctype, name);
        } catch (err) {
          if (shouldFallbackV2ToV1(err)) await deleteV1(doctype, name);
          else throw err;
        }
      }
      logErpMutation({ userId, doctype, name, action: "delete" });
    },

    async searchLink(
      doctype: string,
      txt: string,
      pageLength = 15,
      filters?: Record<string, unknown>
    ) {
      const { data } = await getRootClient().post<{ message: unknown }>(
        `/api/method/frappe.desk.search.search_link`,
        {
          doctype,
          txt,
          page_length: pageLength,
          ...(filters && Object.keys(filters).length > 0 ? { filters } : {}),
        }
      );
      const m = data.message;
      if (!Array.isArray(m)) return [];
      return m
        .map((row: unknown) => {
          if (typeof row === "string") return { value: row };
          if (row && typeof row === "object") {
            const r = row as Record<string, unknown>;
            const value = String(r.value ?? r.name ?? "");
            const description = r.description != null ? String(r.description) : undefined;
            return { value, description };
          }
          return { value: "" };
        })
        .filter((x) => x.value.length > 0);
    },

    async callMethod<T = unknown>(doctype: string, name: string, method: string, args?: Record<string, unknown>) {
      const { data } = await getClient().post<{ message: T }>(
        `${baseURL.replace(/\/$/, "")}/api/method/frappe.client.call`,
        { doc: { doctype, name }, method, args: args ?? {} }
      );
      return data.message as T;
    },

    async getDoctypeMeta<T = unknown>(doctype: string): Promise<T> {
      try {
        const { data } = await getV2Client().get(`/doctype/${encodeURIComponent(doctype)}/meta`);
        return data as T;
      } catch (err) {
        if (!shouldFallbackV2ToV1(err) && !axios.isAxiosError(err)) throw err;
        const st = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (st !== 403 && st !== 404 && st !== 405 && st !== undefined) throw err;
        const { data } = await getClient().get<{ data: T }>(
          `/DocType/${encodeURIComponent(doctype)}`
        );
        return data.data;
      }
    },

    async submitDocument(doctype: string, name: string): Promise<unknown> {
      const { data } = await getRootClient().post<{ message: unknown }>(`/api/method/frappe.client.submit`, {
        doc: { doctype, name },
      });
      logErpMutation({ userId, doctype, name, action: "submit" });
      return data.message;
    },

    async cancelDocument(doctype: string, name: string): Promise<unknown> {
      const { data } = await getRootClient().post<{ message: unknown }>(`/api/method/frappe.client.cancel`, {
        doc: { doctype, name },
      });
      logErpMutation({ userId, doctype, name, action: "cancel" });
      return data.message;
    },

    async postMethodPath<T = unknown>(methodPath: string, body: Record<string, unknown>): Promise<T> {
      const path = methodPath.startsWith("/") ? methodPath : `/api/method/${methodPath}`;
      const { data } = await getRootClient().post<{ message: T }>(path, body);
      return data.message as T;
    },

    /** Whitelisted read methods take their arguments in the query string. */
    async getMethodPath<T = unknown>(methodPath: string, query: Record<string, unknown> = {}): Promise<T> {
      const path = methodPath.startsWith("/") ? methodPath : `/api/method/${methodPath}`;
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) params.set(key, String(value));
      }
      const qs = params.toString();
      const { data } = await getRootClient().get<{ message: T }>(qs ? `${path}?${qs}` : path);
      return data.message as T;
    },

    async hasPermission(doctype: string, name: string, permType = "read"): Promise<boolean> {
      try {
        const result = await this.postMethodPath<{ has_permission?: boolean }>(
          "frappe.client.has_permission",
          { doctype, docname: name, perm_type: permType }
        );
        return Boolean(result?.has_permission);
      } catch (err) {
        if (isTransientErpFailure(err)) {
          throw new ErpTransientError(`has_permission(${doctype}, ${permType}) went unanswered`, err);
        }
        return false;
      }
    },

    async downloadPdfBuffer(doctype: string, name: string, printFormat?: string): Promise<ArrayBuffer> {
      const params = new URLSearchParams({
        doctype,
        name,
        format: printFormat ?? "Standard",
        no_letterhead: "0",
      });
      const { data } = await getRootClient().get<ArrayBuffer>(
        `/api/method/frappe.utils.print_format.download_pdf?${params.toString()}`,
        { responseType: "arraybuffer" }
      );
      const view = new Uint8Array(data);
      const isPdf =
        view.length >= 4 &&
        view[0] === 0x25 &&
        view[1] === 0x50 &&
        view[2] === 0x44 &&
        view[3] === 0x46;
      if (!isPdf) {
        throw new Error("ERPNext did not return a valid PDF");
      }
      return data;
    },

    parseError,
  };
}

export type ERPNextClientInstance = ReturnType<typeof createERPNextClient>;

const serviceClient = createERPNextClient({
  userId: "service-account",
  credentials: { apiKey: serviceApiKey, apiSecret: serviceApiSecret },
});

export async function getERPNextClientForSession(session: Session): Promise<ERPNextClientInstance> {
  const userId = session.user?.id ?? "anonymous";
  const credentials = await getCredentialsOrThrow(userId);
  return createERPNextClient({ userId, credentials });
}

/** Service-account client for schema reads after SaaS-level access checks pass. */
export function getServiceERPNextClient(): ERPNextClientInstance {
  if (!serviceApiKey || !serviceApiSecret) {
    throw new MissingErpnextCredentialsError("service-account");
  }
  return serviceClient;
}

export async function fetchDoctypeMetaForSession(
  session: Session,
  doctype: string
): Promise<unknown> {
  const client = await getERPNextClientForSession(session);
  return client.getDoctypeMeta(doctype);
}

const availabilityTtlMs = 30_000;
let availabilityCheck: { at: number; ok: boolean } | null = null;

/** ERPNext is optional for SaaS sign-up; skip provisioning quietly while it is unreachable. */
export async function isErpnextAvailable(): Promise<boolean> {
  if (!baseURL) return false;
  if (availabilityCheck && Date.now() - availabilityCheck.at < availabilityTtlMs) {
    return availabilityCheck.ok;
  }
  let ok = false;
  try {
    const { status } = await axios.get(`${baseURL.replace(/\/$/, "")}/api/method/ping`, {
      headers: { "X-Frappe-Site-Name": siteName },
      timeout: Math.min(requestTimeoutMs, 10_000),
      validateStatus: (s) => s === 200,
    });
    ok = status === 200;
  } catch {
    ok = false;
  }
  availabilityCheck = { at: Date.now(), ok };
  return ok;
}

export default serviceClient;
