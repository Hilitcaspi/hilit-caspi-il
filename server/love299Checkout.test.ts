import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const mocks = vi.hoisted(() => ({ db: vi.fn(), provider: vi.fn(), promotion: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.db, resetDb: mocks.forbidden }));
vi.mock("./outageRecovery", async original => ({ ...await original<typeof import("./outageRecovery")>(), readOutagePromotion: mocks.promotion }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));
vi.mock("./acquisitionCapture", async original => ({ ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, paymentLeads, singles, plusPilotMembers } from "../drizzle/schema";
import { growReceiptKey } from "./growPaymentAccounting";
import { signPersonalQuote, verifyPersonalQuote } from "./personalMatchmakingQuote";
import { setCheckoutReservationStoreForTests, type CheckoutReservationRecord, type CheckoutReservationStore } from "./checkoutReservation";

const start = Date.parse("2026-12-28T12:00:00+02:00");
const end = Date.parse("2026-12-30T00:00:00+02:00");
const email = "synthetic-love299@example.test";
const bearer = "synthetic-existing-bearer-proof";
const input = { product: "personal_matchmaking" as const, email, fullName: "Synthetic Love QA", phone: "0500000000", checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
let testNumber = 0;
let context: TrpcContext;
let clock: number;
const promotion = { active: true, startedAt: start, endsAt: end, pricingPolicy: "after_verified_credit", plusPolicy: "excluded" };
function harness(options: { session?: boolean; database?: boolean; member?: boolean; plus?: boolean } = {}) {
  const ledger: any[] = [];
  if (options.session) ledger.push({ transactionId: "123456789", email, product: "session", amountSource: "grow", amountAgorot: 50000, couponCode: null, paidAt: start - 10000 });
  if (options.database) ledger.push({ transactionId: "223456789", email, product: "database", amountSource: "grow", amountAgorot: 29900, couponCode: null, paidAt: start - 9000 });
  const receipts = ledger.map(row => ({ receiptKey: growReceiptKey(row.transactionId), product: row.product, amountAgorot: row.amountAgorot, paidAt: row.paidAt, state: "verified", category: "provider_confirmed" }));
  let profile: any = options.member ? { id: 7, email, questionnaireToken: bearer, isPaid: true, isSeed: false, market: "il", paymentRef: "223456789" } : null;
  const plus = options.plus ? { status: "active", billingStatus: "active", lastPaymentAt: start - 1000, lastPaymentTransactionId: "323456789" } : null;
  let order: any;
  const writes: any[] = [];
  const db: any = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => {
      const rows = table === completedPayments ? ledger : table === growPaymentReceipts ? receipts : table === personalMatchmakingOrders && order ? [order] : table === singles && profile ? [profile] : table === plusPilotMembers && plus ? [plus] : [];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows.slice(0, 1) });
    } }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: any) => {
      const persist = async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) order = { ...values, processToken: null }; return [{ affectedRows: 1 }]; };
      return table === personalMatchmakingOrders ? persist() : { onDuplicateKeyUpdate: persist };
    } })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === personalMatchmakingOrders) Object.assign(order, values); } }) })),
  };
  mocks.db.mockResolvedValue(db);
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
  return { db, ledger, receipts, writes, reservations, paidTokens, revokeBearer: () => { profile = null; }, get order() { return order; } };
}
function caller() { return appRouter.createCaller(context); }
async function create(value: Parameters<ReturnType<typeof caller>["payment"]["createProcess"]>[0]) {
  // Use the ACTUAL public capability route; never mock credentials, validators,
  // rate limiting, reservation, quote parsing, order creation or provider adapter.
  const capability = await caller().payment.issueCheckoutIntent(value);
  return caller().payment.createProcess({ ...value, paymentIntent: capability.paymentIntent });
}
async function quote(code: string, token?: string) {
  return caller().personalMatchmaking.quote({ email, couponCode: code, personalToken: token, launchRequested: true });
}
function payload() {
  expect(mocks.provider).toHaveBeenCalledOnce();
  const [url, init] = mocks.provider.mock.calls[0];
  expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
  return new URLSearchParams(String(init.body));
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "synthetic-love299-checkout-secret-32");
  vi.stubEnv("GROW_USER_ID", "synthetic_user"); vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic_page");
  vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "synthetic_personal_page");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  clock = start + (++testNumber) * 61000;
  context = { user: null, req: { protocol: "https", headers: {}, socket: { remoteAddress: `192.0.2.${testNumber}` } }, res: { setHeader: vi.fn() } } as unknown as TrpcContext;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.promotion.mockResolvedValue(promotion);
  vi.stubGlobal("fetch", mocks.provider);
  mocks.provider.mockImplementation(async () => new Response(JSON.stringify({ status: 1, data: { processToken: "synthetic-love-process", authCode: "synthetic-love-auth" } }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => { setCheckoutReservationStoreForTests(); expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("LOVE299 actual quote / capability / reservation / original order / provider payload", () => {
  it.each(["LOVE299", " love299 ", "LOVE20+LOVE299", "love299 love20", "LOVE20,LOVE299"])("canonicalizes %s and applies one public credit and one 20%% discount", async code => {
    const h = harness({ session: true, database: true });
    expect(await caller().coupons.validate({ code, product: input.product, email })).toMatchObject({ valid: true, code: "LOVE299", discountPercent: 20, fixedPrice: 1800.8 });
    const priced = await quote(code);
    expect(priced).toMatchObject({ baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 45020, amountAgorot: 180080, launchActive: false, priorityMeeting: false, proposalTarget: 5 });
    const claims = verifyPersonalQuote(priced.quoteToken, email, undefined, code);
    expect(claims).toMatchObject({ couponCode: "LOVE299", verifiedSingleId: null, outageRecovery: { creditKind: "public_database", endsAt: end, discountPercent: 20 } });
    expect(h.db.select).not.toHaveBeenCalled();
    expect(priced.quoteToken).not.toContain(email); expect(priced.quoteToken).not.toContain(bearer);
    await create({ ...input, couponCode: code, quoteToken: priced.quoteToken });
    expect(payload().get("sum")).toBe("1800.8"); expect(payload().get("maxPaymentNum")).toBe("5"); expect(payload().has("paymentNum")).toBe(false);
    expect(h.order).toMatchObject({ amountAgorot: 180080, databaseCreditAgorot: 29900, launchDiscountAgorot: 45020, verifiedSingleId: null, processToken: "synthetic-love-process" });
    expect(h.order.baseAgorot - h.order.databaseCreditAgorot - h.order.launchDiscountAgorot).toBe(h.order.amountAgorot);
    expect(h.writes.find(w => w.table === paymentLeads && "couponCode" in w.values)?.values.couponCode).toBe("LOVE299");
    expect(h.writes.some(w => [singles, plusPilotMembers, completedPayments, growPaymentReceipts].includes(w.table))).toBe(false);
    expect(h.order).not.toHaveProperty("personalToken"); expect(h.reservations.size).toBe(1);
  });
  it.each([undefined, "synthetic-stale-bearer", "synthetic-wrong-bearer"])("does not create identity or Plus authority with bearer %s", async token => {
    const h = harness({ member: true, plus: true, session: true, database: true });
    const priced = await quote("LOVE299", token);
    await create({ ...input, personalToken: token, couponCode: "LOVE299", quoteToken: priced.quoteToken });
    expect(h.order).toMatchObject({ verifiedSingleId: null, amountAgorot: 180080, priorityMeeting: false, proposalTarget: 5 });
    expect(h.order).not.toHaveProperty("personalToken");
  });
  it("retains true existing bearer association but never old Plus launch benefits", async () => {
    const h = harness({ member: true, plus: true });
    const priced = await quote("LOVE299", bearer);
    await create({ ...input, personalToken: bearer, couponCode: "LOVE299", quoteToken: priced.quoteToken });
    expect(h.order).toMatchObject({ verifiedSingleId: 7, amountAgorot: 180080, priorityMeeting: false, proposalTarget: 5 });
  });
  it.each(["unavailable", "query-error"])("does not mask %s lookup failure as a stale public bearer", async reason => {
    const h = harness();
    if (reason === "unavailable") mocks.db.mockResolvedValue(null);
    else h.db.select.mockImplementation(() => { throw new Error("synthetic lookup failure"); });
    await expect(quote("LOVE299", bearer)).rejects.toThrow();
    expect(h.writes).toHaveLength(0); expect(h.reservations.size).toBe(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("rechecks a revoked true bearer only before a NEW original order", async () => {
    const h = harness({ member: true }); const priced = await quote("LOVE299", bearer); h.revokeBearer();
    await expect(create({ ...input, personalToken: bearer, couponCode: "LOVE299", quoteToken: priced.quoteToken })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["before", "expired", "paused"])("rejects %s window without fallback price, order or provider", async boundary => {
    const h = harness();
    if (boundary === "before") clock = start - 1;
    if (boundary === "expired") clock = end;
    if (boundary === "paused") mocks.promotion.mockResolvedValue({ ...promotion, active: false });
    await expect(quote("LOVE299")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await caller().coupons.validate({ code: "LOVE299", product: input.product, email })).valid).toBe(false);
    expect(h.writes).toHaveLength(0); expect(h.reservations.size).toBe(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["before-issued", "ttl", "deadline", "paused", "changed-window"])("rechecks %s after quote before new order", async boundary => {
    const h = harness(); const priced = await quote("LOVE299");
    if (boundary === "before-issued") clock--;
    if (boundary === "ttl") clock = priced.expiresAt;
    if (boundary === "deadline") clock = end;
    if (boundary === "paused") mocks.promotion.mockResolvedValue({ ...promotion, active: false });
    if (boundary === "changed-window") mocks.promotion.mockResolvedValue({ ...promotion, startedAt: start + 1 });
    await expect(create({ ...input, couponCode: "LOVE299", quoteToken: priced.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["email", "bearer", "code", "missing-code", "ciphertext"])("rejects tampered %s before reservation and writes", async field => {
    const h = harness(); const priced = await quote("LOVE299");
    const changed: any = { ...input, couponCode: "LOVE299", quoteToken: priced.quoteToken };
    if (field === "email") changed.email = "other@example.test";
    if (field === "bearer") changed.personalToken = bearer;
    if (field === "code") changed.couponCode = "LOVE20";
    if (field === "missing-code") delete changed.couponCode;
    if (field === "ciphertext") { const parts = priced.quoteToken.split("."); const bytes = Buffer.from(parts[3], "base64url"); bytes[0] ^= 1; parts[3] = bytes.toString("base64url"); changed.quoteToken = parts.join("."); }
    await expect(create(changed)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reservations.size).toBe(0); expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["credit", "twice", "marker", "code", "stacked-marker"])("rejects correctly encrypted but inconsistent %s claims", async field => {
    const h = harness(); const priced = await quote("LOVE299"); const claims = verifyPersonalQuote(priced.quoteToken, email);
    const changes: any = field === "credit" ? { databaseCreditAgorot: 80000, amountAgorot: 140000, launchDiscountAgorot: 35000 } : field === "twice" ? { amountAgorot: 144064, launchDiscountAgorot: 81036 } : field === "marker" ? { outageRecovery: { ...claims.outageRecovery, creditKind: "session_database" } } : field === "code" ? { couponCode: "LOVE20" } : { sessionUpgradeCreditAgorot: 29900 };
    await expect(create({ ...input, couponCode: changes.couponCode || "LOVE299", quoteToken: signPersonalQuote({ ...claims, ...changes }) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reservations.size).toBe(0); expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["LOVE299+MATCH500", "LOVE299+MATCH800", "LOVE299+DATABASE299", "LOVE299+LOVE299", "LOVE20+LOVE20", "LOVE299+CLICK10"])("rejects mixed or duplicate %s instead of stacking", async code => {
    const h = harness(); await expect(quote(code)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(create({ ...input, couponCode: code })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.reservations.size).toBe(0); expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("requires quote proof for LOVE299", async () => {
    const h = harness(); await expect(create({ ...input, couponCode: "LOVE299" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["database", "guide", "session", "match_boost", "plus"] as const)("excludes %s without new reservation or provider", async product => {
    const h = harness(); expect((await caller().coupons.validate({ code: "LOVE299", product, email })).valid).toBe(false);
    await expect(create({ ...input, product, couponCode: "LOVE299" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reservations.size).toBe(0); expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("replays immutable original LOVE299 after deadline/TTL/paused window/revoked bearer without a new order or provider", async () => {
    const h = harness({ member: true }); clock = end - 1;
    const priced = await quote("LOVE299", bearer); expect(priced.expiresAt).toBe(end);
    const checkout = { ...input, couponCode: "LOVE299", personalToken: bearer, quoteToken: priced.quoteToken };
    const first = await create(checkout); const snapshot = { ...h.order }, writeCount = h.writes.length;
    clock = end + 1000; h.revokeBearer(); mocks.promotion.mockResolvedValue({ ...promotion, active: false }); mocks.promotion.mockClear(); h.db.select.mockClear();
    expect(await create({ ...checkout, couponCode: "LOVE20+LOVE299" })).toEqual(first);
    expect(h.order).toEqual(snapshot); expect(h.writes).toHaveLength(writeCount); expect(h.db.select).not.toHaveBeenCalled(); expect(mocks.promotion).not.toHaveBeenCalled(); expect(mocks.provider).toHaveBeenCalledOnce();
    await expect(create({ ...checkout, checkoutAttemptId: "22222222-2222-4222-8222-222222222222" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.order).toEqual(snapshot); expect(h.writes).toHaveLength(writeCount); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it("concurrent identical LOVE299 attempts create exactly one process and preserve its paid guard", async () => {
    const h = harness(); const priced = await quote("LOVE299"); const checkout = { ...input, couponCode: "LOVE299", quoteToken: priced.quoteToken };
    let release!: (response: Response) => void; mocks.provider.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const first = create(checkout); await vi.waitFor(() => expect(mocks.provider).toHaveBeenCalledOnce());
    await expect(create(checkout)).rejects.toMatchObject({ code: "CONFLICT" });
    release(new Response(JSON.stringify({ status: 1, data: { processToken: "synthetic-love-process", authCode: "synthetic-love-auth" } }), { status: 200 }));
    const result = await first; expect(await create(checkout)).toEqual(result);
    expect(h.reservations.size).toBe(1); expect(h.writes.filter(w => w.table === personalMatchmakingOrders && w.values.id)).toHaveLength(1); expect(mocks.provider).toHaveBeenCalledOnce();
    h.paidTokens.add("synthetic-love-process"); await expect(create(checkout)).rejects.toMatchObject({ code: "CONFLICT" }); expect(mocks.provider).toHaveBeenCalledOnce();
  });
});

describe("existing LOVE20 / MATCH / DATABASE codes retain their amounts and replay", () => {
  it.each([{ code: "MATCH500", credit: 50000, amount: 205000 }, { code: "MATCH800", credit: 80000, amount: 175000 }])("keeps an old signed $code quote without the later 10%% marker at its original price", async row => {
    const h = harness({ session: true, database: true });
    const priced = await caller().personalMatchmaking.quote({ email, couponCode: row.code, launchRequested: false });
    const current = verifyPersonalQuote(priced.quoteToken, email);
    const { sessionUpgradeDiscountAgorot: _newDiscount, ...legacy } = current;
    const oldToken = signPersonalQuote({ ...legacy, amountAgorot: row.amount, launchDiscountAgorot: 0 });
    expect(verifyPersonalQuote(oldToken, email)).not.toHaveProperty("sessionUpgradeDiscountAgorot");
    const checkout = { ...input, couponCode: row.code, quoteToken: oldToken }; const first = await create(checkout);
    expect(payload().get("sum")).toBe(String(row.amount / 100));
    expect(h.order).toMatchObject({ amountAgorot: row.amount, databaseCreditAgorot: row.credit, launchDiscountAgorot: 0 });
    const snapshot = { ...h.order }, count = h.writes.length;
    clock = end + 1000; h.ledger.length = 0; h.receipts.length = 0;
    expect(await create(checkout)).toEqual(first);
    expect(h.order).toEqual(snapshot); expect(h.writes).toHaveLength(count); expect(mocks.provider).toHaveBeenCalledOnce();
    await expect(create({ ...checkout, quoteToken: priced.quoteToken })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.order).toEqual(snapshot); expect(h.writes).toHaveLength(count); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it.each(["LOVE20", "LOVE299"])("keeps the final pre-provider window recheck for %s without retrying after it closes", async code => {
    const h = harness(); const priced = await quote(code);
    // Two checks precede order writes (advisory and signed-order window).
    // The existing last check sees the closure and forbids a provider POST.
    mocks.promotion.mockResolvedValueOnce(promotion).mockResolvedValueOnce(promotion).mockResolvedValue({ ...promotion, active: false });
    await expect(create({ ...input, couponCode: code, quoteToken: priced.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(h.order).toMatchObject({ processToken: null, amountAgorot: code === "LOVE299" ? 180080 : 204000 });
  });
  it.each([
    { code: "LOVE20", session: false, database: false, credit: 0, discount: 51000, amount: 204000 },
    { code: "LOVE20", session: false, database: true, credit: 29900, discount: 45020, amount: 180080 },
    { code: "LOVE20", session: true, database: false, credit: 50000, discount: 41000, amount: 164000 },
    { code: "LOVE20", session: true, database: true, credit: 80000, discount: 35000, amount: 140000 },
    { code: "MATCH500", session: true, database: false, credit: 50000, discount: 20500, amount: 184500 },
    { code: "MATCH800", session: true, database: true, credit: 80000, discount: 17500, amount: 157500 },
    { code: "DATABASE299", session: false, database: false, credit: 29900, discount: 0, amount: 225100 },
  ])("preserves $code credit=$credit discount=$discount and original process after evidence changes", async row => {
    const h = harness(row);
    const priced = await caller().personalMatchmaking.quote({ email, couponCode: row.code, launchRequested: false });
    expect(priced).toMatchObject({ databaseCreditAgorot: row.credit, launchDiscountAgorot: row.discount, amountAgorot: row.amount });
    const checkout = { ...input, couponCode: row.code, quoteToken: priced.quoteToken }; const first = await create(checkout);
    expect(payload().get("sum")).toBe(String(row.amount / 100)); const snapshot = { ...h.order }, count = h.writes.length;
    clock = end + 1000; h.ledger.length = 0; h.receipts.length = 0; mocks.promotion.mockResolvedValue({ ...promotion, active: false });
    expect(await create(checkout)).toEqual(first); expect(h.order).toEqual(snapshot); expect(h.writes).toHaveLength(count); expect(mocks.provider).toHaveBeenCalledOnce();
  });
  it("rechecks LOVE20 verified credit before a NEW order rather than treating it as public", async () => {
    const h = harness({ session: true, database: true }); const priced = await quote("LOVE20");
    h.receipts[1].state = "review";
    await expect(create({ ...input, couponCode: "LOVE20", quoteToken: priced.quoteToken })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0); expect(mocks.provider).not.toHaveBeenCalled();
  });
});
