import { describe, expect, test } from "bun:test";
import {
  encryptSecret,
  decryptSecret,
  maskSecret,
  MemCache,
  generateTotpSecret,
  computeTotp,
  verifyTotp,
  buildTotpUri,
  getEnv,
} from "./src";

describe("vault", () => {
  const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  test("round-trips AES-256-GCM encryption", () => {
    const plain = "PKTEST_SUPER_SECRET_KEY_12345";
    const enc = encryptSecret(plain, key);
    expect(enc).not.toContain(plain);
    expect(decryptSecret(enc, key)).toBe(plain);
  });

  test("uses random IV for identical plaintexts", () => {
    const a = encryptSecret("same-secret", key);
    const b = encryptSecret("same-secret", key);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, key)).toBe("same-secret");
    expect(decryptSecret(b, key)).toBe("same-secret");
  });

  test("rejects tampered ciphertext", () => {
    const enc = encryptSecret("important", key);
    const buf = Buffer.from(enc, "base64");
    buf[buf.length - 1] = (buf[buf.length - 1] ?? 0) ^ 0xff;
    expect(() => decryptSecret(buf.toString("base64"), key)).toThrow();
  });

  test("masks secrets", () => {
    expect(maskSecret("short")).toBe("••••••");
    expect(maskSecret("PK123456789XYZ")).toBe("PK1••••XYZ");
  });
});

describe("MemCache", () => {
  test("stores and expires values", async () => {
    const cache = new MemCache<number>(50);
    cache.set("a", 42);
    expect(cache.get("a")).toBe(42);
    expect(cache.size()).toBe(1);
    await new Promise((r) => setTimeout(r, 65));
    expect(cache.get("a")).toBeUndefined();
    expect(cache.size()).toBe(0);
  });
});

describe("TOTP", () => {
  test("generates valid secret, uri, and verifies within ±1 window", () => {
    const secret = generateTotpSecret();
    const uri = buildTotpUri({ secret, account: "owner@example.com" });
    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain(`secret=${secret}`);

    const now = 1_700_000_000_000;
    const code = computeTotp(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotp(secret, code, { timestampMs: now })).toBe(true);
    expect(verifyTotp(secret, code, { timestampMs: now + 30_000 })).toBe(true);
    expect(verifyTotp(secret, code, { timestampMs: now + 90_000 })).toBe(false);
    expect(verifyTotp(secret, "abcdef", { timestampMs: now })).toBe(false);
  });
});

describe("env", () => {
  test("parses safely when optional vars are missing", () => {
    const parsed = getEnv({});
    expect(parsed.NODE_ENV).toBe("development");
    expect(parsed.APP_URL).toBe("http://localhost:3000");
  });
});
