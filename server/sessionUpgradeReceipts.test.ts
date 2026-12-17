import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { completedPayments, growPaymentReceipts, paymentLeads, personalMatchmakingOrders, personalMatchmakingPurchases } from "../drizzle/schema";
import { encryptGrowReferences, growReceiptKey } from "./growPaymentAccounting";
import { getPersonalMatchmakingPaymentProof } from "./personalMatchmakingReceipt";

const now = Date.parse("2026-12-17T12:00:00+02:00"), email = "synthetic-upgrade-receipt@example.test";
const trackingToken = "a".repeat(64), processToken = "synthetic-upgrade-receipt-process", transactionId = "123456789";
const input = { trackingToken, processToken, expectedProduct: "personal_matchmaking" as const };
function harness(code: string, total: number, credit: number) {
  const order = { id: "synthetic-upgrade-order", email, processToken, amountAgorot: total, baseAgorot: 255000,
    databaseCreditAgorot: credit, launchDiscountAgorot: 0, launchActive: false,
    trackingTokenHash: createHash("sha256").update(trackingToken).digest("hex") };
  const purchase = { orderId: order.id, transactionId, processToken, email, amountAgorot: total, paidAt: now };
  const receipt = { receiptKey: growReceiptKey(transactionId), product: "personal_matchmaking", amountAgorot: total,
    state: "verified", category: "provider_confirmed", referencesEncrypted: encryptGrowReferences({ transactionId, transactionToken: "syntheticTransactionToken12345", processToken }) };
  const ledger = { transactionId, email, product: "personal_matchmaking", amountAgorot: total, amountSource: "grow", couponCode: code };
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => {
      if (table === paymentLeads) throw new Error("Immutable upgrade receipt must not read mutable leads");
      return { where: () => ({ limit: async () => {
        const row = table === personalMatchmakingOrders ? order : table === personalMatchmakingPurchases ? purchase : table === growPaymentReceipts ? receipt : table === completedPayments ? ledger : null;
        return row ? [row] : [];
      } }) };
    } })),
    insert: mocks.forbidden, update: mocks.forbidden, execute: mocks.forbidden,
  };
  mocks.getDb.mockResolvedValue(db); return { order, purchase, receipt, ledger };
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("JWT_SECRET", "synthetic-upgrade-receipt-test-secret");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe.each([
  { code: "MATCH500", total: 205000, credit: 50000 },
  { code: "MATCH800", total: 175000, credit: 80000 },
])("$code exact immutable receipt and ledger proof", ({ code, total, credit }) => {
  it("confirms the full discounted Grow total without mutable lead, identity issue, or write", async () => {
    harness(code, total, credit);
    expect(await getPersonalMatchmakingPaymentProof(input)).toEqual({ status: "confirmed", product: "personal_matchmaking", amountAgorot: total, currency: "ILS", confirmedAt: now });
  });
  it.each(["receipt", "ledger", "purchase"] as const)("does not mistake a fifth installment %s for the full purchased total", async target => {
    const h = harness(code, total, credit); h[target].amountAgorot = total / 5;
    expect(await getPersonalMatchmakingPaymentProof(input)).toEqual({ status: "review" });
  });
  it("rejects full-price/catalogue ledger in place of the exact discounted total", async () => {
    const h = harness(code, total, credit); h.ledger.amountAgorot = 255000;
    expect(await getPersonalMatchmakingPaymentProof(input)).toEqual({ status: "review" });
  });
  it("requires original process-bound encrypted receipt even when transaction and amount match", async () => {
    const h = harness(code, total, credit);
    h.receipt.referencesEncrypted = encryptGrowReferences({ transactionId, transactionToken: "syntheticTransactionToken12345", processToken: "different-process" });
    expect(await getPersonalMatchmakingPaymentProof(input)).toEqual({ status: "review" });
  });
});
