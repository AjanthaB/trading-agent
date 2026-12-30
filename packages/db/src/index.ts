import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import * as schema from "./schema";

export type SteadyDb = NeonHttpDatabase<typeof schema>;

let cachedDb: SteadyDb | null = null;
let cachedUrl: string | null = null;

export function hasDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getDb(url = process.env.DATABASE_URL): SteadyDb {
  if (!url || url.trim().length === 0) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (cachedDb && cachedUrl === url) {
    return cachedDb;
  }
  const sql = neon(url);
  cachedDb = drizzle(sql, { schema });
  cachedUrl = url;
  return cachedDb;
}

export function tryGetDb(): SteadyDb | null {
  if (!hasDatabaseConfigured()) return null;
  return getDb();
}

export * from "./schema";
