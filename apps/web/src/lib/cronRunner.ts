import { timingSafeEqual } from "node:crypto";
import { tryGetDb, jobRuns } from "@steady/db";

/**
 * Verifies the Authorization: Bearer <CRON_SECRET> header.
 */
export function verifyCronAuth(authHeader: string | null, expectedSecret = process.env.CRON_SECRET): boolean {
  if (!expectedSecret || expectedSecret.trim().length === 0) return false;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice("Bearer ".length).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// In-memory slot dedup guard for environments without DATABASE_URL
const memorySlots = new Set<string>();

export function resetMemoryCronSlots(): void {
  memorySlots.clear();
}

/**
 * Claims an idempotent (jobName, slot) execution lock using Postgres `job_runs`
 * unique index (or in-memory Set when DATABASE_URL is unset).
 * Returns false if this slot has already been executed.
 */
export async function claimJobSlot(jobName: string, slot: string): Promise<boolean> {
  const db = tryGetDb();
  if (!db) {
    const key = `${jobName}:${slot}`;
    if (memorySlots.has(key)) return false;
    memorySlots.add(key);
    return true;
  }

  try {
    const inserted = await db
      .insert(jobRuns)
      .values({ jobName, slot, status: "running" })
      .onConflictDoNothing()
      .returning({ id: jobRuns.id });
    return inserted.length > 0;
  } catch {
    // Fallback to in-memory dedup if schema isn't migrated yet
    const key = `${jobName}:${slot}`;
    if (memorySlots.has(key)) return false;
    memorySlots.add(key);
    return true;
  }
}
