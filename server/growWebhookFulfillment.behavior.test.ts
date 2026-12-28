import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const boundary = vi.hoisted(() => ({ getDb: vi.fn(), inquiry: vi.fn(), approve: vi.fn(), email: vi.fn(), owner: vi.fn(), feedback: vi.fn(), capi: vi.fn() }));
vi.mock("./db", () => ({ getDb: boundary.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: boundary.inquiry }));
vi.mock("./growPayment", () => ({ approveTransaction: boundary.approve }));
vi.mock("./brevo", () => ({ sendEmail: boundary.email }));
vi.mock("./_core/notification", () => ({ notifyOwner: boundary.owner }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: boundary.feedback }));
vi.mock("./automation", () => ({ startJourney: vi.fn().mockResolvedValue(undefined), getJourneyKey: vi.fn() }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: boundary.capi }));
vi.mock("./_core/ga4", () => ({ ga4Purchase: vi.fn().mockResolvedValue(undefined), clientIdFromEmail: vi.fn() }));
import { checkoutReservations, completedPayments, crmLeads, growPaymentReceipts, lifecycleMessageKeys, lifecycleRunClaims,
  productAccessTokens, singles, plusCheckoutIntents, plusPilotMembers, plusPaymentEvents, matchBoostMemberships } from "../drizzle/schema";
import { createGrowTestDb } from "./growFulfillmentTestDb";
import { handleDatabase, handleGrowWebhook, handlePlus } from "./growWebhook";
import { growFulfillmentKey, readGrowFulfillmentStatus, runGrowFulfillment, sendGrowFulfillmentEmail } from "./growFulfillment";

const email = "synthetic-owner@example.test";
const processToken = "SyntheticOriginalProcess123";
const notification = (changes: Record<string, unknown> = {}) => ({ data: { payerEmail: email, fullName: "Unsigned Name", payerPhone: "0509999999",
  sum: "299", description: "database", transactionId: "123456789", transactionToken: "SyntheticTransactionToken12345", processToken,
  statusCode: 2, paymentDate: "28/12/26", ...changes } });
const original = (changes: Record<string, unknown> = {}) => ({ product: "database", email, amountAgorot: 29900, processToken,
  fullName: "Original Owner", phone: "0500000000", credentialVersion: "grow-2026-12-28", ...changes });
let harness: ReturnType<typeof createGrowTestDb>;
function seedOriginal(changes: Record<string, unknown> = {}) {
  harness.seed(checkoutReservations, [{ id: 1, state: "open", resultJson: JSON.stringify({ processToken, checkoutBinding: original(changes) }) }]);
}
function seedSingle(changes: Record<string, unknown> = {}) {
  harness.seed(singles, [{ id: 42, email, phone: "0500000000", firstName: "Original", lastName: "Owner", questionnaireToken: "owner-token-keep",
    isPaid: false, isActive: false, questionnaireCompletedAt: null, market: "il", isSeed: false, ...changes }]);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("JWT_SECRET", "synthetic-only-no-live-secret-1234567890");
  vi.stubEnv("LIVE_TEST_CHECKOUT_EMAIL", email);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("network forbidden in synthetic tests"); }));
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  harness = createGrowTestDb(); boundary.getDb.mockResolvedValue(harness.db);
  boundary.inquiry.mockImplementation(async (input: any) => ({ state: "confirmed", verified: { providerStatus: "שולם", providerStatusCode: 2,
    providerAmountAgorot: input.expectedAmountAgorot, paymentDate: "28/12/26" } }));
  boundary.email.mockResolvedValue({ success: true }); boundary.approve.mockResolvedValue(undefined); boundary.owner.mockResolvedValue(true);
  boundary.feedback.mockResolvedValue(undefined); boundary.capi.mockResolvedValue(undefined);
  seedOriginal(); seedSingle();
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("Actual verified Grow webhook: immutable recipient and recoverable entitlement", () => {
  it("uses original exact email and metadata, never payer phone/name, without rotating owner token", async () => {
    harness.seed(singles, [{ ...harness.rows(singles)[0] }, { id: 99, email: "other-owner@example.test", phone: "0509999999", questionnaireToken: "OTHER-PRIVATE-TOKEN", isPaid: false }]);
    await handleGrowWebhook(notification({ payerEmail: "  SYNTHETIC-OWNER@EXAMPLE.TEST  " }));
    expect(harness.rows(singles).find(row => row.id === 42)).toMatchObject({ isPaid: true, isActive: true, questionnaireToken: "owner-token-keep" });
    expect(harness.rows(singles).find(row => row.id === 99)?.isPaid).toBe(false);
    expect(boundary.email).toHaveBeenCalledOnce();
    expect(boundary.email.mock.calls[0][0]).toMatchObject({ to: { email, name: "Original Owner" } });
    expect(JSON.stringify(boundary.email.mock.calls)).not.toContain("OTHER-PRIVATE-TOKEN");
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "completed", serviceActivated: true });
    expect(boundary.approve).toHaveBeenCalledOnce();
    expect(boundary.approve.mock.calls[0][3]).toEqual({ credentialVersion: "grow-2026-12-28", diagnosticTest: false });
  });
  it("holds a phone-only different-email collision without activation, token disclosure or acknowledgment", async () => {
    harness.seed(singles, [{ id: 99, email: "other-owner@example.test", phone: "0500000000", questionnaireToken: "OTHER-PRIVATE-TOKEN", isPaid: false }]);
    await handleGrowWebhook(notification());
    expect(harness.rows(singles)[0].isPaid).toBe(false);
    expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "reconciliation", serviceActivated: false });
    expect(harness.rows(completedPayments)).toHaveLength(1);
  });
  it("holds duplicate normalized email owners instead of choosing LIMIT 1", async () => {
    harness.seed(singles, [...harness.rows(singles), { id: 99, email: ` ${email.toUpperCase()} `, questionnaireToken: "OTHER-PRIVATE-TOKEN", isPaid: false }]);
    await handleGrowWebhook(notification());
    expect(harness.rows(singles).every(row => !row.isPaid)).toBe(true);
    expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
  });
  it("rejects an unsigned payer email swap through real accounting before any fulfillment", async () => {
    await handleGrowWebhook(notification({ payerEmail: "other-owner@example.test" }));
    expect(harness.rows(growPaymentReceipts)[0]).toMatchObject({ state: "review", category: "checkout_binding_mismatch" });
    expect(harness.rows(singles)[0].isPaid).toBe(false); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
  });
  it("retries the exact verified transaction after durable core failure without duplicate ledger or early acknowledgment", async () => {
    harness.failNext("update", singles);
    await expect(handleGrowWebhook(notification())).rejects.toThrow("synthetic persistence unavailable");
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "retryable", serviceActivated: false });
    expect(harness.rows(singles)[0].isPaid).toBe(false); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    await handleGrowWebhook(notification());
    expect(harness.rows(completedPayments)).toHaveLength(1); expect(boundary.inquiry).toHaveBeenCalledOnce();
    expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledOnce();
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "completed", serviceActivated: true });
  });
  it("acknowledges a completed duplicate without another core mutation or send", async () => {
    await handleGrowWebhook(notification());
    const coreWrites = harness.operations.filter(row => row.table === "singles" && row.kind === "update").length;
    await handleGrowWebhook(notification());
    expect(harness.operations.filter(row => row.table === "singles" && row.kind === "update")).toHaveLength(coreWrites);
    expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledTimes(2); expect(harness.rows(completedPayments)).toHaveLength(1);
  });
  it("does not suppress two genuine provider transactions for the same email/product within ten minutes", async () => {
    await handleGrowWebhook(notification()); await handleGrowWebhook(notification({ transactionId: "123456790", transactionToken: "SyntheticOtherTransaction12345" }));
    expect(harness.rows(completedPayments)).toHaveLength(2); expect(boundary.approve).toHaveBeenCalledTimes(2);
    expect(await readGrowFulfillmentStatus("123456790")).toMatchObject({ state: "completed", serviceActivated: true });
  });
  it("fails closed on nonduplicate claim insert failure and repairs the same transaction", async () => {
    harness.failNext("insert", lifecycleRunClaims);
    await expect(handleGrowWebhook(notification())).rejects.toThrow("grow_fulfillment_claim_storage_failed");
    expect(harness.rows(singles)[0].isPaid).toBe(false); expect(boundary.approve).not.toHaveBeenCalled();
    await handleGrowWebhook(notification()); expect(boundary.approve).toHaveBeenCalledOnce();
  });
  it("fails closed when the database is missing, never activating or approving", async () => {
    boundary.getDb.mockResolvedValue(null);
    await expect(handleGrowWebhook(notification())).rejects.toThrow("grow_accounting_database_unavailable");
    expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
  });
  it("rolls core work back when a permanent mail claim cannot be stored", async () => {
    harness.failNext("insert", lifecycleMessageKeys);
    await expect(handleGrowWebhook(notification())).rejects.toThrow("grow_delivery_claim_failed");
    expect(harness.rows(singles)[0].isPaid).toBe(false); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    await handleGrowWebhook(notification()); expect(boundary.email).toHaveBeenCalledOnce();
  });
  it("does not retry an external mail send after unknown acceptance, while entitlement remains durable", async () => {
    boundary.email.mockRejectedValue(new Error("synthetic timeout after possible acceptance"));
    await handleGrowWebhook(notification()); await handleGrowWebhook(notification());
    expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledTimes(2);
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "completed", delivery: "unknown", serviceActivated: true });
    expect(harness.rows(lifecycleMessageKeys)).toHaveLength(1);
  });
  it("does not acknowledge when final completion persistence fails; retry repairs without leaked mail", async () => {
    harness.failNext("update", lifecycleRunClaims, new Error("synthetic completion failure"), values => values.status === "completed");
    await expect(handleGrowWebhook(notification())).rejects.toThrow("synthetic completion failure");
    expect(harness.rows(singles)[0].isPaid).toBe(false); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    await handleGrowWebhook(notification()); expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledOnce();
  });
  it("keeps TEST1 diagnostic receipt-only with no claim, approval, entitlement, email or conversion", async () => {
    seedOriginal({ product: "guide", amountAgorot: 100 });
    const { paymentLeads } = await import("../drizzle/schema");
    harness.seed(paymentLeads, [{ id: 1, email, product: "guide", providerProcessToken: processToken, couponCode: "TEST1" }]);
    await handleGrowWebhook(notification({ sum: "1", description: "guide" }));
    expect(harness.rows(completedPayments)).toHaveLength(0); expect(harness.rows(lifecycleRunClaims)).toHaveLength(0);
    expect(harness.rows(productAccessTokens)).toHaveLength(0); expect(boundary.approve).not.toHaveBeenCalled(); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.capi).not.toHaveBeenCalled();
  });
  it.each([undefined, "swapped-reference"])("rejects missing/swapped new Boost context %s without newest-request fallback", async reference => {
    seedOriginal({ product: "match_boost", amountAgorot: 1999, boostRequestId: 71, boostCheckoutReference: `71.42.${"a".repeat(43)}` });
    await expect(handleGrowWebhook(notification({ sum: "19.99", description: "match boost" }), { boostCheckoutReference: reference }))
      .rejects.toThrow("grow_boost_original_reference_mismatch");
    expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    expect(harness.operations.some(op => op.table === "match_boost_requests")).toBe(false);
  });
  it("creates a fresh Plus entitlement with real Plus fulfillment, leaving unsigned subscription IDs unset", async () => {
    seedOriginal({ product: "plus", amountAgorot: 9900, verifiedSingleId: 42 }); seedSingle({ isPaid: true, isActive: true });
    harness.seed(plusCheckoutIntents, [{ id: 1, email, fullName: "Original Owner", phone: "0500000000", processToken,
      renewalAccepted: true, termsAccepted: true, boostAccepted: true, providerSubscriptionId: null }]);
    await handleGrowWebhook(notification({ sum: "99", description: "database plus", subscriptionId: "UNSIGNED-SUBSCRIBER", recurringPaymentId: "UNSIGNED-RECURRING" }));
    expect(harness.rows(plusPilotMembers)[0]).toMatchObject({ singleId: 42, status: "active", providerSubscriptionId: null, lastPaymentTransactionId: "123456789" });
    expect(harness.rows(plusPaymentEvents)).toHaveLength(1); expect(harness.rows(matchBoostMemberships)).toHaveLength(1);
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "completed", serviceActivated: true });
    await handleGrowWebhook(notification({ sum: "99", description: "database plus", subscriptionId: "UNSIGNED-SUBSCRIBER" }));
    expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledTimes(2);
  });
  it("keeps real Plus entitlement durable and never repeats a service email after unknown acceptance", async () => {
    seedOriginal({ product: "plus", amountAgorot: 9900, verifiedSingleId: 42 }); seedSingle({ isPaid: true, isActive: true });
    harness.seed(plusCheckoutIntents, [{ id: 1, email, fullName: "Original Owner", phone: "0500000000", processToken,
      renewalAccepted: true, termsAccepted: true, boostAccepted: true, providerSubscriptionId: null }]);
    boundary.email.mockRejectedValue(new Error("synthetic unknown Plus acceptance"));
    await handleGrowWebhook(notification({ sum: "99", description: "database plus" }));
    await handleGrowWebhook(notification({ sum: "99", description: "database plus" }));
    expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledTimes(2);
    expect(harness.rows(plusPaymentEvents)).toHaveLength(1);
    expect(await readGrowFulfillmentStatus("123456789")).toMatchObject({ state: "completed", delivery: "unknown", serviceActivated: true });
  });
  it("rolls back a partial course entitlement and repairs both durable access tokens on exact retry", async () => {
    seedOriginal({ product: "course", amountAgorot: 24900 });
    harness.failNext("insert", productAccessTokens, new Error("synthetic guide insert unavailable"), values => values.product === "guide_149");
    await expect(handleGrowWebhook(notification({ sum: "249", description: "course" }))).rejects.toThrow("synthetic guide insert unavailable");
    expect(harness.rows(productAccessTokens)).toHaveLength(0); expect(boundary.email).not.toHaveBeenCalled(); expect(boundary.approve).not.toHaveBeenCalled();
    await handleGrowWebhook(notification({ sum: "249", description: "course" }));
    expect(harness.rows(productAccessTokens)).toHaveLength(2); expect(boundary.email).toHaveBeenCalledOnce(); expect(boundary.approve).toHaveBeenCalledOnce();
  });
});

describe("Actual Plus handler: unsigned identifiers never become subscriber identity", () => {
  function seedPlus(existing = false) {
    seedOriginal({ product: "plus", amountAgorot: 9900, verifiedSingleId: 42 }); seedSingle({ isPaid: true, isActive: true });
    harness.seed(plusCheckoutIntents, [{ id: 1, email, processToken, renewalAccepted: true, termsAccepted: true, boostAccepted: true, providerSubscriptionId: existing ? "original-verified-subscriber" : null }]);
    harness.seed(completedPayments, [{ transactionId: "123456789", product: "plus", email, amountAgorot: 9900, paidAt: Date.now() }]);
    // Existing durable same-transaction proof avoids invoking any external service
    // or reconstructing a subscriber identity solely for this boundary test.
    harness.seed(plusPilotMembers, [{ id: 6, singleId: 42, status: "active", lastPaymentTransactionId: "123456789", providerSubscriptionId: existing ? "original-verified-subscriber" : null }]);
    harness.seed(plusPaymentEvents, [{ id: 7, plusMemberId: 6, providerTransactionId: "123456789", amountAgorot: 9900 }]);
    harness.seed(matchBoostMemberships, [{ id: 8, singleId: 42, status: "active", algorithmicDisclosureAccepted: true, anonymousProfileAccepted: true, termsAccepted: true }]);
  }
  it.each([false, true])("ignores subscription/recurring/process IDs and preserves existing identity (existing=%s)", async existing => {
    seedPlus(existing);
    await handlePlus(email, "Original Owner", "123456789", 99, { original: original({ product: "plus", amountAgorot: 9900, verifiedSingleId: 42 }),
      subscriptionId: "UNSIGNED-SUBSCRIBER", recurringPaymentId: "UNSIGNED-RECURRING", paymentLinkProcessToken: "UNSIGNED-PROCESS" });
    expect(JSON.stringify(harness.operations)).not.toContain("UNSIGNED");
    expect(harness.rows(plusPilotMembers)[0].providerSubscriptionId).toBe(existing ? "original-verified-subscriber" : null);
    expect(harness.rows(plusCheckoutIntents)[0].providerSubscriptionId).toBe(existing ? "original-verified-subscriber" : null);
    expect(boundary.email).not.toHaveBeenCalled(); expect(harness.rows(singles)[0].questionnaireToken).toBe("owner-token-keep");
  });
  it("does not select or activate a different original Plus owner", async () => {
    seedPlus();
    await expect(handlePlus(email, "Original Owner", "123456789", 99, { original: original({ product: "plus", amountAgorot: 9900, verifiedSingleId: 99 }) }))
      .rejects.toThrow("grow_plus_original_owner_mismatch");
    expect(boundary.email).not.toHaveBeenCalled();
  });
});

describe("Actual durable claim state machine", () => {
  const input = { transactionId: "987654321", email, product: "guide", amountAgorot: 14900, processToken };
  it("repairs expired processing claims and refuses a still-live lease", async () => {
    await runGrowFulfillment(input, async () => {});
    const completed = harness.rows(lifecycleRunClaims).find(row => row.runKey === growFulfillmentKey(input.transactionId))!;
    const state = JSON.parse(completed.resultJson);
    harness.seed(lifecycleRunClaims, [{ ...completed, status: "running", resultJson: JSON.stringify({ ...state, state: "processing", serviceActivated: false, leaseUntil: Date.now() + 120000 }) }]);
    const work = vi.fn().mockResolvedValue(undefined);
    await expect(runGrowFulfillment(input, work)).rejects.toThrow("grow_fulfillment_processing"); expect(work).not.toHaveBeenCalled();
    harness.seed(lifecycleRunClaims, [{ ...completed, status: "running", resultJson: JSON.stringify({ ...state, state: "processing", serviceActivated: false, leaseUntil: Date.now() - 1 }) }]);
    await runGrowFulfillment(input, work); expect(work).toHaveBeenCalledOnce();
  });
  it("rejects a completed transaction reused for another owner, without overwriting durable proof", async () => {
    await runGrowFulfillment(input, async () => {});
    await expect(runGrowFulfillment({ ...input, email: "different@example.test" }, async () => {})).rejects.toThrow("grow_fulfillment_transaction_collision");
    expect(await readGrowFulfillmentStatus(input.transactionId)).toMatchObject({ state: "completed", serviceActivated: true });
  });
  it("stores a permanent unknown external claim before adapter acceptance and never reissues it", async () => {
    await sendGrowFulfillmentEmail({ to: { email }, subject: "synthetic access", htmlContent: "synthetic only" });
    await sendGrowFulfillmentEmail({ to: { email }, subject: "synthetic access", htmlContent: "synthetic only" });
    expect(boundary.email).toHaveBeenCalledOnce();
  });
});
