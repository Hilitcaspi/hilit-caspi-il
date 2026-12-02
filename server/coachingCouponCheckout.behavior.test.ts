import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import type { CheckoutReservationRecord, CheckoutReservationStore } from "./checkoutReservation";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), createPaymentProcess: vi.fn(), sendEmail: vi.fn(), notifyOwner: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: vi.fn() }));
vi.mock("./growPayment", async importOriginal => ({
  ...await importOriginal<typeof import("./growPayment")>(),
  createPaymentProcess: mocks.createPaymentProcess,
}));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));
vi.mock("./acquisitionCapture", async importOriginal => ({
  ...await importOriginal<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn(),
}));

import { appRouter } from "./routers";
import { PRODUCT_CONFIGS } from "./growPayment";
import { setCheckoutReservationStoreForTests } from "./checkoutReservation";

const context = () => ({ user: null, req: { protocol: "https", headers: {} }, res: {} }) as TrpcContext;
const input = {
  fullName: "Synthetic Coaching", email: "coaching-checkout@example.test", phone: "0500000000",
  checkoutAttemptId: "12345678-1234-4123-8123-123456789abc",
};
const coupon = {
  code: "SAVE10", isActive: true, discountPercent: 10, discountAmount: null as number | null,
  fixedPrice: null as number | null, expiresAt: null, maxUses: null, usedCount: 0, product: null as string | null,
};

function harness(storedCoupon: typeof coupon | null = null) {
  const records = new Map<string, CheckoutReservationRecord>();
  let confirmed = false;
  const store: CheckoutReservationStore = {
    get: async key => records.get(key) ?? null,
    insert: async row => {
      if (records.has(row.reservationKey)) return false;
      records.set(row.reservationKey, { ...row }); return true;
    },
    updateOwned: async (key, owner, state, patch) => {
      const row = records.get(key);
      if (!row || row.ownerToken !== owner || row.state !== state) return false;
      records.set(key, { ...row, ...patch }); return true;
    },
    claimFailed: async row => {
      if (records.get(row.reservationKey)?.state !== "failed") return false;
      records.set(row.reservationKey, { ...row }); return true;
    },
    rotateOpen: async () => false,
    takeOver: async () => false,
    findPaidEvidence: async () => ({ paidForProductFamily: confirmed, databaseProfilePaid: false, exactProviderProcessConfirmed: confirmed }),
    hasRecentLegacyPending: async () => false,
  };
  const persistOrder = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const values = vi.fn(() => ({ onDuplicateKeyUpdate: persistOrder }));
  const set = vi.fn((_value: Record<string, unknown>) => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }));
  const db = {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn().mockResolvedValue(storedCoupon ? [storedCoupon] : []) })) })) })),
    insert: vi.fn(() => ({ values })),
    update: vi.fn(() => ({ set })),
  };
  mocks.getDb.mockResolvedValue(db);
  setCheckoutReservationStoreForTests(store);
  return { records, db, persistOrder, values, set, markConfirmed: () => { confirmed = true; } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "synthetic-offline-coaching-checkout-secret");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External network forbidden in offline coaching checkout tests"); }));
  mocks.createPaymentProcess.mockResolvedValue({ authCode: "synthetic-coaching-auth", processToken: "synthetic-coaching-process" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.sendEmail).not.toHaveBeenCalled();
  expect(mocks.notifyOwner).not.toHaveBeenCalled();
  setCheckoutReservationStoreForTests();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

const products = [
  { product: "coaching" as const, total: 3360, percentPrice: 3024, amountPrice: 2860 },
  { product: "coaching_mas" as const, total: 4800, percentPrice: 4320, amountPrice: 4300 },
];
describe.each(products)("offline $product coupon checkout and durable reservation", ({ product, total, percentPrice, amountPrice }) => {
  it("uses the canonical new package total with no coupon", async () => {
    const h = harness();
    await appRouter.createCaller(context()).payment.createProcess({ ...input, product });
    expect(PRODUCT_CONFIGS[product].sum).toBe(total);
    expect(h.db.select).not.toHaveBeenCalled();
    expect(mocks.createPaymentProcess).toHaveBeenCalledWith(expect.objectContaining({ product, sum: undefined }));
    expect(h.persistOrder.mock.invocationCallOrder[0]).toBeLessThan(mocks.createPaymentProcess.mock.invocationCallOrder[0]);
  });

  it.each([
    ["percentage", coupon, percentPrice],
    ["fixed amount", { ...coupon, discountPercent: null, discountAmount: 500 }, amountPrice],
    ["fixed price", { ...coupon, discountPercent: null, fixedPrice: 999.55 }, 999.55],
  ] as const)("prices a validated %s coupon from the real current catalog", async (_kind, stored, expected) => {
    const h = harness(stored as typeof coupon);
    const original = { ...stored };
    await appRouter.createCaller(context()).payment.createProcess({ ...input, product, couponCode: "SAVE10" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledWith(expect.objectContaining({ product, sum: expected }));
    expect(h.set.mock.calls[0][0]).not.toHaveProperty("usedCount");
    expect(stored).toEqual(original);
  });

  it("fails closed for an invalid coupon before any order or provider write", async () => {
    const h = harness();
    await expect(appRouter.createCaller(context()).payment.createProcess({ ...input, product, couponCode: "UNKNOWN" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled();
    expect(mocks.createPaymentProcess).not.toHaveBeenCalled();
  });

  it("replays the exact stored authorization without recalculating or creating another payment", async () => {
    const h = harness(coupon);
    const caller = appRouter.createCaller(context());
    const request = { ...input, product, couponCode: "SAVE10" };
    const first = await caller.payment.createProcess(request);
    expect(await caller.payment.createProcess(request)).toEqual(first);
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect(mocks.createPaymentProcess).toHaveBeenCalledWith(expect.objectContaining({ product, sum: percentPrice }));
    expect(h.records.size).toBe(1);
    expect([...h.records.values()][0].state).toBe("open");
  });

  it("does not replay a captured original authorization or reprice its saved result", async () => {
    const h = harness();
    const caller = appRouter.createCaller(context());
    await caller.payment.createProcess({ ...input, product });
    const originalResult = [...h.records.values()][0].resultJson;
    h.markConfirmed();
    await expect(caller.payment.createProcess({ ...input, product })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.createPaymentProcess).toHaveBeenCalledOnce();
    expect([...h.records.values()][0].resultJson).toBe(originalResult);
  });
});
