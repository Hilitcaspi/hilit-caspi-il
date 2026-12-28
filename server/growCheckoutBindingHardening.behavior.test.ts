import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Explicit approved-open policy; provider transport, storage and delivery are
// isolated below and never use runtime merchant credentials.
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));
const effects = vi.hoisted(() => ({
  getDb: vi.fn(), fetch: vi.fn(), approve: vi.fn(), forbidden: vi.fn(() => {
    throw new Error("Unexpected external fulfillment effect");
  }),
}));
vi.mock("./db", () => ({ getDb: effects.getDb }));
vi.mock("./growPayment", () => ({ approveTransaction: effects.approve }));
vi.mock("./brevo", () => ({ sendEmail: effects.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: effects.forbidden }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: effects.forbidden }));
vi.mock("./_core/ga4", () => ({ ga4Purchase: effects.forbidden, clientIdFromEmail: effects.forbidden }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: effects.forbidden }));
vi.mock("./automation", () => ({ startJourney: effects.forbidden, getJourneyKey: effects.forbidden }));
vi.mock("./checkoutReservation", () => ({ markCheckoutReservationProviderConfirmed: effects.forbidden, oneTimeCheckoutFamily: () => null }));

import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, checkoutReservations } from "../drizzle/schema";
import { handleGrowWebhook } from "./growWebhook";
import { recordGrowPaymentOnce, encryptGrowReferences, growReceiptKey, type AccountingInput } from "./growPaymentAccounting";
import { GROW_CREDENTIAL_VERSION } from "./growCredentials";

const now = Date.parse("2026-12-24T12:00:00Z");
const input: AccountingInput = {
  product: "personal_matchmaking", email: "synthetic-binding@example.test", amountAgorot: 255000,
  transactionId: "123456789", transactionToken: "SyntheticTransactionToken123",
  processToken: "synthetic-original-process", paymentDate: "24/12/26", statusCode: 2,
  receivedAt: now, requireCheckoutBinding: true,
};
function notification(patch: Record<string, unknown> = {}) {
  return { data: {
    payerEmail: input.email, fullName: "Synthetic QA", description: "קליק אישי",
    transactionId: input.transactionId, transactionToken: input.transactionToken,
    processToken: input.processToken, statusCode: 2, paymentDate: input.paymentDate, sum: "2550", ...patch,
  } };
}
function harness(options: { order?: boolean; reservation?: Record<string, unknown> } = {}) {
  const receipts: any[] = [], ledger: any[] = [], writes: Array<{ table: unknown; row: any }> = [];
  const order = { email: input.email, processToken: input.processToken, amountAgorot: input.amountAgorot };
  // Current server reservation complements, rather than replaces, original
  // personal-order authority. Unknown and explicit legacy results stay unbound.
  const reservation = options.reservation ?? (options.order === false ? undefined : {
    processToken: input.processToken,
    checkoutBinding: { ...order, product: input.product, credentialVersion: GROW_CREDENTIAL_VERSION },
  });
  const db: any = {
    select: vi.fn(() => {
      let table: unknown;
      const chain: any = {
        from: (t: unknown) => { table = t; return chain; }, where: () => chain, orderBy: () => chain,
        limit: async () => table === growPaymentReceipts ? receipts : table === completedPayments ? ledger
          : table === personalMatchmakingOrders ? options.order === false ? [] : [order]
          : table === checkoutReservations && reservation ? [{ resultJson: JSON.stringify(reservation) }] : [],
      };
      return chain;
    }),
    insert: vi.fn((table: unknown) => ({ values: async (row: any) => {
      if (table !== growPaymentReceipts && table !== completedPayments) throw new Error("Unexpected fulfillment write");
      writes.push({ table, row });
      (table === growPaymentReceipts ? receipts : ledger).push({ ...row });
      return [{ affectedRows: 1 }];
    } })),
    update: vi.fn((table: unknown) => ({ set: (row: any) => ({ where: async () => {
      if (table !== growPaymentReceipts) throw new Error("Unexpected paid-state write");
      writes.push({ table, row }); Object.assign(receipts[0], row); return [{ affectedRows: 1 }];
    } }) })),
    transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(db)),
  };
  effects.getDb.mockResolvedValue(db);
  return { db, receipts, ledger, writes, order };
}
function provider(patch: Record<string, unknown> = {}) {
  effects.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 1, data: {
    status: "שולם", statusCode: 2, sum: "2550", paymentDate: input.paymentDate,
    transactionId: input.transactionId, transactionToken: input.transactionToken,
    processToken: input.processToken, processId: "12345", ...patch,
  } }), { status: 200 }));
}
function expectNoDelivery(h: ReturnType<typeof harness>) {
  expect(h.ledger).toHaveLength(0);
  expect(h.writes.every(w => w.table === growPaymentReceipts)).toBe(true);
  expect(effects.approve).not.toHaveBeenCalled();
  expect(effects.forbidden).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("JWT_SECRET", "synthetic-binding-test-encryption-key");
  vi.stubEnv("GROW_USER_ID", "syntheticmerchant"); vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "syntheticpage");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "syntheticpage");
  vi.stubGlobal("fetch", effects.fetch);
  effects.fetch.mockReset().mockRejectedValue(new Error("Unexpected provider request"));
  vi.spyOn(Date, "now").mockReturnValue(now);
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("actual webhook + accounting + inquiry checkout binding", () => {
  it.each([
    { transactionId: "sdk-success-token", transactionToken: "" },
    { transactionToken: { success: true, userId: "SyntheticSecret" } },
    { sum: "2550junk" },
    { description: { product: "personal_matchmaking" } },
  ])("forged SDK/payload cannot reach storage, inquiry or paid state (%j)", async patch => {
    const h = harness(); await handleGrowWebhook(notification(patch));
    expect(effects.getDb).not.toHaveBeenCalled(); expect(effects.fetch).not.toHaveBeenCalled();
    expect(h.receipts).toHaveLength(0); expectNoDelivery(h);
  });
  it.each([
    { sum: "510" }, { sum: "149", description: "guide" },
    { payerEmail: "other-synthetic@example.test" },
  ])("wrong original amount/product/purchaser is rejected before provider (%j)", async patch => {
    const h = harness(); provider(); await handleGrowWebhook(notification(patch));
    expect(h.receipts[0]).toMatchObject({ state: "review", category: "checkout_binding_mismatch" });
    expect(effects.fetch).not.toHaveBeenCalled(); expectNoDelivery(h);
  });
  it("unknown process remains notification_only and cannot induce a merchant inquiry", async () => {
    const h = harness({ order: false }); provider(); const context: { accountingRetry?: boolean } = {};
    await handleGrowWebhook(notification({ processToken: "unknown-process" }), context);
    expect(h.receipts[0]).toMatchObject({ state: "notification_only" });
    expect(context.accountingRetry).toBe(true); expect(effects.fetch).not.toHaveBeenCalled(); expectNoDelivery(h);
  });
  it("mutable lead/catalogue price is not authority for an old general checkout result", async () => {
    const h = harness({ order: false, reservation: { processToken: input.processToken, authCode: "synthetic-auth" } });
    provider(); await handleGrowWebhook(notification({ description: "guide", sum: "149" }));
    expect(h.receipts[0]).toMatchObject({ state: "notification_only", product: "guide" });
    expect(effects.fetch).not.toHaveBeenCalled(); expectNoDelivery(h);
  });
  it.each([
    { processToken: "another-original-process" }, { transactionId: "987654321" },
    { transactionToken: "OtherTransactionToken1234" }, { transactionId: undefined }, { processToken: undefined },
    { processId: undefined }, { processId: "unsafe-process-id" },
    { sum: "510" },
  ])("same-price or wrong provider identity cannot verify the original checkout (%j)", async patch => {
    const h = harness(); provider(patch); await handleGrowWebhook(notification());
    expect(h.receipts[0]).toMatchObject({ state: "review", category: "provider_mismatch" });
    expect(effects.fetch).toHaveBeenCalledOnce(); expectNoDelivery(h);
    expect(effects.fetch.mock.calls[0][1]).toMatchObject({ redirect: "error", method: "POST" });
  });
  it("provider process ID must agree with the notification even when the original process token matches", async () => {
    const h = harness(); provider({ processId: "98765" });
    await handleGrowWebhook(notification({ processId: "12345" }));
    expect(h.receipts[0]).toMatchObject({ state: "review", category: "provider_mismatch" });
    expect(effects.fetch).toHaveBeenCalledOnce(); expectNoDelivery(h);
  });
  it("body-supplied original checkout metadata is never trusted", async () => {
    const h = harness({ order: false }); provider();
    await handleGrowWebhook(notification({ checkoutBinding: { ...input } }));
    expect(h.receipts[0]).toMatchObject({ state: "notification_only" });
    expect(effects.fetch).not.toHaveBeenCalled(); expectNoDelivery(h);
  });
  it("unavailable inquiry stays pending, without paid status, approval, messaging or fulfillment", async () => {
    const h = harness(); const context: { accountingRetry?: boolean } = {};
    await handleGrowWebhook(notification(), context);
    expect(context.accountingRetry).toBe(true); expect(h.receipts[0]).toMatchObject({ state: "notification_only" });
    expect(effects.fetch).toHaveBeenCalledOnce(); expectNoDelivery(h);
  });
  it("disabled accounting cannot reach fulfillment even for a canonical-looking webhook", async () => {
    const h = harness(); vi.stubEnv("NODE_ENV", "development"); await handleGrowWebhook(notification());
    expect(h.receipts).toHaveLength(0); expect(effects.fetch).not.toHaveBeenCalled(); expectNoDelivery(h);
  });
  it("an exact original full sum is recorded once and the verified duplicate stays byte-for-byte unchanged", async () => {
    const h = harness(); provider();
    await expect(recordGrowPaymentOnce(input)).resolves.toBe("recorded");
    const snapshot = structuredClone({ receipts: h.receipts, ledger: h.ledger });
    h.db.insert.mockClear(); h.db.update.mockClear(); h.db.transaction.mockClear(); effects.fetch.mockClear();
    await expect(recordGrowPaymentOnce({ ...input, receivedAt: now + 60000 })).resolves.toBe("duplicate");
    expect({ receipts: h.receipts, ledger: h.ledger }).toEqual(snapshot);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
    expect(h.db.transaction).not.toHaveBeenCalled(); expect(effects.fetch).not.toHaveBeenCalled();
  });
  it.each([
    { amountAgorot: 14900 }, { product: "guide" }, { processToken: "forged-process" },
    { transactionToken: "forgedTransactionToken123" }, { email: "forged@example.test" },
  ])("forged duplicate cannot reuse or mutate an already verified proof (%j)", async patch => {
    const h = harness();
    h.receipts.push({ receiptKey: growReceiptKey(input.transactionId), product: input.product, amountAgorot: input.amountAgorot,
      state: "verified", category: "provider_confirmed", referencesEncrypted: encryptGrowReferences(input), updatedAt: now });
    h.ledger.push({ transactionId: input.transactionId, email: input.email, product: input.product, amountAgorot: input.amountAgorot });
    const snapshot = structuredClone({ receipts: h.receipts, ledger: h.ledger });
    await expect(recordGrowPaymentOnce({ ...input, ...patch })).resolves.toBe("review");
    expect({ receipts: h.receipts, ledger: h.ledger }).toEqual(snapshot);
    expect(effects.fetch).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
});
