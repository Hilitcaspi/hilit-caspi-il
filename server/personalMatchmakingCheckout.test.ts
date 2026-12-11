import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), provider: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./checkoutReservation", async original => ({ ...await original<typeof import("./checkoutReservation")>(), withCheckoutReservation: async (_input: unknown, callback: () => Promise<unknown>) => callback() }));
vi.mock("./growPayment", () => ({ PRODUCT_CONFIGS: { personal_matchmaking: { sum: 2550 }, guide: { sum: 149 } }, createPaymentProcess: mocks.provider, getPlusCheckoutConfig: () => ({}), isGrowCreateDefinitelyRejected: () => false }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));
vi.mock("./acquisitionCapture", async original => ({ ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";
import { completedPayments, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { quotePersonalMatchmaking, verifyPersonalQuote } from "./personalMatchmakingQuote";
import { PERSONAL_MATCHMAKING_LAUNCH as policy } from "../shared/personalMatchmakingLaunch";
const now = Date.parse("2026-12-09T12:00:00+02:00"), email = "synthetic@example.test", personalToken = "synthetic-member-proof-12345";
const input = { product: "personal_matchmaking" as const, email, fullName: "Synthetic QA", phone: "0500000000" };
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
function harness(member: boolean | "free" | "unpaid" = false) {
  const writes: any[] = []; let order: any;
  const profile = member ? { id: 7, email, questionnaireToken: personalToken, isPaid: member !== "unpaid", isSeed: false, market: "il", paymentRef: member === "free" || member === "unpaid" ? "free_access_token" : "123456789" } : null;
  const plus = member ? { status: "active", billingStatus: "active", lastPaymentAt: now - 1000, lastPaymentTransactionId: "123456789" } : null;
  const db: any = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles && profile ? [profile] : table === plusPilotMembers && plus ? [plus] : table === personalMatchmakingOrders && order ? [order] : [] }) }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => { const persist = () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) order = { ...values, processToken: null }; return Promise.resolve([{ affectedRows: 1 }]); }; if (table === personalMatchmakingOrders) return persist(); return { onDuplicateKeyUpdate: persist }; } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) Object.assign(order, values); } }) })),
  };
  mocks.getDb.mockResolvedValue(db); return { db, writes, profile, plus, get order() { return order; } };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-personal-checkout-key"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); mocks.provider.mockResolvedValue({ processToken: "synthetic-process", authCode: "synthetic-auth" }); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("personal createProcess quote authority", () => {
  it("creates immutable target6 and exact 2025.90 price before mocked provider then binds exact process", async () => {
    const h = harness(true); const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "database10", launchRequested: true }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "database10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9, product: "personal_matchmaking" }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, proposalTarget: 6, priorityMeeting: true, processToken: "synthetic-process" });
    expect(h.order.trackingTokenHash).toMatch(/^[a-f0-9]{64}$/); expect(h.order).not.toHaveProperty("personalToken");
    expect(h.db.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.provider.mock.invocationCallOrder[0]);
  });
  it.each([undefined, "synthetic-stale-personal-proof"])("opens public DATABASE10 at 2025.90 without ownership privileges for token %s", async suppliedToken => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, personalToken: suppliedToken, couponCode: "database10", launchRequested: false }, now);
    expect(quote.requiresIdentityVerification).toBe(false);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: suppliedToken, couponCode: "database10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9, product: "personal_matchmaking" }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, verifiedSingleId: null, proposalTarget: 5, priorityMeeting: false, policyVersion: "click-personal-20261208-v1", processToken: "synthetic-process" });
    expect(h.writes.every(w => w.table === personalMatchmakingOrders || (w.table !== singles && w.table !== plusPilotMembers && w.table !== completedPayments))).toBe(true);
    expect(h.order).not.toHaveProperty("personalToken");
  });
  it.each(["free", "unpaid"] as const)("prepares public credit for %s history without inventing paid membership or Plus benefits", async member => {
    const h = harness(member);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9 }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5, verifiedSingleId: member === "free" ? 7 : null });
  });
  it("wrong bearer cannot borrow a real paid Plus member's benefits", async () => {
    const h = harness(true);
    const wrongToken = "synthetic-wrong-personal-proof";
    const quote = await quotePersonalMatchmaking({ email, personalToken: wrongToken, couponCode: "DATABASE10", launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: wrongToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ verifiedSingleId: null, amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
    expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it("still requires original paid Plus evidence and revalidates it before a new process", async () => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now);
    expect(quote.priorityMeeting).toBe(true);
    h.plus!.lastPaymentTransactionId = "";
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
    expect(await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now)).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
  });
  it("public quote authenticates buyer, token, coupon and amount before any new process", async () => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, now);
    const parts = quote.quoteToken.split(".");
    const payload = Buffer.from(parts[3], "base64url"); payload[0] ^= 1; parts[3] = payload.toString("base64url");
    for (const changed of [
      { email: "other@example.test", quoteToken: quote.quoteToken },
      { personalToken: "synthetic-other-proof", quoteToken: quote.quoteToken },
      { couponCode: "DATABASE299", quoteToken: quote.quoteToken },
      { quoteToken: parts.join(".") },
    ]) {
      await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE10", ...changed })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE10").amountAgorot).toBe(202590);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["ttl", "launch-end"])("never opens a new public DATABASE10 process after %s expiry", async boundary => {
    const h = harness();
    const quotedAt = boundary === "launch-end" ? policy.endsAt - 1 : now;
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, quotedAt);
    vi.mocked(Date.now).mockReturnValue(quote.expiresAt);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE10", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("keeps anonymous base and launch checkout functional", async () => {
    const h = harness(); await appRouter.createCaller(context).payment.createProcess(input); expect(h.order.amountAgorot).toBe(255000);
    const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, quoteToken: quote.quoteToken }); expect(mocks.provider).toHaveBeenLastCalledWith(expect.objectContaining({ sum: 2295 }));
  });
  it.each(["CLICK10", "DATABASE10", "DATABASE299", "SAVE10"])("does not open %s with typed email/no quote proof", async couponCode => {
    const h = harness(); await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["CLICK10", "DATABASE10"])("rejects %s on other products even with authentic personal quote", async couponCode => {
    const h = harness(); await expect(appRouter.createCaller(context).payment.createProcess({ ...input, product: "guide", couponCode })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rejects changed buyer and coupon before opening mocked provider", async () => {
    const h = harness(); const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, email: "other@example.test", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE10", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("expired new quote never calls provider or persists a payable order", async () => {
    const h = harness(); const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now); vi.mocked(Date.now).mockReturnValue(quote.expiresAt);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("missing provider process cannot return a wallet and never loses bound snapshot", async () => {
    const h = harness(); mocks.provider.mockResolvedValue({ authCode: "synthetic-auth" });
    await expect(appRouter.createCaller(context).payment.createProcess(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" }); expect(h.order.processToken).toBeNull(); expect(mocks.provider).toHaveBeenCalledOnce();
  });
});
