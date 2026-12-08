import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { inviteTokens, singles, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { ensurePersonalRegistration, personalRegistrationNote, personalRegistrationToken, personalRegistrationUrl } from "./personalMatchmakingRegistration";
const now = Date.parse("2026-12-09T12:00:00+02:00");
const purchase = { id: 1, transactionId: "123456789", email: "synthetic@example.test", status: "pending_profile", paidAt: now } as PersonalMatchmakingPurchase;
function harness(profile: any = null, inviteOverride?: any) {
  let invite: any = inviteOverride || null;
  const writes: { table: unknown; values: any }[] = [];
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles ? profile ? [profile] : [] : table === inviteTokens ? invite ? [invite] : [] : [] }) }) })),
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
    vi.mocked(Date.now).mockReturnValue(now + 100000);
    await ensurePersonalRegistration(purchase);
    expect(h.invite).toEqual(first); expect(first.boundEmail).toBe(purchase.email); expect(first.note).toBe(personalRegistrationNote(purchase.transactionId));
    expect(first.expiresAt).toBe(now + 365 * 86400000); expect(h.writes.every(w => w.table === inviteTokens)).toBe(true);
    expect(h.db.update).not.toHaveBeenCalled();
  });
  it("binds deterministic capability to transaction AND buyer", () => {
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).toBe(personalRegistrationToken(purchase.transactionId, purchase.email));
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).not.toBe(personalRegistrationToken(purchase.transactionId, "other@example.test"));
    expect(personalRegistrationToken(purchase.transactionId, purchase.email)).not.toBe(personalRegistrationToken("987654321", purchase.email));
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
    const h = harness({ id: 7, email: purchase.email, questionnaireToken: "synthetic-profile-token", isActive: false, isPaid: false, isSeed: false, market: "il", questionnaireCompletedAt: null });
    await ensurePersonalRegistration(purchase);
    expect(h.writes[0].values).toEqual({ isPaid: true, updatedAt: now }); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("returns own completed profile URL after proof and never reactivates closed profile", async () => {
    const p = { id: 7, email: purchase.email, questionnaireToken: "synthetic-profile-token", isActive: true, isPaid: true, isSeed: false, market: "il", questionnaireCompletedAt: now, photoUrl: "synthetic-photo", dnaType: "anchor" };
    const h = harness(p); expect(new URL((await personalRegistrationUrl(purchase))!).pathname).toBe("/my-profile"); expect(h.db.update).not.toHaveBeenCalled();
    harness({ ...p, isActive: false }); expect(await personalRegistrationUrl(purchase)).toBeNull();
    harness({ ...p, email: "other@example.test" }); expect(await personalRegistrationUrl(purchase)).toBeNull();
  });
});
