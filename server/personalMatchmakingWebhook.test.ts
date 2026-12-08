import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), accounting: vi.fn(), fulfill: vi.fn(), approve: vi.fn(), capi: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growPaymentAccounting", () => ({ recordGrowPaymentOnce: mocks.accounting }));
vi.mock("./personalMatchmakingService", () => ({ fulfillPersonalMatchmaking: mocks.fulfill }));
vi.mock("./growPayment", () => ({ approveTransaction: mocks.approve }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: mocks.capi }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: mocks.forbidden }));
import { handleGrowWebhook } from "./growWebhook";
const now = Date.parse("2026-12-09T12:00:00+02:00");
const notification = { data: { payerEmail: "synthetic@example.test", fullName: "Synthetic QA", sum: "2025.90", description: "קליק אישי", transactionId: "123456789", transactionToken: "syntheticProof123456789", processToken: "synthetic-process", statusCode: 2, paymentDate: "09/12/26" } };
beforeEach(() => { vi.clearAllMocks(); mocks.getDb.mockResolvedValue(null); mocks.fulfill.mockResolvedValue({ purchaseId: 1 }); mocks.approve.mockResolvedValue(undefined); mocks.capi.mockResolvedValue(undefined); vi.stubEnv("NODE_ENV", "test"); vi.stubGlobal("fetch", mocks.forbidden); vi.spyOn(Date, "now").mockReturnValue(now); vi.spyOn(console, "log").mockImplementation(() => {}); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("personal webhook dedicated retry-safe routing", () => {
  it.each(["recorded", "duplicate"])("fulfills accounting %s then preserves measurement and acknowledgment without session messaging", async result => {
    mocks.accounting.mockResolvedValue(result); await handleGrowWebhook(notification);
    expect(mocks.fulfill).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: 202590, processToken: "synthetic-process", transactionId: "123456789" }));
    expect(mocks.capi).toHaveBeenCalledWith(expect.objectContaining({ product: "personal_matchmaking", sum: 2025.9, transactionId: "123456789" }));
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(mocks.fulfill.mock.invocationCallOrder[0]).toBeLessThan(mocks.capi.mock.invocationCallOrder[0]);
  });
  it.each(["pending", "review", "disabled"])("does not fulfill, acknowledge or measure accounting %s", async result => { mocks.accounting.mockResolvedValue(result); await handleGrowWebhook(notification); expect(mocks.fulfill).not.toHaveBeenCalled(); expect(mocks.approve).not.toHaveBeenCalled(); expect(mocks.capi).not.toHaveBeenCalled(); });
  it("propagates a failed purchase persist and retries same paid process repair", async () => {
    mocks.accounting.mockResolvedValue("recorded"); mocks.fulfill.mockRejectedValueOnce(new Error("synthetic persist failure"));
    await expect(handleGrowWebhook(notification)).rejects.toThrow("synthetic persist failure"); expect(mocks.approve).not.toHaveBeenCalled(); expect(mocks.capi).not.toHaveBeenCalled();
    mocks.accounting.mockResolvedValue("duplicate"); await handleGrowWebhook(notification); expect(mocks.fulfill).toHaveBeenCalledTimes(2); expect(mocks.approve).toHaveBeenCalledOnce(); expect(mocks.capi).toHaveBeenCalledOnce();
  });
  it("retry measurement retains same canonical transaction identity for durable CAPI dedup", async () => {
    mocks.accounting.mockResolvedValue("recorded"); await handleGrowWebhook(notification);
    mocks.accounting.mockResolvedValue("duplicate"); await handleGrowWebhook(notification);
    expect(mocks.capi).toHaveBeenCalledTimes(2);
    expect(mocks.capi.mock.calls.map(([value]) => value.transactionId)).toEqual(["123456789", "123456789"]);
    // Existing CAPI outbox owns one-per-transaction dedup; no new policy/dispatch.
    expect(mocks.approve).toHaveBeenCalledTimes(2);
  });
});
