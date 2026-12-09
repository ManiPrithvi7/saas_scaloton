import axios from "axios";
import { storeErpnextApiSecret, upsertUser } from "@/lib/users/store";

const baseURL = process.env.ERNEXT_URL ?? "";
const siteName = process.env.ERNEXT_SITE_NAME ?? "frontend";
const requestTimeoutMs = Number(process.env.ERNEXT_TIMEOUT_MS ?? 30_000);

export type ErpnextLoginResult = {
  erpnextUserId: string;
  fullName: string;
  roles: string[];
  apiKey?: string;
  apiSecret?: string;
};

async function erpnextPost<T>(path: string, body: Record<string, unknown>, auth?: { user: string; pass: string }) {
  const { data } = await axios.post<T>(`${baseURL.replace(/\/$/, "")}${path}`, body, {
    auth: auth ? { username: auth.user, password: auth.pass } : undefined,
    headers: { "Content-Type": "application/json", "X-Frappe-Site-Name": siteName },
    validateStatus: () => true,
    timeout: requestTimeoutMs,
    insecureHTTPParser: true,
  });
  return data;
}

export async function loginToErpnext(email: string, password: string): Promise<ErpnextLoginResult | null> {
  try {
    const loginRes = await erpnextPost<{ message?: string }>("/api/method/login", {
      usr: email,
      pwd: password,
    });
    if ((loginRes as { message?: string }).message !== "Logged In") {
      return null;
    }

    const userRes = await erpnextPost<{ message?: { name?: string; full_name?: string; roles?: { role?: string }[] } }>(
      "/api/method/frappe.client.get_value",
      {
        doctype: "User",
        filters: { email },
        fieldname: ["name", "full_name", "roles"],
      },
      { user: email, pass: password }
    );
    const msg = userRes.message ?? {};
    const erpnextUserId = String(msg.name ?? email);
    const fullName = String(msg.full_name ?? email);
    const roles = Array.isArray(msg.roles)
      ? msg.roles.map((r) => String(r?.role ?? "")).filter(Boolean)
      : [];

    return { erpnextUserId, fullName, roles };
  } catch (error) {
    // ERPNext is optional for SaaS sign-in: an unreachable or erroring backend
    // (including malformed 500 pages) must not block local authentication.
    console.warn(
      "[erpnext] login request failed:",
      error instanceof Error ? `${error.message}${error.cause instanceof Error ? ` (${error.cause.message})` : ""}` : error
    );
    return null;
  }
}

export async function generateErpnextApiKeys(
  erpnextUserId: string,
  serviceAuth: { apiKey: string; apiSecret: string }
): Promise<{ apiKey: string; apiSecret: string } | null> {
  try {
    const res = await erpnextPost<{ message?: { api_key?: string; api_secret?: string } }>(
      "/api/method/frappe.core.doctype.user.user.generate_keys",
      { user: erpnextUserId },
      { user: serviceAuth.apiKey, pass: serviceAuth.apiSecret }
    );
    const key = res.message?.api_key;
    const secret = res.message?.api_secret;
    if (!key || !secret) return null;
    return { apiKey: key, apiSecret: secret };
  } catch {
    return null;
  }
}

export async function syncErpnextUserForFlowUser(params: {
  flowUserId: string;
  email: string;
  name: string;
  password: string;
}): Promise<ErpnextLoginResult | null> {
  const login = await loginToErpnext(params.email, params.password);
  if (!login) return null;

  await upsertUser({
    id: params.flowUserId,
    email: params.email,
    name: login.fullName || params.name,
    erpnextUserId: login.erpnextUserId,
    erpnextRoles: login.roles,
  });

  const serviceKey = process.env.ERNEXT_API_KEY ?? "";
  const serviceSecret = process.env.ERNEXT_API_SECRET ?? "";
  if (serviceKey && serviceSecret) {
    const keys = await generateErpnextApiKeys(login.erpnextUserId, {
      apiKey: serviceKey,
      apiSecret: serviceSecret,
    });
    if (keys) {
      await storeErpnextApiSecret(params.flowUserId, keys.apiKey, keys.apiSecret);
      login.apiKey = keys.apiKey;
      login.apiSecret = keys.apiSecret;
    }
  }

  return login;
}
