import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// Test-only approved-future contracts; this does not reopen actual checkout.
vi.mock("../shared/growApiSecurity", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), sendEmail: vi.fn(), notifyOwner: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: vi.fn() }));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("../client/src/lib/acquisitionTracking", () => ({ getMarketingUtmParams: () => ({}) }));

let grow: typeof import("./growPayment");
import { GA_PRODUCTS, gaBeginCheckout, gaPurchase, gaViewItem } from "../client/src/lib/ga";
import { GA4_PRODUCTS, ga4Purchase } from "./_core/ga4";
import { computeCouponPrice } from "./couponPolicy";
import { detectProductByAmount, detectProductByDesc } from "./growWebhook";

const source = (relative: string) => readFileSync(path.resolve(import.meta.dirname, "..", relative), "utf8");
const packages = [
  { product: "coaching" as const, sessions: 8, perSession: 420, total: 3360, installments: 8 },
  { product: "coaching_mas" as const, sessions: 12, perSession: 400, total: 4800, installments: 10 },
];

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("GROW_USER_ID", "synthetic-coaching-user");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic-coaching-shared-page");
  for (const key of ["COACHING", "COACHING_MAS"]) vi.stubEnv(`GROW_PAGE_CODE_${key}`, "");
  vi.stubGlobal("fetch", vi.fn()
    .mockRejectedValue(new Error("Unexpected offline test request"))
    .mockResolvedValueOnce(new Response(JSON.stringify({
      status: 1, data: { authCode: "offline-auth", processToken: "offline-process" },
    }), { status: 200, headers: { "content-type": "application/json" } })));
  vi.stubGlobal("window", { dataLayer: [], location: { pathname: "/synthetic-coaching-checkout" } });
  vi.spyOn(console, "log").mockImplementation(() => {});
  grow = await import("./growPayment");
});
afterEach(() => {
  expect(mocks.getDb).not.toHaveBeenCalled();
  expect(mocks.sendEmail).not.toHaveBeenCalled();
  expect(mocks.notifyOwner).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("owner-approved December coaching prices", () => {
  it.each(packages)("calculates $product from $sessions sessions at $perSession ILS", ({ product, sessions, perSession, total, installments }) => {
    expect(sessions * perSession).toBe(total);
    expect(grow.PRODUCT_CONFIGS[product]).toMatchObject({ sum: total, maxPaymentNum: installments });
    expect(GA_PRODUCTS[product]).toMatchObject({ price: total, currency: "ILS" });
    expect(GA4_PRODUCTS[product].price).toBe(total);
    const wallet = source("client/src/components/GrowWallet.tsx");
    expect(wallet).toMatch(new RegExp(`\\b${product}: \\{[^}]*sum: ${total},[^}]*maxPaymentNum: ${installments},`, "s"));
  });

  it.each(packages)("encodes the full $total ILS in the actual $product provider request", async ({ product, total, installments }) => {
    await grow.createPaymentProcess({ product, fullName: "Synthetic Coaching", email: "coaching@example.test", phone: "0500000000" });
    expect(fetch).toHaveBeenCalledOnce();
    const request = vi.mocked(fetch).mock.calls[0][1]!;
    const body = new URLSearchParams(String(request.body));
    expect(body.get("sum")).toBe(String(total));
    expect(body.get("maxPaymentNum")).toBe(String(installments));
    expect(body.get("description")).toBe(grow.PRODUCT_CONFIGS[product].description);
  });

  it.each(packages)("recognizes the exact new $product total without changing legacy payment amounts", ({ product, total }) => {
    expect(detectProductByAmount(total)).toBe(product);
    expect(detectProductByDesc(grow.PRODUCT_CONFIGS[product].description)).toBe(product);
    expect(detectProductByAmount(2960)).toBe("coaching");
    expect(detectProductByAmount(4200)).toBe("coaching_mas");
    expect(detectProductByDesc("קליק אישי - מסלול השידוכים האישי עם הילית כספי")).toBe("personal_matchmaking");
    expect(detectProductByAmount(450)).toBeNull();
  });

  it.each(packages)("uses the new $product base for existing coupon types without inventing discounts", ({ product, total }) => {
    const base = grow.PRODUCT_CONFIGS[product].sum;
    expect(computeCouponPrice(base, {})).toBe(total);
    expect(computeCouponPrice(base, { discountPercent: 10 })).toBe(Math.round(total * 0.9));
    expect(computeCouponPrice(base, { discountAmount: 500 })).toBe(total - 500);
    expect(computeCouponPrice(base, { fixedPrice: 999.55 })).toBe(999.55);
  });

  it.each(packages)("tracks the current $product view and checkout values", ({ product, total }) => {
    gaViewItem(product);
    gaBeginCheckout(product);
    expect(window.dataLayer).toHaveLength(2);
    for (const event of window.dataLayer) {
      expect(event.ecommerce).toMatchObject({ value: total, items: [expect.objectContaining({ price: total })] });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["coaching", 2960], ["coaching", 2664], ["coaching_mas", 4200], ["coaching_mas", 3780],
  ] as const)("preserves captured historical %s payment amount %s in browser and server analytics", async (product, actualAmount) => {
    gaPurchase(product, "synthetic-original-receipt", actualAmount);
    expect(window.dataLayer[0].ecommerce).toMatchObject({
      transaction_id: "synthetic-original-receipt", value: actualAmount,
      items: [expect.objectContaining({ price: actualAmount })],
    });
    await ga4Purchase("synthetic-client", product, "synthetic-original-receipt", undefined, undefined, actualAmount);
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body));
    expect(body.events[0].params).toMatchObject({
      transaction_id: "synthetic-original-receipt", value: actualAmount,
      items: [expect.objectContaining({ price: actualAmount })],
    });
  });

  it("preserves the original captured provider sum when acknowledging a historical payment", async () => {
    await expect(grow.approveTransaction("123456789", { sum: 2960, firstPaymentSum: 370, paymentsNum: 8 }, "coaching")).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    const body = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0][1]!.body));
    expect(body.get("sum")).toBe("2960");
    expect(body.get("firstPaymentSum")).toBe("370");
    expect(body.get("paymentsNum")).toBe("8");
  });
});

describe("current coaching offer copy", () => {
  it.each([
    "client/src/pages/CoachingSales.tsx",
    "client/src/pages/TermsCoaching.tsx",
    "client/src/pages/Home.tsx",
    "client/src/pages/Matches.tsx",
    "client/src/pages/ThankYouCoaching.tsx",
    "client/src/components/GrowWallet.tsx",
    "server/growPayment.ts",
    "server/emailTemplates.ts",
    "server/_core/ga4.ts",
  ])("does not retain stale coaching price copy in %s", file => {
    expect(source(file)).not.toMatch(/\b(?:2,?960|4,?200|2,?900)\b|₪(?:370|350)\s+לפגישה/);
  });

  it("shows the approved totals, rates, and final purchase-button prices", () => {
    const page = source("client/src/pages/CoachingSales.tsx");
    for (const price of ["₪3,360", "₪4,800", "₪420 לפגישה", "₪400 לפגישה"]) expect(page).toContain(price);
    expect(page).toContain('buttonLabel=\'תהליך "הבנה" - ₪3,360\'');
    expect(page).toContain('buttonLabel=\'תהליך "המסע" - ₪4,800\'');
    expect(page).not.toMatch(/line-through|<del\b|<s\b|personal-matchmaking|personal_matchmaking/);
  });

  it("does not present the price increase as an early purchase promotion or false database-value anchor", () => {
    const emails = source("server/emailTemplates.ts");
    expect(emails).not.toContain("חבילת ליווי מוקדמת");
    expect(emails).not.toContain("מבצע מיוחד: חבילת ליווי");
    expect(emails).not.toContain("כניסה למאגר ב-₪499 במתנה");
    expect(emails.match(/₪3,360/g)?.length).toBeGreaterThanOrEqual(5);
    expect(source("client/src/pages/TermsCoaching.tsx")).toContain("הסכום המקורי שאושר ונגבה נשמר ללא שינוי");
  });
});
