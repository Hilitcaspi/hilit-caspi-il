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
import { quotePersonalMatchmaking } from "./personalMatchmakingQuote";
const now = Date.parse("2026-12-09T12:00:00+02:00"), email = "synthetic@example.test", personalToken = "synthetic-member-proof-12345";
const input = { product: "personal_matchmaking" as const, email, fullName: "Synthetic QA", phone: "0500000000" };
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
function harness(member = false) {
  const writes: any[] = []; let order: any;
  const db: any = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles && member ? [{ id: 7, email, questionnaireToken: personalToken, isPaid: true, isSeed: false, market: "il", paymentRef: "123456789" }] : table === plusPilotMembers && member ? [{ status: "active", billingStatus: "active", lastPaymentAt: now - 1000, lastPaymentTransactionId: "123456789" }] : table === personalMatchmakingOrders && order ? [order] : [] }) }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => { const persist = () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) order = { ...values, processToken: null }; return Promise.resolve([{ affectedRows: 1 }]); }; if (table === personalMatchmakingOrders) return persist(); return { onDuplicateKeyUpdate: persist }; } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) Object.assign(order, values); } }) })),
  };
  mocks.getDb.mockResolvedValue(db); return { db, writes, get order() { return order; } };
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
