import { test, expect } from "@playwright/test";
import { generateCredentials, generatePassword } from "../src/lib/team/credentials";

test.describe("team credentials", () => {
  test("generateCredentials format", () => {
    const { userId, password } = generateCredentials();
    expect(userId).toMatch(/^usr_[a-f0-9]{8}$/);
    expect(password.length).toBeGreaterThanOrEqual(8);
  });

  test("generatePassword is non-empty", () => {
    expect(generatePassword().length).toBeGreaterThan(0);
  });
});
