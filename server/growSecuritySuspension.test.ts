import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import type { CreatePaymentInput } from "./growPayment";
import {
  setCheckoutReservationStoreForTests,
  type CheckoutReservationRecord,
  type CheckoutReservationStore,
} from "./checkoutReservation";

// Exercise the emergency-hold branch explicitly. Grow and the owner approved
// the production reopening on 28 December; no client flag controls this policy.
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: true,
  getGrowApiCheckoutAvailability: () => ({ available: false,
    reason: "provider_security_review",
    message: "התשלום באתר אינו זמין כרגע עקב בדיקת אבטחה של ספק התשלום. אין לנסות לשלם שוב עד לחידוש השירות. אם כבר בוצע ניסיון תשלום, יש לבדוק את מצבו לפני תשלום נוסף." }),
}));

const effects = vi.hoisted(() => ({
  getDb: vi.fn(),
  resetDb: vi.fn(),
  createPaymentProcess: vi.fn(),
  isRejected: vi.fn(),
  plusConfig: vi.fn(),
  sendEmail: vi.fn(),
  addContactToList: vi.fn(),
  notifyOwner: vi.fn(),
  notifyPaymentFailure: vi.fn(),
  storagePut: vi.fn(),
  recordAcquisition: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: effects.getDb, resetDb: effects.resetDb }));
// Only the router's provider boundary is mocked. Helper tests below import the
// actual implementation; both consume the explicit synthetic hold above.
vi.mock("./growPayment", () => ({
  PRODUCT_CONFIGS: {
    database: { sum: 299 }, guide: { sum: 149 }, course: { sum: 249 }, session: { sum: 500 },
    match_boost: { sum: 19.9 }, plus: { sum: 99 }, personal_matchmaking: { sum: 2550 },
  },
  getPlusCheckoutConfig: effects.plusConfig,
  createPaymentProcess: effects.createPaymentProcess,
  isGrowCreateDefinitelyRejected: effects.isRejected,
}));
vi.mock("./brevo", () => ({ sendEmail: effects.sendEmail, addContactToList: effects.addContactToList }));
vi.mock("./_core/notification", () => ({ notifyOwner: effects.notifyOwner }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: effects.notifyPaymentFailure }));
vi.mock("./storage", () => ({ storagePut: effects.storagePut }));
vi.mock("./acquisitionCapture", async importOriginal => ({
  ...await importOriginal<typeof import("./acquisitionCapture")>(),
  recordAcquisitionSafely: effects.recordAcquisition,
}));

import { appRouter } from "./routers";
import {
  GROW_API_CHECKOUT_SUSPENDED,
  GROW_API_SUSPENSION_MESSAGE,
  getGrowApiCheckoutAvailability,
} from "../shared/growApiSecurity";

const fixedMessage = "התשלום באתר אינו זמין כרגע עקב בדיקת אבטחה של ספק התשלום. אין לנסות לשלם שוב עד לחידוש השירות. אם כבר בוצע ניסיון תשלום, יש לבדוק את מצבו לפני תשלום נוסף.";
const customer = { fullName: "Synthetic Security Checkout", email: "synthetic-security@example.test", phone: "0500000000" };
const personalToken = "synthetic-personal-token-security-only";
const attemptId = "aabacada-1111-4111-8111-123456789012";
const ctx = () => ({ user: null, req: { protocol: "https", headers: {} }, res: {} }) as TrpcContext;

function harness() {
  const records = new Map<string, CheckoutReservationRecord>();
  const forbidden = () => { throw new Error("Synthetic database access forbidden during provider security review"); };
  const db = {
    select: vi.fn(forbidden), insert: vi.fn(forbidden), update: vi.fn(forbidden),
    delete: vi.fn(forbidden), execute: vi.fn(forbidden),
    $client: { execute: vi.fn(forbidden) },
  };
  const store: CheckoutReservationStore = {
    get: vi.fn(async key => records.get(key) || null),
    insert: vi.fn(async row => { records.set(row.reservationKey, { ...row }); return true; }),
    updateOwned: vi.fn(async () => false),
    claimFailed: vi.fn(async () => false),
    rotateOpen: vi.fn(async () => false),
    takeOver: vi.fn(async () => false),
    findPaidEvidence: vi.fn(async () => ({ paidForProductFamily: false, databaseProfilePaid: false, exactProviderProcessConfirmed: false })),
    hasRecentLegacyPending: vi.fn(async () => false),
  };
  return { records, db, store };
}
let h: ReturnType<typeof harness>;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  fetchSpy = vi.fn(() => { throw new Error("All upstream requests forbidden in security suspension tests"); });
  vi.stubGlobal("fetch", fetchSpy);
  h = harness();
  setCheckoutReservationStoreForTests(h.store);
  effects.getDb.mockResolvedValue(h.db);
  effects.createPaymentProcess.mockImplementation(() => { throw new Error("Synthetic provider creation must not run"); });
  effects.plusConfig.mockImplementation(() => { throw new Error("Suspension must precede provider configuration"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  setCheckoutReservationStoreForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function expectNoSideEffects(expectedRecords = 0) {
  for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
  for (const effect of Object.values(h.db)) {
    if (typeof effect === "function") expect(effect).not.toHaveBeenCalled();
  }
  expect(h.db.$client.execute).not.toHaveBeenCalled();
  for (const effect of Object.values(h.store)) expect(effect).not.toHaveBeenCalled();
  expect(h.records.size).toBe(expectedRecords);
  expect(fetchSpy).not.toHaveBeenCalled();
}

describe("source-controlled Grow API security suspension", () => {
  it("publishes a fixed Hebrew message and closed availability with the real policy", () => {
    expect(GROW_API_CHECKOUT_SUSPENDED).toBe(true);
    expect(GROW_API_SUSPENSION_MESSAGE).toBe(fixedMessage);
    expect(getGrowApiCheckoutAvailability()).toEqual({
      available: false, reason: "provider_security_review", message: fixedMessage,
    });
    expectNoSideEffects();
  });

  it("exposes the same unavailable state through the actual public appRouter without database access", async () => {
    await expect(appRouter.createCaller(ctx()).payment.checkoutAvailability()).resolves.toEqual({
      available: false, reason: "provider_security_review", message: fixedMessage,
    });
    expectNoSideEffects();
  });

  const publicCases = [
    { label: "database", product: "database" as const },
    { label: "database TEST1", product: "database" as const, couponCode: "TEST1" },
    { label: "personal database registration resume", product: "database" as const, registrationResumeToken: "a".repeat(64), personalToken },
    { label: "Boost personal checkout", product: "match_boost" as const, personalToken, boostTermsAccepted: true as const, boostMatchId: 1, boostEntryChannel: "personal_area" as const },
    { label: "Boost TEST1", product: "match_boost" as const, personalToken, couponCode: "TEST1", boostTermsAccepted: true as const },
    { label: "Plus personal checkout", product: "plus" as const, personalToken, plusRenewalAccepted: true as const, plusTermsAccepted: true as const, plusBoostAccepted: true as const },
    { label: "Plus TEST1", product: "plus" as const, personalToken, couponCode: "TEST1" },
    { label: "personal matchmaking base", product: "personal_matchmaking" as const },
    { label: "personal matchmaking signed quote", product: "personal_matchmaking" as const, personalToken, couponCode: "CLICK10", quoteToken: "synthetic-opaque-quote-token-not-a-real-proof" },
    { label: "personal matchmaking TEST1", product: "personal_matchmaking" as const, couponCode: "TEST1" },
    { label: "guide", product: "guide" as const },
    { label: "course", product: "course" as const },
    { label: "coaching", product: "coaching" as const },
    { label: "coaching journey", product: "coaching_mas" as const },
    { label: "session", product: "session" as const },
    { label: "closed Tu Bav bundle", product: "bundle_tubav" as const },
    { label: "closed New Year bundle", product: "bundle_new_year" as const },
    { label: "closed November bundle", product: "bundle_november" as const },
    { label: "October live ticket", product: "live_october" as const },
  ];
  it.each(publicCases)("rejects $label before any database, reservation, lead, provider, or notification operation", async ({ label: _label, ...variant }) => {
    await expect(appRouter.createCaller(ctx()).payment.createProcess({
      ...customer, checkoutAttemptId: attemptId, ...variant,
    })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: fixedMessage });
    expectNoSideEffects();
  });

  it("rejects repeated and concurrent attempts without creating any record or rewriting payment state", async () => {
    const caller = appRouter.createCaller(ctx());
    for (const checkoutAttemptId of [attemptId, "babacada-1111-4111-8111-123456789012"]) {
      const outcomes = await Promise.allSettled([
        caller.payment.createProcess({ ...customer, product: "database", checkoutAttemptId }),
        caller.payment.createProcess({ ...customer, product: "plus", personalToken, couponCode: "TEST1", checkoutAttemptId }),
        caller.payment.createProcess({ ...customer, product: "personal_matchmaking", couponCode: "TEST1", checkoutAttemptId }),
      ]);
      for (const outcome of outcomes) {
        expect(outcome.status).toBe("rejected");
        if (outcome.status === "rejected") expect(outcome.reason).toMatchObject({ code: "SERVICE_UNAVAILABLE", message: fixedMessage });
      }
    }
    expectNoSideEffects();
  });

  it("cannot be reopened by unknown client flags, a forged origin, or headers", async () => {
    const states = ["creating", "open", "uncertain", "completed", "failed"] as const;
    for (const [index, state] of states.entries()) {
      const key = `synthetic-existing-reservation-${state}`;
      h.records.set(key, {
        reservationKey: key, scopeKind: "database", attemptId,
        bindingHmac: "synthetic-binding", ownerToken: "synthetic-owner",
        state, resultJson: JSON.stringify({ processToken: `synthetic-existing-process-${state}` }),
        diagnosticTest: false, createdAt: index + 1, updatedAt: index + 1,
      });
    }
    const originalRecords = structuredClone([...h.records.entries()]);
    const forgedContext = { ...ctx(), req: {
      protocol: "https", headers: { origin: "https://hilitcaspi.com", referer: "https://hilitcaspi.com/", "x-api-key": "synthetic-forged-key", "x-grow-api-checkout-suspended": "false" },
    } } as TrpcContext;
    const input = {
      ...customer, product: "database" as const, couponCode: "TEST1", origin: "https://synthetic-client.invalid",
      available: true, providerApproved: true, growApiCheckoutSuspended: false,
    };
    await expect(appRouter.createCaller(forgedContext).payment.createProcess(input)).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE", message: fixedMessage,
    });
    for (const product of ["database", "match_boost", "plus", "personal_matchmaking"] as const) {
      await expect(appRouter.createCaller(ctx()).payment.createProcess({
        ...customer, product, personalToken, checkoutAttemptId: attemptId,
      })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: fixedMessage });
    }
    expect([...h.records.entries()]).toEqual(originalRecords);
    expectNoSideEffects(states.length);
  });
});

describe("expected suspension reports from an already-open older browser", () => {
  const report = {
    customerName: customer.fullName, customerEmail: customer.email,
    customerPhone: customer.phone, product: "database",
    stage: "createProcess" as const,
  };
  it.each([fixedMessage, `${fixedMessage} | stack: synthetic-old-browser-stack`])(
    "does not send another alert for the exact pre-provider hold (%s)", async errorMessage => {
      await expect(appRouter.createCaller(ctx()).payment.reportFailure({ ...report, errorMessage }))
        .resolves.toEqual({ ok: true });
      expectNoSideEffects();
      expect(console.log).not.toHaveBeenCalled();
    },
  );
  it.each([
    { stage: "doPayment" as const, errorMessage: fixedMessage },
    { stage: "sdk_failure" as const, errorMessage: fixedMessage },
    { processToken: "synthetic-existing-process", errorMessage: fixedMessage },
    { errorMessage: "Synthetic real provider outcome is uncertain" },
    { errorMessage: `${fixedMessage} Synthetic unrelated failure` },
  ])("does not silence an actual payment error or a report with an existing process", async variant => {
    const input = { ...report, ...variant };
    await expect(appRouter.createCaller(ctx()).payment.reportFailure(input)).resolves.toEqual({ ok: true });
    expect(effects.notifyPaymentFailure).toHaveBeenCalledOnce();
    expect(effects.notifyPaymentFailure).toHaveBeenCalledWith(expect.objectContaining(input));
    expect(effects.getDb).not.toHaveBeenCalled();
    expect(effects.sendEmail).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("actual Grow helper cannot bypass the real suspension policy", () => {
  const helperCases: Array<{ product: string; diagnosticTest: boolean }> = [
    { product: "database", diagnosticTest: false },
    { product: "database", diagnosticTest: true },
    { product: "plus", diagnosticTest: false },
    { product: "plus", diagnosticTest: true },
    { product: "match_boost", diagnosticTest: false },
    { product: "match_boost", diagnosticTest: true },
  ];
  it.each(helperCases)("safely rejects $product (TEST1: $diagnosticTest) before Plus membership, fetch, or notifications", async variant => {
    // importActual bypasses ONLY the growPayment mock used by the router above.
    // Keep the real Plus membership guard: a misplaced suspension gate would
    // otherwise reach the mocked DB or return the wrong membership error.
    // The shared emergency hold is deliberately injected for this fixture.
    const actual = await vi.importActual<typeof import("./growPayment")>("./growPayment");
    const input: CreatePaymentInput = {
      ...customer, ...variant, personalToken,
      ...(variant.diagnosticTest ? { sum: 1 } : {}),
    };
    const failure = await actual.createPaymentProcess(input).catch(error => error);
    expect(failure).toBeInstanceOf(actual.GrowCreateProcessError);
    expect(failure).toMatchObject({
      name: "GrowCreateProcessError", outcome: "safe_rejected", safeRejected: true, message: fixedMessage,
    });
    expect(actual.isGrowCreateDefinitelyRejected(failure)).toBe(true);
    expect(actual.isGrowCreateOutcomeUncertain(failure)).toBe(false);
    expectNoSideEffects();
  });
});

describe("actual Grow approval and inquiry stay offline under the real security policy", () => {
  it.each(["database", "plus", "match_boost", "personal_matchmaking"])(
    "does not approve a synthetic %s transaction, fetch, notify, or rewrite accounting",
    async product => {
      const actual = await vi.importActual<typeof import("./growPayment")>("./growPayment");
      await expect(actual.approveTransaction("123456789", {
        transactionToken: "SyntheticTransactionToken123", processToken: "synthetic-existing-process",
        sum: "1", userId: "synthetic-forged-user", pageCode: "synthetic-forged-page",
      }, product)).resolves.toBe(false);
      expectNoSideEffects();
    },
  );

  it.each(["database", "plus", "match_boost", "personal_matchmaking"])(
    "reports %s transaction inquiry unavailable without upstream or database access",
    async product => {
      const actual = await vi.importActual<typeof import("./growInquiry")>("./growInquiry");
      await expect(actual.verifyGrowTransaction({
        product, transactionId: "123456789", transactionToken: "SyntheticTransactionToken123",
        expectedAmountAgorot: 100,
      })).resolves.toEqual({ state: "unavailable" });
      expectNoSideEffects();
    },
  );

  it("returns from approval and inquiry before inspecting any untrusted transaction payload", async () => {
    const grow = await vi.importActual<typeof import("./growPayment")>("./growPayment");
    const inquiry = await vi.importActual<typeof import("./growInquiry")>("./growInquiry");
    const readPayload = vi.fn(() => { throw new Error("Synthetic payload must not be inspected during suspension"); });
    const untrustedPayload = new Proxy({}, { get: readPayload });
    await expect(grow.approveTransaction("123456789", untrustedPayload, "plus")).resolves.toBe(false);
    await expect(inquiry.verifyGrowTransaction(untrustedPayload as import("./growInquiry").GetTransactionInfoInput))
      .resolves.toEqual({ state: "unavailable" });
    expect(readPayload).not.toHaveBeenCalled();
    expectNoSideEffects();
  });
});
