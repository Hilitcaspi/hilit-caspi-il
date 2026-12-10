import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const effects = vi.hoisted(() => ({
  getDb: vi.fn(), sendEmail: vi.fn(), blocked: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }),
}));
vi.mock("./db", () => ({ getDb: effects.getDb }));
vi.mock("./brevo", () => ({ sendEmail: effects.sendEmail, isPermanentlyBlockedEmail: effects.blocked }));
vi.mock("./personalMatchmakingService", () => ({
  activatePersonalMatchmakingProfile: effects.forbidden, listPersonalMatchmakingPurchases: effects.forbidden,
  personalMatchmakingReceiptStatus: effects.forbidden, setPersonalMatchmakingMeeting: effects.forbidden,
}));
vi.mock("./personalMatchmakingProposals", () => ({ assignPersonalProposal: effects.forbidden }));
vi.mock("./personalMatchmakingResume", () => ({ resumePersonalMatchmakingCheckout: effects.forbidden }));

import { completedPayments, lifecycleMessageKeys, plusPilotMembers, singles } from "../drizzle/schema";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";
import {
  MEMBER_CHECKOUT_LINK_COOLDOWN_MS as COOLDOWN,
  requestMemberCheckoutLink,
  type MemberCheckoutLinkDeps,
  type MemberCheckoutLinkInput,
  type MemberCheckoutProfile,
} from "./personalMatchmakingMemberAccess";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";

const EMAIL = "synthetic.member@example.test";
const TOKEN = "Synthetic-Exact-Member-Proof-123456";
const NOW = 1_800_000_000_000;
const input: MemberCheckoutLinkInput = { email: "  SYNTHETIC.MEMBER@EXAMPLE.TEST  ", couponCode: "DATABASE10", launchRequested: false };
const dialect = new MySqlDialect();
const compile = (query: any) => dialect.sqlToQuery(query);

function profile(overrides: Partial<MemberCheckoutProfile> = {}): MemberCheckoutProfile {
  return { id: 71, email: EMAIL, firstName: "שם בדיקה", questionnaireToken: TOKEN,
    isPaid: true, isActive: false, isSeed: false, market: "il", ...overrides };
}
function deps(profiles: MemberCheckoutProfile[] = [profile()]) {
  const value: MemberCheckoutLinkDeps = {
    loadProfiles: vi.fn().mockResolvedValue(profiles),
    verifyMember: vi.fn().mockResolvedValue({ singleId: 71, paidDatabase: true, paidPlus: false }),
    claim: vi.fn().mockResolvedValue(true),
    sendEmail: vi.fn().mockResolvedValue({ success: true, messageId: "synthetic-accepted" }),
    isPermanentlyBlockedEmail: vi.fn().mockReturnValue(false), now: () => NOW,
  };
  return value;
}
const request = (overrides: Partial<MemberCheckoutLinkDeps>, change: Partial<MemberCheckoutLinkInput> = {}) =>
  requestMemberCheckoutLink({ ...input, ...change }, overrides);
const mailUrl = (send: any) => new URL(send.mock.calls[0][0].textContent.match(/https:\/\/\S+/)[0]);

/** In-memory transaction/row-lock stand-in: exercises the production adapter's
 * actual SQL and SELECT FOR UPDATE, never a database connection or provider. */
function databaseHarness(options: {
  profiles?: Record<string, any>[];
  receipts?: Record<string, any>[];
  keys?: Map<string, number>;
} = {}) {
  const data = {
    profiles: options.profiles ?? [{ ...profile(), paymentRef: "123456789" }],
    receipts: options.receipts ?? [], keys: options.keys ?? new Map<string, number>(),
  };
  const selects: { table: unknown; query: ReturnType<typeof compile>; limit: number }[] = [];
  const queries: ReturnType<typeof compile>[] = [];
  const lockModes: string[] = [];
  const updates: { table: unknown; values: Record<string, any> }[] = [];
  let queue = Promise.resolve();
  const db: any = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: (condition: any) => ({ limit: (limit: number) => {
      const query = compile(condition);
      selects.push({ table, query, limit });
      if (table === lifecycleMessageKeys) return { for: async (mode: string) => {
        lockModes.push(mode);
        const key = String(query.params[0]);
        return data.keys.has(key) ? [{ claimedAt: data.keys.get(key) }] : [];
      } };
      return Promise.resolve((table === singles ? data.profiles : table === completedPayments ? data.receipts : table === plusPilotMembers ? [] : []).slice(0, limit));
    } }) }) })),
    execute: vi.fn(async (statement: any) => {
      const query = compile(statement);
      queries.push(query);
      if (!/^\s*INSERT IGNORE INTO lifecycle_message_keys\b/.test(query.sql)) throw new Error("Unexpected SQL");
      const key = String(query.params[0]);
      if (data.keys.has(key)) return [{ affectedRows: 0 }];
      data.keys.set(key, Number(query.params[1] ?? 0));
      return [{ affectedRows: 1 }];
    }),
    update: vi.fn((table: unknown) => ({ set: (values: Record<string, any>) => ({ where: async (condition: any) => {
      updates.push({ table, values });
      if (table !== lifecycleMessageKeys) throw new Error("Profile/preference writes forbidden");
      data.keys.set(String(compile(condition).params[0]), values.createdAt);
    } }) })),
    transaction: vi.fn(async (callback: (tx: any) => Promise<boolean>) => {
      const previous = queue;
      let unlock!: () => void;
      queue = new Promise<void>(resolve => { unlock = resolve; });
      await previous;
      const before = new Map(data.keys);
      try { return await callback(db); }
      catch (error) { data.keys.clear(); before.forEach((v, k) => data.keys.set(k, v)); throw error; }
      finally { unlock(); }
    }),
  };
  effects.getDb.mockResolvedValue(db);
  return { db, data, selects, queries, lockModes, updates };
}

beforeEach(() => {
  vi.resetAllMocks();
  effects.getDb.mockImplementation(() => { throw new Error("Unmocked database forbidden"); });
  effects.sendEmail.mockResolvedValue({ success: true, messageId: "synthetic-accepted" });
  effects.blocked.mockReturnValue(false);
  vi.stubGlobal("fetch", effects.forbidden);
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("LEGACY_DATABASE_URL", "");
});
afterEach(() => {
  expect(effects.forbidden).not.toHaveBeenCalled();
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("explicit member checkout link service", () => {
  it("does nothing on import and returns only success after an email-only explicit request", async () => {
    const d = deps();
    expect(effects.getDb).not.toHaveBeenCalled();
    expect(effects.sendEmail).not.toHaveBeenCalled();
    expect(d.sendEmail).not.toHaveBeenCalled();
    const result = await request(d);
    expect(result).toEqual({ success: true });
    expect(Object.keys(result)).toEqual(["success"]);
    expect(JSON.stringify(result)).not.toMatch(/token|price|id|link|quote|email|https/i);
    expect(d.loadProfiles).toHaveBeenCalledWith(EMAIL);
    expect(d.verifyMember).toHaveBeenCalledWith(EMAIL, TOKEN, NOW);
    expect(d.sendEmail).toHaveBeenCalledOnce();
  });

  it("uses only the loaded normalized destination and HTML-escapes malicious stored names and URLs", async () => {
    const maliciousName = `<img src=x onerror="alert('x')"> &`;
    const token = `Exact-Proof-12345&"<>`;
    const d = deps([profile({ email: ` ${EMAIL.toUpperCase()} `, firstName: maliciousName, questionnaireToken: token })]);
    await request(d);
    const mail = vi.mocked(d.sendEmail).mock.calls[0][0];
    expect(mail.to).toEqual({ email: EMAIL });
    expect(mail.htmlContent).toContain("&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp;");
    expect(mail.htmlContent).not.toContain("<img src=x");
    expect(mail.htmlContent).toContain("&amp;token=");
    expect(mail.subject).toContain("הילית כספי");
    expect(mail.subject + mail.htmlContent).not.toMatch(/10%|299|₪|הנחה|מבצע/);
    const url = mailUrl(d.sendEmail);
    expect(url.origin + url.pathname).toBe("https://hilitcaspi.com/personal-matchmaking");
    expect(url.searchParams.get("email")).toBe(EMAIL);
    expect(url.searchParams.get("token")).toBe(token);
    expect(url.searchParams.get("from")).toBe("member_checkout_verification");
    expect(url.hash).toBe("#personal-matchmaking-checkout");
    expect(d.verifyMember).toHaveBeenCalledWith(EMAIL, token, NOW);
  });

  it.each([
    ["unknown", []], ["duplicates", [profile(), profile()]],
    ["seed", [profile({ isSeed: true })]], ["US", [profile({ market: "us" })]],
    ["email mismatch", [profile({ email: "other@example.test" })]],
    ["missing email", [profile({ email: null })]], ["unpaid", [profile({ isPaid: false })]],
  ])("never sends or claims for %s", async (_label, profiles) => {
    const d = deps(profiles as MemberCheckoutProfile[]);
    expect(await request(d)).toEqual({ success: true });
    expect(d.sendEmail).not.toHaveBeenCalled();
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.verifyMember).not.toHaveBeenCalled();
  });

  it.each([null, "", "a".repeat(15), "a".repeat(201), ` ${TOKEN}`, `${TOKEN} `, `${TOKEN}\n`])(
    "rejects malformed or whitespace-altered stored bearer %s without replacing it", async questionnaireToken => {
      const p = profile({ questionnaireToken }); const before = structuredClone(p); const d = deps([p]);
      expect(await request(d)).toEqual({ success: true });
      expect(d.verifyMember).not.toHaveBeenCalled(); expect(d.claim).not.toHaveBeenCalled();
      expect(d.sendEmail).not.toHaveBeenCalled(); expect(p).toEqual(before);
    },
  );
  it.each([16, 200])("accepts a byte-exact valid stored token of length %i", async length => {
    const token = "X".repeat(length); const d = deps([profile({ questionnaireToken: token })]);
    await request(d); expect(d.verifyMember).toHaveBeenCalledWith(EMAIL, token, NOW);
    expect(d.sendEmail).toHaveBeenCalledOnce();
  });

  it.each([null, { singleId: 71, paidDatabase: false, paidPlus: true }, { singleId: 999, paidDatabase: true, paidPlus: false }])(
    "rejects missing, free-only/Plus-only, and mismatched authoritative member evidence", async member => {
      const d = deps(); vi.mocked(d.verifyMember).mockResolvedValue(member);
      expect(await request(d)).toEqual({ success: true });
      expect(d.claim).not.toHaveBeenCalled(); expect(d.sendEmail).not.toHaveBeenCalled();
    },
  );

  it.each(["loadProfiles", "verifyMember", "claim", "sendEmail"] as const)("keeps %s exceptions generic", async dependency => {
    const d = deps(); vi.mocked(d[dependency]).mockRejectedValue(new Error("synthetic-private-error"));
    expect(await request(d)).toEqual({ success: true });
    if (dependency !== "sendEmail") expect(d.sendEmail).not.toHaveBeenCalled();
  });

  it("respects permanent suppression and does not claim or send", async () => {
    const d = deps(); vi.mocked(d.isPermanentlyBlockedEmail).mockReturnValue(true);
    expect(await request(d)).toEqual({ success: true });
    expect(d.loadProfiles).not.toHaveBeenCalled(); expect(d.claim).not.toHaveBeenCalled();
    expect(d.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["DATABASE10", false, "click10"], ["DATABASE10", true, "click10"],
    ["DATABASE299", false, null], ["DATABASE299", true, "click10"],
  ] as const)("preserves requested code %s and launch %s after campaign expiry", async (couponCode, launchRequested, offer) => {
    const d = deps(); d.now = () => PERSONAL_MATCHMAKING_LAUNCH.endsAt + 60_000;
    expect(await request(d, { couponCode, launchRequested })).toEqual({ success: true });
    const url = mailUrl(d.sendEmail);
    expect(url.searchParams.get("coupon")).toBe(couponCode);
    expect(url.searchParams.get("offer")).toBe(offer);
    expect([...url.searchParams.keys()]).toEqual(offer ? ["email", "token", "coupon", "offer", "from"] : ["email", "token", "coupon", "from"]);
  });

  it("does not mutate the stored token, activity, or marketing/transactional preferences", async () => {
    const p = { ...profile(), emailUnsubscribedAt: NOW - 1000, marketingConsent: false, transactionalEmailBlocked: true };
    const before = structuredClone(p); const d = deps([p]);
    await request(d); expect(p).toEqual(before);
    expect(Object.keys(d).sort()).toEqual(["claim", "isPermanentlyBlockedEmail", "loadProfiles", "now", "sendEmail", "verifyMember"].sort());
  });
});

describe("default database adapters with synthetic rows only", () => {
  it.each(["il", null] as const)("accepts inactive historical paid profiles in market %s via the existing verifier", async market => {
    const h = databaseHarness({ profiles: [{ ...profile({ market }), paymentRef: "123456789" }] });
    expect(await request({ now: () => NOW })).toEqual({ success: true });
    expect(effects.sendEmail).toHaveBeenCalledOnce();
    const first = h.selects[0];
    expect(first.table).toBe(singles); expect(first.limit).toBe(2);
    expect(first.query.sql).toContain("LOWER(TRIM(");
    expect(first.query.sql).toContain("`singles`.`market` = ? or `singles`.`market` IS NULL");
    expect(first.query.params).toEqual([EMAIL, "il", false]);
    expect(first.query.sql).not.toContain("isActive");
    const verifierRead = h.selects.find(s => s.query.sql.includes("BINARY"));
    expect(verifierRead?.query.params).toEqual([EMAIL, TOKEN]);
    expect(h.updates.every(update => update.table === lifecycleMessageKeys)).toBe(true);
  });

  it("does not treat an isPaid free-access profile as a paid database member", async () => {
    const h = databaseHarness({ profiles: [{ ...profile(), paymentRef: "free_access_token" }] });
    expect(await request({ now: () => NOW })).toEqual({ success: true });
    expect(effects.sendEmail).not.toHaveBeenCalled(); expect(h.db.transaction).not.toHaveBeenCalled();
  });

  it("accepts authoritative paid receipt evidence without a numeric legacy reference", async () => {
    databaseHarness({ profiles: [{ ...profile(), paymentRef: "" }], receipts: [{ id: 8 }] });
    await request({ now: () => NOW }); expect(effects.sendEmail).toHaveBeenCalledOnce();
  });

  it("fails closed when database or durable claim table is unavailable", async () => {
    effects.getDb.mockResolvedValue(null);
    expect(await request({ now: () => NOW })).toEqual({ success: true });
    const d = deps(); const { claim: _claim, ...withoutClaim } = d;
    expect(await request(withoutClaim)).toEqual({ success: true });
    expect(d.sendEmail).not.toHaveBeenCalled();
    const h = databaseHarness(); h.db.execute.mockRejectedValue(new Error("missing table"));
    expect(await request(withoutClaim)).toEqual({ success: true });
    expect(d.sendEmail).not.toHaveBeenCalled();
  });

  it("serializes concurrent clicks across time buckets using a hashed durable lock and rolling ten-minute cooldown", async () => {
    const h = databaseHarness(); const d = deps(); const { claim: _claim, ...withoutClaim } = d;
    const beforeBoundary = Math.floor(NOW / COOLDOWN) * COOLDOWN + COOLDOWN - 1;
    const [a, b] = await Promise.all([
      request({ ...withoutClaim, now: () => beforeBoundary }),
      request({ ...withoutClaim, now: () => beforeBoundary + 2 }, { couponCode: "DATABASE299", launchRequested: true }),
    ]);
    expect(a).toEqual({ success: true }); expect(b).toEqual(a);
    expect(d.sendEmail).toHaveBeenCalledOnce();
    expect(h.lockModes).toEqual(["update", "update"]);
    expect(h.db.transaction).toHaveBeenCalledTimes(2);
    const prefix = `personal-member-checkout:v1:${createHash("sha256").update(EMAIL).digest("hex")}:`;
    expect([...h.data.keys.keys()]).toEqual([`${prefix}lock`, `${prefix}${Math.floor(beforeBoundary / COOLDOWN)}`]);
    expect(h.data.keys.get(`${prefix}lock`)).toBe(beforeBoundary);
    expect(JSON.stringify(h.queries)).not.toContain(EMAIL);
    expect(JSON.stringify(h.queries)).not.toContain(TOKEN);
    // A new adapter/process sees the same persistent rows, rather than a module-local cache.
    const restarted = databaseHarness({ keys: h.data.keys });
    await request({ ...withoutClaim, now: () => beforeBoundary + COOLDOWN - 1 });
    expect(d.sendEmail).toHaveBeenCalledOnce();
    await request({ ...withoutClaim, now: () => beforeBoundary + COOLDOWN });
    expect(d.sendEmail).toHaveBeenCalledTimes(2);
    expect(restarted.data.keys.get(`${prefix}lock`)).toBe(beforeBoundary + COOLDOWN);
  });

  it.each(["accepted", "failed", "blocked", "timeout"])("never releases a durable claim or retries on provider outcome %s", async outcome => {
    const h = databaseHarness(); const d = deps(); const { claim: _claim, ...withoutClaim } = d;
    if (outcome === "timeout") vi.mocked(d.sendEmail).mockRejectedValue(new Error("unknown provider outcome"));
    else vi.mocked(d.sendEmail).mockResolvedValue({ success: outcome !== "failed", messageId: outcome });
    expect(await request(withoutClaim)).toEqual({ success: true });
    expect(await request(withoutClaim)).toEqual({ success: true });
    expect(d.sendEmail).toHaveBeenCalledOnce(); expect(h.data.keys.size).toBe(2);
    expect(h.updates).toHaveLength(1);
  });
});

describe("public requestMemberCheckoutLink router contract", () => {
  const caller = () => personalMatchmakingRouter.createCaller({ user: null, teamMember: null } as any);
  it("is a public mutation that trims the email and returns only success, never bearer or quote", async () => {
    const h = databaseHarness({ profiles: [] });
    expect(personalMatchmakingRouter._def.procedures.requestMemberCheckoutLink._def.type).toBe("mutation");
    expect(await caller().requestMemberCheckoutLink(input)).toEqual({ success: true });
    expect(h.selects[0].query.params[0]).toBe(EMAIL);
    expect(effects.sendEmail).not.toHaveBeenCalled();
  });

  it.each(["origin", "next", "recipient", "phone", "token", "personalToken", "redirectUrl"])("rejects caller-controlled %s", async key => {
    await expect(caller().requestMemberCheckoutLink({ ...input, [key]: "https://attacker.example.test" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(effects.getDb).not.toHaveBeenCalled(); expect(effects.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    { email: "invalid" }, { email: `${"x".repeat(310)}@example.test` },
    { couponCode: "CLICK10" }, { couponCode: "database10" }, { couponCode: "SAVE10" },
    { launchRequested: undefined }, { launchRequested: "true" },
  ])("rejects invalid email, coupon, or missing/nonboolean launch input %j", async change => {
    await expect(caller().requestMemberCheckoutLink({ ...input, ...change } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(effects.getDb).not.toHaveBeenCalled(); expect(effects.sendEmail).not.toHaveBeenCalled();
  });
});
