import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ responses: [] as any[][], db: null as any }));
vi.mock("./db", async original => ({ ...(await original<typeof import("./db")>()), getDb: vi.fn(async () => state.db) }));
import {
  OUTAGE_BOOST_PRICE_AGOROT, createBoostCheckoutReference,
  fulfillPaidBoostPayment, isPaidBoostPaymentAmountAllowed,
} from "./matchBoostRouter";

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "synthetic-outage-boost-price-test-secret-not-production");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("external network forbidden"); }));
  state.responses = [];
  state.db = {
    select: vi.fn(() => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(state.responses.shift() || []) }) }) })),
    update: vi.fn(() => { throw new Error("unexpected database write"); }),
    insert: vi.fn(() => { throw new Error("unexpected database insert"); }),
  };
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const request = (extra: Record<string, unknown> = {}) => ({
  id: 12, singleId: 7, source: "paid", amountAgorot: 1592,
  status: "approved", fulfilledAt: 1234, ...extra,
});
function rows(existing: any, bound?: any) {
  state.responses = [[{ id: 7, email: "synthetic@example.com" }], existing ? [existing] : [], ...(bound ? [[bound]] : [])];
}

describe("LOVE20 Boost amount and actual fulfillment replay", () => {
  it("is exactly 1592 agorot without whole-shekel rounding", () => {
    expect(OUTAGE_BOOST_PRICE_AGOROT).toBe(1592);
    expect(isPaidBoostPaymentAmountAllowed(1592, request(), true)).toBe(true);
  });
  it.each([1591, 1593, 1990, 1999])("rejects %i against a discounted original request", amount => {
    expect(isPaidBoostPaymentAmountAllowed(amount, request(), true)).toBe(false);
  });
  it.each([null, { source: "plus_included", amountAgorot: 1592 }, { source: "paid", amountAgorot: 1990 }])(
    "does not accept discounted amount on absent/nonpaid/legacy request %j", original => {
      expect(isPaidBoostPaymentAmountAllowed(1592, original, true)).toBe(false);
    });
  it("requires binding even for already processed discounted payments", async () => {
    rows(request());
    await expect(fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx", amountAgorot: 1592 }))
      .rejects.toThrow("Unexpected Boost payment amount");
    expect(state.db.update).not.toHaveBeenCalled();
  });
  it("accepts matching signed reference and original amount on existing transaction without writes", async () => {
    rows(request());
    const result = await fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx",
      amountAgorot: 1592, checkoutReference: createBoostCheckoutReference(12, 7) });
    expect(result).toMatchObject({ success: true, delivered: true, alreadyProcessed: true, requestId: 12 });
    expect(state.db.update).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("finds original request by signed binding without repricing after promotion has expired", async () => {
    rows(null, request());
    const result = await fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx",
      amountAgorot: 1592, checkoutReference: createBoostCheckoutReference(12, 7) });
    expect(result).toMatchObject({ success: true, delivered: true, alreadyProcessed: true, requestId: 12 });
    expect(state.db.update).not.toHaveBeenCalled();
  });
  it.each([createBoostCheckoutReference(12, 8), createBoostCheckoutReference(13, 7)])(
    "rejects a reference for another member or request", async reference => {
      rows(request());
      await expect(fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx",
        amountAgorot: 1592, checkoutReference: reference })).rejects.toThrow("original checkout");
    });
  it("rejects tampered signature", async () => {
    rows(request());
    await expect(fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx",
      amountAgorot: 1592, checkoutReference: "12.7.invalid-signature" })).rejects.toThrow("original checkout");
  });
  it.each([1989, 1990, 1991, 1998, 1999, 2000])("retains legacy payment tolerance for %i", async amount => {
    rows(request({ amountAgorot: 1990 }));
    expect(isPaidBoostPaymentAmountAllowed(amount, request({ amountAgorot: 1990 }), false)).toBe(true);
    const result = await fulfillPaidBoostPayment({ email: "synthetic@example.com", transactionId: "synthetic-tx", amountAgorot: amount });
    expect(result).toMatchObject({ success: true, delivered: true, alreadyProcessed: true });
    expect(state.db.update).not.toHaveBeenCalled();
  });
});
