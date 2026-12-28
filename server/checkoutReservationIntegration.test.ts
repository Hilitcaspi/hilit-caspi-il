import { createHmac } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { markCheckoutReservationPaymentUncertain, markCheckoutReservationProviderConfirmed, setCheckoutReservationStoreForTests, type CheckoutReservationStore, type CheckoutReservationRecord } from "./checkoutReservation";
import { checkoutHistoryResult } from "./growCheckoutBinding";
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
let peerIndex = 0, testIndex = 0;
const ctx = () => ({ user: null, req: { protocol: "https", headers: {}, socket: { remoteAddress: `198.51.100.${++peerIndex}` } }, res: { setHeader: vi.fn() } }) as unknown as TrpcContext;
const input = { product: "database" as const, fullName: "Synthetic Checkout", email: "synthetic-checkout@example.test", phone: "0500000000", checkoutAttemptId: "aabacada-1111-4111-8111-123456789012" };
type Caller = ReturnType<typeof appRouter.createCaller>;
type CheckoutInput = Parameters<Caller["payment"]["createProcess"]>[0];
/** Real public issuance for every exact UUID/product/resume input; authorization is never mocked. */
async function checkout(caller: Caller, value: CheckoutInput = input) {
  const { paymentIntent } = await caller.payment.issueCheckoutIntent(value);
  return caller.payment.createProcess({ ...value, paymentIntent });
}
function harness() {
  const records = new Map<string, CheckoutReservationRecord>();
  let paid = false, legacy = false;
  const exactProcesses = new Set<string>();
  let resumeProfile: { firstName: string; lastName: string | null; email: string; phone: string; isPaid: boolean } | null = null;
  const processOf = (row: CheckoutReservationRecord) => row.resultJson ? JSON.parse(row.resultJson).processToken as string | undefined : undefined;
  // Synthetic store boundary mirrors the independent, whitelisted durable archive.
  // No authCode or browser tracking claim is copied, and no completed proof is replaced.
  function preserveOriginal(row: CheckoutReservationRecord) {
    const key = createHmac("sha256", process.env.JWT_SECRET!).update(["checkout-history-v1", row.reservationKey, row.ownerToken].join("\u0000")).digest("hex");
    const resultJson = checkoutHistoryResult(row.resultJson);
    if (!records.has(key)) records.set(key, { ...row, reservationKey: key, scopeKind: "grow_history", resultJson });
    const saved = records.get(key)!;
    if (saved.scopeKind !== "grow_history" || saved.ownerToken !== row.ownerToken || saved.resultJson !== resultJson) throw new Error("Synthetic archive mismatch");
  }
  const store: CheckoutReservationStore = {
    get: async key => { const row = records.get(key); return row ? { ...row } : null; },
    insert: async row => { if (records.has(row.reservationKey)) return false; records.set(row.reservationKey, { ...row }); return true; },
    updateOwned: async (key, owner, state, patch) => { const r = records.get(key); if (!r || r.ownerToken !== owner || r.state !== state) return false; records.set(key, { ...r, ...patch }); return true; },
    claimFailed: async r => { const p = records.get(r.reservationKey); if (!p || p.state !== "failed") return false; preserveOriginal(p); if (records.get(r.reservationKey)?.ownerToken !== p.ownerToken || records.get(r.reservationKey)?.state !== "failed") return false; records.set(r.reservationKey, { ...r, createdAt: p.createdAt }); return true; },
    rotateOpen: async (r, old) => { const p = records.get(r.reservationKey); if (!p || !["open", "completed"].includes(p.state) || p.attemptId !== old) return false; preserveOriginal(p); const current = records.get(r.reservationKey); if (current?.ownerToken !== p.ownerToken || current.attemptId !== old || !["open", "completed"].includes(current.state)) return false; records.set(r.reservationKey, { ...r, createdAt: p.createdAt }); return true; },
    takeOver: async (r, owner, state) => { const p = records.get(r.reservationKey); if (!p || p.ownerToken !== owner || p.state !== state || p.diagnosticTest || !["open", "creating", "uncertain"].includes(state)) return false; preserveOriginal(p); if (records.get(r.reservationKey)?.ownerToken !== owner || records.get(r.reservationKey)?.state !== state) return false; records.set(r.reservationKey, { ...r, createdAt: p.createdAt }); return true; },
    findPaidEvidence: async ({ providerProcessToken }) => ({ paidForProductFamily: paid, databaseProfilePaid: paid, exactProviderProcessConfirmed: Boolean(providerProcessToken && (exactProcesses.has(providerProcessToken) || [...records.values()].some(row => row.state === "completed" && processOf(row) === providerProcessToken))) }),
    hasRecentLegacyPending: async () => legacy,
  };
  const persist = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const db = {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => resumeProfile ? [resumeProfile] : []) })) })) })),
    insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: persist })) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) })) })),
  };
  return { records, store, db, persist, setPaid: () => { paid = true; for (const row of records.values()) { const process = processOf(row); if (process) exactProcesses.add(process); } }, setLegacy: () => { legacy = true; },
    setResumeProfile: (value = { firstName: "Synthetic", lastName: "Checkout", email: input.email, phone: input.phone, isPaid: false }) => { resumeProfile = value; },
    history: () => [...records.values()].filter(row => row.scopeKind === "grow_history"),
  };
}
let h: ReturnType<typeof harness>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("JWT_SECRET", "synthetic-test-checkout-reservation-key-only");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  // Advance beyond the real limiter window between tests without bypassing it.
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-28T11:00:00Z") + ++testIndex * 60_001);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live supplier requests forbidden"); }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  h = harness(); setCheckoutReservationStoreForTests(h.store); mocks.getDb.mockResolvedValue(h.db);
  mocks.isRejected.mockReturnValue(false);
  mocks.createPaymentProcess.mockResolvedValue({ authCode: "synthetic-auth", processToken: "synthetic-process" });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled(); expect(mocks.notifyOwner).not.toHaveBeenCalled();
  setCheckoutReservationStoreForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});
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
    await expect(checkout(caller, { ...input, product })).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("preflight still blocks a genuinely recent legacy provider process without creating another payable checkout", async () => {
    const lead = { createdAt: Date.now() - 60_000, providerProcessToken: "synthetic-recent-process" };
    mocks.getDb.mockResolvedValueOnce({ insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: vi.fn(async ({ set }) => { Object.assign(lead, set); }) })) })) });
    h.store.hasRecentLegacyPending = async () => Boolean(lead.providerProcessToken && lead.createdAt >= Date.now() - 6 * 60 * 60 * 1000);
    const caller = appRouter.createCaller(ctx());
    await caller.coupons.saveLead({ name: input.fullName, email: input.email, phone: input.phone, product: input.product });
    await expect(checkout(caller)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("בקשת תשלום קודמת") });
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
    await expect(checkout(caller)).rejects.toMatchObject({ code: "CONFLICT" });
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
    const a = checkout(caller);
    await vi.waitFor(() => expect(mocks.createPaymentProcess).toHaveBeenCalledOnce());
    await expect(checkout(caller)).rejects.toMatchObject({ code: "CONFLICT" });
    release({ authCode: "synthetic-auth", processToken: "synthetic-process" });
    const result = await a;
    const replay = await checkout(caller);
    expect(replay).toEqual(result);
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce(); expect(h.persist).toHaveBeenCalledOnce();
    expect(result.purchaseTrackingToken).toMatch(/^[a-f0-9]{64}$/);
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("cannot bypass an open checkout by changing client attempt id", async () => {
    const caller = appRouter.createCaller(ctx()); await checkout(caller);
    await expect(checkout(caller, { ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("resumes the exact open provider process after losing the browser attempt id only with a verified personal registration link", async () => {
    const caller = appRouter.createCaller(ctx());
    const first = await checkout(caller);
    h.setResumeProfile();
    const resumed = await checkout(caller, { ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) });
    expect(resumed).toEqual(first);
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(h.persist).toHaveBeenCalledOnce(); expect(h.db.update).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
  it("rejects an unknown personal registration link before any payment, lead, or provider write", async () => {
    await expect(checkout(appRouter.createCaller(ctx()), { ...input, registrationResumeToken: "b".repeat(64) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it.each(["creating", "uncertain", "completed"] as const)("a verified link cannot reopen a %s checkout or create a second process", async state => {
    const caller = appRouter.createCaller(ctx()); await checkout(caller);
    h.setResumeProfile(); [...h.records.values()][0].state = state;
    await expect(checkout(caller, { ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce(); expect(h.persist).toHaveBeenCalledOnce();
  });
  it("a verified unpaid draft cannot replay an order when payment evidence has already arrived", async () => {
    const caller = appRouter.createCaller(ctx()); await checkout(caller);
    h.setResumeProfile(); h.setPaid();
    await expect(checkout(caller, { ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012", registrationResumeToken: "a".repeat(64) })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("does not replay a paid process even for the same client attempt", async () => {
    const caller = appRouter.createCaller(ctx()); await checkout(caller); h.setPaid();
    await expect(checkout(caller)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
  });
  it("blocks an existing database purchase before any lead or provider writes", async () => {
    h.setPaid();
    await expect(checkout(appRouter.createCaller(ctx()))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("does not reset an uncertain provider request on retry or after a new attempt id", async () => {
    mocks.createPaymentProcess.mockRejectedValue(new Error("synthetic timeout"));
    const caller = appRouter.createCaller(ctx());
    await expect(checkout(caller)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(checkout(caller, { ...input, checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect([...h.records.values()][0].state).toBe("uncertain");
  });
  it("blocks legacy pending checkout before rewriting its payment tracking", async () => {
    h.setLegacy();
    await expect(checkout(appRouter.createCaller(ctx()))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });
  it("allows proved pre-provider storage failure to retry without a provider duplicate", async () => {
    h.persist.mockRejectedValueOnce(new Error("synthetic storage unavailable"));
    const caller = appRouter.createCaller(ctx());
    await expect(checkout(caller)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
    await expect(checkout(caller)).resolves.toMatchObject({ processToken: "synthetic-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(h.history()).toHaveLength(1); expect(h.history()[0]).toMatchObject({ state: "failed", resultJson: null });
  });
  it("permits a separate future session only after verified completion and a new explicit attempt", async () => {
    const caller = appRouter.createCaller(ctx());
    await checkout(caller, { ...input, product: "session" });
    h.setPaid();
    await expect(checkout(caller, { ...input, product: "session" })).rejects.toMatchObject({ code: "CONFLICT" });
    mocks.createPaymentProcess.mockResolvedValueOnce({ authCode: "synthetic-next-auth", processToken: "synthetic-next-process" });
    await expect(checkout(caller, { ...input, product: "session", checkoutAttemptId: "babacada-1111-4111-8111-123456789012" })).resolves.toMatchObject({ processToken: "synthetic-next-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledTimes(2);
    expect(h.history()).toHaveLength(1);
    const archived = JSON.parse(h.history()[0].resultJson!);
    expect(archived).toMatchObject({ processToken: "synthetic-process", checkoutBinding: { product: "session", amountAgorot: 50_000, processToken: "synthetic-process" } });
    expect(archived).not.toHaveProperty("authCode"); expect(archived).not.toHaveProperty("purchaseTrackingToken");
  });
  it("retains verified completion when another checkout overwrote legacy tracking", async () => {
    const caller = appRouter.createCaller(ctx());
    await checkout(caller, { ...input, product: "session" });
    [...h.records.values()][0].state = "completed";
    const original = { ...[...h.records.values()][0] };
    await expect(checkout(caller, { ...input, product: "session" })).rejects.toMatchObject({ code: "CONFLICT" });
    let release!: (v: unknown) => void;
    mocks.createPaymentProcess.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const nextInput = { ...input, product: "session" as const, checkoutAttemptId: "babacada-1111-4111-8111-123456789012" };
    const next = checkout(caller, nextInput);
    await vi.waitFor(() => expect(mocks.createPaymentProcess).toHaveBeenCalledTimes(2));
    const historyBefore = structuredClone(h.history());
    await expect(checkout(caller, nextInput)).rejects.toMatchObject({ code: "CONFLICT" });
    release({ authCode: "synthetic-next-auth", processToken: "synthetic-next-process" });
    await expect(next).resolves.toMatchObject({ processToken: "synthetic-next-process" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledTimes(2);
    expect(h.history()).toEqual(historyBefore); expect(h.history()).toHaveLength(1);
    expect(h.history()[0]).toEqual({ ...original, reservationKey: h.history()[0].reservationKey, scopeKind: "grow_history", resultJson: checkoutHistoryResult(original.resultJson) });
    expect(await h.store.findPaidEvidence({ email: input.email, product: "session", productAliases: ["session"], providerProcessToken: "synthetic-process" })).toMatchObject({ exactProviderProcessConfirmed: true });
    expect(await h.store.findPaidEvidence({ email: input.email, product: "session", productAliases: ["session"], providerProcessToken: "synthetic-next-process" })).toMatchObject({ exactProviderProcessConfirmed: false });
  });
  it("marks only the exact stored provider authorization completed without any provider or messaging call", async () => {
    const execute = vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]);
    mocks.getDb.mockResolvedValue({ $client: { execute } });
    await markCheckoutReservationProviderConfirmed("synthetic-provider-process");
    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("WHERE (state IN ('open','uncertain') OR (scope_kind = 'grow_history' AND state IN ('creating','failed')))"), [expect.any(Number), "synthetic-provider-process"]);
    expect(execute.mock.calls[0][0]).toContain("$.processToken");
    expect(execute.mock.calls[0][0]).toContain("JSON_VALID(result_json)");
    expect(execute.mock.calls[0][0]).toContain("= BINARY ?");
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
    await expect(checkout(appRouter.createCaller(ctx()))).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: expect.not.stringContaining("private db") });
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
});
