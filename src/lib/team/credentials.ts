import { randomBytes } from "crypto";

export function generateCredentials(): { userId: string; password: string } {
  const userId = `usr_${randomBytes(4).toString("hex")}`;
  const password = randomBytes(8).toString("base64url");
  return { userId, password };
}

export function generatePassword(): string {
  return randomBytes(8).toString("base64url");
}
