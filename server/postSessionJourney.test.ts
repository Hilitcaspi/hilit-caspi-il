import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { lifecycleMarketingSettings } from "../drizzle/schema";

const external = vi.hoisted(() => ({
  getDb: vi.fn(), send: vi.fn(), eligibility: vi.fn(), suppression: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("No network or live DB in journey tests"); }),
}));
vi.mock("./db", () => ({ getDb: external.getDb }));
vi.mock("./brevo", () => ({ sendEmail: external.send, isPermanentlyBlockedEmail: (email: string) => email === "blocked@example.test" }));
vi.mock("./sessionUpgradeOffers", () => ({ getSessionUpgradeEligibility: external.eligibility }));
vi.mock("./emailUnsubscribe", async importOriginal => {
  const actual = await importOriginal<typeof import("./emailUnsubscribe")>();
  return { ...actual, isEmailMarketingSuppressed: external.suppression };
});
import {
  buildPostSessionJourneyEmail, createPostSessionJourneyStore, dryRunPostSessionJourney,
  POST_SESSION_COHORT_FROM, POST_SESSION_JOURNEY_LAUNCH_AT, POST_SESSION_JOURNEY_KEY,
  postSessionMessageKey, processPostSessionJourney, runPostSessionJourney,
  selectPostSessionJourneyStage,
  type PostSessionActivity, type PostSessionCandidate, type PostSessionContext,
  type PostSessionJourneyDependencies, type PostSessionJourneyStore,
} from "./postSessionJourney";

const DAY = 86_400_000;
const NOW = POST_SESSION_JOURNEY_LAUNCH_AT + DAY;
const PAID_AT = NOW - 9 * DAY;
const EMAIL = "synthetic@example.test";
const candidate = (id = 1, email = EMAIL): PostSessionCandidate => ({ id, email, paidAt: PAID_AT });
const context = (): PostSessionContext => ({
  eligibility: { sessionPaid: true, paidDatabase: false, hasClick: false, sessionPaidAt: PAID_AT },
  firstName: "נועם לדוגמה", allowed: true, activity: [], recentEmailAt: null,
});
const sentActivity = (stage: number, sentAt: number): PostSessionActivity => ({ emailIndex: stage, status: "sent", sentAt, createdAt: sentAt });

/** Shared in-memory persistence survives worker instances; provider and DB are
 * fully injected, and no process can make a real claim or send a live message.
 */
function harness(candidates = [candidate()]) {
  const state = new Map<string, PostSessionContext>();
  const claims = new Set<string>();
  const lockedUntil = new Map<string, number>();
  const logs = new Map<number, { email: string; activity: PostSessionActivity }>();
  let cursor = 0;
  let nextId = 1;
  const get = (email: string) => { if (!state.has(email)) state.set(email, context()); return state.get(email)!; };
  let reads = 0;
  let onRead: ((email: string, count: number) => void) | undefined;
  const store: PostSessionJourneyStore = {
    readCursor: vi.fn(async () => cursor),
    saveCursor: vi.fn(async value => { cursor = value; }),
    listCandidates: vi.fn(async (afterId, limit) => candidates.filter(c => c.id > afterId).slice(0, limit)),
    readContext: vi.fn(async email => { onRead?.(email, ++reads); return structuredClone(get(email)); }),
    claim: vi.fn(async (c, stage, _template, now, gapMs) => {
      const email = c.email.trim().toLowerCase();
      const key = postSessionMessageKey(email, stage);
      if (claims.has(key) || (lockedUntil.get(email) || 0) > now) return null;
      claims.add(key); lockedUntil.set(email, now + gapMs);
      const activity = { emailIndex: stage, status: "processing", sentAt: null, createdAt: now };
      const id = nextId++; logs.set(id, { email, activity }); get(email).activity.push(activity); return id;
    }),
    finish: vi.fn(async (id, status, now) => {
      const log = logs.get(id)!; log.activity.status = status; log.activity.sentAt = status === "sent" ? now : null;
      if (status === "sent") get(log.email).recentEmailAt = now;
    }),
  };
  const deps: PostSessionJourneyDependencies = {
    store,
    send: vi.fn(async () => ({ success: true, messageId: "synthetic-provider-id" })),
    checkProvider: vi.fn(async () => null),
  };
  return { deps, store, state, get, claims, logs, onRead: (hook: typeof onRead) => { onRead = hook; } };
}

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-post-session-test-secret");
  vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.stubGlobal("fetch", external.forbidden);
  external.eligibility.mockResolvedValue(context().eligibility);
  external.suppression.mockResolvedValue({ suppressed: false, reason: null });
});
afterEach(() => {
  expect(external.forbidden).not.toHaveBeenCalled();
  expect(external.send).not.toHaveBeenCalled();
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("post-session purchase-based timing", () => {
  it("waits seven full days; then uses days 7/10/14 with a three-day actual-send gap", () => {
    const purchase = POST_SESSION_JOURNEY_LAUNCH_AT;
    expect(selectPostSessionJourneyStage(purchase, purchase + 7 * DAY - 1, [])).toBeNull();
    expect(selectPostSessionJourneyStage(purchase, purchase + 7 * DAY, [])).toBe(1);
    const a = [sentActivity(1, purchase + 7 * DAY)];
    expect(selectPostSessionJourneyStage(purchase, purchase + 10 * DAY - 1, a)).toBeNull();
    expect(selectPostSessionJourneyStage(purchase, purchase + 10 * DAY, a)).toBe(2);
    a.push(sentActivity(2, purchase + 10 * DAY));
    expect(selectPostSessionJourneyStage(purchase, purchase + 13 * DAY, a)).toBeNull();
    expect(selectPostSessionJourneyStage(purchase, purchase + 14 * DAY, a)).toBe(3);
  });
  it("enrolls only the fixed 30-day prelaunch cohort and future purchases; expires at day 60", () => {
    expect(selectPostSessionJourneyStage(POST_SESSION_COHORT_FROM - 1, NOW, [])).toBeNull();
    expect(selectPostSessionJourneyStage(POST_SESSION_COHORT_FROM, POST_SESSION_JOURNEY_LAUNCH_AT, [])).toBe(1);
    expect(selectPostSessionJourneyStage(NOW + DAY, NOW, [])).toBeNull();
    expect(selectPostSessionJourneyStage(PAID_AT, PAID_AT + 60 * DAY + 1, [])).toBeNull();
    expect(selectPostSessionJourneyStage(NOW, NOW + 7 * DAY, [])).toBe(1);
  });
  it("starts a historical 30-day purchase at stage one, never three emails at once", async () => {
    const h = harness(); h.get(EMAIL).eligibility.sessionPaidAt = POST_SESSION_COHORT_FROM;
    expect((await runPostSessionJourney({ now: NOW }, h.deps)).sent).toBe(1);
    expect((await runPostSessionJourney({ now: NOW }, h.deps)).sent).toBe(0);
    expect(h.deps.send).toHaveBeenCalledTimes(1);
    expect(selectPostSessionJourneyStage(POST_SESSION_COHORT_FROM, NOW + 3 * DAY - 1, h.get(EMAIL).activity)).toBeNull();
    expect(selectPostSessionJourneyStage(POST_SESSION_COHORT_FROM, NOW + 3 * DAY, h.get(EMAIL).activity)).toBe(2);
  });
  it.each(["processing", "failed", "cancelled", "pending"])("holds an entire journey after %s rather than retrying or progressing", status => {
    expect(selectPostSessionJourneyStage(PAID_AT, NOW + 20 * DAY, [{ emailIndex: 1, status, sentAt: NOW, createdAt: NOW }])).toBeNull();
  });
  it("rejects noncontiguous or duplicate stage history", () => {
    expect(selectPostSessionJourneyStage(PAID_AT, NOW, [sentActivity(2, NOW - 8 * DAY)])).toBeNull();
    expect(selectPostSessionJourneyStage(PAID_AT, NOW, [sentActivity(1, NOW - 8 * DAY), sentActivity(1, NOW - 8 * DAY)])).toBeNull();
  });
});

describe("durable worker and eligibility rechecks", () => {
  it("persists all three stages across worker runs, normalizes keys, and never repeats", async () => {
    const h = harness();
    expect((await runPostSessionJourney({ now: NOW }, h.deps)).sent).toBe(1);
    expect((await runPostSessionJourney({ now: NOW + 3 * DAY }, h.deps)).sent).toBe(1);
    expect((await runPostSessionJourney({ now: NOW + 7 * DAY }, h.deps)).sent).toBe(1);
    expect((await runPostSessionJourney({ now: NOW + 20 * DAY }, h.deps)).sent).toBe(0);
    expect(h.claims.size).toBe(3);
    expect(postSessionMessageKey(` ${EMAIL.toUpperCase()} `, 1)).toBe(postSessionMessageKey(EMAIL, 1));
    expect(postSessionMessageKey(EMAIL, 1)).not.toContain(EMAIL);
  });
  it("allows only one sender across concurrent runs", async () => {
    const h = harness();
    await Promise.all([runPostSessionJourney({ now: NOW }, h.deps), runPostSessionJourney({ now: NOW }, h.deps)]);
    expect(h.deps.send).toHaveBeenCalledTimes(1); expect(h.claims.size).toBe(1);
  });
  it.each(["unsubscribed", "permanently_blocked", "no_affirmative_email_consent", "coaching_or_click_buyer"])("skips %s without a claim", async reason => {
    const h = harness(); Object.assign(h.get(EMAIL), { allowed: false, reason });
    const result = await runPostSessionJourney({ now: NOW }, h.deps);
    expect(result.reasons[reason]).toBe(1); expect(h.claims.size).toBe(0); expect(h.deps.send).not.toHaveBeenCalled();
  });
  it.each(["sessionPaid", "hasClick"])("rechecks current %s status before every stage", async field => {
    const h = harness();
    await runPostSessionJourney({ now: NOW }, h.deps);
    h.get(EMAIL).eligibility[field as "sessionPaid" | "hasClick"] = field === "hasClick";
    await runPostSessionJourney({ now: NOW + 3 * DAY }, h.deps);
    expect(h.deps.send).toHaveBeenCalledTimes(1);
  });
  it("switches a later stage to exact MATCH800 and hides MEET10 after an actual database purchase", async () => {
    const h = harness(); await runPostSessionJourney({ now: NOW }, h.deps);
    h.get(EMAIL).eligibility.paidDatabase = true;
    await runPostSessionJourney({ now: NOW + 3 * DAY }, h.deps);
    const input = vi.mocked(h.deps.send).mock.calls[1][0];
    expect(input.htmlContent).toContain("MATCH800"); expect(input.htmlContent).toContain("בדיוק 800 ₪");
    expect(input.htmlContent).not.toContain("MEET10"); expect(input.htmlContent).not.toContain("MATCH500");
  });
  it("cancels on unsubscribe immediately after claim, with no provider invocation", async () => {
    const h = harness(); h.onRead((_email, count) => { if (count === 3) Object.assign(h.get(EMAIL), { allowed: false, reason: "crm_unsubscribed" }); });
    const result = await runPostSessionJourney({ now: NOW }, h.deps);
    expect(result.claims).toBe(1); expect(h.get(EMAIL).activity[0].status).toBe("cancelled"); expect(h.deps.send).not.toHaveBeenCalled();
  });
  it("does not send stale lower-tier credit when paid database status changes after claim", async () => {
    const h = harness(); h.onRead((_email, count) => { if (count === 3) h.get(EMAIL).eligibility.paidDatabase = true; });
    await runPostSessionJourney({ now: NOW }, h.deps);
    expect(h.deps.send).not.toHaveBeenCalled(); expect(h.get(EMAIL).activity[0].status).toBe("cancelled");
  });
  it("respects the configured global marketing rest period", async () => {
    const h = harness(); h.get(EMAIL).recentEmailAt = NOW - 3 * DAY;
    expect((await runPostSessionJourney({ now: NOW, minMarketingGapHours: 96 }, h.deps)).sent).toBe(0);
    expect((await runPostSessionJourney({ now: NOW, minMarketingGapHours: 20 }, h.deps)).sent).toBe(1);
  });
  it("allows unrelated mail 21 hours ago with a 20-hour setting but not a journey stage one day ago", async () => {
    const h = harness(); h.get(EMAIL).recentEmailAt = NOW - 21 * 3_600_000;
    expect((await runPostSessionJourney({ now: NOW, minMarketingGapHours: 20 }, h.deps)).sent).toBe(1);
    h.get(EMAIL).eligibility.sessionPaidAt = NOW - 20 * DAY;
    expect((await runPostSessionJourney({ now: NOW + DAY, minMarketingGapHours: 20 }, h.deps)).sent).toBe(0);
    expect(h.deps.send).toHaveBeenCalledTimes(1);
  });
  it("checks current provider blocks and fails closed if verification fails", async () => {
    const h = harness(); vi.mocked(h.deps.checkProvider).mockResolvedValue("provider_smtp_blocked");
    expect((await runPostSessionJourney({ now: NOW }, h.deps)).claims).toBe(0);
    vi.mocked(h.deps.checkProvider).mockRejectedValue(new Error("timeout"));
    expect((await runPostSessionJourney({ now: NOW }, h.deps)).errors).toBe(1);
    expect(h.deps.send).not.toHaveBeenCalled();
  });
});

describe("provider unknown boundary never retries automatically", () => {
  it.each(["timeout", "failure", "missing_message_id", "blocked"])("holds the journey after %s", async kind => {
    const h = harness();
    if (kind === "timeout") vi.mocked(h.deps.send).mockRejectedValue(new Error("accepted maybe, timed out"));
    else vi.mocked(h.deps.send).mockResolvedValue(kind === "blocked" ? { success: true, messageId: "blocked" } : kind === "failure" ? { success: false } : { success: true });
    const result = await runPostSessionJourney({ now: NOW }, h.deps);
    expect(result.unknown).toBe(1); expect(h.claims.size).toBe(1);
    await runPostSessionJourney({ now: NOW + 15 * DAY }, h.deps);
    expect(h.deps.send).toHaveBeenCalledTimes(1); expect(h.get(EMAIL).activity[0].status).toBe("failed");
  });
  it("does not resend when provider accepted but final database write failed", async () => {
    const h = harness(); vi.mocked(h.store.finish).mockRejectedValue(new Error("DB connection lost"));
    const result = await runPostSessionJourney({ now: NOW }, h.deps);
    expect(result.unknown).toBe(1); expect(h.get(EMAIL).activity[0].status).toBe("processing");
    await runPostSessionJourney({ now: NOW + 15 * DAY }, h.deps);
    expect(h.deps.send).toHaveBeenCalledTimes(1);
  });
});

describe("bounded scans, caps, dry-run, and production activation", () => {
  it("advances durable keyset cursor across a suppressed prefix instead of starving later buyers", async () => {
    const people = Array.from({ length: 120 }, (_, i) => candidate(i + 1, `synthetic-${i}@example.test`));
    const h = harness(people); people.slice(0, 100).forEach(c => { h.get(c.email).allowed = false; });
    const a = await runPostSessionJourney({ now: NOW, scanLimit: 100, limit: 1 }, h.deps);
    expect(a.scanned).toBe(100); expect(a.scanLimitReached).toBe(true); expect(a.nextCursor).toBe(100);
    const b = await runPostSessionJourney({ now: NOW, scanLimit: 100, limit: 1 }, h.deps);
    expect(b.sent).toBe(1); expect(b.nextCursor).toBe(101); expect(h.deps.send).toHaveBeenCalledTimes(1);
  });
  it("strictly caps claims even when skipped rows use continue paths", async () => {
    const h = harness(Array.from({ length: 9 }, (_, i) => candidate(i + 1, `test${i}@example.test`)));
    const r = await runPostSessionJourney({ now: NOW, limit: 2 }, h.deps);
    expect(r.claims).toBe(2); expect(h.deps.send).toHaveBeenCalledTimes(2);
  });
  it("dry-run returns aggregates with no writes, cursor, claims, provider reads or delivery", async () => {
    const h = harness(); const result = await runPostSessionJourney({ now: NOW, dryRun: true }, h.deps);
    expect(result).toMatchObject({ eligible: 1, claims: 0, sent: 0, offers: { MEET10: 1, MATCH500: 1, MATCH800: 0 }, providerChecks: "not_performed" });
    expect(h.store.claim).not.toHaveBeenCalled(); expect(h.store.saveCursor).not.toHaveBeenCalled(); expect(h.store.readCursor).not.toHaveBeenCalled();
    expect(h.deps.checkProvider).not.toHaveBeenCalled(); expect(h.deps.send).not.toHaveBeenCalled(); expect(JSON.stringify(result)).not.toContain(EMAIL);
  });
  it("returns before DB/provider access outside production using the existing guard", async () => {
    expect(await processPostSessionJourney()).toEqual({ skipped: "non_production" }); expect(external.getDb).not.toHaveBeenCalled();
  });
  it("requires the existing lifecycle settings flag even in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    external.getDb.mockResolvedValue({ select: () => ({ from: (table: unknown) => { expect(table).toBe(lifecycleMarketingSettings); return { where: () => ({ limit: async () => [{ isEnabled: false }] }) }; } }) });
    expect(await processPostSessionJourney()).toEqual({ skipped: "lifecycle_disabled" });
  });
  it("exported dry-run takes only the SELECT candidate path when the cohort is empty", async () => {
    const db = { execute: vi.fn(async (query: any) => { const rendered = new MySqlDialect().sqlToQuery(query); expect(rendered.sql.trim()).toMatch(/^SELECT /); return [[], []]; }), insert: external.forbidden, update: external.forbidden, transaction: external.forbidden };
    external.getDb.mockResolvedValue(db);
    expect(await dryRunPostSessionJourney({ now: NOW })).toMatchObject({ dryRun: true, scanned: 0 });
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
});

describe("read-only production context adapter", () => {
  function adapterFixture(overrides: { profiles?: any[]; crm?: any[]; consent?: boolean; coaching?: any[] } = {}) {
    const db = {
      execute: vi.fn(async (query: any) => {
        const { sql: text, params } = new MySqlDialect().sqlToQuery(query);
        expect(text.trim()).toMatch(/^SELECT /);
        if (text.includes("CASE WHEN")) { expect(text).toContain("lifecycle_message_keys"); expect(params.some(p => String(p).startsWith("dna-email-consent:v1:"))).toBe(true); return [[{ hasConsent: overrides.consent === false ? 0 : 1 }], []]; }
        if (text.includes("FROM singles")) return [overrides.profiles || [], []];
        if (text.includes("FROM crm_leads")) return [overrides.crm || [{ name: "נועם דוגמה", emailUnsubscribed: 0, status: "new_lead" }], []];
        if (text.includes("FROM completed_payments")) return [overrides.coaching || [], []];
        if (text.includes("MAX(sentAt)")) return [[{ recentAt: null }], []];
        throw new Error("unexpected query");
      }),
      select: vi.fn(() => ({ from: () => ({ where: async () => [] }) })),
      insert: external.forbidden, update: external.forbidden, transaction: external.forbidden,
    };
    return db;
  }
  it("supports an explicitly consenting DNA purchaser with NO database profile", async () => {
    const db = adapterFixture(); const store = await createPostSessionJourneyStore(db as any);
    expect(await store.readContext(EMAIL, NOW)).toMatchObject({ allowed: true, firstName: "נועם" });
  });
  it("does not infer consent from a CRM/DNA record or an unsubscribe=false default", async () => {
    const store = await createPostSessionJourneyStore(adapterFixture({ consent: false }) as any);
    expect(await store.readContext(EMAIL, NOW)).toMatchObject({ allowed: false, reason: "no_affirmative_email_consent" });
  });
  it("never treats a free isPaid database profile as paid credit eligibility", async () => {
    const db = adapterFixture({ profiles: [{ firstName: "נועם", isPaid: 1, isActive: 1, isSeed: 0, boostExcluded: 0, market: "il", consentEmailMarketing: 1 }] });
    const store = await createPostSessionJourneyStore(db as any);
    expect((await store.readContext(EMAIL, NOW)).eligibility.paidDatabase).toBe(false);
  });
  it.each([
    { crm: [{ emailUnsubscribed: 1 }], reason: "crm_suppression" },
    { crm: [{ status: "client_coaching" }], reason: "crm_suppression" },
    { coaching: [{ id: 99 }], reason: "coaching_or_click_buyer" },
    { profiles: [{ isActive: 0 }], reason: "profile_suppression" },
  ])("fails closed for persisted suppression %j", async ({ reason, ...data }) => {
    const store = await createPostSessionJourneyStore(adapterFixture(data) as any);
    expect(await store.readContext(EMAIL, NOW)).toMatchObject({ allowed: false, reason });
  });
});

describe("persistent SQL claim adapter", () => {
  function fixture(duplicate = false, lockBusy = false, missingLog = false) {
    const queries: string[] = [];
    const params: unknown[][] = [];
    const transactionState = { committed: 0, rolledBack: 0 };
    const values = vi.fn(async (_value: unknown) => [{ insertId: missingLog ? 0 : 77 }]);
    const set = vi.fn((_value: unknown) => ({ where: async () => [{ affectedRows: 1 }] }));
    const tx = {
      execute: vi.fn(async (query: any) => {
        const rendered = new MySqlDialect().sqlToQuery(query);
        const text = rendered.sql;
        queries.push(text); params.push(rendered.params);
        return [{ affectedRows: text.includes("INSERT IGNORE INTO lifecycle_message_keys") && duplicate || text.includes("UPDATE lifecycle_recipient_locks SET locked_until") && lockBusy ? 0 : 1 }];
      }),
      insert: vi.fn(() => ({ values })), update: vi.fn(() => ({ set })),
    };
    const db = { transaction: vi.fn(async (action: (t: typeof tx) => Promise<unknown>) => {
      try { const value = await action(tx); transactionState.committed++; return value; }
      catch (error) { transactionState.rolledBack++; throw error; }
    }), ...tx };
    return { db, tx, queries, values, set, params, transactionState };
  }
  const template = { subject: "Synthetic", htmlBody: "<p>Synthetic</p>", textBody: "Synthetic" };
  it("commits an irreversible unique lifecycle claim and processing log in the same transaction", async () => {
    const f = fixture(); const store = await createPostSessionJourneyStore(f.db as any);
    expect(await store.claim(candidate(), 1, template, NOW, 20 * 3_600_000)).toBe(77);
    expect(f.db.transaction).toHaveBeenCalledTimes(1);
    expect(f.queries[0]).toContain("INSERT IGNORE INTO lifecycle_message_keys");
    expect(f.values).toHaveBeenCalledWith(expect.objectContaining({ journeyKey: POST_SESSION_JOURNEY_KEY, emailIndex: 1, status: "processing" }));
    expect(f.set).toHaveBeenCalledWith({ emailLogId: 77 });
    expect(f.params[0][0]).toBe(postSessionMessageKey(EMAIL, 1));
    expect(f.queries.at(-1)).toContain("SET email_log_id=");
    expect(f.params.at(-1)?.[0]).toBe(77);
    expect(f.transactionState).toEqual({ committed: 1, rolledBack: 0 });
  });
  it("does not create or send a log when a durable stage key already exists", async () => {
    const f = fixture(true); const store = await createPostSessionJourneyStore(f.db as any);
    expect(await store.claim(candidate(), 1, template, NOW, DAY)).toBeNull();
    expect(f.values).not.toHaveBeenCalled();
  });
  it.each([[true, false], [false, true]])("throws to roll back a busy recipient lock or missing durable log id (%s/%s)", async (busy, missing) => {
    const f = fixture(false, busy, missing); const store = await createPostSessionJourneyStore(f.db as any);
    await expect(store.claim(candidate(), 1, template, NOW, DAY)).rejects.toThrow(/post_session_recipient_busy|post_session_log_id_missing/);
    expect(f.transactionState).toEqual({ committed: 0, rolledBack: 1 });
    if (busy) expect(f.values).not.toHaveBeenCalled();
  });
  it("throws when final processing-to-sent CAS affects zero rows", async () => {
    const where = vi.fn(async (query: any) => {
      const rendered = new MySqlDialect().sqlToQuery(query);
      expect(rendered.params).toContain(77);
      expect(rendered.params).toContain("processing");
      return [{ affectedRows: 0 }];
    });
    const set = vi.fn(() => ({ where }));
    const store = await createPostSessionJourneyStore({ update: vi.fn(() => ({ set })) } as any);
    await expect(store.finish(77, "sent", NOW)).rejects.toThrow("post_session_final_status_unconfirmed");
    expect(set).toHaveBeenCalledWith({ status: "sent", sentAt: NOW, errorMessage: null });
  });
  it("scans canonical buyer keys with independently verified provider receipts and fixed bounded cohort", async () => {
    const execute = vi.fn(async (query: any) => {
      const rendered = new MySqlDialect().sqlToQuery(query);
      expect(rendered.sql).toContain("INNER JOIN grow_payment_receipts");
      expect(rendered.sql).toContain("r.state='verified'");
      expect(rendered.sql).toContain("r.category='provider_confirmed'");
      expect(rendered.sql).toContain("p.amount_agorot=50000");
      expect(rendered.sql).toContain("GROUP BY LOWER(TRIM(p.email))");
      expect(rendered.params).toContain(POST_SESSION_COHORT_FROM);
      expect(rendered.params.at(-1)).toBe(50);
      return [[], []];
    });
    const store = await createPostSessionJourneyStore({ execute } as any);
    expect(await store.listCandidates(100, 50, NOW)).toEqual([]);
  });
});

describe("brand, honest meeting language, offers and safe preview", () => {
  const preview = (stage: 1 | 2 | 3, paidDatabase = false) => buildPostSessionJourneyEmail(stage, {
    email: EMAIL, paidDatabase, unsubscribeUrl: "https://hilitcaspi.com/unsubscribe?preview=synthetic",
  });
  const section = (html: string, name: string) => html.match(new RegExp(`<div data-section="${name}"[^>]*>([\\s\\S]*?)</div>`))?.[1] || "";
  const visibleText = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

  it.each([1, 2, 3] as const)("renders stage %s mobile RTL in usual purple/cream with real Hilit photo and signed unsubscribe", stage => {
    const message = buildPostSessionJourneyEmail(stage, { email: EMAIL, firstName: "נועם לדוגמה", paidDatabase: false });
    expect(message.htmlBody).toContain('lang="he" dir="rtl"'); expect(message.htmlBody).toContain("max-width:600px");
    expect(message.htmlBody).toContain("#191265"); expect(message.htmlBody).toContain("#f0eadc"); expect(message.htmlBody).toContain("#ffe27c"); expect(message.htmlBody).toContain("hilit-profile_6821862b.jpg");
    expect(message.htmlBody).toContain("unsubscribe?token="); expect(message.textBody).toContain("unsubscribe?token=");
    expect(message.htmlBody).toContain("coupon=MATCH500"); expect(message.htmlBody).toContain("coupon=MEET10");
    expect(message.htmlBody).toContain("utm_source=email"); expect(message.htmlBody).toContain(`stage_${stage}_match500`);
    expect(message.htmlBody).not.toContain("?token=undefined"); expect(message.htmlBody).not.toContain("עבר שבוע מאז שנפגשנו");
    expect(message.textBody).not.toMatch(/הפגישה שכבר התקיימה|הפגישה אינה נחשבת|אינה נחשבת אוטומטית/);
    expect(message.textBody.split(/\s+/).length).toBeLessThan(250);
  });
  it("has distinct stage messages without a fabricated deadline or meeting attendance", () => {
    const mails = ([1, 2, 3] as const).map(stage => buildPostSessionJourneyEmail(stage, { email: EMAIL, paidDatabase: false, unsubscribeUrl: `${"https://hilitcaspi.com"}/unsubscribe?preview=synthetic` }));
    expect(new Set(mails.map(m => m.subject)).size).toBe(3);
    expect(mails[0].textBody).toContain("אם עוד לא נפגשנו"); expect(mails[0].textBody).toContain("רציתי לספר לכם על קליק אישי");
    expect(mails[1].subject).toContain("מעבר למאגר"); expect(mails[1].textBody).toContain("המאגר פותח אפשרויות להיכרות דרך הפרופיל והשאלון");
    expect(mails[1].textBody).toContain("אני בוחרת בעצמי את ההצעות");
    expect(mails[2].subject).toContain("הזמנה אישית"); expect(mails[2].textBody).toContain("רציתי להזמין אתכם שוב, באופן אישי");
    expect(mails[2].textBody).toContain("אפשר לקרוא על השירות בנחת");
    for (const mail of mails) expect(`${mail.subject}\n${mail.textBody}`).not.toMatch(/עד חצות|ההטבה מסתיימת|פג תוקף|הזדמנות אחרונה|רק היום|נותרו \d|מאז שנפגשנו|הפגישה שכבר התקיימה|פגישה שנייה|מתקזז אוטומטית/);
  });
  it.each(([1, 2, 3] as const).flatMap(stage => [false, true].map(paidDatabase => ({ stage, paidDatabase }))))("clarifies no additional meeting is needed below the benefit in stage $stage (paid database: $paidDatabase)", ({ stage, paidDatabase }) => {
    const mail = preview(stage, paidDatabase);
    const clarification = "כבר הייתם בפגישה ולא רוצים פגישה נוספת? אפשר להמשיך בלעדיה. עלות הפגישה ששולמה מתקזזת ממחיר קליק אישי.";
    const benefit = section(mail.htmlBody, "purchase-benefit");
    expect(benefit).toContain('data-section="meeting-clarification"');
    expect(visibleText(benefit)).toContain(clarification);
    expect(mail.textBody).toContain(clarification);
    expect(mail.textBody.split(clarification)).toHaveLength(2);
    expect(benefit.indexOf("10% הנחה נוספת על היתרה אחרי הקיזוז")).toBeLessThan(benefit.indexOf(clarification));
    expect(mail.textBody.indexOf("10% הנחה נוספת על היתרה אחרי הקיזוז")).toBeLessThan(mail.textBody.indexOf(clarification));
    // The only mention is the conditional question followed by an explicit opt-out,
    // not a new meeting entitlement or a second deduction on top of MATCH.
    expect(mail.textBody.match(/פגישה נוספת/g)).toHaveLength(1);
    expect(mail.subject).not.toMatch(/פגישה נוספת|פגישה שנייה/);
    expect(mail.textBody).not.toMatch(/תקבלו פגישה נוספת|כולל פגישה נוספת|חייבים פגישה|נדרשת פגישה נוספת|נתאם פגישה נוספת|קיזוז נוסף|קיזוז כפול|מאז שנפגשנו/);
    expect(`${mail.subject}\n${visibleText(mail.htmlBody)}\n${mail.textBody}`).not.toMatch(/[—–]|\p{Script=Hebrew}\s*\/\s*\p{Script=Hebrew}/u);
    expect(mail.textBody.split(/\s+/).length).toBeLessThan(250);
    expect(external.getDb).not.toHaveBeenCalled();
  });
  it.each([1, 2, 3] as const)("leads stage %s with complete personal service and a service CTA, before a separate small benefit box", stage => {
    const mail = preview(stage);
    const service = section(mail.htmlBody, "personal-service");
    const benefit = section(mail.htmlBody, "purchase-benefit");
    const alternative = section(mail.htmlBody, "database-alternative");
    const title = "קליק אישי · השירות הכי מלא והכי אישי שלי";
    expect(service).toContain(title); expect(benefit).toContain("הטבה כי כבר רכשתם פגישת היכרות");
    expect(visibleText(service)).not.toMatch(/קיזוז|MATCH500|500 ₪|10%|2,550|2,050/);
    // Codes are permitted in the measured href, not in the title, service copy or CTA label.
    expect(visibleText(service)).not.toMatch(/קיזוז|MATCH|MEET|הנחה|₪|%/);
    expect(service.match(/<li /g)).toHaveLength(4);
    expect(visibleText(service)).toContain("פגישה אישית של 60 דקות איתי, הילית כספי");
    expect(visibleText(service)).toContain("הכניסה למאגר כלולה בשירות");
    expect(visibleText(service)).toContain("לפחות 5 הצעות התאמה שאני בוחרת עבורכם באופן אישי");
    expect(visibleText(service)).toContain("3 חודשים ממועד הפגישה בפועל");
    expect(visibleText(service)).toContain("ממשיכה לחפש עד להשלמתן, ללא תשלום נוסף");
    expect(mail.htmlBody.indexOf('data-section="personal-service"')).toBeLessThan(mail.htmlBody.indexOf('data-section="purchase-benefit"'));
    expect(mail.htmlBody.indexOf('data-section="purchase-benefit"')).toBeLessThan(mail.htmlBody.indexOf('data-section="database-alternative"'));
    expect(mail.textBody.indexOf(title)).toBeLessThan(mail.textBody.indexOf("הטבה כי כבר רכשתם פגישת היכרות"));
    expect(mail.textBody.indexOf("ללא תשלום נוסף")).toBeLessThan(mail.textBody.indexOf("500 ₪"));
    expect(benefit).toContain("font-size:15px"); expect(alternative).toContain("המאגר · אפשרות נוספת להיכרות");
    const headings = [...mail.htmlBody.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/g)].map(match => visibleText(match[1]));
    expect(headings.join("\n")).not.toMatch(/קיזוז|הנחה|MATCH|MEET|₪|%/);
    expect(mail.subject).not.toMatch(/קיזוז|הנחה|MATCH|MEET|₪|%/);
  });
  it.each([1, 2, 3] as const)("explains exact MATCH500 credit followed by the approved 10% on the remainder in stage %s", stage => {
    const mail = preview(stage);
    const benefit = visibleText(section(mail.htmlBody, "purchase-benefit"));
    expect(benefit).toContain("500 ₪ ששילמתם על פגישת ההיכרות לא הולכים לאיבוד");
    expect(benefit).toContain("הם מקוזזים ממחיר קליק אישי עם הקוד MATCH500");
    expect(benefit).toContain("10% הנחה נוספת על היתרה אחרי הקיזוז");
    expect(benefit).toContain("הכניסה למאגר כלולה בשירות");
    expect(benefit.indexOf("500 ₪")).toBeLessThan(benefit.indexOf("10%"));
    expect(benefit).not.toMatch(/800|MATCH800|MEET10|CLICK10|DATABASE10|הנחת השקה/);
    expect(mail.textBody).not.toContain("MATCH800");
    expect(mail.textBody).toContain("10% הנחה נוספת על היתרה אחרי הקיזוז");
    expect(mail.textBody).not.toMatch(/CLICK10|DATABASE10|הנחת השקה/);
  });
  it.each([1, 2, 3] as const)("keeps stage %s database alternative informative with MEET10 exclusively for database", stage => {
    const mail = preview(stage);
    const alternative = section(mail.htmlBody, "database-alternative");
    expect(alternative).toContain("פרופיל ושאלון, התאמה טכנולוגית ובדיקה אנושית");
    expect(alternative).toContain("התאמה רלוונטית והדדית");
    expect(alternative).toContain("ללא התחייבות למספר או לקצב קבוע");
    expect(alternative).toContain("10% הנחה על ההצטרפות למאגר בלבד עם MEET10");
    const href = alternative.match(/href="([^"]+)"/)?.[1];
    expect(href).toBeDefined(); const url = new URL(visibleText(href!));
    expect(url.pathname).toBe("/join"); expect(url.searchParams.get("coupon")).toBe("MEET10");
    expect(visibleText(section(mail.htmlBody, "personal-service"))).not.toContain("10%");
  });
  it.each([1, 2, 3] as const)("gives paid-database readers exact combined MATCH800 in stage %s without resale or MEET10", stage => {
    const mail = preview(stage, true);
    const benefit = visibleText(section(mail.htmlBody, "purchase-benefit"));
    expect(benefit).toContain("כבר רכשתם גם פגישת היכרות וגם כניסה למאגר");
    expect(benefit).toContain("MATCH800 מקזז בדיוק 800 ₪ ממחיר קליק אישי");
    expect(benefit).toContain("קיזוז משולב על שתי הרכישות");
    expect(mail.htmlBody).not.toContain('data-section="database-alternative"');
    expect(benefit).toContain("10% הנחה נוספת על היתרה אחרי הקיזוז");
    expect(benefit.indexOf("800 ₪")).toBeLessThan(benefit.indexOf("10%"));
    expect(`${mail.htmlBody}\n${mail.textBody}`).not.toMatch(/MEET10|MATCH500|799|500 ₪|\/join\?|לפרטי המאגר|הצטרפות למאגר בלבד|CLICK10|DATABASE10|הנחת השקה/);
    expect(visibleText(section(mail.htmlBody, "personal-service"))).toContain("הכניסה למאגר כלולה בשירות");
    const benefitParagraphs = [...section(mail.htmlBody, "purchase-benefit").matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map(match => visibleText(match[1]));
    expect(benefitParagraphs).toHaveLength(2);
    for (const paragraph of benefitParagraphs) expect(mail.textBody).toContain(paragraph);
  });
  it.each([false, true])("mirrors all visible body paragraphs, bullets and CTAs in plain text (paid database: %s)", paidDatabase => {
    for (const stage of [1, 2, 3] as const) {
      const mail = preview(stage, paidDatabase);
      const body = mail.htmlBody.match(/<td class="email-body"[^>]*>([\s\S]*?)<\/td>/)?.[1];
      expect(body).toBeDefined();
      for (const match of body!.matchAll(/<(p|li|h2|h3)[^>]*>([\s\S]*?)<\/\1>/g)) {
        const text = visibleText(match[2].replace(/<br\s*\/?\s*>/g, "\n"));
        for (const line of text.split("\n")) expect(mail.textBody).toContain(line.replace(" · תנאי המאגר", ""));
      }
      for (const match of body!.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
        expect(mail.textBody).toContain(visibleText(match[1]));
        expect(mail.textBody).toContain(visibleText(match[2]));
      }
      expect(mail.textBody).not.toMatch(/<(?:html|div|p|li|a)\b|&amp;/);
    }
  });
  it.each([false, true])("keeps measured CTA URLs free of identity or tokens and includes concise terms (paid database: %s)", paidDatabase => {
    for (const stage of [1, 2, 3] as const) {
      const mail = preview(stage, paidDatabase);
      const body = mail.htmlBody.match(/<td class="email-body"[^>]*>([\s\S]*?)<\/td>/)?.[1] || "";
      const urls = [...body.matchAll(/href="([^"]+)"/g)].map(match => new URL(visibleText(match[1])));
      const ctas = urls.filter(url => url.searchParams.has("coupon"));
      expect(ctas).toHaveLength(paidDatabase ? 1 : 2);
      for (const url of ctas) {
        expect([...url.searchParams.keys()].sort()).toEqual(["coupon", "utm_campaign", "utm_content", "utm_medium", "utm_source"]);
        expect(url.searchParams.get("utm_campaign")).toBe(POST_SESSION_JOURNEY_KEY);
        expect(url.searchParams.get("utm_content")).toContain(`stage_${stage}_`);
        expect(url.toString()).not.toContain(EMAIL); expect(url.toString()).not.toMatch(/token|firstName|preview|synthetic/);
      }
      expect(urls.some(url => url.pathname === "/terms/personal-matchmaking")).toBe(true);
      expect(mail.textBody).toContain("הקוד כולל את הקיזוז וההנחה הנוספת, ללא שילוב קופון נוסף.");
      expect(mail.textBody).toContain("הצעות התאמה אינן הבטחה לדייטים או לזוגיות.");
      expect(mail.textBody).not.toMatch(/5 דייטים|5 פגישות|5 בני זוג|5 זוגיות|שלוש פגישות/);
      expect(mail.textBody.split(/\s+/).length).toBeLessThan(250);
      expect(mail.textBody).toContain("הסרה ממסרים שיווקיים: https://hilitcaspi.com/unsubscribe?preview=synthetic");
      expect(external.getDb).not.toHaveBeenCalled();
    }
  });
  it("escapes HTML first names, strips subject line breaks and supports completely offline synthetic rendering", () => {
    const mail = buildPostSessionJourneyEmail(1, { email: EMAIL, firstName: '<img src=x onerror="boom">\r\nBcc: x', paidDatabase: true, unsubscribeUrl: "https://hilitcaspi.com/unsubscribe?preview=synthetic" });
    expect(mail.htmlBody).not.toContain('<img src=x'); expect(mail.htmlBody).toContain("&lt;img"); expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.htmlBody).not.toContain("MEET10"); expect(mail.htmlBody).toContain("MATCH800");
    expect(external.getDb).not.toHaveBeenCalled();
  });
});
