import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { inviteTokens, personalMatchmakingOrders, singles, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { ensurePersonalRegistration, personalRegistrationEmailDestination, personalRegistrationNote, personalRegistrationToken, personalRegistrationUrl } from "./personalMatchmakingRegistration";
const now = Date.parse("2026-12-09T12:00:00+02:00");
const purchase = { id: 1, orderId: "synthetic-order", processToken: "synthetic-process", transactionId: "123456789", email: "synthetic@example.test", amountAgorot: 202590, status: "pending_profile", paidAt: now } as PersonalMatchmakingPurchase;
const signInUrl = "https://hilitcaspi.com/my-profile";
function memberProfile(overrides: Record<string, unknown> = {}) {
  return { id: 7, email: purchase.email, questionnaireToken: "synthetic-profile-token", isActive: true, isPaid: true, isSeed: false, market: "il", questionnaireCompletedAt: now, photoUrl: "synthetic-photo", dnaType: "anchor", ...overrides };
}
function boundOrder(overrides: Record<string, unknown> = {}) {
  return { id: purchase.orderId, processToken: purchase.processToken, email: purchase.email, amountAgorot: purchase.amountAgorot, verifiedSingleId: 7, ...overrides };
}
function harness(profile: any = null, inviteOverride?: any, order: any = null) {
  let invite: any = inviteOverride || null;
  const writes: { table: unknown; values: any }[] = [];
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles ? profile ? [profile] : [] : table === inviteTokens ? invite ? [invite] : [] : table === personalMatchmakingOrders ? order ? [order] : [] : [] }) }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => ({ onDuplicateKeyUpdate: async (patch: any) => { writes.push({ table, values }); if (!invite) invite = { ...values, usedAt: null }; expect(Object.keys(patch.set)).toEqual(["token"]); } }) })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); } }) })),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, writes, get invite() { return invite; } };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-personal-registration-key"); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("included database registration access", () => {
  it("creates one bound invite per verified purchase, no profile or sending, no expiry extension on duplicate", async () => {
    const h = harness(); await ensurePersonalRegistration(purchase); const first = { ...h.invite };
    const firstUrl = await personalRegistrationUrl(purchase);
    vi.mocked(Date.now).mockReturnValue(now + 100000);
    await ensurePersonalRegistration(purchase);
    expect(h.invite).toEqual(first); expect(first.boundEmail).toBe(purchase.email); expect(first.note).toBe(personalRegistrationNote(purchase.transactionId));
    expect(await personalRegistrationUrl(purchase)).toBe(firstUrl);
    expect(first.expiresAt).toBe(now + 365 * 86400000); expect(h.writes.every(w => w.table === inviteTokens)).toBe(true);
    expect(h.db.update).not.toHaveBeenCalled();
  });
  it("binds deterministic capability to transaction AND buyer", () => {
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).toBe(personalRegistrationToken(purchase.transactionId, purchase.email));
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).not.toBe(personalRegistrationToken(purchase.transactionId, "other@example.test"));
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).not.toBe(personalRegistrationToken("987654321", purchase.email));
  });
  it("new buyer email receives the same exact transaction/email-bound invite as registration", async () => {
    const h = harness(); await ensurePersonalRegistration(purchase);
    expect(await personalRegistrationEmailDestination(purchase)).toEqual({ kind: "registration", url: `https://hilitcaspi.com/join?free_token=${h.invite.token}` });
  });
  it("existing incomplete buyer can resume ONLY via purchase email while public receipt never exposes the bearer", async () => {
    const profile = memberProfile({ questionnaireCompletedAt: null, isActive: false });
    harness(profile, undefined, boundOrder({ verifiedSingleId: null }));
    expect(await personalRegistrationUrl(purchase)).toBe(signInUrl);
    const result = await personalRegistrationEmailDestination(purchase);
    expect(result?.kind).toBe("questionnaire");
    expect(new URL(result!.url).searchParams.get("token")).toBe(profile.questionnaireToken);
    expect(await personalRegistrationUrl(purchase)).toBe(signInUrl);
  });
  it.each([true, false])("completed existing profile (active=%s) email uses ordinary sign-in without reactivation", async isActive => {
    const h = harness(memberProfile({ isActive }));
    expect(await personalRegistrationEmailDestination(purchase)).toEqual({ kind: "profile", url: signInUrl });
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each([{ email: "other@example.test" }, { isSeed: true }, { market: "us" }, { isPaid: false }, { questionnaireCompletedAt: null, questionnaireToken: null }])("private email resolver does not bypass eligibility %j", async change => {
    const h = harness(memberProfile(change));
    expect(await personalRegistrationEmailDestination(purchase)).toBeNull();
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("does not issue access on review purchase", async () => { const h = harness(); await ensurePersonalRegistration({ ...purchase, status: "requires_review" }); expect(await personalRegistrationUrl({ ...purchase, status: "requires_review" })).toBeNull(); expect(h.db.select).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled(); });
  it("read-only URL uses only exact bound invite", async () => {
    const h = harness(); await ensurePersonalRegistration(purchase); h.db.insert.mockClear();
    const url = new URL((await personalRegistrationUrl(purchase))!);
    expect(url.pathname).toBe("/join"); expect(url.searchParams.get("free_token")).toBe(h.invite.token);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it.each([{ boundEmail: "other@example.test" }, { token: "wrong-token" }, { note: "wrong-order" }, { expiresAt: now - 1 }, { usedAt: now }])("never exposes mismatched/expired/used invite %j", async change => {
    const token = personalRegistrationToken(purchase.transactionId, purchase.email);
    harness(null, { token, boundEmail: purchase.email, note: personalRegistrationNote(purchase.transactionId), expiresAt: now + 1000, ...change });
    expect(await personalRegistrationUrl(purchase)).toBeNull();
  });
  it("unlocks only paid access for incomplete profile, never active or consent", async () => {
    const h = harness(memberProfile({ isActive: false, isPaid: false, questionnaireCompletedAt: null }));
    await ensurePersonalRegistration(purchase);
    expect(h.writes[0].values).toEqual({ isPaid: true, updatedAt: now }); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("public order for an existing unpaid profile never discloses its bearer, even after paid linkage", async () => {
    const profile = memberProfile({ isPaid: false, isActive: false, questionnaireCompletedAt: null });
    const h = harness(profile, undefined, boundOrder({ verifiedSingleId: null }));
    expect(await personalRegistrationUrl(purchase)).toBe(signInUrl);
    await ensurePersonalRegistration(purchase);
    expect(h.writes).toEqual([{ table: singles, values: { isPaid: true, updatedAt: now } }]);
    // Simulate the fulfilled update becoming visible on a later receipt read.
    profile.isPaid = true;
    h.db.update.mockClear();
    const url = await personalRegistrationUrl({ ...purchase, singleId: profile.id });
    expect(url).toBe(signInUrl);
    expect(new URL(url!).search).toBe("");
    expect(url).not.toContain(profile.questionnaireToken); expect(url).not.toContain(purchase.email);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it.each([true, false])("public order never discloses an already paid profile bearer (completed=%s)", async completed => {
    const h = harness(memberProfile({ questionnaireCompletedAt: completed ? now : null }), undefined, boundOrder({ verifiedSingleId: null }));
    expect(await personalRegistrationUrl(purchase)).toBe(signInUrl);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it("returns the original completed member link only for the exact bound verified order", async () => {
    const profile = memberProfile(); const h = harness(profile, undefined, boundOrder());
    const url = new URL((await personalRegistrationUrl(purchase))!);
    expect(url.origin + url.pathname).toBe(signInUrl);
    expect(url.searchParams.get("email")).toBe(purchase.email);
    expect(url.searchParams.get("token")).toBe(profile.questionnaireToken);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it("preserves the original questionnaire link for a bound verified incomplete member", async () => {
    const profile = memberProfile({ questionnaireCompletedAt: null, isActive: false });
    const h = harness(profile, undefined, boundOrder());
    const url = new URL((await personalRegistrationUrl(purchase))!);
    expect(url.pathname).toBe("/join/questionnaire");
    expect(url.searchParams.get("token")).toBe(profile.questionnaireToken);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it.each([
    { id: "other-order" }, { processToken: "other-process" }, { processToken: "SYNTHETIC-PROCESS" },
    { processToken: null }, { email: "other@example.test" }, { email: purchase.email.toUpperCase() },
    { amountAgorot: purchase.amountAgorot + 1 }, { verifiedSingleId: 8 }, { verifiedSingleId: null }, { verifiedSingleId: undefined },
  ])("never borrows member verification from a mismatched order %j", async change => {
    const h = harness(memberProfile(), undefined, boundOrder(change));
    expect(await personalRegistrationUrl({ ...purchase, singleId: 7 })).toBe(signInUrl);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it("never grants existing bearer access when the original order is absent", async () => {
    const h = harness(memberProfile());
    expect(await personalRegistrationUrl(purchase)).toBe(signInUrl);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it.each([{ orderId: null }, { orderId: "" }, { processToken: "" }])("never grants existing bearer access to an unbound purchase %j", async change => {
    const h = harness(memberProfile(), undefined, boundOrder());
    expect(await personalRegistrationUrl({ ...purchase, ...change })).toBe(signInUrl);
    expect(h.db.select).toHaveBeenCalledTimes(1);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
  it("keeps completed inactive profiles closed even for a verified member purchase", async () => {
    const profile = memberProfile({ isActive: false, isPaid: false });
    const h = harness(profile, undefined, boundOrder());
    await ensurePersonalRegistration(purchase);
    expect(h.writes).toEqual([{ table: singles, values: { isPaid: true, updatedAt: now } }]);
    expect(profile.isActive).toBe(false);
    profile.isPaid = true; h.db.update.mockClear();
    expect(await personalRegistrationUrl(purchase)).toBeNull();
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each([{ email: "other@example.test" }, { isSeed: true }, { market: "us" }, { questionnaireToken: null }, { isPaid: false }])("retains profile eligibility safeguards %j", async change => {
    harness(memberProfile(change), undefined, boundOrder());
    expect(await personalRegistrationUrl(purchase)).toBeNull();
  });
});
