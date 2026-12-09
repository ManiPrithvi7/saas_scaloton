import { SecretDecryptError, decryptSecret } from "@/lib/users/crypto";
import { findUserById } from "@/lib/users/store";

export type ErpCredentialState = "provisioned" | "unprovisioned" | "decrypt_failed";

/**
 * Explicit provisioning state, so callers and the UI can tell "never issued"
 * apart from "stored key no longer opens". The latter is a re-issue problem, not
 * a reason to pick another identity.
 */
export async function getErpCredentialState(userId: string): Promise<ErpCredentialState> {
  const user = await findUserById(userId);
  if (!user?.erpnextApiKey || !user.erpnextApiSecret) return "unprovisioned";
  try {
    decryptSecret(user.erpnextApiSecret);
    return "provisioned";
  } catch (err) {
    if (err instanceof SecretDecryptError) return "decrypt_failed";
    throw err;
  }
}
