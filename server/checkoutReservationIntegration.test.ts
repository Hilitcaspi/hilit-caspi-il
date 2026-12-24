import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { markCheckoutReservationPaymentUncertain, markCheckoutReservationProviderConfirmed, setCheckoutReservationStoreForTests, type CheckoutReservationStore, type CheckoutReservationRecord } from "./checkoutReservation";
// Test-only approved-future contracts; this does not reopen actual checkout.
vi.mock("../shared/growApiSecurity", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), createPaymentProcess: vi.fn(), isRejected: vi.fn(), sendEmail: vi.fn(), notifyOwner: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: vi.fn() }));
vi.mock("./growPayment", () => ({
  PRODUCT_CONFIGS: { database: { sum: 299 }, guide: { sum: 149 }, course: { sum: 249 }, session: { sum: 500 } },
  getPlusCheckoutConfig: () => ({ configured: true, mode: "production", checkoutAmount: 99, displayAmount: 99 }),
  createPaymentProcess: mocks.createPaymentProcess,
  isGrowCreateDefinitelyRejected: mocks.isRejected,
}));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));
vi.mock("./acquisitionCapture", async importOriginal => ({ ...await importOriginal<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";
const ctx = () => ({ user: null, req: { protocol: "https", headers: {} }, res: {} }) as TrpcContext;
const input = { product: "database" as const, fullName: "Synthetic Checkout", email: "synthetic-checkout@example.test", phone: "0500000000", checkoutAttemptId: "aabacada-1111-4111-8111-123456789012" };
function harness() {
  const records = new Map<string, CheckoutReservationRecord>();
  let paid = false, exact = false, legacy = false;
  let resumeProfile: { firstName: string; lastName: string | null; email: string; phone: string; isPaid: boolean } | null = null;
  const store: CheckoutReservationStore = {
    get: async key => records.get(key) || null,
    insert: async row => { if (records.has(row.reservationKey)) return false; records.set(row.reservationKey, { ...row }); return true; },
    updateOwned: async (key, owner, state, patch) => { const r = records.get(key); if (!r || r.ownerToken !== owner || r.state !== state) return false; records.set(key, { ...r, ...patch }); return true; },
    claimFailed: async r => { if (records.get(r.reservationKey)?.state !== "failed") return false; records.set(r.reservationKey, { ...r }); return true; },
    rotateOpen: async (r, old) => { const p = records.get(r.reservationKey); if ((!p || !["open", "completed"].includes(p.state)) || p.attemptId !== old) return false; records.set(r.reservationKey, { ...r }); return true; },
    takeOver: async (r, owner, state) => { const p = records.get(r.reservationKey); if (!p || p.ownerToken !== owner || p.state !== state || p.diagnosticTest || !["open", "creating", "uncertain"].includes(state)) return false; records.set(r.reservationKey, { ...r, createdAt: p.createdAt }); return true; },
    findPaidEvidence: async () => ({ paidForProductFamily: paid, databaseProfilePaid: paid, exactProviderProcessConfirmed: exact }),
    hasRecentLegacyPending: async () => legacy,
  };
  const persist = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const db = {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => resumeProfile ? [resumeProfile] : []) })) })) })),
    insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: persist })) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) })) })),
  };
  return { records, store, db, persist, setPaid: () => { paid = true; exact = true; }, setLegacy: () => { legacy = true; },
    setResumeProfile: (value = { firstName: "Synthetic", lastName: "Checkout", email: input.email, phone: input.phone, isPaid: false }) => { resumeProfile = value; },
  };
}
let h: ReturnType<typeof harness>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "synthetic-test-checkout-reservation-key-only");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live supplier requests forbidden"); }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  h = harness(); setCheckoutReservationStoreForTests(h.store); mocks.getDb.mockResolvedValue(h.db);
  mocks.isRejected.mockReturnValue(false);
  mocks.createPaymentProcess.mockResolvedValue({ authCode: "synthetic-auth", processToken: "synthetic-process" });
});
afterEach(() => { setCheckoutReservationStoreForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("checkout reservation at payment API boundary", () => {
  it.each(["database", "course", "guide", "session"] as const)("preflight preserves an abandoned %s process timestamp and binding, allowing a new reserved checkout", async product => {
    const oldCreatedAt = Date.now() - 25 * 60 * 60 * 1000;
    const lead = { createdAt: oldCreatedAt, providerProcessToken: "synthetic-old-process", trackingToken: "synthetic-old-tracking", confirmedTransactionId: null };
    const upsert = vi.fn(async ({ set }) => { Object.assign(lead, set); });
    const preflightDb = { insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: upsert })) })) };
    mocks.getDb.mockResolvedValueOnce(preflightDb);
    h.store.hasRecentLegacyPending = async () => Boolean(lead.providerProcessToken && lead.createdAt >= Date.now() - 6 * 60 * 60 * 1000);
    const caller = appRouter.createCaller(ctx());
    await caller.coupons.saveLead({ name: input.fullName, email: input.email, phone: input.phone, product });
    expect(upsert).toHaveBeenCalledWith({ set: { name: input.fullName, phone: input.phone } });
    expect(lead).toMatchObject({ createdAt: oldCreatedAt, providerProcessToken: "synthetic-old-process", trackingToken: "synthetic-old-tracking", confirmedTransactionId: null });
    await expect(caller.payment.createProcess({ ...input, product })).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("preflight still blocks a genuinely recent legacy provider process without creating another payable checkout", async () => {
    const lead = { createdAt: Date.now() - 60_000, providerProcessToken: "synthetic-recent-process" };
    mocks.getDb.mockResolvedValueOnce({ insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: vi.fn(async ({ set }) => { Object.assign(lead, set); }) })) })) });
    h.store.hasRecentLegacyPending = async () => Boolean(lead.providerProcessToken && lead.createdAt >= Date.now() - 6 * 60 * 60 * 1000);
    const caller = appRouter.createCaller(ctx());
    await caller.coupons.saveLead({ name: input.fullName, email: input.email, phone: input.phone, product: input.product });
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("בקשת תשלום קודמת") });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
    expect(h.db.insert).not.toHaveBeenCalled();
    expect([...h.records.values()][0].state).toBe("uncertain");
  });
  it("preflight cannot erase paid evidence or bypass the paid-product guard", async () => {
    const lead = { createdAt: Date.now() - 25 * 60 * 60 * 1000, confirmedTransactionId: "synthetic-paid-receipt" };
    mocks.getDb.mockResolvedValueOnce({ insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: vi.fn(async ({ set }) => { Object.assign(lead, set); }) })) })) });
    const caller = appRouter.createCaller(ctx());
    await caller.coupons.saveLead({ name: input.fullName, email: input.email, phone: input.phone, product: input.product });
    expect(lead.confirmedTransactionId).toBe("synthetic-paid-receipt");
    h.setPaid();
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("initial preflight inserts a timestamp but never creates a provider process", async () => {
    const values = vi.fn(() => ({ onDuplicateKeyUpdate: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }));
    mocks.getDb.mockResolvedValueOnce({ insert: vi.fn(() => ({ values })) });
    const before = Date.now();
    await appRouter.createCaller(ctx()).coupons.saveLead({ name: input.fullName, email: input.email, phone: input.phone, product: input.product });
    expect(values.mock.calls[0][0]).toMatchObject({ createdAt: expect.any(Number), product: input.product });
    expect(values.mock.calls[0][0].createdAt).toBeGreaterThanOrEqual(before);
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("concurrent requests create exactly one provider process and persist attribution once", async () => {
    let release!: (v: unknown) => void;
    mocks.createPaymentProcess.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const caller = appRouter.createCaller(ctx());
    const a = caller.payment.createProcess(input);
    await vi.waitFor(() => expect(mocks.createPaymentProcess).toHaveBeenCalledOnce());
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    release({ authCode: "synthetic-auth", processToken: "synthetic-process" });
    const result = await a;
    const replay = await caller.payment.createProcess(input);
    expect(replay).toEqual(result);
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce(); expect(h.persist).toHaveBeenCalledOnce();
    expect(result.purchaseTrackingToken).toMatch(/^[a-f0-9]{64}$/);
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("cannot bypass an open checkout by changing client attempt id", async () => {
    const caller = appRouter.createCaller(ctx()); await caller.payment.createProcess(input);
    await expect(caller.payment.createProcess({ ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("resumes the exact open provider process after losing the browser attempt id only with a verified personal registration link", async () => {
    const caller = appRouter.createCaller(ctx());
    const first = await caller.payment.createProcess(input);
    h.setResumeProfile();
    const resumed = await caller.payment.createProcess({ ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) });
    expect(resumed).toEqual(first);
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(h.persist).toHaveBeenCalledOnce(); expect(h.db.update).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("rejects an unknown personal registration link before any payment, lead, or provider write", async () => {
    await expect(appRouter.createCaller(ctx()).payment.createProcess({ ...input, registrationResumeToken: "b".repeat(64) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it.each(["creating", "uncertain", "completed"] as const)("a verified link cannot reopen a %s checkout or create a second process", async state => {
    const caller = appRouter.createCaller(ctx()); await caller.payment.createProcess(input);
    h.setResumeProfile(); [...h.records.values()][0].state = state;
    await expect(caller.payment.createProcess({ ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce(); expect(h.persist).toHaveBeenCalledOnce();
  });
  it("a verified unpaid draft cannot replay an order when payment evidence has already arrived", async () => {
    const caller = appRouter.createCaller(ctx()); await caller.payment.createProcess(input);
    h.setResumeProfile(); h.setPaid();
    await expect(caller.payment.createProcess({ ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("does not replay a paid process even for the same client attempt", async () => {
    const caller = appRouter.createCaller(ctx()); await caller.payment.createProcess(input); h.setPaid();
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("blocks an existing database purchase before any lead or provider writes", async () => {
    h.setPaid();
    await expect(appRouter.createCaller(ctx()).payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("does not reset an uncertain provider request on retry or after a new attempt id", async () => {
    mocks.createPaymentProcess.mockRejectedValue(new Error("synthetic timeout"));
    const caller = appRouter.createCaller(ctx());
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.payment.createProcess({ ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect([...h.records.values()][0].state).toBe("uncertain");
  });
  it("blocks legacy pending checkout before rewriting its payment tracking", async () => {
    h.setLegacy();
    await expect(appRouter.createCaller(ctx()).payment.createProcess(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("allows proved pre-provider storage failure to retry without a provider duplicate", async () => {
    h.persist.mockRejectedValueOnce(new Error("synthetic storage unavailable"));
    const caller = appRouter.createCaller(ctx());
    await expect(caller.payment.createProcess(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
    await expect(caller.payment.createProcess(input)).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("permits a separate future session only after verified completion and a new explicit attempt", async () => {
    const caller = appRouter.createCaller(ctx());
    await caller.payment.createProcess({ ...input, product: "session" });
    h.setPaid();
    await expect(caller.payment.createProcess({ ...input, product: "session" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.payment.createProcess({ ...input, product: "session", checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledTimes(2);
  });
  it("retains verified completion when another checkout overwrote legacy tracking", async () => {
    const caller = appRouter.createCaller(ctx());
    await caller.payment.createProcess({ ...input, product: "session" });
    [...h.records.values()][0].state = "completed";
    await expect(caller.payment.createProcess({ ...input, product: "session" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller.payment.createProcess({ ...input, product: "session", checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledTimes(2);
  });
  it("marks only the exact stored provider authorization completed without any provider or messaging call", async () => {
    const execute = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    mocks.getDb.mockResolvedValue({ $client: { execute } });
    await markCheckoutReservationProviderConfirmed("synthetic-provider-process");
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("WHERE state IN ('open','uncertain')"), [expect.any(Number), "synthetic-provider-process"]);
    expect(execute.mock.calls[0][0]).toContain("$.processToken");
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("locks only a matching opaque authorization after an unknown payment outcome", async () => {
    const execute = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    mocks.getDb.mockResolvedValue({ $client: { execute } });
    await markCheckoutReservationPaymentUncertain({ authCode: "synthetic-opaque-auth" });
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("state = 'uncertain'"), [expect.any(Number), "$.authCode", "synthetic-opaque-auth"]);
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("fails closed if durable store is unavailable, with no raw database error", async () => {
    h.store.insert = async () => { throw new Error("synthetic private db error"); };
    await expect(appRouter.createCaller(ctx()).payment.createProcess(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: expect.not.stringContaining("private db") });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
});
