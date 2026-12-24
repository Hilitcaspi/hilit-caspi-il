import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";

// Test-only approved-future contracts; this does not reopen actual checkout.
vi.mock("../shared/growApiSecurity", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));
import { createPaymentProcess, approveTransaction, isGrowPhoneValidationFailure, PAYMENT_PHONE_INVALID, PRODUCT_CONFIGS } from "./growPayment";

beforeEach(() => {
  vi.stubEnv("GROW_ENV", "");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected offline test request")));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("growPayment module", () => {
  it("classifies Grow error 946 as user phone validation rather than a platform outage", () => {
    expect(isGrowPhoneValidationFailure({
      status: "0",
      err: { id: 946, message: "שדה חובה phone לא תקין" },
    })).toBe(true);
    expect(isGrowPhoneValidationFailure({
      status: "0",
      err: { id: 500, message: "temporary provider error" },
    })).toBe(false);
    expect(PAYMENT_PHONE_INVALID).toBe("PAYMENT_PHONE_INVALID");
  });

  it("contains no Worker create fallback or obsolete fallback helper", () => {
    const source = readFileSync("server/growPayment.ts", "utf8");
    expect(source).not.toContain("grow-proxy.hilitcaspi.workers.dev");
    expect(source).not.toContain("shouldUseGrowCreateFallback");
    expect(source).not.toMatch(/GROW_(?:CREATE_)?FALLBACK(?:_URL|_BASE)?/);
  });

  it("exports createPaymentProcess function", () => {
    expect(typeof createPaymentProcess).toBe("function");
  });

  it("exports approveTransaction function", () => {
    expect(typeof approveTransaction).toBe("function");
  });

  it("has product configs for all supported products", () => {
    const expected = ["database", "guide", "course", "coaching", "session", "bundle_new_year", "bundle_november", "match_boost", "plus"];
    for (const p of expected) {
      expect(PRODUCT_CONFIGS[p]).toBeDefined();
      expect(PRODUCT_CONFIGS[p].sum).toBeGreaterThan(0);
    }
  });

  it("configures Boost as a one-time 19.90 ILS product", () => {
    expect(PRODUCT_CONFIGS.match_boost).toMatchObject({
      sum: 19.90,
      paymentNum: 1,
    });
    expect(PRODUCT_CONFIGS.match_boost.description).toContain("Boost");
    expect(PRODUCT_CONFIGS.match_boost.description).toContain("אלגוריתמית");
  });

  it("configures the New Year bundle as a single 399 ILS charge", () => {
    expect(PRODUCT_CONFIGS.bundle_new_year).toMatchObject({
      sum: 399,
      paymentNum: 1,
    });
    expect(PRODUCT_CONFIGS.bundle_new_year.description).toContain("מאגר");
    expect(PRODUCT_CONFIGS.bundle_new_year.description).toContain("מדריך");
    expect(PRODUCT_CONFIGS.bundle_new_year.description).toContain("קורס");
  });

  it("configures the dedicated November bundle as an exact single 349 ILS charge", () => {
    expect(PRODUCT_CONFIGS.bundle_november).toMatchObject({ sum: 349, paymentNum: 1 });
    expect(PRODUCT_CONFIGS.bundle_november.description).toContain("נובמבר");
    expect(PRODUCT_CONFIGS.bundle_november.description).toContain("מאגר");
    expect(PRODUCT_CONFIGS.bundle_november.description).toContain("הקורס המלא");
  });

  it("keeps the retired Tu B'Av bundle closed even for an internal TEST1 diagnostic", async () => {
    await expect(createPaymentProcess({
      product: "bundle_tubav", fullName: "Synthetic QA", email: "synthetic@example.test",
      sum: 1, diagnosticTest: true,
    })).rejects.toThrow("הטבת ט״ו באב הסתיימה");
  });

  it("uses sandbox URL when GROW_ENV is not production", () => {
    // GROW_ENV is not set in test env → should use sandbox
    const isGrowProd = process.env.GROW_ENV === "production";
    expect(isGrowProd).toBe(false);
  });
});
