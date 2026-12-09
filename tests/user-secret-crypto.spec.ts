import { test, expect } from "@playwright/test";
import { decryptSecret, encryptSecret, SecretDecryptError } from "../src/lib/users/crypto";

// A rotated encryption key and a corrupted ciphertext both surface as a GCM
// auth-tag failure, so the tag case stands in for the rotation case.
test.describe("user secret decryption", () => {
  test("round-trips", () => {
    expect(decryptSecret(encryptSecret("abc123secret"))).toBe("abc123secret");
  });

  test("tampered ciphertext throws SecretDecryptError, not a generic Error", () => {
    const stored = encryptSecret("abc123secret");
    const [iv, tag, data] = stored.split(":");
    const flipped = (data[0] === "A" ? "B" : "A") + data.slice(1);
    expect(() => decryptSecret(`${iv}:${tag}:${flipped}`)).toThrow(SecretDecryptError);
  });

  test("malformed stored value throws SecretDecryptError", () => {
    expect(() => decryptSecret("not-an-encrypted-secret")).toThrow(SecretDecryptError);
  });
});
