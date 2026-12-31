import { createNeonAuth } from "@neon/auth/next/server";

const isProd = process.env.NODE_ENV === "production";

const baseUrl = process.env.NEON_AUTH_BASE_URL;
const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;

if (isProd) {
  if (!baseUrl || baseUrl.trim().length === 0) {
    throw new Error("NEON_AUTH_BASE_URL must be configured in production");
  }
  if (!cookieSecret || cookieSecret.trim().length === 0) {
    throw new Error("NEON_AUTH_COOKIE_SECRET must be configured in production");
  }
}

export const neonAuth = createNeonAuth({
  baseUrl: baseUrl || "http://localhost:3000/api/auth",
  cookies: {
    secret:
      cookieSecret ||
      process.env.SESSION_SECRET ||
      "dev-only-neon-auth-cookie-secret-32chars",
  },
});
