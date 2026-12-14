import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), paymentProof: vi.fn(), registration: vi.fn(), url: vi.fn(), progress: vi.fn(), email: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./checkoutPaymentStatus", () => ({ getCheckoutPaymentStatus: mocks.paymentProof }));
vi.mock("./personalMatchmakingReceipt", () => ({ getPersonalMatchmakingPaymentProof: mocks.paymentProof }));
vi.mock("./personalMatchmakingRegistration", () => ({ ensurePersonalRegistration: mocks.registration, personalRegistrationUrl: mocks.url }));
vi.mock("./personalMatchmakingProposals", () => ({ loadPersonalProposalProgress: mocks.progress }));
vi.mock("./personalMatchmakingEmail", () => ({ sendPersonalMatchmakingPaymentEmail: mocks.email }));
import { completedPayments, growPaymentReceipts, paymentLeads, personalMatchmakingOrders, personalMatchmakingPurchases, singles, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { encryptGrowReferences, growReceiptKey } from "./growPaymentAccounting";
import { activatePersonalMatchmakingProfile, fulfillPersonalMatchmaking, linkPersonalMatchmakingAfterQuestionnaire, personalMatchmakingReceiptStatus, personalPurchaseView, setPersonalMatchmakingMeeting } from "./personalMatchmakingService";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";
const now = Date.parse("2026-12-09T12:00:00+02:00");
const input = { transactionId: "123456789", processToken: "synthetic-process", email: "synthetic@example.test", amountAgorot: 202590, fullName: "Synthetic QA", phone: "0500000000" };
function fixture() {
  return {
    receipt: { receiptKey: growReceiptKey(input.transactionId), product: "personal_matchmaking", amountAgorot: input.amountAgorot, state: "verified", category: "provider_confirmed", paidAt: now, referencesEncrypted: encryptGrowReferences({ transactionId: input.transactionId, transactionToken: "syntheticTransactionProof123", processToken: input.processToken }) },
    ledger: { transactionId: input.transactionId, product: "personal_matchmaking", email: input.email, amountSource: "grow", amountAgorot: input.amountAgorot, couponCode: "DATABASE10", paidAt: now },
    order: { id: "synthetic-order", processToken: input.processToken, email: input.email, fullName: input.fullName, phone: input.phone, amountAgorot: input.amountAgorot, baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, proposalTarget: 6, priorityMeeting: true, launchActive: true, policyVersion: PERSONAL_MATCHMAKING_LAUNCH.policyVersion },
    purchase: null as any, profile: null as any,
  };
}
function harness(data = fixture()) {
  const writes: any[] = [];
  const db: any = {
    select: vi.fn(() => {
      let table: unknown;
      const chain: any = { from: (value: unknown) => { table = value; return chain; }, where: () => chain,
        orderBy: () => chain,
        limit: async () => { const row = table === growPaymentReceipts ? data.receipt : table === completedPayments ? data.ledger : table === personalMatchmakingOrders ? data.order : table === personalMatchmakingPurchases ? data.purchase : table === singles ? data.profile : null; return row ? [row] : []; } };
      return chain;
    }),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => ({ onDuplicateKeyUpdate: async (patch: any) => {
      writes.push({ table, values, patch }); if (!data.purchase) data.purchase = { id: 1, singleId: null, meetingAt: null, serviceEndsAt: null, ...values };
    } }) })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); } }) })),
    transaction: vi.fn(async (callback: any) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db); return { db, data, writes };
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-personal-service-key"); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); mocks.registration.mockResolvedValue(undefined); mocks.url.mockResolvedValue("https://hilitcaspi.com/join?free_token=synthetic"); mocks.progress.mockResolvedValue(new Map()); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("dedicated verified personal fulfillment", () => {
  it("persists target6 priority immediately even without profile and never creates a fake profile", async () => {
    const h = harness(); expect(await fulfillPersonalMatchmaking(input)).toEqual({ purchaseId: 1, requiresReview: false });
    expect(h.data.purchase).toMatchObject({ proposalTarget: 6, priorityMeeting: true, status: "pending_profile", singleId: null, orderId: "synthetic-order" });
    expect(h.db.insert).toHaveBeenCalledWith(personalMatchmakingPurchases); expect(mocks.registration).toHaveBeenCalledOnce();
    expect(mocks.email).toHaveBeenCalledWith(h.data.purchase);
    expect(mocks.registration.mock.invocationCallOrder[0]).toBeLessThan(mocks.email.mock.invocationCallOrder[0]);
  });
  it("retains the successful purchase when transactional delivery throws", async () => {
    const h = harness(); mocks.email.mockRejectedValueOnce(new Error("private provider data"));
    await expect(fulfillPersonalMatchmaking(input)).resolves.toEqual({ purchaseId: 1, requiresReview: false });
    expect(h.data.purchase.status).toBe("pending_profile");
  });
  it("duplicate callback leaves immutable target/price/identity untouched and repairs access", async () => {
    const h = harness(); await fulfillPersonalMatchmaking(input); const original = { ...h.data.purchase };
    await fulfillPersonalMatchmaking(input); expect(h.data.purchase).toEqual(original); expect(h.writes.filter(w => w.patch).every(w => Object.keys(w.patch.set).join() === "id")).toBe(true);
  });
  it.each(["notification_only", "duplicate_existing", "review"])("does not fulfill receipt state %s", async state => {
    const data = fixture(); data.receipt.state = state; const h = harness(data);
    await expect(fulfillPersonalMatchmaking(input)).rejects.toThrow("personal_payment_not_verified"); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.registration).not.toHaveBeenCalled();
    expect(mocks.email).not.toHaveBeenCalled();
  });
  it("does not fulfill TEST1 diagnostics or wrong product ledger", async () => {
    const data = fixture(); data.ledger.couponCode = "TEST1"; const h = harness(data); await expect(fulfillPersonalMatchmaking(input)).rejects.toThrow(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("does not trust other encrypted process even if amount matches", async () => {
    const data = fixture(); data.receipt.referencesEncrypted = encryptGrowReferences({ transactionId: input.transactionId, transactionToken: "syntheticTransactionProof123", processToken: "other-process" }); const h = harness(data);
    await expect(fulfillPersonalMatchmaking(input)).rejects.toThrow("personal_payment_process_mismatch"); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("persists confirmed amount mismatch for CRM review but grants no bonuses/access", async () => {
    const data = fixture(); data.order.amountAgorot = 229500; const h = harness(data); expect(await fulfillPersonalMatchmaking(input)).toMatchObject({ requiresReview: true });
    expect(h.data.purchase).toMatchObject({ status: "requires_review", proposalTarget: 5, priorityMeeting: false, databaseCreditAgorot: 0, orderId: null }); expect(mocks.registration).not.toHaveBeenCalled();
    expect(mocks.email).not.toHaveBeenCalled();
  });
  it("links completed eligible profile and sets queue without starting meeting clock", async () => {
    const data = fixture(); data.profile = { id: 7, email: input.email, isActive: true, isSeed: false, market: "il", questionnaireCompletedAt: now, photoUrl: "synthetic-photo", dnaType: "anchor", age: 30, gender: "female", city: "Synthetic", personalMatchmakingStartedAt: now - 50000 }; const h = harness(data);
    await fulfillPersonalMatchmaking(input);
    expect(h.writes.find(w => w.table === singles).values).toMatchObject({ isPaid: true, isPersonalMatchmaking: true, personalMatchmakingStartedAt: now - 50000 });
    expect(h.writes.find(w => w.table === personalMatchmakingPurchases && !w.patch).values).toMatchObject({ singleId: 7, status: "awaiting_meeting" });
    expect(h.data.purchase.meetingAt).toBeNull(); expect(h.data.purchase.serviceEndsAt).toBeNull();
  });
  it("keeps profile absent photo/DNA or inactive as pending", async () => {
    const data = fixture(); data.profile = { id: 7, isActive: true, questionnaireCompletedAt: now, age: 30, gender: "female", city: "Synthetic" }; const h = harness(data);
    await fulfillPersonalMatchmaking(input); expect(h.db.transaction).not.toHaveBeenCalled();
  });
  it("continues beyond three calendar months rather than marking complete automatically", () => {
    expect(personalPurchaseView({ status: "active", serviceEndsAt: now - 1, proposalTarget: 6 } as PersonalMatchmakingPurchase, now).status).toBe("continuing");
  });
  it("always supplies an empty external proposal collection before aggregation", () => {
    expect(personalPurchaseView({ status: "active", serviceEndsAt: now + 1, proposalTarget: 6 } as PersonalMatchmakingPurchase, now).externalProposals).toEqual([]);
  });
});
describe("strict read-only service receipt", () => {
  const proof = { trackingToken: "a".repeat(64), processToken: input.processToken, expectedProduct: "personal_matchmaking" as const };
  it.each(["pending", "review", "invalid", "unavailable"])("does not expose URL or query purchase without payment proof %s", async status => {
    mocks.paymentProof.mockResolvedValue({ status }); const h = harness(); expect(await personalMatchmakingReceiptStatus(proof)).toEqual({ status });
    expect(h.db.select).not.toHaveBeenCalled(); expect(mocks.url).not.toHaveBeenCalled();
  });
  it("returns target and private registration URL only after exact proof, read-only", async () => {
    const data = fixture(); data.purchase = { ...data.order, id: 1, transactionId: input.transactionId, status: "pending_profile", singleId: null, paidAt: now, meetingAt: null, serviceEndsAt: null }; const h = harness(data);
    mocks.paymentProof.mockResolvedValue({ status: "confirmed", product: "personal_matchmaking", amountAgorot: input.amountAgorot, currency: "ILS", confirmedAt: now });
    const result = await personalMatchmakingReceiptStatus(proof);
    expect(result).toMatchObject({ status: "confirmed", proposalTarget: 6, priorityMeeting: true, registrationUrl: "https://hilitcaspi.com/join?free_token=synthetic", purchaseEventId: expect.stringMatching(/^grow-[a-f0-9]{64}$/) });
    expect(result).not.toHaveProperty("transactionId");
    const { resolvePurchaseEventId } = await import("./_core/metaCapi");
    expect((result as any).purchaseEventId).toBe(resolvePurchaseEventId({ product: "personal_matchmaking", transactionId: input.transactionId }));
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled(); expect(mocks.registration).not.toHaveBeenCalled();
    expect(mocks.email).not.toHaveBeenCalled();
    expect(mocks.progress).toHaveBeenCalledWith([data.purchase], { includeExternalDetails: false });
  });
  it.each([now - 86400000, now + 1, undefined])("does not authorize browser measurement at an invalid/stale payment time %s", async confirmedAt => {
    const data = fixture(); data.purchase = { ...data.order, id: 1, transactionId: input.transactionId, status: "pending_profile", singleId: null, paidAt: now }; const h = harness(data);
    mocks.paymentProof.mockResolvedValue({ status: "confirmed", product: "personal_matchmaking", amountAgorot: input.amountAgorot, currency: "ILS", confirmedAt });
    const result = await personalMatchmakingReceiptStatus(proof);
    expect(result).toMatchObject({ status: "confirmed" });
    expect((result as any).purchaseEventId).toBeUndefined();
    expect(h.db.update).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("does not generate a measurement ID from an invalid transaction identity", async () => {
    const data = fixture(); data.purchase = { ...data.order, id: 1, transactionId: "unsafe-reference", status: "pending_profile", singleId: null, paidAt: now }; data.ledger.transactionId = "unsafe-reference"; harness(data);
    mocks.paymentProof.mockResolvedValue({ status: "confirmed", product: "personal_matchmaking", amountAgorot: input.amountAgorot, currency: "ILS", confirmedAt: now });
    expect((await personalMatchmakingReceiptStatus(proof) as any).purchaseEventId).toBeUndefined();
  });
  it("never returns external names, phone, notes or full progress from a public receipt", async () => {
    const data = fixture(); data.purchase = { ...data.order, id: 1, transactionId: input.transactionId, status: "active", singleId: null, paidAt: now, meetingAt: now, serviceEndsAt: null }; harness(data);
    mocks.paymentProof.mockResolvedValue({ status: "confirmed", product: "personal_matchmaking", amountAgorot: input.amountAgorot });
    mocks.progress.mockResolvedValue(new Map([[1, { deliveredPersonalCount: 6, externalProposals: [{ candidateName: "PRIVATE_NAME", phone: "PRIVATE_PHONE", notes: "PRIVATE_NOTES" }] }]]));
    const response = await personalMatchmakingReceiptStatus(proof);
    expect(response).toMatchObject({ serviceStatus: "completed" });
    expect(response).not.toHaveProperty("externalProposals"); expect(JSON.stringify(response)).not.toContain("PRIVATE_");
  });
  it("never exposes buyer URL when purchase email mismatches verified ledger", async () => {
    const data = fixture(); data.purchase = { ...data.order, id: 1, transactionId: input.transactionId, email: "other@example.test" }; harness(data);
    mocks.paymentProof.mockResolvedValue({ status: "confirmed", amountAgorot: input.amountAgorot });
    expect(await personalMatchmakingReceiptStatus(proof)).toEqual({ status: "review" }); expect(mocks.url).not.toHaveBeenCalled();
  });
});

describe("native post-questionnaire personal CRM linkage", () => {
  const identity = { email: input.email, personalToken: "synthetic-owned-profile-token" };
  function completedProfile() { return { id: 7, email: input.email, questionnaireToken: identity.personalToken, isActive: true, isSeed: false, market: "il", questionnaireCompletedAt: now, photoUrl: "photo", dnaType: "anchor", age: 30, gender: "female", city: "Synthetic" }; }
  it("links a profile absent at payment time after real completion, with no new mail or clock", async () => {
    const h = harness(); await fulfillPersonalMatchmaking(input); mocks.email.mockClear(); mocks.registration.mockClear(); h.writes.length = 0;
    h.data.profile = completedProfile();
    await expect(linkPersonalMatchmakingAfterQuestionnaire(identity)).resolves.toMatchObject({ success: true, profileCompleted: true });
    expect(h.writes.find(w => w.table === personalMatchmakingPurchases).values).toMatchObject({ singleId: 7, status: "awaiting_meeting" });
    expect(h.writes.find(w => w.table === singles && w.values.isPersonalMatchmaking).values).not.toHaveProperty("isActive");
    expect(h.data.purchase.meetingAt).toBeNull(); expect(h.data.purchase.serviceEndsAt).toBeNull();
    expect(mocks.email).not.toHaveBeenCalled(); expect(mocks.registration).not.toHaveBeenCalled();
  });
  it("does not link an incomplete or closed profile or manufacture consent", async () => {
    const h = harness(); await fulfillPersonalMatchmaking(input); h.writes.length = 0; h.db.transaction.mockClear();
    h.data.profile = { ...completedProfile(), questionnaireCompletedAt: null, isActive: false };
    expect(await activatePersonalMatchmakingProfile(identity)).toMatchObject({ profileCompleted: false });
    expect(h.db.transaction).not.toHaveBeenCalled();
    expect(h.writes.every(w => !Object.keys(w.values).some(k => /consent|isActive/.test(k)))).toBe(true);
  });
  it("rejects a non-owner token before any mutation", async () => {
    const h = harness(); h.data.profile = completedProfile();
    await expect(linkPersonalMatchmakingAfterQuestionnaire({ ...identity, personalToken: "wrong-token" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.db.update).not.toHaveBeenCalled();
  });
  it("ordinary database registration with no personal purchase is a no-op", async () => {
    const h = harness(); h.data.profile = completedProfile();
    await expect(linkPersonalMatchmakingAfterQuestionnaire(identity)).resolves.toBeNull();
    expect(h.db.update).not.toHaveBeenCalled(); expect(mocks.email).not.toHaveBeenCalled();
  });
});
