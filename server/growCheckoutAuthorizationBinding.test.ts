import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { setCheckoutReservationStoreForTests, type CheckoutReservationRecord, type CheckoutReservationStore } from "./checkoutReservation";

const effects = vi.hoisted(() => ({ db: vi.fn(), provider: vi.fn(), email: vi.fn(), notify: vi.fn() }));
vi.mock("../shared/growApiSecurity", () => ({ GROW_API_CHECKOUT_SUSPENDED: false }));
vi.mock("./db", () => ({ getDb: effects.db, resetDb: vi.fn() }));
vi.mock("./growPayment", () => ({
  PRODUCT_CONFIGS: { database: { sum: 299 }, guide: { sum: 149 }, session: { sum: 500 }, plus: { sum: 99 } },
  createPaymentProcess: effects.provider,
  getPlusCheckoutConfig: () => ({ configured: true, mode: "production", checkoutAmount: 99, displayAmount: 99 }),
  isGrowCreateDefinitelyRejected: () => false,
}));
vi.mock("./plusDatabaseCheckout", () => ({ requirePlusDatabaseCheckout: async () => null }));
vi.mock("./brevo", () => ({ sendEmail: effects.email, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: effects.notify }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));
vi.mock("./acquisitionCapture", async original => ({ ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn() }));
import { appRouter } from "./routers";

const base = { email: "synthetic-binding@example.test", fullName: "Synthetic Checkout", phone: "0500000000", checkoutAttemptId: "11111111-1111-4111-8111-111111111111" };
let records: Map<string, CheckoutReservationRecord>;
let persist: ReturnType<typeof vi.fn>;
let coupon: unknown = null;
let index = 0;
function context() {
  return { user: null, teamMember: null, req: { protocol: "https", headers: {}, socket: { remoteAddress: `198.51.100.${++index}` } }, res: { setHeader: vi.fn() } } as unknown as TrpcContext;
}
beforeEach(() => {
  vi.clearAllMocks(); coupon = null;
  vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("JWT_SECRET", "synthetic-binding-reservation-secret");
  vi.stubEnv("LIVE_TEST_CHECKOUT_EMAIL", base.email);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External effects forbidden"); }));
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  records = new Map();
  const store: CheckoutReservationStore = {
    get: async key => records.get(key) || null,
    insert: async row => { if (records.has(row.reservationKey)) return false; records.set(row.reservationKey, { ...row }); return true; },
    updateOwned: async (key, owner, state, patch) => { const row = records.get(key); if (!row || row.ownerToken !== owner || row.state !== state) return false; records.set(key, { ...row, ...patch }); return true; },
    claimFailed: async () => false, rotateOpen: async () => false, takeOver: async () => false,
    findPaidEvidence: async () => ({ paidForProductFamily: false, databaseProfilePaid: false, exactProviderProcessConfirmed: false }),
    hasRecentLegacyPending: async () => false,
  };
  setCheckoutReservationStoreForTests(store);
  persist = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const db = {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(async () => coupon ? [coupon] : []) })) })) })),
    insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: persist })) })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) })) })),
  };
  effects.db.mockResolvedValue(db);
  effects.provider.mockResolvedValue({ authCode: "synthetic-binding-auth", processToken: "synthetic-binding-process" });
});
afterEach(() => { setCheckoutReservationStoreForTests(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
async function checkout(product: "database" | "guide" | "session" | "plus", couponCode?: string, identity: { phone?: string } = {}) {
  const caller = appRouter.createCaller(context());
  const input = { ...base, ...identity, product, couponCode, ...(product === "plus" ? { plusRenewalAccepted: true as const, plusTermsAccepted: true as const, plusBoostAccepted: true as const } : {}) };
  const { paymentIntent } = await caller.payment.issueCheckoutIntent(input);
  return { caller, input: { ...input, paymentIntent }, result: await caller.payment.createProcess({ ...input, paymentIntent }) };
}
function stored() { return JSON.parse([...records.values()][0].resultJson!); }
function assertOffline() { expect(fetch).not.toHaveBeenCalled(); expect(effects.email).not.toHaveBeenCalled(); expect(effects.notify).not.toHaveBeenCalled(); }

describe("original checkoutBinding persisted inside the real reservation, never sent to client", () => {
  it.each([{ product: "database", amount: 29900 }, { product: "guide", amount: 14900 }, { product: "session", amount: 50000 }] as const)("stores the exact server price for $product and hides it on replay", async ({ product, amount }) => {
    const h = await checkout(product);
    expect(stored().checkoutBinding).toEqual({ product, email: base.email, amountAgorot: amount, processToken: "synthetic-binding-process",
      fullName: base.fullName, phone: base.phone, credentialVersion: "grow-2026-12-28" });
    expect(h.result).not.toHaveProperty("checkoutBinding");
    await expect(h.caller.payment.createProcess(h.input)).resolves.toEqual(h.result);
    expect(effects.provider).toHaveBeenCalledOnce(); expect(persist).toHaveBeenCalledOnce();
    assertOffline();
  });
  it("omits an unknown optional phone from the immutable binding instead of storing an invalid empty value", async () => {
    const h = await checkout("guide", undefined, { phone: undefined });
    expect(stored().checkoutBinding).not.toHaveProperty("phone");
    expect(stored().checkoutBinding).toMatchObject({ fullName: base.fullName, email: base.email });
    expect(h.result).not.toHaveProperty("checkoutBinding"); assertOffline();
  });
  it("stores discounted server amount instead of catalogue or browser amount", async () => {
    coupon = { code: "SYNTHETIC50", isActive: true, fixedPrice: 74.5, discountPercent: null, discountAmount: null, expiresAt: null, maxUses: null, product: "guide" };
    const h = await checkout("guide", "SYNTHETIC50");
    expect(stored().checkoutBinding.amountAgorot).toBe(7450);
    expect(effects.provider).toHaveBeenCalledWith(expect.objectContaining({ sum: 74.5 }));
    expect(h.result).not.toHaveProperty("checkoutBinding"); assertOffline();
  });
  it.each(["guide", "plus"] as const)("keeps TEST1 $product amount at 100 agorot", async product => {
    const h = await checkout(product, "TEST1");
    expect(stored().checkoutBinding).toMatchObject({ product, amountAgorot: 100 });
    expect(effects.provider).toHaveBeenCalledWith(expect.objectContaining({ diagnosticTest: true, sum: 1 }));
    expect(h.result).not.toHaveProperty("checkoutBinding"); assertOffline();
  });
  it("binds normal recurring Plus to its configured monthly amount, not a one-time quote", async () => {
    const h = await checkout("plus");
    expect(stored().checkoutBinding).toMatchObject({ product: "plus", amountAgorot: 9900 });
    expect(h.result).not.toHaveProperty("checkoutBinding"); assertOffline();
  });
  it.each([undefined, "", "invalid process token"])("does not return a payable wallet without an exact original processToken (%s)", async processToken => {
    effects.provider.mockResolvedValue({ authCode: "synthetic-binding-auth", processToken });
    await expect(checkout("guide")).rejects.toMatchObject({ code: "CONFLICT" });
    expect([...records.values()][0].state).toBe("uncertain");
    expect([...records.values()][0].resultJson).toBeNull(); assertOffline();
  });
});
