import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), accounting: vi.fn(), original: vi.fn(), approve: vi.fn(), sendEmail: vi.fn(), notifyOwner: vi.fn(), capi: vi.fn(), feedback: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growPaymentAccounting", () => ({ recordGrowPaymentOnce: mocks.accounting, getOriginalGrowCheckout: mocks.original }));
vi.mock("./growPayment", () => ({ approveTransaction: mocks.approve }));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: mocks.capi }));
vi.mock("./_core/ga4", () => ({ ga4Purchase: vi.fn(), clientIdFromEmail: vi.fn() }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: mocks.feedback }));
vi.mock("./automation", () => ({ startJourney: vi.fn(), getJourneyKey: vi.fn() }));

import { lifecycleRunClaims, paymentLeads, productAccessTokens } from "../drizzle/schema";
import { createGrowTestDb } from "./growFulfillmentTestDb";
import { growFulfillmentKey, readGrowFulfillmentStatus } from "./growFulfillment";
import { handleGrowWebhook } from "./growWebhook";

const original = {
  product: "guide", email: "synthetic@example.test", amountAgorot: 14900,
  processToken: "synthetic-process", fullName: "Synthetic QA", phone: "0500000000",
  credentialVersion: "synthetic-version",
};
const existingToken = { id: 1, email: original.email, product: "guide_149", token: "synthetic-existing-guide-token" };
function dbHarness() {
  const harness = createGrowTestDb();
  harness.seed(productAccessTokens, [existingToken]);
  mocks.getDb.mockResolvedValue(harness.db);
  return harness;
}
const notification = { data: {
  payerEmail: original.email, fullName: "Unsigned Name", sum: "149", description: "guide",
  transactionId: "123456789", transactionToken: "syntheticTransactionToken12345", processToken: original.processToken, statusCode: 2, paymentDate: "24/10/26",
} };
const writes = (harness: ReturnType<typeof createGrowTestDb>) => harness.operations.filter(operation => operation.kind !== "select");
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External providers forbidden"); }));
  mocks.original.mockResolvedValue(original);
  mocks.accounting.mockResolvedValue("review");
  // Acknowledgment is safe only after the actual lifecycle claim commits.
  mocks.approve.mockImplementation(async () => {
    expect(await readGrowFulfillmentStatus(notification.data.transactionId)).toMatchObject({
      state: "completed", product: "guide", serviceActivated: true,
    });
  });
  mocks.sendEmail.mockResolvedValue({ success: true });
  mocks.notifyOwner.mockResolvedValue(true);
  mocks.capi.mockResolvedValue(undefined);
  mocks.feedback.mockResolvedValue(undefined);
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function expectPreservedEntitlement(harness: ReturnType<typeof createGrowTestDb>) {
  expect(harness.rows(productAccessTokens)).toEqual([existingToken]);
  expect(harness.operations.filter(operation => operation.kind === "insert" && operation.table === "product_access_tokens")).toHaveLength(0);
  expect(harness.rows(lifecycleRunClaims).find(row => row.runKey === growFulfillmentKey(notification.data.transactionId)))
    .toMatchObject({ status: "completed" });
  expect(mocks.approve).toHaveBeenCalledOnce();
  expect(mocks.approve).toHaveBeenCalledWith(notification.data.transactionId, notification.data, "guide", {
    credentialVersion: original.credentialVersion, diagnosticTest: false,
  });
  expect(mocks.feedback).toHaveBeenCalledOnce();
  expect(mocks.feedback).toHaveBeenCalledWith(expect.objectContaining({ contactEmail: original.email, contactName: original.fullName, product: "guide" }));
  expect(mocks.sendEmail).not.toHaveBeenCalled();
}

describe("Unverified Grow notifications do not fulfill products", () => {
  it.each(["pending", "review"] as const)("stops all side effects for an accounting %s result", async state => {
    const harness = dbHarness(); mocks.accounting.mockResolvedValue(state);
    const context: { accountingRetry?: boolean } = {};
    await handleGrowWebhook(notification, context);
    expect(context.accountingRetry).toBe(state === "pending" ? true : undefined);
    expect(mocks.original).toHaveBeenCalledWith({ processToken: original.processToken });
    expect(mocks.accounting).toHaveBeenCalledOnce();
    expect(writes(harness)).toHaveLength(0);
    expect(harness.rows(lifecycleRunClaims)).toHaveLength(0);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.capi).not.toHaveBeenCalled();
    expect(mocks.feedback).not.toHaveBeenCalled();
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });
  it("propagates unavailable receipt storage for an HTTP retry without acknowledging Grow", async () => {
    const harness = dbHarness();
    mocks.accounting.mockRejectedValue(new Error("grow_accounting_database_unavailable"));
    await expect(handleGrowWebhook(notification)).rejects.toThrow("grow_accounting_database_unavailable");
    expect(writes(harness)).toHaveLength(0);
    expect(harness.rows(lifecycleRunClaims)).toHaveLength(0);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.capi).not.toHaveBeenCalled();
    expect(mocks.feedback).not.toHaveBeenCalled();
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });
  it.each(["recorded", "duplicate"] as const)("preserves the verified %s path with durable fulfillment and existing access", async state => {
    const harness = dbHarness(); mocks.accounting.mockResolvedValue(state);
    await handleGrowWebhook(notification);
    expectPreservedEntitlement(harness);
  });
  it("allows a provider retry after inquiry recovery, without writes on the first pending attempt", async () => {
    const harness = dbHarness();
    mocks.accounting.mockResolvedValueOnce("pending").mockResolvedValueOnce("recorded");
    const firstContext: { accountingRetry?: boolean } = {};
    await handleGrowWebhook(notification, firstContext);
    expect(firstContext.accountingRetry).toBe(true);
    expect(writes(harness)).toHaveLength(0);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    const retryContext: { accountingRetry?: boolean } = {};
    await handleGrowWebhook(notification, retryContext);
    expect(retryContext.accountingRetry).toBeUndefined();
    expect(mocks.accounting).toHaveBeenCalledTimes(2);
    expectPreservedEntitlement(harness);
  });
  it("stops a bound authorized TEST1 diagnostic after accounting without approval, fulfillment, messaging, or conversion work", async () => {
    vi.stubEnv("LIVE_TEST_CHECKOUT_EMAIL", original.email);
    const harness = dbHarness();
    harness.seed(paymentLeads, [{
      id: 44, email: original.email, product: "guide", name: "Synthetic QA", phone: "0500000000", couponCode: "TEST1",
      providerProcessToken: original.processToken, confirmedTransactionId: null,
      utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null,
      confirmedAt: null, purchaseEventId: "test-event", fbp: null, fbc: null,
      clientIp: null, clientUserAgent: null, attributionExpiresAt: null,
    }]);
    mocks.original.mockResolvedValue({ ...original, amountAgorot: 100 });
    mocks.accounting.mockResolvedValue("recorded");
    await handleGrowWebhook({ data: { ...notification.data, sum: "1" } });
    expect(mocks.accounting).toHaveBeenCalledWith(expect.objectContaining({
      product: "guide", couponCode: "TEST1", amountAgorot: 100, testCheckout: true,
    }));
    expect(writes(harness)).toHaveLength(0);
    expect(harness.rows(lifecycleRunClaims)).toHaveLength(0);
    expect(harness.rows(productAccessTokens)).toEqual([existingToken]);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.capi).not.toHaveBeenCalled();
    expect(mocks.feedback).not.toHaveBeenCalled();
    expect(mocks.notifyOwner).not.toHaveBeenCalled();
  });
});
