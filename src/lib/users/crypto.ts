import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGO = "aes-256-gcm";
const KEY = createHash("sha256")
  .update(process.env.USER_SECRET_ENCRYPTION_KEY ?? process.env.NEXTAUTH_SECRET ?? "dev-only-key")
  .digest();

/**
 * The stored ciphertext is well-formed but does not open with the current key -
 * normally a NEXTAUTH_SECRET / USER_SECRET_ENCRYPTION_KEY rotation. Callers must
 * not treat this as "never provisioned": that reads as an absent credential and
 * silently hands the request the service account instead of failing.
 */
export class SecretDecryptError extends Error {
  readonly status = 403;
  readonly code = "erpnext_credentials_invalid";

  constructor(message = "Stored ERPNext secret could not be decrypted with the current key") {
    super(message);
    this.name = "SecretDecryptError";
  }
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptSecret(stored: string): string {
  const [ivB64, tagB64, dataB64] = stored.split(":");
  if (!ivB64 || !tagB64 || !dataB64) throw new SecretDecryptError("Invalid encrypted secret format");
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = createDecipheriv(ALGO, KEY, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    // GCM auth-tag failure is the rotation signature; node raises a generic Error here.
    throw new SecretDecryptError();
  }
}
