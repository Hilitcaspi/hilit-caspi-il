import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Match } from "../drizzle/schema";

const forbidden = vi.hoisted(() => ({
  db: vi.fn(() => {
    throw new Error("LIVE_DB_FORBIDDEN");
  }),
  email: vi.fn(() => {
    throw new Error("LIVE_EMAIL_FORBIDDEN");
  }),
  sms: vi.fn(() => {
    throw new Error("LIVE_SMS_FORBIDDEN");
  }),
}));
vi.mock("./db", () => ({ getDb: forbidden.db }));
vi.mock("./brevo", () => ({ sendEmail: forbidden.email }));
vi.mock("./vibrate", () => ({ sendSMSDetailed: forbidden.sms }));

import {
  createMatchResponseReminderStore,
  dryRunMatchResponseReminders,
  isMatchReminderSmsAllowed,
  matchReminderIsraelHour,
  matchResponseReminderDeadline,
  matchResponseReminderEligibility,
  matchResponseReminderKey,
  processMatchResponseReminders,
  runMatchResponseReminders,
  type MatchResponseReminderStore,
  type ReminderContext,
  type ReminderScan,
} from "./matchResponseReminder";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-11T10:00:00Z"); // Israel winter: noon.
const TOKEN_A = "a".repeat(48);
const TOKEN_B = "b".repeat(48);
function row(overrides: Partial<Match> = {}): Match {
  return {
    id: 1,
    singleAId: 101,
    singleBId: 202,
    status: "proposed",
    proposedAt: NOW - 24 * HOUR,
    ownerApprovedAt: NOW - 24 * HOUR,
    approvalExpiresAt: NOW + 24 * HOUR,
    approvalTokenA: TOKEN_A,
    approvalTokenB: TOKEN_B,
    ownerApprovalToken: "c".repeat(48),
    tokenAUsedAt: null,
    tokenBUsedAt: NOW - HOUR,
    approvedByA: false,
    approvedByB: true,
    followUpSentAt: null,
    returnedToPoolAt: null,
    matchDetailStatus: null,
    matchedAt: null,
    contactRevealedAt: null,
    autoExplanation: null,
    notes: null,
    ...overrides,
  } as Match;
}
function context(overrides: Partial<Match> = {}): ReminderContext {
  return {
    match: row(overrides),
    singleA: {
      id: 101,
      firstName: "ראשון",
      email: "a@example.invalid",
      phone: "0500000001",
      isActive: true,
      isSeed: false,
    },
    singleB: {
      id: 202,
      firstName: "שני",
      email: "b@example.invalid",
      phone: "0500000002",
      isActive: true,
      isSeed: false,
    },
  };
}
function fixture(initial = context()) {
  let current = initial;
  let now = NOW;
  const claims = new Set<string>();
  const email = vi
    .fn()
    .mockResolvedValue({ success: true, messageId: "accepted" });
  const sms = vi.fn().mockResolvedValue(true);
  const store: MatchResponseReminderStore = {
    listCandidates: vi.fn(async ({ afterId, limit }: ReminderScan) =>
      current.match.id > afterId ? [current.match].slice(0, limit) : []
    ),
    readContext: vi.fn(async () => structuredClone(current)),
    hasClaim: vi.fn(async key => claims.has(key)),
    claim: vi.fn(async key => {
      if (claims.has(key)) return false;
      claims.add(key);
      return true;
    }),
    record: vi.fn(async () => undefined),
  };
  return {
    store,
    claims,
    email,
    sms,
    setContext: (next: ReminderContext) => {
      current = next;
    },
    setNow: (next: number) => {
      now = next;
    },
    run: (dryRun = false, maxCandidates?: number) =>
      runMatchResponseReminders({
        store,
        senders: { email, sms },
        dryRun,
        clock: () => now,
        maxCandidates,
      }),
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("NETWORK_FORBIDDEN");
    })
  );
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("JWT_SECRET", "synthetic-reminder-test-signing-key");
});
afterEach(() => {
  expect(forbidden.db).not.toHaveBeenCalled();
  expect(forbidden.email).not.toHaveBeenCalled();
  expect(forbidden.sms).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("click recommendation recipient narrative callback", () => {
  it.each(["A", "B"] as const)("keeps one recipient narrative for unanswered side %s", async side => {
    const ctx = context(side === "B" ? { tokenAUsedAt: NOW - HOUR, tokenBUsedAt: null, approvedByA: true, approvedByB: false } : {});
    const f = fixture(ctx);
    const recipient = side === "A" ? 101 : 202;
    f.store.recipientNarrative = vi.fn(async (_match, singleId) => singleId === recipient ? "SAVED-RECIPIENT-NARRATIVE" : "WRONG-SIDE");
    const result = await f.run();
    expect(result.emailAccepted).toBe(1);
    expect(f.email.mock.calls[0][0].textContent).toContain("SAVED-RECIPIENT-NARRATIVE");
    expect(f.email.mock.calls[0][0].textContent).not.toContain("WRONG-SIDE");
    expect(f.store.recipientNarrative).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), recipient);
  });
  it("resolver errors prevent automatic email and SMS", async () => {
    const f = fixture();
    f.store.recipientNarrative = vi.fn(async () => { throw new Error("private resolver failure"); });
    const result = await f.run();
    expect(result.emailAccepted).toBe(0); expect(result.smsAccepted).toBe(0);
    expect(f.email).not.toHaveBeenCalled(); expect(f.sms).not.toHaveBeenCalled();
  });
});

describe("conditional match response reminders", () => {
  it.each(["A", "B"] as const)(
    "sends only to unanswered side %s using its original isolated token",
    async side => {
      const ctx = context(
        side === "B"
          ? {
              approvedByA: true,
              tokenAUsedAt: NOW - HOUR,
              approvedByB: false,
              tokenBUsedAt: null,
            }
          : {}
      );
      Object.assign(ctx.singleA!, {
        lastName: "SECRET_SURNAME",
        about: "תיאור ציבורי של ראשון. private-a@example.test",
        age: 35,
        city: "חיפה",
      });
      Object.assign(ctx.singleB!, {
        lastName: "SECRET_SURNAME",
        about: "תיאור ציבורי של שני. private-b@example.test",
        age: 37,
        city: "תל אביב",
      });
      const f = fixture(ctx);
      const result = await f.run();
      expect(result.emailAccepted).toBe(1);
      expect(result.smsAccepted).toBe(1);
      expect(f.email).toHaveBeenCalledTimes(1);
      expect(f.sms).toHaveBeenCalledTimes(1);
      const token = side === "A" ? TOKEN_A : TOKEN_B;
      const other = side === "A" ? TOKEN_B : TOKEN_A;
      const payload = JSON.stringify([f.email.mock.calls, f.sms.mock.calls]);
      expect(payload).toContain(
        `https://hilitcaspi.com/match/respond?token=${token}`
      );
      for (const secret of [
        other,
        "c".repeat(48),
        "SECRET_SURNAME",
        "private-a@example.test",
        "private-b@example.test",
        "intent=",
        "autoSubmit",
        "api/match-open",
      ])
        expect(payload).not.toContain(secret);
      expect(f.email.mock.calls[0][0].to.email).toBe(
        side === "A" ? "a@example.invalid" : "b@example.invalid"
      );
      expect(f.sms.mock.calls[0][1]).not.toContain("example.invalid");
      expect(f.sms.mock.calls[0][1]).not.toContain("response=");
      const body = f.email.mock.calls[0][0].textContent;
      expect(body).toContain(side === "A" ? "תיאור ציבורי של שני" : "תיאור ציבורי של ראשון");
      expect(body).not.toContain(side === "A" ? "תיאור ציבורי של ראשון" : "תיאור ציבורי של שני");
      expect(body).toContain(`token=${token}&response=yes`);
      expect(body).toContain(`token=${token}&response=no`);
      expect(body).toContain("התקבלה כבר תשובה מהצד השני, והוא ממתין לתשובתך.");
      expect(body).not.toContain("התקבל אישור מ־");
      expect(JSON.stringify(result)).not.toContain(token);
      expect(f.store.record).toHaveBeenCalledWith(
        expect.objectContaining({
          side,
          channel: "email",
          attemptType: "followup",
          success: true,
          eventKey: expect.stringContaining(
            `match-reminder:1:${side === "A" ? 101 : 202}:email`
          ),
        })
      );
    }
  );

  it.each(["A", "B"] as const)(
    "SMS-only future proposal skips side %s email before counts or claims, preserving the original SMS link",
    async side => {
      const ctx = context(
        side === "B"
          ? {
              approvedByA: true,
              tokenAUsedAt: NOW - HOUR,
              approvedByB: false,
              tokenBUsedAt: null,
            }
          : {}
      );
      const recipient = side === "A" ? ctx.singleA! : ctx.singleB!;
      recipient.emailSuppressed = true;
      const f = fixture(ctx);
      const result = await f.run();
      const emailKey = matchResponseReminderKey(1, recipient.id, "email");
      const smsKey = matchResponseReminderKey(1, recipient.id, "sms");
      expect(result).toMatchObject({
        eligibleEmail: 0,
        emailAccepted: 0,
        eligibleSms: 1,
        smsAccepted: 1,
        claims: 1,
        reasons: { email_suppressed: 1 },
      });
      expect(f.email).not.toHaveBeenCalled();
      expect(f.store.hasClaim).not.toHaveBeenCalledWith(emailKey);
      expect(f.claims).toEqual(new Set([smsKey]));
      expect(f.sms).toHaveBeenCalledWith(
        recipient.phone,
        expect.stringContaining(
          `https://hilitcaspi.com/match/respond?token=${side === "A" ? TOKEN_A : TOKEN_B}`
        )
      );
      expect(f.sms.mock.calls[0][1]).not.toContain(
        side === "A" ? TOKEN_B : TOKEN_A
      );
      expect(f.store.record).toHaveBeenCalledTimes(1);
      expect(f.store.record).toHaveBeenCalledWith(
        expect.objectContaining({ side, channel: "sms", success: true })
      );
      await f.run();
      expect(f.sms).toHaveBeenCalledTimes(1);
      expect(f.email).not.toHaveBeenCalled();
    }
  );

  it("SMS-only dry-run omits email without claims, logs, or provider calls", async () => {
    const ctx = context();
    ctx.singleA!.emailSuppressed = true;
    const f = fixture(ctx);
    const result = await f.run(true);
    expect(result).toMatchObject({
      eligibleEmail: 0,
      eligibleSms: 1,
      claims: 0,
    });
    expect(f.store.hasClaim).not.toHaveBeenCalledWith(
      matchResponseReminderKey(1, 101, "email")
    );
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.store.record).not.toHaveBeenCalled();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
  });

  it("SMS-only suppression preserves quiet hours without claiming either channel", async () => {
    const ctx = context();
    ctx.singleA!.emailSuppressed = true;
    const f = fixture(ctx);
    f.setNow(Date.parse("2026-12-11T18:00:00Z"));
    const result = await f.run();
    expect(result).toMatchObject({
      eligibleEmail: 0,
      smsAccepted: 0,
      quietHoursSms: 1,
      claims: 0,
    });
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
  });

  it("an SMS-only preference on the other side does not suppress this side's default email", async () => {
    const ctx = context();
    ctx.singleB!.emailSuppressed = true;
    const f = fixture(ctx);
    expect(await f.run()).toMatchObject({ emailAccepted: 1, smsAccepted: 1 });
    expect(f.email.mock.calls[0][0].to.email).toBe(ctx.singleA!.email);
  });

  it.each(["A", "B"] as const)(
    "legacy NULL own approval remains unanswered for side %s",
    async side => {
      const ctx = context(
        side === "A"
          ? { approvedByA: null as any }
          : {
              approvedByA: true,
              tokenAUsedAt: NOW - HOUR,
              approvedByB: null as any,
              tokenBUsedAt: null,
            }
      );
      const f = fixture(ctx);
      const result = await f.run();
      expect(result.emailAccepted).toBe(1);
      expect(result.smsAccepted).toBe(1);
      expect(f.email).toHaveBeenCalledTimes(1);
      expect(f.sms).toHaveBeenCalledTimes(1);
    }
  );

  it("opened and unopened proposals have identical eligibility/content", async () => {
    const unopened = fixture();
    const opened = fixture(
      context({ emailAOpenedAt: NOW - HOUR, emailBOpenedAt: NOW - HOUR })
    );
    expect(await unopened.run()).toEqual(await opened.run());
    expect(unopened.email.mock.calls).toEqual(opened.email.mock.calls);
    expect(unopened.sms.mock.calls).toEqual(opened.sms.mock.calls);
  });

  it.each([-1, 0, 1])(
    "enforces the 24h boundary offset %s ms",
    async offset => {
      const ctx = context({
        proposedAt: NOW - 24 * HOUR - offset,
        ownerApprovedAt: NOW - 24 * HOUR - offset,
      });
      const f = fixture(ctx);
      const result = await f.run();
      expect(result.emailAccepted).toBe(offset < 0 ? 0 : 1);
    }
  );

  it.each([-1, 0, 1])(
    "enforces explicit expiry exactly at offset %s",
    async offset => {
      const f = fixture(context({ approvalExpiresAt: NOW + offset }));
      expect((await f.run()).emailAccepted).toBe(0);
    }
  );

  it.each([-1, 0, 1])(
    "preserves 48h fallback expiry at offset %s",
    async offset => {
      const proposedAt = NOW - 48 * HOUR + offset;
      const f = fixture(
        context({
          approvalExpiresAt: null,
          proposedAt,
          ownerApprovedAt: proposedAt,
        })
      );
      expect((await f.run()).emailAccepted).toBe(0);
    }
  );

  it("an extended proposal never extends the reminder's original 48h cap", async () => {
    expect(
      (await fixture(context({ approvalExpiresAt: NOW })).run()).emailAccepted
    ).toBe(0);
    const ctx = context({
      proposedAt: NOW - 72 * HOUR,
      ownerApprovedAt: NOW - 72 * HOUR,
      approvalExpiresAt: NOW + 24 * HOUR,
    });
    const f = fixture(ctx);
    expect((await f.run()).emailAccepted).toBe(0);
    expect(ctx.match.approvalExpiresAt).toBe(NOW + 24 * HOUR);
    expect(f.store.claim).not.toHaveBeenCalled();
  });

  it.each([-1, 0, 1])("requires at least 6h remaining at offset %s ms", async offset => {
    const f = fixture(context({ approvalExpiresAt: NOW + 6 * HOUR + offset }));
    const result = await f.run();
    expect(result.emailAccepted).toBe(offset < 0 ? 0 : 1);
    expect(result.smsAccepted).toBe(offset < 0 ? 0 : 1);
    if (offset < 0) expect(f.store.claim).not.toHaveBeenCalled();
  });

  it.each([-1, 0, 1])("48h cap with extended expiry preserves 6h boundary at offset %s ms", async offset => {
    const proposedAt = NOW - 42 * HOUR + offset;
    const ctx = context({ proposedAt, ownerApprovedAt: proposedAt, approvalExpiresAt: NOW + 72 * HOUR });
    expect(matchResponseReminderDeadline(ctx.match)).toBe(proposedAt + 48 * HOUR);
    expect((await fixture(ctx).run()).emailAccepted).toBe(offset < 0 ? 0 : 1);
    expect(ctx.match.approvalExpiresAt).toBe(NOW + 72 * HOUR);
  });

  it("uses the shorter explicit deadline without changing any match field", async () => {
    const ctx = context({ approvalExpiresAt: NOW + 8 * HOUR });
    const original = structuredClone(ctx.match);
    const f = fixture(ctx);
    await f.run();
    expect(matchResponseReminderDeadline(ctx.match)).toBe(NOW + 8 * HOUR);
    expect(f.email.mock.calls[0][0].textContent).toContain("11/12/2026, 20:00");
    expect(ctx.match).toEqual(original);
  });

  it.each([
    ["recipient saved no", { tokenAUsedAt: NOW - 1, approvedByA: false }],
    ["recipient saved yes", { tokenAUsedAt: NOW - 1, approvedByA: true }],
    ["recipient zero non-null token use", { tokenAUsedAt: 0 }],
    ["own yes without token", { approvedByA: true }],
    ["other yes without use", { tokenBUsedAt: null }],
    ["other yes with zero use", { tokenBUsedAt: 0 }],
    ["other yes future use", { tokenBUsedAt: NOW + 1 }],
    ["other saved no", { approvedByB: false }],
    ["other default false", { approvedByB: false, tokenBUsedAt: null }],
    ["returned", { returnedToPoolAt: NOW - 1 }],
    ["ended", { matchDetailStatus: "ended" }],
    ["matched", { status: "matched" }],
    ["rejected", { status: "rejected" }],
    ["expired", { status: "expired" }],
    ["pending", { status: "pending" }],
    ["legacy follow-up", { followUpSentAt: NOW - 1 }],
    ["legacy zero follow-up marker", { followUpSentAt: 0 }],
    ["contact already revealed", { contactRevealedAt: NOW - 1 }],
    ["matched timestamp", { matchedAt: NOW - 1 }],
    ["invalid match id", { id: 0 }],
    ["invalid single id", { singleAId: 0 }],
    ["same participants", { singleBId: 101 }],
    ["missing proposal timestamp", { proposedAt: null }],
    ["invalid own token", { approvalTokenA: "unsafe&response=yes" }],
    ["shared participant token", { approvalTokenA: TOKEN_B }],
    ["owner token isolation", { approvalTokenA: "c".repeat(48) }],
  ] as [string, Partial<Match>][])(
    "does not send: %s",
    async (_label, overrides) => {
      const f = fixture(context(overrides));
      await f.run();
      expect(f.email).not.toHaveBeenCalled();
      expect(f.sms).not.toHaveBeenCalled();
      expect(f.store.claim).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["no owner approval", { ownerApprovedAt: null }, false],
    ["future owner approval", { ownerApprovedAt: NOW + 1 }, false],
    ["owner approval after proposal", { ownerApprovedAt: NOW - 1 }, true],
    ["invalid owner timestamp", { ownerApprovedAt: -1 }, false],
    [
      "arbitrary Boost draft",
      { ownerApprovedAt: null, autoExplanation: "[BOOST] draft" },
      false,
    ],
    [
      "sent marker alone",
      { ownerApprovedAt: null, notes: "[BOOST_SENT] synthetic" },
      false,
    ],
    [
      "Boost candidate",
      {
        ownerApprovedAt: null,
        autoExplanation: "[BOOST] synthetic",
        notes: "[BOOST_CANDIDATE] draft",
      },
      false,
    ],
    [
      "dispatched Boost",
      {
        ownerApprovedAt: null,
        autoExplanation: "[BOOST] synthetic",
        notes: "[BOOST_SENT] dispatched",
      },
      true,
    ],
    [
      "dispatched Boost wrong status",
      {
        status: "pending",
        ownerApprovedAt: null,
        autoExplanation: "[BOOST] synthetic",
        notes: "[BOOST_SENT] dispatched",
      },
      false,
    ],
    ["regular owner-approved", {}, true],
  ] as [string, Partial<Match>, boolean][])(
    "respects owner/Boost authorization: %s",
    async (_label, overrides, eligible) => {
      const f = fixture(context(overrides));
      expect((await f.run()).emailAccepted).toBe(eligible ? 1 : 0);
    }
  );

  it.each([
    "inactive",
    "seed",
    "unknown_active",
    "unknown_seed",
    "missing",
    "wrong_id",
  ])("rejects recipient %s", async mode => {
    const ctx = context();
    if (mode === "inactive") ctx.singleA!.isActive = false;
    if (mode === "seed") ctx.singleA!.isSeed = true;
    if (mode === "unknown_active") ctx.singleA!.isActive = undefined as any;
    if (mode === "unknown_seed") ctx.singleA!.isSeed = undefined as any;
    if (mode === "missing") ctx.singleA = undefined;
    if (mode === "wrong_id") ctx.singleA!.id = 303;
    const f = fixture(ctx);
    await f.run();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
  });

  it("missing first names never cause fallback contact/profile disclosure", async () => {
    const ctx = context();
    ctx.singleB!.firstName = "";
    const f = fixture(ctx);
    await f.run();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
  });

  it("email failure does not suppress direct-link SMS", async () => {
    const f = fixture();
    f.email.mockResolvedValue({
      success: false,
      error: "SECRET_PROVIDER_ERROR",
    });
    const result = await f.run();
    expect(result.emailAccepted).toBe(0);
    expect(result.smsAccepted).toBe(1);
    expect(f.claims.size).toBe(2);
    expect(JSON.stringify(result)).not.toContain("SECRET");
    await f.run();
    expect(f.email).toHaveBeenCalledTimes(1);
    expect(f.sms).toHaveBeenCalledTimes(1);
  });

  it("blocked email is not accepted and SMS independently uses its direct link", async () => {
    const f = fixture();
    f.email.mockResolvedValue({ success: true, messageId: "blocked" });
    const result = await f.run();
    expect(result.emailAccepted).toBe(0);
    expect(result.smsAccepted).toBe(1);
    expect(result.reasons.email_blocked).toBe(1);
    expect(f.store.record).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "email",
        success: false,
        failureReason: "email_blocked",
      })
    );
  });

  it("missing email still permits SMS, and missing phone still permits email", async () => {
    const ctx = context();
    ctx.singleA!.email = null;
    const f = fixture(ctx);
    expect((await f.run()).smsAccepted).toBe(1);
    expect(f.email).not.toHaveBeenCalled();
    const ctx2 = context();
    ctx2.singleA!.phone = null;
    const g = fixture(ctx2);
    expect((await g.run()).emailAccepted).toBe(1);
    expect(g.sms).not.toHaveBeenCalled();
  });

  it("SMS failure retains its claim while email succeeds", async () => {
    const f = fixture();
    f.sms.mockResolvedValue(false);
    expect((await f.run()).emailAccepted).toBe(1);
    expect(f.claims.size).toBe(2);
    await f.run();
    expect(f.sms).toHaveBeenCalledTimes(1);
  });

  it("quiet-hours SMS stays unclaimed and is skipped when the next morning has under 6h left", async () => {
    const f = fixture();
    f.setNow(Date.parse("2026-12-11T18:00:00Z")); // 20:00 Israel.
    const first = await f.run();
    expect(first.emailAccepted).toBe(1);
    expect(first.smsAccepted).toBe(0);
    expect(first.quietHoursSms).toBe(1);
    expect(f.claims).toEqual(
      new Set([matchResponseReminderKey(1, 101, "email")])
    );
    f.setNow(Date.parse("2026-12-12T07:00:00Z")); // 09:00 Israel, before noon expiry.
    const second = await f.run();
    expect(second.emailAccepted).toBe(0);
    expect(second.smsAccepted).toBe(0);
    expect(f.sms).not.toHaveBeenCalled();
    expect(f.claims.size).toBe(1);
    expect(f.email).toHaveBeenCalledTimes(1);
  });

  it("overlapping workers and repeated runs have one winner per channel", async () => {
    const f = fixture();
    const results = await Promise.all([f.run(), f.run(), f.run()]);
    expect(results.reduce((sum, x) => sum + x.emailAccepted, 0)).toBe(1);
    expect(results.reduce((sum, x) => sum + x.smsAccepted, 0)).toBe(1);
    expect(f.email).toHaveBeenCalledTimes(1);
    expect(f.sms).toHaveBeenCalledTimes(1);
    expect(f.claims.size).toBe(2);
    await f.run();
    expect(f.email).toHaveBeenCalledTimes(1);
    expect(f.sms).toHaveBeenCalledTimes(1);
  });

  it.each(["expiry", "insufficient_time", "answer", "returned", "inactive", "legacy", "quiet"])(
    "late state change after claim cancels %s without releasing claim",
    async mode => {
      const f = fixture();
      const original = f.store.claim;
      f.store.claim = vi.fn(async (key, now) => {
        const won = await original(key, now);
        if (mode === "expiry") f.setNow(NOW + 24 * HOUR);
        if (mode === "insufficient_time") f.setNow(NOW + 18 * HOUR + 1);
        if (mode === "answer")
          f.setContext(context({ tokenAUsedAt: NOW, approvedByA: false }));
        if (mode === "returned")
          f.setContext(context({ returnedToPoolAt: NOW }));
        if (mode === "inactive") {
          const ctx = context();
          ctx.singleA!.isActive = false;
          f.setContext(ctx);
        }
        if (mode === "legacy") f.setContext(context({ followUpSentAt: NOW }));
        if (mode === "quiet" && key.endsWith(":sms"))
          f.setNow(Date.parse("2026-12-11T18:00:00Z"));
        return won;
      });
      const result = await f.run();
      expect(result.cancelled).toBe(1);
      expect(f.claims.size).toBe(mode === "quiet" ? 2 : 1);
      if (mode !== "quiet") expect(f.email).not.toHaveBeenCalled();
      expect(f.sms).not.toHaveBeenCalled();
    }
  );

  it("new SMS-only suppression after an email claim cancels without false delivery or acceptance", async () => {
    const f = fixture();
    const original = f.store.claim;
    f.store.claim = vi.fn(async (key, now) => {
      const won = await original(key, now);
      if (key.endsWith(":email")) {
        const changed = context();
        changed.singleA!.emailSuppressed = true;
        f.setContext(changed);
      }
      return won;
    });
    const result = await f.run();
    expect(result).toMatchObject({
      emailAccepted: 0,
      smsAccepted: 1,
      cancelled: 1,
      claims: 2,
      reasons: { email_suppressed: 1 },
    });
    expect(f.email).not.toHaveBeenCalled();
    expect(f.claims.has(matchResponseReminderKey(1, 101, "email"))).toBe(true);
    expect(f.sms.mock.calls[0][1]).toContain(
      `https://hilitcaspi.com/match/respond?token=${TOKEN_A}`
    );
    expect(f.store.record).toHaveBeenCalledTimes(1);
    expect(f.store.record).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", success: true })
    );
    await f.run();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).toHaveBeenCalledTimes(1);
  });

  it("checks email suppression immediately before provider after fresh validation", async () => {
    const f = fixture();
    const read = f.store.readContext;
    let reads = 0;
    const suppression = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    f.store.readContext = vi.fn(async id => {
      const ctx = await read(id);
      if (++reads === 2)
        Object.defineProperty(ctx!.singleA!, "emailSuppressed", {
          get: suppression,
        });
      return ctx;
    });
    const result = await f.run();
    expect(suppression).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      emailAccepted: 0,
      smsAccepted: 1,
      cancelled: 1,
      reasons: { email_suppressed: 1 },
    });
    expect(f.email).not.toHaveBeenCalled();
    expect(f.store.record).toHaveBeenCalledTimes(1);
    expect(f.store.record).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", success: true })
    );
  });

  it("refreshes state separately before SMS after email provider changes it", async () => {
    const f = fixture();
    f.email.mockImplementation(async () => {
      f.setContext(
        context({ tokenAUsedAt: NOW, approvedByA: true, status: "matched" })
      );
      return { success: true };
    });
    expect((await f.run()).emailAccepted).toBe(1);
    expect(f.sms).not.toHaveBeenCalled();
    expect(f.claims.size).toBe(1);
  });

  it("uses refreshed destination without changing the original token after an atomic claim", async () => {
    const f = fixture();
    const original = f.store.claim;
    const updated = context();
    updated.singleA!.email = "updated@example.invalid";
    f.store.claim = vi.fn(async (key, now) => {
      const won = await original(key, now);
      f.setContext(updated);
      return won;
    });
    await f.run();
    expect(f.email.mock.calls[0][0].to.email).toBe("updated@example.invalid");
    expect(f.email.mock.calls[0][0].textContent).toContain(TOKEN_A);
  });

  it.each(["token", "proposal", "opponent"])(
    "cancels changed original %s after claim, retaining the key",
    async mode => {
      const f = fixture();
      const original = f.store.claim;
      f.store.claim = vi.fn(async (key, now) => {
        const won = await original(key, now);
        const changed = context();
        if (mode === "token") changed.match.approvalTokenA = "d".repeat(48);
        if (mode === "proposal") changed.match.proposedAt = NOW - 25 * HOUR;
        if (mode === "opponent") {
          changed.match.singleBId = 303;
          changed.singleB!.id = 303;
        }
        f.setContext(changed);
        return won;
      });
      const result = await f.run();
      expect(f.email).not.toHaveBeenCalled();
      expect(result.cancelled).toBeGreaterThanOrEqual(1);
      expect(f.claims.has(matchResponseReminderKey(1, 101, "email"))).toBe(
        true
      );
      expect(
        result.reasons.proposal_changed_after_claim
      ).toBeGreaterThanOrEqual(1);
    }
  );

  it.each([18 * HOUR + 1, 24 * HOUR])("checks the final useful-response boundary before provider at +%s ms", async elapsed => {
    const f = fixture();
    const clock = vi.fn(() => NOW);
    const read = f.store.readContext;
    let claimed = false;
    let changedClock = false;
    const claim = f.store.claim;
    f.store.claim = async (key, now) => {
      claimed = true;
      return claim(key, now);
    };
    f.store.readContext = async id => {
      const ctx = await read(id);
      if (claimed && !changedClock) {
        changedClock = true;
        clock.mockReturnValueOnce(NOW).mockReturnValue(NOW + elapsed);
      }
      return ctx;
    };
    const result = await runMatchResponseReminders({
      store: f.store,
      senders: { email: f.email, sms: f.sms },
      clock,
    });
    expect(result.cancelled).toBe(1);
    expect(result.reasons[elapsed < 24 * HOUR ? "insufficient_response_time" : "expired"]).toBeGreaterThan(0);
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
    expect(f.claims.size).toBe(1);
  });

  it("timeouts, exceptions, and log failure never release claims or retry", async () => {
    const f = fixture();
    f.email.mockRejectedValue(new Error("TIMEOUT SECRET_TOKEN"));
    f.sms.mockRejectedValue(new Error("UNKNOWN_TRANSFER SECRET_PHONE"));
    f.store.record = vi.fn(async () => {
      throw new Error("SECRET_LOG");
    });
    const result = await f.run();
    expect(result.emailAccepted).toBe(0);
    expect(result.smsAccepted).toBe(0);
    expect(f.claims.size).toBe(2);
    await f.run();
    expect(f.email).toHaveBeenCalledTimes(1);
    expect(f.sms).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it("unknown claim outcome never sends or attempts to delete its durable claim", async () => {
    const f = fixture();
    f.store.claim = vi.fn(async key => {
      f.claims.add(key);
      throw new Error("connection lost after commit");
    });
    await f.run();
    await f.run();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
    expect(f.claims.size).toBe(2);
  });

  it("dry-run reports redacted counts but never claims, records, or calls senders", async () => {
    const f = fixture();
    f.store.claim = vi.fn(async () => {
      throw new Error("WRITE_FORBIDDEN");
    });
    f.store.record = vi.fn(async () => {
      throw new Error("WRITE_FORBIDDEN");
    });
    const result = await f.run(true);
    expect(result).toMatchObject({
      dryRun: true,
      candidates: 1,
      matches: 1,
      eligibleEmail: 1,
      eligibleSms: 1,
      emailAccepted: 0,
      smsAccepted: 0,
      claims: 0,
      quietHours: false,
      israelHour: 12,
    });
    expect(f.store.claim).not.toHaveBeenCalled();
    expect(f.store.record).not.toHaveBeenCalled();
    expect(f.email).not.toHaveBeenCalled();
    expect(f.sms).not.toHaveBeenCalled();
    for (const secret of [
      "example.invalid",
      "050000",
      TOKEN_A,
      TOKEN_B,
      "ראשון",
      "שני",
    ])
      expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("dry-run quiet hours counts deferred SMS and existing claims separately", async () => {
    const f = fixture();
    f.setNow(Date.parse("2026-12-11T18:00:00Z"));
    f.claims.add(matchResponseReminderKey(1, 101, "email"));
    const result = await f.run(true);
    expect(result.eligibleEmail).toBe(0);
    expect(result.eligibleSms).toBe(0);
    expect(result.quietHoursSms).toBe(1);
    expect(result.reasons.already_claimed).toBe(1);
  });

  it("paginates past 50 already claimed matches with bounded operational scans", async () => {
    const f = fixture();
    const rows = Array.from({ length: 60 }, (_, i) => row({ id: i + 1 }));
    for (let id = 1; id <= 59; id++)
      for (const channel of ["email", "sms"] as const)
        f.claims.add(matchResponseReminderKey(id, 101, channel));
    f.store.listCandidates = vi.fn(async ({ afterId, limit }) =>
      rows.filter(row => row.id > afterId).slice(0, limit)
    );
    f.store.readContext = vi.fn(async id => context({ id }));
    const result = await f.run();
    expect(result.candidates).toBe(60);
    expect(result.emailAccepted).toBe(1);
    expect(result.smsAccepted).toBe(1);
    expect(f.store.listCandidates).toHaveBeenCalledTimes(2);
    expect(f.store.listCandidates).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ afterId: 50, limit: 50 })
    );
  });

  it("caps a scan at 200 even when a caller requests more", async () => {
    const f = fixture();
    f.store.listCandidates = vi.fn(async ({ afterId, limit }) =>
      Array.from({ length: limit }, (_, i) => row({ id: afterId + i + 1 }))
    );
    f.store.readContext = vi.fn(async () => null);
    const result = await f.run(true, 9999);
    expect(result.candidates).toBe(200);
    expect(result.batchLimitReached).toBe(true);
    expect(f.store.listCandidates).toHaveBeenCalledTimes(4);
  });

  it("automatic no-argument wrapper is disabled before DB access outside production", async () => {
    for (const env of ["test", "development", "", "staging"]) {
      vi.stubEnv("NODE_ENV", env);
      expect(await processMatchResponseReminders()).toBe(0);
    }
    const source = readFileSync(
      new URL("./automation.ts", import.meta.url),
      "utf8"
    );
    const wrapper = source.slice(
      source.indexOf("export async function processMatchFollowUps"),
      source.indexOf("export async function retryUnsentMatchEmails")
    );
    expect(wrapper).toContain(
      'if (process.env.NODE_ENV !== "production") return 0;'
    );
    expect(wrapper).toContain("return processMatchResponseReminders()");
    expect(wrapper).not.toContain("getDb()");
    expect(wrapper).not.toContain("sevenDaysAgo");
  });

  it("requires explicit senders in an injectable real run", async () => {
    await expect(
      runMatchResponseReminders({ store: fixture().store })
    ).rejects.toThrow("match_reminder_senders_required");
  });
});

describe("Israel timezone and SMS quiet hours", () => {
  it.each([
    ["2026-12-11T06:59:59.999Z", 8, false],
    ["2026-12-11T07:00:00Z", 9, true],
    ["2026-12-11T17:59:59.999Z", 19, true],
    ["2026-12-11T18:00:00Z", 20, false],
    ["2026-07-01T05:59:59.999Z", 8, false],
    ["2026-07-01T06:00:00Z", 9, true],
    ["2026-07-01T16:59:59.999Z", 19, true],
    ["2026-07-01T17:00:00Z", 20, false],
    ["2026-12-11T22:00:00Z", 0, false],
    ["2026-07-01T21:00:00Z", 0, false],
    ["2026-03-26T23:59:59Z", 1, false],
    ["2026-03-27T00:00:00Z", 3, false],
    ["2026-10-24T22:59:59Z", 1, false],
    ["2026-10-24T23:00:00Z", 1, false],
  ] as const)(
    "%s has Israel hour %s and SMS allowed %s",
    (iso, hour, allowed) => {
      expect(matchReminderIsraelHour(Date.parse(iso))).toBe(hour);
      expect(isMatchReminderSmsAllowed(Date.parse(iso))).toBe(allowed);
    }
  );
});

describe("strict Drizzle store adapter", () => {
  function dbMock() {
    const statements: any[] = [];
    const selectRows: any[][] = [];
    const db = {
      select: vi.fn(() => {
        const rows = selectRows.shift() || [];
        const chain: any = {
          from: vi.fn(() => chain),
          where: vi.fn(condition => {
            statements.push(condition);
            return chain;
          }),
          orderBy: vi.fn(() => chain),
          limit: vi.fn(async () => rows),
        };
        return chain;
      }),
      execute: vi.fn(async (_statement: SQL) => [{ affectedRows: 1 }]),
      insert: vi.fn(() => {
        throw new Error("WRITE_FORBIDDEN");
      }),
      update: vi.fn(() => {
        throw new Error("WRITE_FORBIDDEN");
      }),
      delete: vi.fn(() => {
        throw new Error("WRITE_FORBIDDEN");
      }),
    };
    return { db, statements, selectRows };
  }
  it("uses INSERT IGNORE with nonsecret logical channel keys; zero affected rows loses", async () => {
    const { db } = dbMock();
    const store = createMatchResponseReminderStore(db as any);
    const key = matchResponseReminderKey(77, 101, "sms");
    expect(await store.claim(key, NOW)).toBe(true);
    const query = new MySqlDialect().sqlToQuery(db.execute.mock.calls[0][0]);
    expect(query.sql).toMatch(/INSERT IGNORE INTO lifecycle_message_keys/);
    expect(query.params).toEqual([key, NOW]);
    db.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);
    expect(await store.claim(key, NOW)).toBe(false);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });
  it("production query excludes claimed channels independently and includes SMS after email", async () => {
    const { db, statements } = dbMock();
    const store = createMatchResponseReminderStore(db as any);
    await store.listCandidates({
      afterId: 50,
      limit: 50,
      now: NOW,
      smsAllowed: true,
      excludeClaimed: true,
    });
    const query = new MySqlDialect().sqlToQuery(statements[0]);
    expect(query.sql).toContain("NOT EXISTS");
    expect(query.sql).toContain("lifecycle_message_keys");
    expect(query.sql).toContain("':email'");
    expect(query.sql).toContain("':sms'");
    expect(query.sql).toContain(" OR ");
    expect(query.sql).not.toContain("OpenedAt");
    expect(query.params).toContain(NOW - 24 * HOUR);
    expect(query.sql).toContain("LEAST(COALESCE(NULLIF(GREATEST(COALESCE(");
    expect(query.params.filter(value => value === 48 * HOUR)).toHaveLength(2);
    expect(query.params).toContain(NOW + 6 * HOUR);
    expect(query.sql).toContain("[BOOST_SENT]");
    expect(query.sql).toContain("ownerApprovedAt");
    expect(query.sql).toContain(
      "(`matches`.`approvedByA` IS NULL OR `matches`.`approvedByA` = false)"
    );
    expect(query.sql).toContain(
      "(`matches`.`approvedByB` IS NULL OR `matches`.`approvedByB` = false)"
    );
    expect(query.sql).toContain("`matches`.`tokenAUsedAt` IS NULL");
    expect(query.sql).toContain("`matches`.`tokenBUsedAt` IS NULL");
  });

  it.each([true, false])(
    "candidate email availability excludes only exact valid SMS-only cutoff rows (SMS allowed: %s)",
    async smsAllowed => {
      const { db, statements } = dbMock();
      await createMatchResponseReminderStore(db as any).listCandidates({
        afterId: 0,
        limit: 50,
        now: NOW,
        smsAllowed,
        excludeClaimed: true,
      });
      const query = new MySqlDialect().sqlToQuery(statements[0]);
      expect(
        query.sql.match(/FROM lifecycle_marketing_settings/g)
      ).toHaveLength(2);
      for (const side of ["A", "B"]) {
        expect(query.sql).toContain(
          `reminder_preference.name = CONCAT(?, \`matches\`.\`single${side}Id\`)`
        );
      }
      expect(
        query.params.filter(value => value === "match-sms-only:single:")
      ).toHaveLength(2);
      expect(
        query.params.filter(value => value === Number.MAX_SAFE_INTEGER)
      ).toHaveLength(2);
      expect(query.sql).toContain("reminder_preference.is_enabled = true");
      expect(query.sql).toContain("reminder_preference.launched_at > 0");
      expect(query.sql).toContain("reminder_preference.launched_at <= ?");
      expect(query.sql).toContain(
        "`matches`.`proposedAt` >= reminder_preference.launched_at"
      );
      expect(query.sql).not.toContain("LIKE");
      expect(query.sql).not.toContain("match-sms-response-link");
      const branches = query.sql
        .split("NULLIF(TRIM(reminder_recipient.email), '') IS NOT NULL")
        .slice(1);
      expect(branches).toHaveLength(2);
      for (const branch of branches) {
        const [emailBranch, smsBranch] = branch.split(
          "NULLIF(TRIM(reminder_recipient.phone), '') IS NOT NULL"
        );
        expect(emailBranch).toContain(
          "AND NOT EXISTS (SELECT 1 FROM lifecycle_marketing_settings"
        );
        expect(emailBranch).toContain("':email'");
        expect(smsBranch.split("':sms'")[0]).not.toContain(
          "reminder_preference"
        );
      }
      expect(db.execute).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["missing", undefined, false],
    ["off", { isEnabled: false, launchedAt: NOW - 24 * HOUR }, false],
    ["missing cutoff", { isEnabled: true, launchedAt: null }, false],
    ["zero cutoff", { isEnabled: true, launchedAt: 0 }, false],
    [
      "unsafe cutoff",
      { isEnabled: true, launchedAt: Number.MAX_SAFE_INTEGER + 1 },
      false,
    ],
    ["fractional cutoff", { isEnabled: true, launchedAt: 1.5 }, false],
    [
      "string cutoff",
      { isEnabled: true, launchedAt: String(NOW - 24 * HOUR) },
      false,
    ],
    [
      "pre-cutoff proposal",
      { isEnabled: true, launchedAt: NOW - 24 * HOUR + 1 },
      false,
    ],
    [
      "proposal at cutoff",
      { isEnabled: true, launchedAt: NOW - 24 * HOUR },
      true,
    ],
    [
      "proposal after cutoff",
      { isEnabled: true, launchedAt: NOW - 24 * HOUR - 1 },
      true,
    ],
  ] as const)(
    "production context uses persisted proposal time and exact per-side SMS-only preference: %s",
    async (_label, preference, suppressed) => {
      const { db, statements, selectRows } = dbMock();
      const original = context();
      selectRows.push(
        [original.match],
        [original.singleA],
        [original.singleB],
        preference ? [preference] : [],
        [{ isEnabled: true, launchedAt: original.match.proposedAt }]
      );
      const ctx = await createMatchResponseReminderStore(db as any).readContext(
        1
      );
      expect(ctx!.singleA!.emailSuppressed).toBe(suppressed);
      expect(ctx!.singleB!.emailSuppressed).toBe(true);
      const dialect = new MySqlDialect();
      expect(dialect.sqlToQuery(statements[3]).params).toEqual([
        "match-sms-only:single:101",
      ]);
      expect(dialect.sqlToQuery(statements[4]).params).toEqual([
        "match-sms-only:single:202",
      ]);
      expect(dialect.sqlToQuery(statements[3]).sql).toContain(
        "`lifecycle_marketing_settings`.`name` = ?"
      );
      const f = fixture(ctx!);
      expect(await f.run()).toMatchObject({
        emailAccepted: suppressed ? 0 : 1,
        smsAccepted: 1,
      });
      expect(db.execute).not.toHaveBeenCalled();
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(db.delete).not.toHaveBeenCalled();
    }
  );

  it("real adapter dry-run executes SELECTs only, even when channels are eligible", async () => {
    const { db, selectRows } = dbMock();
    const ctx = context();
    selectRows.push([ctx.match]);
    // A email context + claim, A SMS context + claim, B email context, B SMS context.
    for (const sideChannel of [0, 1, 2, 3]) {
      selectRows.push([ctx.match], [ctx.singleA], [ctx.singleB], [], []);
      if (sideChannel < 2) selectRows.push([]);
    }
    const result = await dryRunMatchResponseReminders(db as any, {
      clock: () => NOW,
    });
    expect(result.eligibleEmail).toBe(1);
    expect(result.eligibleSms).toBe(1);
    expect(db.execute).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });
});
