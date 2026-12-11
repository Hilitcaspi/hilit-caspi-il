import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  fetch: vi.fn(),
  plusEligibility: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: mocks.forbidden }));
vi.mock("./checkoutReservation", async original => ({
  ...await original<typeof import("./checkoutReservation")>(),
  withCheckoutReservation: async (_input: unknown, callback: () => Promise<unknown>) => callback(),
}));
vi.mock("./plusDatabaseCheckout", () => ({ requirePlusDatabaseCheckout: mocks.plusEligibility }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));
vi.mock("./acquisitionCapture", async original => ({
  ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: vi.fn(),
}));

import { appRouter } from "./routers";
import { personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { quotePersonalMatchmaking } from "./personalMatchmakingQuote";
import { createPaymentProcess, PRODUCT_CONFIGS } from "./growPayment";

const now = Date.parse("2026-12-08T22:40:00+02:00");
const email = "synthetic@example.test", personalToken = "synthetic-member-proof-12345";
const customer = { email, fullName: "Synthetic QA", phone: "0500000000" };
const input = { ...customer, product: "personal_matchmaking" as const };
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;

function harness(member = false) {
  let order: Record<string, unknown> | undefined;
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () =>
      table === singles && member ? [{ id: 7, email, questionnaireToken: personalToken, isPaid: true, isSeed: false, market: "il", paymentRef: "123456789" }] :
      table === plusPilotMembers ? [] : table === personalMatchmakingOrders && order ? [order] : [],
    }) }) })),
    insert: vi.fn((table: unknown) => ({ values: (values: Record<string, unknown>) => {
      const persist = async () => {
        if (table === personalMatchmakingOrders) order = { ...values, processToken: null };
        return [{ affectedRows: 1 }];
      };
      return table === personalMatchmakingOrders ? persist() : { onDuplicateKeyUpdate: persist };
    } })),
    update: vi.fn((table: unknown) => ({ set: (values: Record<string, unknown>) => ({ where: async () => {
      if (table === personalMatchmakingOrders && order) Object.assign(order, values);
    } }) })),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, get order() { return order; } };
}
function paymentForm(): URLSearchParams {
  expect(mocks.fetch).toHaveBeenCalledOnce();
  const [url, init] = mocks.fetch.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
  expect(init.method).toBe("POST");
  return new URLSearchParams(String(init.body));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("JWT_SECRET", "synthetic-installments-test-key");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.plusEligibility.mockResolvedValue({ id: 7 });
  // This stub intercepts every provider request; no real process is created.
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({
    status: 1, data: { authCode: "synthetic-auth", processToken: "synthetic-process", url: "https://example.test/hosted" },
  }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("personal matchmaking optional installments actual Grow payload", () => {
  it.each([
    { code: "", amountAgorot: 255000, sum: "2550", member: false },
    { code: "CLICK10", amountAgorot: 229500, sum: "2295", member: false },
    { code: "CLICK", amountAgorot: 229500, sum: "2295", member: false },
    { code: "DATABASE299", amountAgorot: 225100, sum: "2251", member: false },
    { code: "DATABASE299", amountAgorot: 225100, sum: "2251", member: true },
    { code: "DATABASE10", amountAgorot: 202590, sum: "2025.9", member: false },
    { code: "DATABASE10", amountAgorot: 202590, sum: "2025.9", member: true },
  ])("keeps $code total $sum and offers up to five without forcing five", async ({ code, amountAgorot, sum, member }) => {
    const h = harness(member);
    const quote = await quotePersonalMatchmaking({
      email, personalToken: member ? personalToken : undefined,
      couponCode: code || undefined, launchRequested: false,
    }, now);
    expect(quote.amountAgorot).toBe(amountAgorot);
    await appRouter.createCaller(context).payment.createProcess({
      ...input, couponCode: code || undefined, quoteToken: quote.quoteToken,
      personalToken: member ? personalToken : undefined,
    });
    const form = paymentForm();
    expect(form.get("sum")).toBe(sum);
    expect(form.get("maxPaymentNum")).toBe("5");
    expect(form.has("paymentNum")).toBe(false);
    expect(form.has("chargeType")).toBe(false); // No recurring/standing instruction branch.
    expect(form.get("description")).toBe(PRODUCT_CONFIGS.personal_matchmaking.description);
    expect(form.get("successUrl")).toBe("https://hilitcaspi.com/thank-you/personal-matchmaking");
    expect(form.get("pageField[email]")).toBe(email);
    expect(h.order).toMatchObject({ amountAgorot, processToken: "synthetic-process", email });
    expect(h.order?.trackingTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.db.insert.mock.invocationCallOrder[0]).toBeLessThan(mocks.fetch.mock.invocationCallOrder[0]);
  });

  it.each(["DATABASE10", "DATABASE299", "CLICK10", "CLICK"])("public %s needs a signed quote, not member identity proof", async couponCode => {
    harness();
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, now);
    expect(quote).toMatchObject({ requiresIdentityVerification: false, priorityMeeting: false });
    expect(quote.quoteToken).not.toBe("");
    await expect(appRouter.createCaller(context).payment.createProcess({ ...input, couponCode }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(["DATABASE299", "CLICK10", "CLICK"])("stale optional bearer never blocks public %s installments or grants a profile", async couponCode => {
    const h = harness(); const staleToken = "synthetic-stale-member-proof";
    const quote = await quotePersonalMatchmaking({ email, personalToken: staleToken, couponCode, launchRequested: false }, now);
    await appRouter.createCaller(context).payment.createProcess({ ...input, personalToken: staleToken, couponCode, quoteToken: quote.quoteToken });
    const form = paymentForm();
    expect(form.get("sum")).toBe(couponCode === "DATABASE299" ? "2251" : "2295");
    expect(form.get("maxPaymentNum")).toBe("5");
    expect(form.has("paymentNum")).toBe(false);
    expect(h.order).toMatchObject({ verifiedSingleId: null, priorityMeeting: false, proposalTarget: 5 });
  });

  it("retains the dedicated TEST1 override as exactly one payment, never five", async () => {
    await createPaymentProcess({ ...input, diagnosticTest: true, sum: 1 });
    const form = paymentForm();
    expect(form.get("sum")).toBe("1");
    expect(form.get("paymentNum")).toBe("1");
    expect(form.has("maxPaymentNum")).toBe(false);
    expect(form.get("successUrl")).toBe("https://hilitcaspi.com/?test_checkout=1");
  });

  it.each([
    ["database", "299", "1", null], ["guide", "149", "1", null],
    ["course", "249", "1", null], ["session", "500", "1", null],
    ["match_boost", "19.9", "1", null], ["live_october", "149", "1", null],
    ["bundle_new_year", "399", "1", null],
    ["coaching", "3360", null, "8"], ["coaching_mas", "4800", null, "10"],
  ])("leaves %s amount and installment policy unchanged", async (product, sum, fixed, max) => {
    await createPaymentProcess({ ...customer, product: product! });
    const form = paymentForm();
    expect(form.get("sum")).toBe(sum);
    expect(form.get("paymentNum")).toBe(fixed);
    expect(form.get("maxPaymentNum")).toBe(max);
  });

  it("leaves November one-time payload and retired seasonal gates unchanged", async () => {
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-11-10T12:00:00+02:00"));
    await createPaymentProcess({ ...customer, product: "bundle_november" });
    const form = paymentForm();
    expect(form.get("sum")).toBe("349");
    expect(form.get("paymentNum")).toBe("1");
    expect(form.has("maxPaymentNum")).toBe(false);
    mocks.fetch.mockClear();
    await expect(createPaymentProcess({ ...customer, product: "bundle_tubav" })).rejects.toThrow();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(PRODUCT_CONFIGS.bundle_tubav).toMatchObject({ sum: 349, paymentNum: 1 });
    expect(PRODUCT_CONFIGS.bundle_new_year).toMatchObject({ sum: 399, paymentNum: 1 });
  });

  it("leaves Plus hosted recurring checkout unchanged", async () => {
    vi.stubEnv("GROW_PLUS_USER_ID", "syntheticplususer");
    vi.stubEnv("GROW_PAGE_CODE_PLUS", "syntheticpluspage");
    await createPaymentProcess({ ...customer, product: "plus", personalToken });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const form = mocks.fetch.mock.calls[0][1].body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("sum")).toBe("99");
    expect(form.get("chargeType")).toBe("1");
    expect(form.has("paymentNum")).toBe(false);
    expect(form.has("maxPaymentNum")).toBe(false);
  });

  it("keeps the notice inside the personal checkout summary, not the sales-page opening", () => {
    const wallet = readFileSync(new URL("../client/src/components/GrowWallet.tsx", import.meta.url), "utf8");
    expect(wallet).toMatch(/personal_matchmaking:\s*\{[^}]*sum: 2550,[^}]*maxPaymentNum: 5,/);
    expect(wallet).toMatch(/data-testid="personal-matchmaking-total"[\s\S]*?אפשר לשלם בעד 5 תשלומים/);
    expect(wallet).not.toContain("סה״כ לתשלום חד־פעמי");
    const landing = readFileSync(new URL("../client/src/pages/PersonalMatchmakingSales.tsx", import.meta.url), "utf8");
    expect(landing).not.toContain("אפשר לשלם בעד 5 תשלומים");
  });

  it("keeps the checkout footer and adjacent sales summary consistent with optional installments", () => {
    const wallet = readFileSync(new URL("../client/src/components/GrowWallet.tsx", import.meta.url), "utf8");
    expect(wallet).toMatch(/product === "personal_matchmaking" \? \(\s*<span>פריסה לבחירה<\/span>/);
    expect(wallet).not.toMatch(/product === "personal_matchmaking" \? \(\s*<span>תשלום חד־פעמי<\/span>/);
    const landing = readFileSync(new URL("../client/src/pages/PersonalMatchmakingSales.tsx", import.meta.url), "utf8");
    expect(landing).toContain("פריסה עד 5 תשלומים");
    expect(landing).not.toContain("תשלום חד־פעמי");
  });
});
