import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), legacy: vi.fn(), forbidden: vi.fn(() => { throw new Error("Forbidden external effect"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./checkoutPaymentStatus", async original => ({ ...await original<typeof import("./checkoutPaymentStatus")>(), getCheckoutPaymentStatus: mocks.legacy }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { completedPayments, growPaymentReceipts, paymentLeads, personalMatchmakingOrders, personalMatchmakingPurchases } from "../drizzle/schema";
import { encryptGrowReferences, growReceiptKey } from "./growPaymentAccounting";
import { getPersonalMatchmakingPaymentProof } from "./personalMatchmakingReceipt";
const now = Date.parse("2026-12-09T12:00:00+02:00"), transactionId = "123456789";
const proof = { expectedProduct: "personal_matchmaking" as const, processToken: "synthetic-process", trackingToken: "a".repeat(64) };
function fixture() { return {
  order: { id: "synthetic-order", email: "synthetic@example.test", processToken: proof.processToken, amountAgorot: 202590, trackingTokenHash: createHash("sha256").update(proof.trackingToken).digest("hex") } as any,
  purchase: { transactionId, processToken: proof.processToken, email: "synthetic@example.test", orderId: "synthetic-order", amountAgorot: 202590, paidAt: now } as any,
  receipt: { receiptKey: growReceiptKey(transactionId), state: "verified", category: "provider_confirmed", product: "personal_matchmaking", amountAgorot: 202590, referencesEncrypted: encryptGrowReferences({ transactionId, transactionToken: "syntheticProof123456789", processToken: proof.processToken }) } as any,
  ledger: { transactionId, product: "personal_matchmaking", amountSource: "grow", amountAgorot: 202590, email: "synthetic@example.test", couponCode: "DATABASE10" } as any,
}; }
function harness(data = fixture()) {
  const reads: unknown[] = [];
  const db = { select: vi.fn(() => ({ from: (table: unknown) => { reads.push(table); if (table === paymentLeads) throw new Error("Mutable lead must not be read"); return { where: () => ({ limit: async () => { const row = table === personalMatchmakingOrders ? data.order : table === personalMatchmakingPurchases ? data.purchase : table === growPaymentReceipts ? data.receipt : table === completedPayments ? data.ledger : null; return row ? [row] : []; } }) }; } })) };
  mocks.getDb.mockResolvedValue(db); return { reads, db, data };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("JWT_SECRET", "synthetic-personal-receipt-proof-key"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("immutable personal checkout proof", () => {
  it("confirms original receipt even after any later lead overwrite, without reading mutable leads", async () => {
    const h = harness(); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "confirmed", product: "personal_matchmaking", amountAgorot: 202590, currency: "ILS", confirmedAt: now });
    expect(h.reads).toEqual([personalMatchmakingOrders, personalMatchmakingPurchases, growPaymentReceipts, completedPayments]); expect(mocks.legacy).not.toHaveBeenCalled();
  });
  it.each([{ trackingToken: "b".repeat(64) }, { processToken: "other-process" }, { expectedProduct: "database" as const }, { trackingToken: "cp1.quote-not-receipt-proof" }])("denies changed bearer proof %j", async change => { harness(); expect(await getPersonalMatchmakingPaymentProof({ ...proof, ...change })).toEqual({ status: "invalid" }); });
  it.each(["review", "notification_only", "duplicate_existing"])("does not confirm %s receipt", async state => { const data = fixture(); data.receipt.state = state; harness(data); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: state === "notification_only" ? "pending" : "review" }); });
  it("does not accept another encrypted process", async () => { const data = fixture(); data.receipt.referencesEncrypted = encryptGrowReferences({ transactionId, transactionToken: "syntheticProof123456789", processToken: "other-process" }); harness(data); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "review" }); });
  it.each([{ email: "other@example.test" }, { amountAgorot: 229500 }, { orderId: "other-order" }])("does not borrow unrelated purchase %j", async change => { const data = fixture(); Object.assign(data.purchase, change); harness(data); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "review" }); });
  it.each([{ email: "other@example.test" }, { amountAgorot: 229500 }, { couponCode: "TEST1" }, { amountSource: "estimated" }, { product: "session" }])("requires exact non-test ledger %j", async change => { const data = fixture(); Object.assign(data.ledger, change); harness(data); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "review" }); });
  it("legacy null proof hash delegates only to existing strict proof", async () => { const data = fixture(); data.order.trackingTokenHash = null; harness(data); mocks.legacy.mockResolvedValue({ status: "invalid" }); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "invalid" }); expect(mocks.legacy).toHaveBeenCalledWith(proof); });
  it("never calls inquiry, mutates, sends or confirms outside production", async () => { vi.stubEnv("NODE_ENV", "test"); harness(); expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "unavailable" }); expect(mocks.getDb).not.toHaveBeenCalled(); });
});
