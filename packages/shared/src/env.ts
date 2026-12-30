import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().optional(),
  MASTER_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  APP_URL: z.string().default("http://localhost:3000"),
  GEMINI_API_KEY: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  ALPACA_PAPER_KEY_ID: z.string().optional(),
  ALPACA_PAPER_SECRET_KEY: z.string().optional(),
  BINANCE_API_KEY: z.string().optional(),
  BINANCE_ED25519_PRIVATE_KEY_PEM: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  if (source === process.env && cachedEnv) {
    return cachedEnv;
  }
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  if (source === process.env) {
    cachedEnv = parsed.data;
  }
  return parsed.data;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function requireEnv<K extends keyof AppEnv>(
  key: K,
  source: Record<string, string | undefined> = process.env
): string {
  const env = getEnv(source);
  const value = env[key];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${String(key)}`);
  }
  return value;
}
