import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), provider: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));
vi.mock("./acquisitionCapture", async original => ({ ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, paymentLeads } from "../drizzle/schema";
import { growReceiptKey } from "./growPaymentAccounting";
import { quotePersonalMatchmaking, signPersonalQuote, verifyPersonalQuote } from "./personalMatchmakingQuote";
import { setCheckoutReservationStoreForTests, type CheckoutReservationRecord, type CheckoutReservationStore } from "./checkoutReservation";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";

const now = Date.parse("2026-12-17T12:00:00+02:00"), email = "synthetic-upgrade-checkout@example.test";
const input = { product: "personal_matchmaking" as const, email, fullName: "Synthetic Upgrade QA", phone: "0500000000", checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
function harness(databasePaid = false) {
  const ledger = [{ transactionId: "123456789", email, product: "session", amountSource: "grow", amountAgorot: 50000, couponCode: null, paidAt: now - 10000 }];
  if (databasePaid) ledger.push({ transactionId: "223456789", email, product: "database", amountSource: "grow", amountAgorot: 29900, couponCode: null, paidAt: now - 9000 });
  const receipts = ledger.map(row => ({ receiptKey: growReceiptKey(row.transactionId), product: row.product, amountAgorot: row.amountAgorot, paidAt: row.paidAt, state: "verified", category: "provider_confirmed" }));
  let order: any;
  const writes: any[] = [];
  let onLeadWrite: (() => void) | undefined;
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => {
      const rows = table === completedPayments ? ledger : table === growPaymentReceipts ? receipts : table === personalMatchmakingOrders && order ? [order] : [];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows.slice(0, 1) });
    } }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => {
      const persist = async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) order = { ...values, processToken: null }; if (table === paymentLeads) onLeadWrite?.(); return [{ affectedRows: 1 }]; };
      return table === personalMatchmakingOrders ? persist() : { onDuplicateKeyUpdate: persist };
    } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) Object.assign(order, values); } }) })),
  };
  mocks.getDb.mockResolvedValue(db);
  const reservations = new Map<string, CheckoutReservationRecord>(), paidTokens = new Set<string>();
  const store: CheckoutReservationStore = {
    get: async key => reservations.get(key) || null,
    insert: async row => { if (reservations.has(row.reservationKey)) return false; reservations.set(row.reservationKey, { ...row }); return true; },
    updateOwned: async (key, owner, state, patch) => { const row = reservations.get(key); if (!row || row.ownerToken !== owner || row.state !== state) return false; Object.assign(row, patch); return true; },
    claimFailed: async row => { if (reservations.get(row.reservationKey)?.state !== "failed") return false; reservations.set(row.reservationKey, { ...row }); return true; },
    rotateOpen: mocks.forbidden, takeOver: mocks.forbidden,
    findPaidEvidence: async request => ({ paidForProductFamily: paidTokens.size > 0, exactProviderProcessConfirmed: Boolean(request.providerProcessToken && paidTokens.has(request.providerProcessToken)), databaseProfilePaid: false }),
    hasRecentLegacyPending: async () => false,
  };
  setCheckoutReservationStoreForTests(store);
  return { db, ledger, receipts, writes, reservations, paidTokens, afterLeadWrite: (hook: () => void) => { onLeadWrite = hook; }, get order() { return order; } };
}
function form() {
  expect(mocks.provider).toHaveBeenCalledOnce();
  const [url, init] = mocks.provider.mock.calls[0];
  expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
  return new URLSearchParams(String(init.body));
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("JWT_SECRET", "synthetic-upgrade-route-test-secret");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.spyOn(Date, "now").mockReturnValue(now); vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", mocks.provider);
  mocks.provider.mockImplementation(async () => new Response(JSON.stringify({ status: 1, data: { processToken: "synthetic-upgrade-process", authCode: "synthetic-upgrade-auth" } }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  setCheckoutReservationStoreForTests(); expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("MATCH upgrade actual quote -> reservation -> immutable order -> Grow payload", () => {
  it.each([
    { code: "MATCH500", database: false, amountAgorot: 184500, credit: 50000, discount: 20500, reduction: 705, sum: "1845" },
    { code: "MATCH800", database: true, amountAgorot: 157500, credit: 80000, discount: 17500, reduction: 975, sum: "1575" },
  ])("opens $code at exact $sum with 1-5 optional installments and no identity grant", async ({ code, database, amountAgorot, credit, discount, reduction, sum }) => {
    const h = harness(database);
    const caller = appRouter.createCaller(context);
    expect(await caller.coupons.validate({ code, product: input.product, email })).toEqual({ valid: true, code,
      discountAmount: reduction, fixedPrice: amountAgorot / 100 });
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    expect(claims).toMatchObject({ sessionUpgradeCreditAgorot: credit, sessionUpgradeDiscountAgorot: discount, launchActive: false });
    const result = await caller.payment.createProcess({ ...input, couponCode: code, quoteToken: quote.quoteToken });
    expect(result).toMatchObject({ processToken: "synthetic-upgrade-process", authCode: "synthetic-upgrade-auth" });
    const payload = form();
    expect(payload.get("sum")).toBe(sum); expect(payload.get("maxPaymentNum")).toBe("5");
    expect(payload.has("paymentNum")).toBe(false); expect(payload.has("chargeType")).toBe(false);
    expect(h.order).toMatchObject({ amountAgorot, baseAgorot: 255000, databaseCreditAgorot: credit, launchDiscountAgorot: discount, verifiedSingleId: null, priorityMeeting: false, proposalTarget: 5, launchActive: false, processToken: "synthetic-upgrade-process" });
    expect(h.order.baseAgorot - h.order.databaseCreditAgorot - h.order.launchDiscountAgorot).toBe(h.order.amountAgorot);
    expect(h.db.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.provider.mock.invocationCallOrder[0]);
    expect(h.writes.find(write => write.table === paymentLeads && "couponCode" in write.values)?.values.couponCode).toBe(code);
    expect(h.writes.some(write => write.table === completedPayments || write.table === growPaymentReceipts)).toBe(false);
  });
  it.each(["MATCH500", "MATCH800"])("replays original %s process after quote TTL/evidence change without repricing, then blocks a paid exact process", async code => {
    const h = harness(true), caller = appRouter.createCaller(context);
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    const checkout = { ...input, couponCode: code, quoteToken: quote.quoteToken };
    const first = await caller.payment.createProcess(checkout);
    const snapshot = { ...h.order }, writeCount = h.writes.length;
    h.receipts[0].state = "review"; vi.mocked(Date.now).mockReturnValue(now + 86400000);
    h.db.select.mockClear();
    expect(await caller.payment.createProcess({ ...checkout, couponCode: code.toLowerCase() })).toEqual(first);
    expect(h.db.select).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(writeCount); expect(h.order).toEqual(snapshot); expect(h.reservations.size).toBe(1);
    expect(mocks.provider).toHaveBeenCalledOnce();
    h.paidTokens.add("synthetic-upgrade-process");
    await expect(caller.payment.createProcess(checkout)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each([
    { code: "MATCH500", database: false, amountAgorot: 205000, credit: 50000, sum: "2050" },
    { code: "MATCH800", database: true, amountAgorot: 175000, credit: 80000, sum: "1750" },
  ])("preserves exact legacy $code signed price $sum through checkout and query-free expired replay", async ({ code, database, amountAgorot, credit, sum }) => {
    const h = harness(database), caller = appRouter.createCaller(context);
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    const current = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    const { sessionUpgradeDiscountAgorot: _discount, ...old } = current;
    const legacyToken = signPersonalQuote({ ...old, amountAgorot, launchDiscountAgorot: 0 });
    expect(verifyPersonalQuote(legacyToken, email, undefined, code)).not.toHaveProperty("sessionUpgradeDiscountAgorot");
    const checkout = { ...input, couponCode: code, quoteToken: legacyToken };
    const first = await caller.payment.createProcess(checkout);
    expect(form().get("sum")).toBe(sum);
    expect(h.order).toMatchObject({ amountAgorot, databaseCreditAgorot: credit, launchDiscountAgorot: 0,
      launchActive: false, policyVersion: PERSONAL_MATCHMAKING_LAUNCH.policyVersion, verifiedSingleId: null, priorityMeeting: false });
    expect(h.order.baseAgorot - h.order.databaseCreditAgorot - h.order.launchDiscountAgorot).toBe(amountAgorot);
    const snapshot = { ...h.order }, writeCount = h.writes.length;
    h.receipts[0].state = "review"; h.ledger.length = 0; vi.mocked(Date.now).mockReturnValue(now + 86400000);
    h.db.select.mockClear();
    expect(await caller.payment.createProcess({ ...checkout, couponCode: code.toLowerCase() })).toEqual(first);
    expect(h.db.select).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(writeCount);
    expect(h.order).toEqual(snapshot); expect(h.reservations.size).toBe(1); expect(mocks.provider).toHaveBeenCalledOnce();
    // A newly discounted signed quote cannot replace or reprice an old open attempt.
    await expect(caller.payment.createProcess({ ...checkout, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.db.select).not.toHaveBeenCalled(); expect(h.order).toEqual(snapshot);
    expect(h.writes).toHaveLength(writeCount); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each(["MATCH500", "MATCH800"])("rejects mixed/stacked signed %s claims before reservation or writes", async code => {
    const h = harness(true), caller = appRouter.createCaller(context);
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    const changes: Record<string, unknown>[] = [
      { sessionUpgradeDiscountAgorot: undefined }, { launchDiscountAgorot: 0 }, { publicDatabaseCredit: true },
      { launchActive: true }, { databaseCreditAgorot: 29900 },
      { sessionUpgradeDiscountAgorot: code === "MATCH800" ? 20500 : 17500 },
      { amountAgorot: claims.baseAgorot - claims.databaseCreditAgorot },
    ];
    for (const change of changes) {
      await expect(caller.payment.createProcess({ ...input, couponCode: code,
        quoteToken: signPersonalQuote({ ...claims, ...change }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(h.reservations.size).toBe(0); expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["CLICK10", "DATABASE10"])("does not reopen an unrelated expired %s signed checkout", async code => {
    const h = harness(), caller = appRouter.createCaller(context);
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, PERSONAL_MATCHMAKING_LAUNCH.startsAt + 1);
    await expect(caller.payment.createProcess({ ...input, couponCode: code, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rejects newly revoked MATCH800 eligibility before order, lead, or provider writes", async () => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, couponCode: "MATCH800", launchRequested: false }, now);
    h.receipts[1].state = "review";
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "MATCH800", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["MATCH500", "MATCH800"])("rejects %s on unrelated products and without a signed personal quote", async code => {
    const h = harness(true), caller = appRouter.createCaller(context);
    await expect(caller.payment.createProcess({ ...input, product: "guide", couponCode: code })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.payment.createProcess({ ...input, couponCode: code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
});

describe("MEET10 actual coupon validation -> NEW reservation -> exact Grow payment", () => {
  const databaseInput = { ...input, product: "database" as const, couponCode: "MEET10" };
  it("validates and creates exactly 269.10 without generic coupon row or profile identity", async () => {
    const h = harness(), caller = appRouter.createCaller(context);
    expect(await caller.coupons.validate({ code: " meet10 ", product: "database", email })).toMatchObject({ valid: true, code: "MEET10", discountPercent: 10, fixedPrice: 269.1 });
    const result = await caller.payment.createProcess(databaseInput);
    expect(result).toMatchObject({ processToken: "synthetic-upgrade-process" });
    expect(form().get("sum")).toBe("269.1");
    expect(form().get("chargeType")).toBeNull();
    expect(h.order).toBeUndefined();
    expect(h.writes.some(write => write.table === completedPayments || write.table === growPaymentReceipts)).toBe(false);
    expect(h.writes.find(write => write.table === paymentLeads && "couponCode" in write.values)?.values).toMatchObject({ product: "database", couponCode: "MEET10", email });
  });
  it.each(["no-session", "unverified", "paid-database"])("does not open a provider process for %s eligibility", async reason => {
    const h = harness(reason === "paid-database"), caller = appRouter.createCaller(context);
    if (reason === "no-session") h.ledger.length = 0;
    if (reason === "unverified") h.receipts[0].state = "notification_only";
    expect((await caller.coupons.validate({ code: "MEET10", product: "database", email })).valid).toBe(false);
    await expect(caller.payment.createProcess(databaseInput)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["guide", "session", "plus"] as const)("rejects MEET10 for %s before writes/provider", async product => {
    const h = harness(), caller = appRouter.createCaller(context);
    expect((await caller.coupons.validate({ code: "MEET10", product, email })).valid).toBe(false);
    await expect(caller.payment.createProcess({ ...databaseInput, product })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rejects MEET10 as a personal coupon rather than stacking it onto MATCH quote pricing", async () => {
    const h = harness();
    await expect(quotePersonalMatchmaking({ email, couponCode: "MEET10", launchRequested: false }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "MEET10" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("missing email is invalid for advisory validation and never yields identity or provider access", async () => {
    harness();
    expect((await appRouter.createCaller(context).coupons.validate({ code: "MEET10", product: "database" })).valid).toBe(false);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rechecks eligibility after durable lead write immediately before provider call", async () => {
    const h = harness();
    h.afterLeadWrite(() => { h.receipts[0].state = "review"; });
    await expect(appRouter.createCaller(context).payment.createProcess(databaseInput)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes.filter(write => write.table === paymentLeads)).toHaveLength(1);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("replays an original open reservation after eligibility changes, with no new validation/write/provider", async () => {
    const h = harness(), caller = appRouter.createCaller(context);
    const first = await caller.payment.createProcess(databaseInput), writes = h.writes.length;
    h.receipts[0].state = "review";
    // Preserve database's existing fresh-open replay window, unlike the personal
    // order's indefinite exact-attempt replay after quote TTL.
    vi.mocked(Date.now).mockReturnValue(now + 5 * 60000); h.db.select.mockClear();
    expect(await caller.payment.createProcess({ ...databaseInput, couponCode: "meet10" })).toEqual(first);
    expect(h.db.select).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(writes); expect(mocks.provider).toHaveBeenCalledOnce();
    expect(h.reservations.size).toBe(1);
  });
});
