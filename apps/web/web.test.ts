import { describe, expect, test } from "bun:test";
import { verifyCronAuth, claimJobSlot, resetMemoryCronSlots } from "./src/lib/cronRunner";
import { GET as stocksCronGet } from "./src/app/api/cron/stocks/route";
import { GET as cryptoCronGet } from "./src/app/api/cron/crypto/route";
import {
  hashPassword,
  verifyPassword,
  createSignedSessionToken,
  verifySignedSessionToken,
} from "./src/lib/auth";

describe("cron endpoints", () => {
  test("rejects requests without valid CRON_SECRET", async () => {
    process.env.CRON_SECRET = "test-cron-secret";
    expect(verifyCronAuth(null, "test-cron-secret")).toBe(false);
    expect(verifyCronAuth("Bearer wrong", "test-cron-secret")).toBe(false);
    expect(verifyCronAuth("Bearer test-cron-secret", "test-cron-secret")).toBe(true);

    const res1 = await stocksCronGet(new Request("http://localhost/api/cron/stocks"));
    expect(res1.status).toBe(401);

    const res2 = await cryptoCronGet(
      new Request("http://localhost/api/cron/crypto", {
        headers: { authorization: "Bearer wrong" },
      })
    );
    expect(res2.status).toBe(401);
  });

  test("second run in same slot is an idempotent no-op", async () => {
    process.env.CRON_SECRET = "test-cron-secret";
    resetMemoryCronSlots();

    expect(await claimJobSlot("unit_test_job", "2026-12-30")).toBe(true);
    expect(await claimJobSlot("unit_test_job", "2026-12-30")).toBe(false);

    const req1 = new Request("http://localhost/api/cron/stocks", {
      headers: { authorization: "Bearer test-cron-secret" },
    });
    const r1 = await (await stocksCronGet(req1)).json();
    expect(r1.ok).toBe(true);
    expect(r1.skipped).toBeUndefined();

    const req2 = new Request("http://localhost/api/cron/stocks", {
      headers: { authorization: "Bearer test-cron-secret" },
    });
    const r2 = await (await stocksCronGet(req2)).json();
    expect(r2.ok).toBe(true);
    expect(r2.skipped).toBe(true);
  });
});

describe("auth helpers", () => {
  test("hashes/verifies password and signed session token", () => {
    const hash = hashPassword("correct-horse-battery");
    expect(verifyPassword("correct-horse-battery", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);

    const token = createSignedSessionToken("owner@steady.local");
    expect(verifySignedSessionToken(token).valid).toBe(true);
    expect(verifySignedSessionToken(token).email).toBe("owner@steady.local");
    expect(verifySignedSessionToken(`${token}x`).valid).toBe(false);
  });
});
