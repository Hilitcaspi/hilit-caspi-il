import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), fetch: vi.fn(), approve: vi.fn(), capi: vi.fn(), registration: vi.fn(), marker: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }),
}));
// Future-flow receipt fixture only; actual suspension is tested separately.
vi.mock("../shared/growApiSecurity", () => ({ GROW_API_CHECKOUT_SUSPENDED: false }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growPayment", () => ({ approveTransaction: mocks.approve }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: mocks.capi }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: mocks.forbidden }));
vi.mock("./personalMatchmakingRegistration", () => ({ ensurePersonalRegistration: mocks.registration }));
vi.mock("./personalMatchmakingEmail", () => ({ sendPersonalMatchmakingPaymentEmail: vi.fn().mockResolvedValue("sent") }));
vi.mock("./checkoutReservation", () => ({
  oneTimeCheckoutFamily: () => ["personal_matchmaking"], markCheckoutReservationProviderConfirmed: mocks.marker,
}));

import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, personalMatchmakingPurchases } from "../drizzle/schema";
import { handleGrowWebhook } from "./growWebhook";
import { getPersonalMatchmakingPaymentProof } from "./personalMatchmakingReceipt";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";

const now = Date.parse("2026-12-08T22:40:00+02:00");
const proof = { expectedProduct: "personal_matchmaking" as const, processToken: "synthetic-process", trackingToken: "a".repeat(64) };
const transactionId = "123456789", email = "synthetic@example.test";
const prices = [
  { amountAgorot: 255000, sum: "2550", first: "510", coupon: "", credit: 0, discount: 0 },
  { amountAgorot: 229500, sum: "2295", first: "459", coupon: "CLICK10", credit: 0, discount: 25500 },
  { amountAgorot: 202590, sum: "2025.90", first: "405.18", coupon: "DATABASE10", credit: 29900, discount: 22510 },
  { amountAgorot: 225100, sum: "2251", first: "450.20", coupon: "DATABASE299", credit: 29900, discount: 0 },
];
type Price = typeof prices[number];

function harness(price: Price) {
  const order = {
    id: "synthetic-order", email, fullName: "Synthetic QA", phone: "0500000000", processToken: proof.processToken,
    trackingTokenHash: createHash("sha256").update(proof.trackingToken).digest("hex"),
    policyVersion: PERSONAL_MATCHMAKING_LAUNCH.policyVersion, amountAgorot: price.amountAgorot, baseAgorot: 255000,
    databaseCreditAgorot: price.credit, launchDiscountAgorot: price.discount,
    proposalTarget: 5, priorityMeeting: false, launchActive: price.discount > 0,
  };
  const receipts: Record<string, any>[] = [], ledger: Record<string, any>[] = [], purchases: Record<string, any>[] = [];
  const writes: unknown[] = [];
  const db: any = {
    select: vi.fn((fields?: Record<string, unknown>) => {
      let table: unknown;
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; }, where: () => chain, orderBy: () => chain,
        limit: async () => {
          if (table === personalMatchmakingOrders) return [order];
          if (table === growPaymentReceipts) return receipts;
          if (table === personalMatchmakingPurchases) return purchases;
          // The duplicate-charge look-back must not return the same transaction.
          if (table === completedPayments) return fields?.transactionId ? [] : ledger;
          return [];
        },
      };
      return chain;
    }),
    insert: vi.fn((table: unknown) => ({ values: (row: Record<string, unknown>) => {
      const persist = () => {
        writes.push({ table, row });
        const rows = table === growPaymentReceipts ? receipts : table === completedPayments ? ledger : purchases;
        if (!rows.length) rows.push(table === personalMatchmakingPurchases ? { id: 1, singleId: null, ...row } : { ...row });
        return [{ affectedRows: 1 }];
      };
      if (table === personalMatchmakingPurchases) return { onDuplicateKeyUpdate: async () => persist() };
      return Promise.resolve(persist());
    } })),
    update: vi.fn((table: unknown) => ({ set: (patch: Record<string, unknown>) => ({ where: async () => {
      writes.push({ table, patch });
      if (table === growPaymentReceipts && receipts[0]) Object.assign(receipts[0], patch);
      return [{ affectedRows: 1 }];
    } }) })),
    transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, order, receipts, ledger, purchases, writes };
}
function notification(price: Price, sum = price.sum) {
  return { data: {
    payerEmail: email, fullName: "Synthetic QA", payerPhone: "0500000000",
    description: "קליק אישי - מסלול השידוכים האישי עם הילית כספי",
    transactionId, transactionToken: "syntheticProof123456789", processToken: proof.processToken, processId: "123456",
    status: "שולם", statusCode: 2, paymentDate: "08/12/26", sum,
    firstPaymentSum: price.first, periodicalPaymentSum: price.first, paymentsNum: 4, allPaymentsNum: 5,
  } };
}
function providerReply(sum: string, first: string) {
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url !== "https://secure.meshulam.co.il/api/light/server/1.0/getTransactionInfo") throw new Error("Only mocked read inquiry permitted");
    return new Response(JSON.stringify({ status: 1, data: {
      status: "שולם", statusCode: 2, sum, firstPaymentSum: first, periodicalPaymentSum: first,
      transactionId, transactionToken: "syntheticProof123456789", processToken: proof.processToken, processId: "123456",
      paymentsNum: 4, allPaymentsNum: 5, paymentDate: "08/12/26",
    } }), { status: 200 });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("JWT_SECRET", "synthetic-installment-receipt-key");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.stubEnv("GROW_USER_ID", "syntheticmerchant");
  vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "syntheticpage");
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.approve.mockResolvedValue(true); mocks.capi.mockResolvedValue(undefined);
  mocks.registration.mockResolvedValue(undefined); mocks.marker.mockResolvedValue(undefined);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("personal installments preserve full verified receipt proof", () => {
  it.each(prices.flatMap(price => [1, 2, 3, 4, 5].map(count => ({ ...price, count }))))(
    "keeps full $sum receipt when the customer chooses $count payments", async price => {
      const first = price.count === 1 ? "0" : (price.amountAgorot / price.count / 100).toFixed(2);
      const h = harness(price); providerReply(price.sum, first);
      const body = notification(price);
      Object.assign(body.data, { firstPaymentSum: first, periodicalPaymentSum: first, paymentsNum: price.count - 1, allPaymentsNum: price.count });
      await handleGrowWebhook(body);
      expect(h.receipts[0]).toMatchObject({ state: "verified", product: "personal_matchmaking", amountAgorot: price.amountAgorot });
      expect(await getPersonalMatchmakingPaymentProof(proof)).toMatchObject({ status: "confirmed", amountAgorot: price.amountAgorot });
    }
  );

  it.each(prices)("confirms full $sum with first installment $first, retries never double ledger/purchase", async price => {
    const h = harness(price); providerReply(price.sum, price.first);
    await handleGrowWebhook(notification(price));
    expect(h.receipts[0]).toMatchObject({ state: "verified", product: "personal_matchmaking", amountAgorot: price.amountAgorot });
    expect(h.ledger[0]).toMatchObject({ product: "personal_matchmaking", amountAgorot: price.amountAgorot, amountSource: "grow" });
    expect(h.purchases[0]).toMatchObject({ orderId: h.order.id, amountAgorot: price.amountAgorot, status: "pending_profile" });
    expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({
      status: "confirmed", product: "personal_matchmaking", amountAgorot: price.amountAgorot, currency: "ILS", confirmedAt: now,
    });
    expect(mocks.approve).toHaveBeenCalledWith(transactionId, expect.objectContaining({ sum: price.sum, firstPaymentSum: price.first }), "personal_matchmaking");
    await handleGrowWebhook(notification(price));
    expect(h.receipts).toHaveLength(1); expect(h.ledger).toHaveLength(1); expect(h.purchases).toHaveLength(1);
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.capi.mock.calls.every(([value]) => value.product === "personal_matchmaking" && value.sum === price.amountAgorot / 100)).toBe(true);
  });

  it.each(prices)("never replaces full $sum proof with first-payment-only $first", async price => {
    const h = harness(price); providerReply(price.sum, price.first);
    await handleGrowWebhook(notification(price, price.first));
    expect(h.receipts[0]).toMatchObject({ state: "review", category: "checkout_binding_mismatch", product: "personal_matchmaking" });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(h.ledger).toHaveLength(0); expect(h.purchases).toHaveLength(0);
    expect(mocks.approve).not.toHaveBeenCalled(); expect(mocks.capi).not.toHaveBeenCalled(); expect(mocks.registration).not.toHaveBeenCalled();
    expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "pending" });
  });

  it.each(prices.slice(1))("keeps $first out of legacy coaching even with a coaching payment-link prefix", async price => {
    const h = harness(price); providerReply(price.sum, price.first);
    const body = { data: { ...notification(price).data, paymentLinkProcessToken: "7e95519ddda0960adcffa9674ae563a5-legacy" } };
    await handleGrowWebhook(body);
    expect(h.receipts[0]).toMatchObject({ product: "personal_matchmaking", amountAgorot: price.amountAgorot, state: "verified" });
    expect(h.purchases[0]).toMatchObject({ orderId: h.order.id, status: "pending_profile" });
    expect(mocks.approve).toHaveBeenCalledWith(transactionId, body.data, "personal_matchmaking");
  });

  it.each(prices)("a provider-confirmed small $first amount still cannot grant full $sum order", async price => {
    const h = harness(price); providerReply(price.first, price.first);
    await handleGrowWebhook(notification(price, price.first));
    expect(h.receipts[0]).toMatchObject({ product: "personal_matchmaking", state: "review", category: "checkout_binding_mismatch" });
    expect(h.ledger).toHaveLength(0); expect(h.purchases).toHaveLength(0);
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.approve).not.toHaveBeenCalled(); expect(mocks.capi).not.toHaveBeenCalled();
    expect(mocks.registration).not.toHaveBeenCalled();
    expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "pending" });
  });

  it.each(["receipt", "ledger", "purchase"])("rejects an installment-sized %s even with the other full proofs", async target => {
    const price = prices[2]; const h = harness(price); providerReply(price.sum, price.first);
    await handleGrowWebhook(notification(price));
    const row = target === "receipt" ? h.receipts[0] : target === "ledger" ? h.ledger[0] : h.purchases[0];
    row.amountAgorot = 40518;
    expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "review" });
  });

  it("rejects changed bearer, process, product and ledger identity after a full installment purchase", async () => {
    const price = prices[1]; const h = harness(price); providerReply(price.sum, price.first);
    await handleGrowWebhook(notification(price));
    expect(await getPersonalMatchmakingPaymentProof({ ...proof, trackingToken: "b".repeat(64) })).toEqual({ status: "invalid" });
    expect(await getPersonalMatchmakingPaymentProof({ ...proof, processToken: "other-process" })).toEqual({ status: "invalid" });
    expect(await getPersonalMatchmakingPaymentProof({ ...proof, expectedProduct: "coaching" })).toEqual({ status: "invalid" });
    h.ledger[0].email = "other@example.test";
    expect(await getPersonalMatchmakingPaymentProof(proof)).toEqual({ status: "review" });
  });
});
