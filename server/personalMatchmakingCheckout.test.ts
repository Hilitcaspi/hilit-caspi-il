import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), provider: vi.fn(), reserve: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./checkoutReservation", async original => ({ ...await original<typeof import("./checkoutReservation")>(), withCheckoutReservation: mocks.reserve }));
vi.mock("./growPayment", () => ({ PRODUCT_CONFIGS: { personal_matchmaking: { sum: 2550 }, guide: { sum: 149 } }, createPaymentProcess: mocks.provider, getPlusCheckoutConfig: () => ({}), isGrowCreateDefinitelyRejected: () => false }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));
vi.mock("./acquisitionCapture", async original => ({ ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";
import { completedPayments, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { quotePersonalMatchmaking, verifyPersonalQuote } from "./personalMatchmakingQuote";
import { PERSONAL_MATCHMAKING_LAUNCH as policy } from "../shared/personalMatchmakingLaunch";
import { setCheckoutReservationStoreForTests, type CheckoutReservationRecord, type CheckoutReservationStore } from "./checkoutReservation";
const now = Date.parse("2026-12-09T12:00:00+02:00"), email = "synthetic@example.test", personalToken = "synthetic-member-proof-12345";
const input = { product: "personal_matchmaking" as const, email, fullName: "Synthetic QA", phone: "0500000000" };
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
const publicPrices = [
  { couponCode: "DATABASE10", amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510 },
  { couponCode: "DATABASE299", amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0 },
  { couponCode: "CLICK10", amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500 },
  { couponCode: "CLICK", amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500 },
];
function harness(member: boolean | "free" | "unpaid" = false) {
  const writes: any[] = []; let order: any;
  const profile = member ? { id: 7, email, questionnaireToken: personalToken, isPaid: member !== "unpaid", isSeed: false, market: "il", paymentRef: member === "free" || member === "unpaid" ? "free_access_token" : "123456789" } : null;
  const plus = member ? { status: "active", billingStatus: "active", lastPaymentAt: now - 1000, lastPaymentTransactionId: "123456789" } : null;
  const db: any = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles && profile ? [profile] : table === plusPilotMembers && plus ? [plus] : table === personalMatchmakingOrders && order ? [order] : [] }) }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => { const persist = () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) order = { ...values, processToken: null }; return Promise.resolve([{ affectedRows: 1 }]); }; if (table === personalMatchmakingOrders) return persist(); return { onDuplicateKeyUpdate: persist }; } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) Object.assign(order, values); } }) })),
  };
  mocks.getDb.mockResolvedValue(db); return { db, writes, profile, plus, get order() { return order; } };
}
beforeEach(() => { vi.clearAllMocks(); mocks.reserve.mockImplementation(async (_input: unknown, callback: () => Promise<unknown>) => callback()); vi.stubEnv("JWT_SECRET", "synthetic-personal-checkout-key"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); mocks.provider.mockResolvedValue({ processToken: "synthetic-process", authCode: "synthetic-auth" }); });
afterEach(() => { setCheckoutReservationStoreForTests(); expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("personal createProcess quote authority", () => {
  async function realReservation(options: { legacyPending?: boolean; paidTokens?: Set<string> } = {}) {
    const rows = new Map<string, CheckoutReservationRecord>();
    const store: CheckoutReservationStore = {
      get: async key => rows.get(key) || null,
      insert: async row => { if (rows.has(row.reservationKey)) return false; rows.set(row.reservationKey, { ...row }); return true; },
      updateOwned: async (key, owner, state, patch) => { const row = rows.get(key); if (!row || row.ownerToken !== owner || row.state !== state) return false; Object.assign(row, patch); return true; },
      claimFailed: async row => { if (rows.get(row.reservationKey)?.state !== "failed") return false; rows.set(row.reservationKey, { ...row }); return true; },
      rotateOpen: mocks.forbidden, takeOver: mocks.forbidden,
      findPaidEvidence: async context => ({ paidForProductFamily: Boolean(options.paidTokens?.size), exactProviderProcessConfirmed: Boolean(context.providerProcessToken && options.paidTokens?.has(context.providerProcessToken)), databaseProfilePaid: false }),
      hasRecentLegacyPending: async () => Boolean(options.legacyPending),
    };
    setCheckoutReservationStoreForTests(store);
    const actual = await vi.importActual<typeof import("./checkoutReservation")>("./checkoutReservation");
    mocks.reserve.mockImplementation(actual.withCheckoutReservation);
    return rows;
  }
  it.each(["open", "uncertain", "creating"] as const)("opens CLICK10 immediately after a legacy %s attempt with a new UUID and updated buyer details", async state => {
    const h = harness(); const rows = await realReservation({ legacyPending: true });
    const caller = appRouter.createCaller(context);
    await caller.payment.createProcess({ ...input, checkoutAttemptId: "11111111-1111-4111-8111-111111111111" });
    const old = [...rows.values()][0];
    rows.delete(old.reservationKey);
    old.reservationKey = createHmac("sha256", process.env.JWT_SECRET!).update(["checkout-reservation-v1", email, "personal_matchmaking"].join("\u0000")).digest("hex");
    old.state = state;
    if (state === "creating") old.resultJson = null;
    rows.set(old.reservationKey, old);
    const snapshot = { ...old };
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK10", launchRequested: false }, now);
    mocks.provider.mockResolvedValueOnce({ processToken: "synthetic-retry-process", authCode: "synthetic-retry-auth" });
    const result = await caller.payment.createProcess({ ...input, fullName: "Synthetic Updated", phone: "0520000000", couponCode: "CLICK10", quoteToken: quote.quoteToken, checkoutAttemptId: "22222222-2222-4222-8222-222222222222" });
    expect(result).toMatchObject({ processToken: "synthetic-retry-process", authCode: "synthetic-retry-auth" });
    expect(mocks.provider).toHaveBeenCalledTimes(2);
    expect(mocks.provider).toHaveBeenLastCalledWith(expect.objectContaining({ sum: 2295, product: "personal_matchmaking" }));
    expect(h.order).toMatchObject({ amountAgorot: 229500, processToken: "synthetic-retry-process" });
    expect(rows.size).toBe(2); expect(rows.get(old.reservationKey)).toEqual(snapshot);
  });
  it("paid exact provider process cannot replay or create another order under the same UUID", async () => {
    const h = harness(); const paidTokens = new Set<string>(); const rows = await realReservation({ paidTokens });
    const checkout = { ...input, checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
    const caller = appRouter.createCaller(context); await caller.payment.createProcess(checkout);
    const writes = h.writes.length; paidTokens.add("synthetic-process");
    await expect(caller.payment.createProcess(checkout)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.provider).toHaveBeenCalledOnce(); expect(h.writes).toHaveLength(writes);
    expect(rows.size).toBe(1); expect([...rows.values()][0].state).not.toBe("failed");
  });
  it("concurrent identical personal UUID creates one order and provider process, then replays once", async () => {
    const h = harness(); const rows = await realReservation();
    let release!: (value: unknown) => void;
    mocks.provider.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const checkout = { ...input, checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
    const caller = appRouter.createCaller(context); const winner = caller.payment.createProcess(checkout);
    await vi.waitFor(() => expect(mocks.provider).toHaveBeenCalledOnce());
    await expect(caller.payment.createProcess(checkout)).rejects.toMatchObject({ code: "CONFLICT" });
    release({ processToken: "synthetic-process", authCode: "synthetic-auth" });
    const result = await winner; const writes = h.writes.length;
    await expect(caller.payment.createProcess(checkout)).resolves.toEqual(result);
    expect(mocks.provider).toHaveBeenCalledOnce(); expect(h.writes).toHaveLength(writes);
    expect(h.writes.filter(write => write.table === personalMatchmakingOrders && write.values.id)).toHaveLength(1);
    expect(rows.size).toBe(1);
  });
  it.each(publicPrices)("replays original public $couponCode process after cutoff/TTL without a new order or provider call", async ({ couponCode, ...price }) => {
    const h = harness(); await realReservation();
    const suppliedToken = "synthetic-stale-replay-proof";
    const quote = await quotePersonalMatchmaking({ email, personalToken: suppliedToken, couponCode, launchRequested: false }, now);
    const checkout = { ...input, personalToken: suppliedToken, couponCode, quoteToken: quote.quoteToken, checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
    const first = await appRouter.createCaller(context).payment.createProcess(checkout);
    const order = { ...h.order }, writes = h.writes.length;
    vi.mocked(Date.now).mockReturnValue(policy.endsAt + 86400000);
    const alias = couponCode === "CLICK" ? "CLICK10" : couponCode === "CLICK10" ? " click " : couponCode.toLowerCase();
    expect(await appRouter.createCaller(context).payment.createProcess({ ...checkout, couponCode: alias })).toEqual(first);
    expect(h.order).toEqual(order); expect(h.writes).toHaveLength(writes);
    expect(h.order).toMatchObject({ ...price, verifiedSingleId: null });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.reserve.mock.calls[0][0].fingerprint).toBe(mocks.reserve.mock.calls[1][0].fingerprint);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...checkout, personalToken: "synthetic-wrong-replay-proof" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...checkout, couponCode: couponCode === "DATABASE10" ? "DATABASE299" : "DATABASE10" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each(publicPrices.flatMap(price => ["none", "stale", "wrong"].map(identity => ({ ...price, identity })) ))("opens public $couponCode with $identity optional bearer and no account privileges", async ({ couponCode, identity, ...price }) => {
    const h = harness(identity === "wrong");
    const suppliedToken = identity === "none" ? undefined : "synthetic-stale-or-wrong-bearer";
    const quote = await quotePersonalMatchmaking({ email, personalToken: suppliedToken, couponCode, launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: suppliedToken, couponCode, quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ ...price, verifiedSingleId: null, priorityMeeting: false, proposalTarget: 5, policyVersion: "click-personal-20261208-v1", processToken: "synthetic-process" });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: price.amountAgorot / 100, product: "personal_matchmaking" }));
    expect(h.writes.some(w => w.table === singles || w.table === plusPilotMembers || w.table === completedPayments)).toBe(false);
  });
  it.each([
    ["CLICK", "CLICK10"], ["CLICK10", "CLICK"], [" click ", " click10 "], ["click10", " click "],
  ])("canonicalizes quote %s and checkout %s to CLICK10 for proof, reservation, and saved coupon", async (quotedCode, checkoutCode) => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, couponCode: quotedCode, launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: checkoutCode, quoteToken: quote.quoteToken });
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, checkoutCode)).toMatchObject({ couponCode: "CLICK10", amountAgorot: 229500 });
    expect(h.order).toMatchObject({ amountAgorot: 229500, launchDiscountAgorot: 25500 });
    expect(h.writes.find(w => "couponCode" in w.values)?.values.couponCode).toBe("CLICK10");
    const reservation = mocks.reserve.mock.calls[0][0];
    expect(reservation.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each([false, true])("public DATABASE299 preserves explicitly requested launch=%s at exact amount", async launchRequested => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE299", quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ amountAgorot: launchRequested ? 202590 : 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: launchRequested ? 22510 : 0, verifiedSingleId: null });
  });
  it("opens a newly quoted DATABASE299 order after the original launch ends without 10% or Plus", async () => {
    const h = harness(); vi.mocked(Date.now).mockReturnValue(policy.endsAt + 86400000);
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: false });
    await appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE299", quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, launchActive: false, priorityMeeting: false });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2251 }));
  });
  it.each(publicPrices)("preserves verified Plus on public $couponCode and rechecks before new order", async ({ couponCode, ...price }) => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode, launchRequested: false }, now);
    expect(quote).toMatchObject({ ...price, proposalTarget: 6, priorityMeeting: true });
    h.plus!.lastPaymentTransactionId = "";
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(publicPrices)("persists verified Plus target6 and exact public $couponCode amount", async ({ couponCode, ...price }) => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode, launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode, quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ ...price, verifiedSingleId: 7, priorityMeeting: true, proposalTarget: 6, policyVersion: "click-personal-20261208-v1" });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: price.amountAgorot / 100 }));
  });
  it.each(publicPrices)("does not mask identity database failure while preparing authenticated $couponCode", async ({ couponCode }) => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode, launchRequested: false }, now);
    h.db.select.mockImplementation(() => { throw new Error("synthetic identity database failure"); });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("creates immutable target6 and exact 2025.90 price before mocked provider then binds exact process", async () => {
    const h = harness(true); const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "database10", launchRequested: true }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "database10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9, product: "personal_matchmaking" }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, proposalTarget: 6, priorityMeeting: true, processToken: "synthetic-process" });
    expect(h.order.trackingTokenHash).toMatch(/^[a-f0-9]{64}$/); expect(h.order).not.toHaveProperty("personalToken");
    expect(h.db.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.provider.mock.invocationCallOrder[0]);
  });
  it.each([undefined, "synthetic-stale-personal-proof"])("opens public DATABASE10 at 2025.90 without ownership privileges for token %s", async suppliedToken => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, personalToken: suppliedToken, couponCode: "database10", launchRequested: false }, now);
    expect(quote.requiresIdentityVerification).toBe(false);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: suppliedToken, couponCode: "database10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9, product: "personal_matchmaking" }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, verifiedSingleId: null, proposalTarget: 5, priorityMeeting: false, policyVersion: "click-personal-20261208-v1", processToken: "synthetic-process" });
    expect(h.writes.every(w => w.table === personalMatchmakingOrders || (w.table !== singles && w.table !== plusPilotMembers && w.table !== completedPayments))).toBe(true);
    expect(h.order).not.toHaveProperty("personalToken");
  });
  it.each(["free", "unpaid"] as const)("prepares public credit for %s history without inventing paid membership or Plus benefits", async member => {
    const h = harness(member);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken });
    expect(mocks.provider).toHaveBeenCalledOnce();
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2025.9 }));
    expect(h.order).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5, verifiedSingleId: member === "free" ? 7 : null });
  });
  it("wrong bearer cannot borrow a real paid Plus member's benefits", async () => {
    const h = harness(true);
    const wrongToken = "synthetic-wrong-personal-proof";
    const quote = await quotePersonalMatchmaking({ email, personalToken: wrongToken, couponCode: "DATABASE10", launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: wrongToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ verifiedSingleId: null, amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
    expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it("still requires original paid Plus evidence and revalidates it before a new process", async () => {
    const h = harness(true);
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now);
    expect(quote.priorityMeeting).toBe(true);
    h.plus!.lastPaymentTransactionId = "";
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "DATABASE10", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
    expect(await quotePersonalMatchmaking({ email, personalToken, couponCode: "DATABASE10", launchRequested: false }, now)).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
  });
  it("public quote authenticates buyer, token, coupon and amount before any new process", async () => {
    const h = harness();
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, now);
    const parts = quote.quoteToken.split(".");
    const payload = Buffer.from(parts[3], "base64url"); payload[0] ^= 1; parts[3] = payload.toString("base64url");
    for (const changed of [
      { email: "other@example.test", quoteToken: quote.quoteToken },
      { personalToken: "synthetic-other-proof", quoteToken: quote.quoteToken },
      { couponCode: "DATABASE299", quoteToken: quote.quoteToken },
      { quoteToken: parts.join(".") },
    ]) {
      await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE10", ...changed })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE10").amountAgorot).toBe(202590);
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(publicPrices.flatMap(price => ["ttl", "launch-end"].filter(boundary => price.couponCode !== "DATABASE299" || boundary === "ttl").map(boundary => ({ ...price, boundary }))))("never opens a new public $couponCode process after $boundary expiry", async ({ couponCode, boundary }) => {
    const h = harness();
    const quotedAt = boundary === "launch-end" ? policy.endsAt - 1 : now;
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, quotedAt);
    vi.mocked(Date.now).mockReturnValue(quote.expiresAt);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("keeps anonymous base and launch checkout functional", async () => {
    const h = harness(); await appRouter.createCaller(context).payment.createProcess(input); expect(h.order.amountAgorot).toBe(255000);
    const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, quoteToken: quote.quoteToken }); expect(mocks.provider).toHaveBeenLastCalledWith(expect.objectContaining({ sum: 2295 }));
  });
  it.each(["CLICK", "CLICK10", "DATABASE10", "DATABASE299", "SAVE10"])("does not open %s with typed email/no signed quote proof", async couponCode => {
    const h = harness(); await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["CLICK", "CLICK10", "DATABASE10"])("rejects %s on other products even with authentic personal quote", async couponCode => {
    const h = harness(); await expect(appRouter.createCaller(context).payment.createProcess({ ...input, product: "guide", couponCode })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rejects changed buyer and coupon before opening mocked provider", async () => {
    const h = harness(); const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, email: "other@example.test", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "DATABASE10", quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("expired new quote never calls provider or persists a payable order", async () => {
    const h = harness(); const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now); vi.mocked(Date.now).mockReturnValue(quote.expiresAt);
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.db.insert).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("missing provider process cannot return a wallet and never loses bound snapshot", async () => {
    const h = harness(); mocks.provider.mockResolvedValue({ authCode: "synthetic-auth" });
    await expect(appRouter.createCaller(context).payment.createProcess(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" }); expect(h.order.processToken).toBeNull(); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each(["2026-12-18T14:00:00+02:00", "2026-12-31T23:59:59.999+02:00"].flatMap(date => ["CLICK10", " click "].map(couponCode => ({ date, couponCode }))))(
    "opens restored $couponCode at $date for exactly 2295, without identity or expired launch/Plus perks", async ({ date, couponCode }) => {
      const h = harness(); vi.mocked(Date.now).mockReturnValue(Date.parse(date));
      const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: true });
      await appRouter.createCaller(context).payment.createProcess({ ...input, couponCode, quoteToken: quote.quoteToken });
      expect(h.order).toMatchObject({ amountAgorot: 229500, baseAgorot: 255000, databaseCreditAgorot: 0,
        launchDiscountAgorot: 25500, launchActive: false, priorityMeeting: false, proposalTarget: 5, verifiedSingleId: null,
        policyVersion: "click-personal-20261208-v1", processToken: "synthetic-process" });
      expect(h.order.baseAgorot - h.order.databaseCreditAgorot - h.order.launchDiscountAgorot).toBe(h.order.amountAgorot);
      expect(mocks.provider).toHaveBeenCalledOnce();
      expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 2295, product: "personal_matchmaking" }));
      expect(h.writes.some(w => w.table === singles || w.table === plusPilotMembers || w.table === completedPayments)).toBe(false);
    }
  );
  it("authenticated December CLICK still grants five proposals and no old Plus priority", async () => {
    const h = harness(true); vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-18T14:00:00+02:00"));
    const quote = await quotePersonalMatchmaking({ email, personalToken, couponCode: "CLICK10", launchRequested: true });
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken, couponCode: "CLICK", quoteToken: quote.quoteToken });
    expect(h.order).toMatchObject({ amountAgorot: 229500, databaseCreditAgorot: 0, launchActive: false, priorityMeeting: false, proposalTarget: 5, verifiedSingleId: 7 });
  });
  it("requires December quote proof and rejects changed email, bearer, coupon and encrypted amount before writes/provider", async () => {
    const h = harness(); vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-18T14:00:00+02:00"));
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK10", launchRequested: false });
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "CLICK10" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const parts = quote.quoteToken.split("."); const ciphertext = Buffer.from(parts[3], "base64url"); ciphertext[0] ^= 1; parts[3] = ciphertext.toString("base64url");
    for (const change of [{ email: "other@example.invalid" }, { personalToken: "synthetic-wrong-proof" }, { couponCode: "DATABASE10" }, { quoteToken: parts.join(".") }]) {
      await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode: "CLICK10", quoteToken: quote.quoteToken, ...change })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("blocks a NEW checkout at Jan 1 but replays an existing December process unchanged after cutoff", async () => {
    const h = harness(); await realReservation();
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-31T23:59:59.999+02:00"));
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK10", launchRequested: true });
    const checkout = { ...input, couponCode: "CLICK10", quoteToken: quote.quoteToken, checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
    const first = await appRouter.createCaller(context).payment.createProcess(checkout);
    const order = { ...h.order }, writes = h.writes.length;
    vi.mocked(Date.now).mockReturnValue(Date.parse("2027-01-01T00:00:00+02:00"));
    expect(await appRouter.createCaller(context).payment.createProcess({ ...checkout, couponCode: " click " })).toEqual(first);
    expect(h.order).toEqual(order); expect(h.writes).toHaveLength(writes); expect(mocks.provider).toHaveBeenCalledOnce();
    await expect(appRouter.createCaller(context).payment.createProcess({ ...checkout, checkoutAttemptId: "22222222-2222-4222-8222-222222222222" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.order).toEqual(order); expect(h.writes).toHaveLength(writes); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each(["database", "guide", "course", "session", "coaching", "coaching_mas", "plus", "match_boost"] as const)("blocks restored CLICK aliases on %s before reservation/writes/provider", async product => {
    const h = harness(); vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-18T14:00:00+02:00"));
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK10", launchRequested: false });
    for (const couponCode of ["CLICK10", " click "]) {
      await expect(appRouter.createCaller(context).payment.createProcess({ ...input, product, couponCode, quoteToken: quote.quoteToken })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(h.writes).toHaveLength(0); expect(mocks.reserve).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
});
