import { describe, expect, test } from "bun:test";
import { verifyCronAuth, claimJobSlot, resetMemoryCronSlots } from "./src/lib/cronRunner";
import { GET as stocksCronGet } from "./src/app/api/cron/stocks/route";
import { GET as cryptoCronGet } from "./src/app/api/cron/crypto/route";
import { GET as pnlCheckGet } from "./src/app/api/cron/pnl-check/route";
import {
  hashPassword,
  verifyPassword,
  createSignedSessionToken,
  verifySignedSessionToken,
} from "./src/lib/auth";
import { isOwnerEmail, isOwnerSignupAllowed } from "./src/lib/require-owner";
import { GET as stateGet } from "./src/app/api/state/route";
import { POST as settingsPost } from "./src/app/api/settings/route";
import { POST as killSwitchPost } from "./src/app/api/kill-switch/route";
import { POST as approvalsPost } from "./src/app/api/approvals/route";
import { POST as strategiesPost } from "./src/app/api/strategies/route";
import { POST as backtestPost } from "./src/app/api/backtest/route";
import { POST as authProxyPost } from "./src/app/api/auth/[...path]/route";
import { POST as telegramPost } from "./src/app/api/telegram/route";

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

  test("pnl-check endpoint requires CRON_SECRET and returns status", async () => {
    process.env.CRON_SECRET = "test-cron-secret";

    const unauth = await pnlCheckGet(new Request("http://localhost/api/cron/pnl-check"));
    expect(unauth.status).toBe(401);

    const okRes = await pnlCheckGet(
      new Request("http://localhost/api/cron/pnl-check", {
        headers: { authorization: "Bearer test-cron-secret" },
      })
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.ok).toBe(true);
    expect(body.job).toBe("daily_pnl_check");
    expect(body.status).toBeDefined();
    expect(body.status.breach).toBe("none");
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

describe("single-owner security lockdown", () => {
  test("isOwnerEmail matches case-insensitively and fails closed when unset", () => {
    const prev = process.env.OWNER_EMAIL;
    delete process.env.OWNER_EMAIL;
    expect(isOwnerEmail("owner@example.com")).toBe(false);

    process.env.OWNER_EMAIL = "Owner@Example.com";
    expect(isOwnerEmail("owner@example.com")).toBe(true);
    expect(isOwnerEmail("OWNER@EXAMPLE.COM")).toBe(true);
    expect(isOwnerEmail("attacker@example.com")).toBe(false);
    expect(isOwnerEmail(null)).toBe(false);

    if (prev === undefined) delete process.env.OWNER_EMAIL;
    else process.env.OWNER_EMAIL = prev;
  });

  test("app API routes fail closed when OWNER_EMAIL is unset or unauthenticated", async () => {
    const prevOwner = process.env.OWNER_EMAIL;

    // 503 when OWNER_EMAIL is unset
    delete process.env.OWNER_EMAIL;
    expect((await stateGet()).status).toBe(503);

    // 401 when OWNER_EMAIL is set but no session cookie exists
    process.env.OWNER_EMAIL = "owner@example.com";
    expect((await stateGet()).status).toBe(401);
    expect(
      (
        await settingsPost(
          new Request("http://localhost/api/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await killSwitchPost(
          new Request("http://localhost/api/kill-switch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ active: true }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await approvalsPost(
          new Request("http://localhost/api/approvals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: "1", decision: "approved" }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await strategiesPost(
          new Request("http://localhost/api/strategies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: "s1", enabled: false }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await backtestPost(
          new Request("http://localhost/api/backtest", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          })
        )
      ).status
    ).toBe(401);

    if (prevOwner === undefined) delete process.env.OWNER_EMAIL;
    else process.env.OWNER_EMAIL = prevOwner;
  });

  test("auth proxy blocks sign-up and non-owner sign-in", async () => {
    const prevOwner = process.env.OWNER_EMAIL;
    const prevSignup = process.env.ALLOW_OWNER_SIGNUP;
    process.env.OWNER_EMAIL = "owner@example.com";
    delete process.env.ALLOW_OWNER_SIGNUP;

    expect(isOwnerSignupAllowed()).toBe(false);

    // Owner sign-up blocked when ALLOW_OWNER_SIGNUP is not "true"
    const resSignupOwner = await authProxyPost(
      new Request("http://localhost/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "owner@example.com",
          password: "TestPassword123!",
          name: "Owner",
        }),
      }),
      { params: Promise.resolve({ path: ["sign-up", "email"] }) }
    );
    expect(resSignupOwner.status).toBe(403);

    // Attacker sign-up blocked even if ALLOW_OWNER_SIGNUP is "true"
    process.env.ALLOW_OWNER_SIGNUP = "true";
    const resSignupAttacker = await authProxyPost(
      new Request("http://localhost/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "attacker@example.com",
          password: "TestPassword123!",
          name: "Attacker",
        }),
      }),
      { params: Promise.resolve({ path: ["sign-up", "email"] }) }
    );
    expect(resSignupAttacker.status).toBe(403);

    // Attacker sign-in blocked
    const resSignInAttacker = await authProxyPost(
      new Request("http://localhost/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "attacker@example.com",
          password: "TestPassword123!",
        }),
      }),
      { params: Promise.resolve({ path: ["sign-in", "email"] }) }
    );
    expect(resSignInAttacker.status).toBe(403);

    if (prevOwner === undefined) delete process.env.OWNER_EMAIL;
    else process.env.OWNER_EMAIL = prevOwner;
    if (prevSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = prevSignup;
  });

  test("telegram webhook fails closed when secret is missing or wrong", async () => {
    const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_WEBHOOK_SECRET;

    const resMissing = await telegramPost(
      new Request("http://localhost/api/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(resMissing.status).toBe(503);

    process.env.TELEGRAM_WEBHOOK_SECRET = "correct-webhook-secret";
    const resWrong = await telegramPost(
      new Request("http://localhost/api/telegram", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-telegram-bot-api-secret-token": "wrong-secret",
        },
        body: JSON.stringify({}),
      })
    );
    expect(resWrong.status).toBe(401);

    if (prevSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
    else process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  });
});
