import { promises as fs } from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret } from "@/lib/users/crypto";
import { isPostgresStoreEnabled, prisma } from "@/lib/users/db";

export type ErpnextUserFields = {
  erpnextUserId: string | null;
  erpnextApiKey: string | null;
  erpnextApiSecret: string | null;
  erpnextRoles: string[];
};

export type StoredUser = {
  id: string;
  email: string;
  name: string;
  passwordHash?: string;
} & ErpnextUserFields;

export type ErpnextCredentials = {
  apiKey: string;
  apiSecret: string;
  erpnextUserId: string | null;
  roles: string[];
};

const FILE_STORE_PATH =
  process.env.USER_STORE_PATH ?? path.join(process.cwd(), ".data", "users.json");

type StoreFile = { users: StoredUser[] };

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toStoredUser(row: {
  id: string;
  email: string;
  name: string;
  passwordHash?: string | null;
  erpnextUserId?: string | null;
  erpnextApiKey?: string | null;
  erpnextApiSecretEnc?: string | null;
  erpnextRoles?: unknown;
}): StoredUser {
  const roles = Array.isArray(row.erpnextRoles) ? (row.erpnextRoles as string[]) : [];
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.passwordHash ?? undefined,
    erpnextUserId: row.erpnextUserId ?? null,
    erpnextApiKey: row.erpnextApiKey ?? null,
    erpnextApiSecret: row.erpnextApiSecretEnc ?? null,
    erpnextRoles: roles,
  };
}

async function readFileStore(): Promise<StoreFile> {
  try {
    const raw = await fs.readFile(FILE_STORE_PATH, "utf8");
    return JSON.parse(raw) as StoreFile;
  } catch {
    return { users: [] };
  }
}

async function writeFileStore(data: StoreFile): Promise<void> {
  await fs.mkdir(path.dirname(FILE_STORE_PATH), { recursive: true });
  await fs.writeFile(FILE_STORE_PATH, JSON.stringify(data, null, 2), "utf8");
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  const normalized = normalizeEmail(email);
  if (isPostgresStoreEnabled()) {
    const row = await prisma.user.findUnique({ where: { email: normalized } });
    return row ? toStoredUser(row) : null;
  }
  const store = await readFileStore();
  return store.users.find((u) => u.email.toLowerCase() === normalized) ?? null;
}

/** Resolve user by FlowOS userId or email (login field). */
export async function findUserByLogin(login: string): Promise<StoredUser | null> {
  const trimmed = login.trim();
  if (!trimmed) return null;

  if (isPostgresStoreEnabled()) {
    const byId = await prisma.user.findUnique({ where: { id: trimmed } });
    if (byId) return toStoredUser(byId);
    return findUserByEmail(trimmed);
  }

  const store = await readFileStore();
  const byId = store.users.find((u) => u.id === trimmed);
  if (byId) return byId;
  return findUserByEmail(trimmed);
}

export async function findUserById(id: string): Promise<StoredUser | null> {
  if (isPostgresStoreEnabled()) {
    const row = await prisma.user.findUnique({ where: { id } });
    return row ? toStoredUser(row) : null;
  }
  const store = await readFileStore();
  return store.users.find((u) => u.id === id) ?? null;
}

export async function upsertUser(
  input: Pick<StoredUser, "id" | "email" | "name"> &
    Partial<ErpnextUserFields> & { passwordHash?: string }
): Promise<StoredUser> {
  const email = normalizeEmail(input.email);

  if (isPostgresStoreEnabled()) {
    const row = await prisma.user.upsert({
      where: { id: input.id },
      create: {
        id: input.id,
        email,
        name: input.name,
        passwordHash: input.passwordHash ?? null,
        erpnextUserId: input.erpnextUserId ?? null,
        erpnextApiKey: input.erpnextApiKey ?? null,
        erpnextApiSecretEnc: input.erpnextApiSecret ?? null,
        erpnextRoles: input.erpnextRoles ?? [],
      },
      update: {
        email,
        name: input.name,
        ...(input.passwordHash !== undefined ? { passwordHash: input.passwordHash } : {}),
        ...(input.erpnextUserId !== undefined ? { erpnextUserId: input.erpnextUserId } : {}),
        ...(input.erpnextApiKey !== undefined ? { erpnextApiKey: input.erpnextApiKey } : {}),
        ...(input.erpnextApiSecret !== undefined
          ? { erpnextApiSecretEnc: input.erpnextApiSecret }
          : {}),
        ...(input.erpnextRoles !== undefined ? { erpnextRoles: input.erpnextRoles } : {}),
      },
    });
    return toStoredUser(row);
  }

  const store = await readFileStore();
  const idx = store.users.findIndex(
    (u) => u.id === input.id || u.email.toLowerCase() === email
  );
  const existing = idx >= 0 ? store.users[idx] : null;
  const merged: StoredUser = {
    id: input.id,
    email,
    name: input.name,
    passwordHash: input.passwordHash ?? existing?.passwordHash,
    erpnextUserId: input.erpnextUserId ?? existing?.erpnextUserId ?? null,
    erpnextApiKey: input.erpnextApiKey ?? existing?.erpnextApiKey ?? null,
    erpnextApiSecret: input.erpnextApiSecret ?? existing?.erpnextApiSecret ?? null,
    erpnextRoles: input.erpnextRoles ?? existing?.erpnextRoles ?? [],
  };
  if (idx >= 0) store.users[idx] = merged;
  else store.users.push(merged);
  await writeFileStore(store);
  return merged;
}

export async function upsertErpnextFields(
  userId: string,
  fields: Partial<ErpnextUserFields>
): Promise<StoredUser | null> {
  if (isPostgresStoreEnabled()) {
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) return null;
    const row = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(fields.erpnextUserId !== undefined ? { erpnextUserId: fields.erpnextUserId } : {}),
        ...(fields.erpnextApiKey !== undefined ? { erpnextApiKey: fields.erpnextApiKey } : {}),
        ...(fields.erpnextApiSecret !== undefined
          ? { erpnextApiSecretEnc: fields.erpnextApiSecret }
          : {}),
        ...(fields.erpnextRoles !== undefined ? { erpnextRoles: fields.erpnextRoles } : {}),
      },
    });
    return toStoredUser(row);
  }

  const store = await readFileStore();
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx < 0) return null;
  store.users[idx] = { ...store.users[idx], ...fields };
  await writeFileStore(store);
  return store.users[idx];
}

/**
 * null means "never provisioned". A key that exists but will not open throws
 * SecretDecryptError instead - collapsing the two turns a secret rotation into a
 * silent downgrade to the service account.
 */
export async function getErpnextCredentials(userId: string): Promise<ErpnextCredentials | null> {
  const user = await findUserById(userId);
  if (!user?.erpnextApiKey || !user.erpnextApiSecret) return null;
  return {
    apiKey: user.erpnextApiKey,
    apiSecret: decryptSecret(user.erpnextApiSecret),
    erpnextUserId: user.erpnextUserId,
    roles: user.erpnextRoles,
  };
}

export async function storeErpnextApiSecret(userId: string, apiKey: string, apiSecret: string) {
  return upsertErpnextFields(userId, {
    erpnextApiKey: apiKey,
    erpnextApiSecret: encryptSecret(apiSecret),
  });
}
