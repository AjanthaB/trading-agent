import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { verifyTotp } from "@steady/shared";

export const SESSION_COOKIE_NAME = "steady_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.MASTER_KEY ||
    "dev-only-insecure-session-secret-change-in-prod"
  );
}

export function createSignedSessionToken(email: string, nowMs = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ email, exp: nowMs + SESSION_TTL_MS })
  ).toString("base64url");
  const sig = createHmac("sha256", getSessionSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySignedSessionToken(
  token: string | undefined,
  nowMs = Date.now()
): { valid: boolean; email?: string } {
  if (!token) return { valid: false };
  const dot = token.indexOf(".");
  if (dot <= 0) return { valid: false };
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", getSessionSecret()).update(payload).digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: string;
      exp?: number;
    };
    if (!parsed.email || !parsed.exp || parsed.exp < nowMs) {
      return { valid: false };
    }
    return { valid: true, email: parsed.email };
  } catch {
    return { valid: false };
  }
}

export function verifyTwoFactorCode(secret: string, code: string): boolean {
  return verifyTotp(secret, code);
}
