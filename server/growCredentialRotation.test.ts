import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Test-only approved-future contracts; this does not reopen actual checkout.
vi.mock("../shared/growApiSecurity", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));

const mocks = vi.hoisted(() => ({
  notifyPaymentFailure: vi.fn().mockResolvedValue(undefined),
  requirePlusDatabaseCheckout: vi.fn().mockResolvedValue({ id: 1 }),
}));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.notifyPaymentFailure }));
vi.mock("./plusDatabaseCheckout", () => ({ requirePlusDatabaseCheckout: mocks.requirePlusDatabaseCheckout }));

const customer = { fullName: "Synthetic QA", email: "synthetic@example.test", phone: "0500000000" };
const pageKeys = ["DATABASE", "GUIDE", "COURSE", "COACHING", "COACHING_MAS", "SESSION", "PERSONAL_MATCHMAKING", "MATCH_BOOST", "LIVE_OCTOBER", "PLUS"];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("GROW_USER_ID", "synthetic-rotated-user");
  vi.stubEnv("GROW_PLUS_USER_ID", "synthetic-rotated-plus-user");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic-database-page");
  vi.stubEnv("GROW_PAGE_CODE_PLUS", "synthetic-recurring-page");
  vi.stubEnv("VITE_GROW_USER_ID", "synthetic-obsolete-browser-user");
  for (const key of pageKeys.filter(key => !["DATABASE", "PLUS"].includes(key))) {
    vi.stubEnv(`GROW_PAGE_CODE_${key}`, "");
  }
  fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request"));
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    status: 1,
    data: { authCode: "synthetic-auth", processToken: "synthetic-process", url: "https://secure.meshulam.co.il/synthetic-hosted" },
  }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function postedParams(): URLSearchParams {
  return new URLSearchParams(String(fetchMock.mock.calls[0][1].body));
}

describe("server-only Grow credential rotation", () => {
  it.each(["database", "guide", "course", "coaching", "coaching_mas", "session", "personal_matchmaking", "match_boost"])(
    "uses the protected merchant identifier and configured shared page for %s", async product => {
      const { createPaymentProcess } = await import("./growPayment");
      const result = await createPaymentProcess({ product, ...customer });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(postedParams().get("userId")).toBe("synthetic-rotated-user");
      expect(postedParams().get("pageCode")).toBe("synthetic-database-page");
      expect(JSON.stringify(result)).not.toContain("synthetic-rotated-user");
      expect(JSON.stringify(result)).not.toContain("synthetic-database-page");
      expect(result.authCode).toBe("synthetic-auth");
    },
  );

  it("preserves a dedicated product page instead of overriding it during rotation", async () => {
    vi.stubEnv("GROW_PAGE_CODE_GUIDE", "synthetic-guide-page");
    const { createPaymentProcess } = await import("./growPayment");
    await createPaymentProcess({ product: "guide", ...customer });
    expect(postedParams().get("pageCode")).toBe("synthetic-guide-page");
  });

  it.each(["", "   "])("rejects missing merchant configuration before any provider request (%j)", async value => {
    vi.stubEnv("GROW_USER_ID", value);
    const { createPaymentProcess, isGrowCreateDefinitelyRejected } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(isGrowCreateDefinitelyRejected);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });

  it("does not fall back to a checked-in page when the protected page is missing", async () => {
    vi.stubEnv("GROW_PAGE_CODE_DATABASE", "");
    const { createPaymentProcess, isGrowCreateDefinitelyRejected } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "personal_matchmaking", ...customer })).rejects.toSatisfy(isGrowCreateDefinitelyRejected);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads a replacement server credential when a new process/module starts", async () => {
    vi.stubEnv("GROW_USER_ID", "synthetic-first-server-user");
    const first = await import("./growPayment");
    await first.createPaymentProcess({ product: "database", ...customer });
    expect(postedParams().get("userId")).toBe("synthetic-first-server-user");
    vi.resetModules();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      status: 1, data: { authCode: "synthetic-auth", processToken: "synthetic-process" },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubEnv("GROW_USER_ID", "synthetic-replacement-server-user");
    const second = await import("./growPayment");
    await second.createPaymentProcess({ product: "database", ...customer });
    expect(postedParams().get("userId")).toBe("synthetic-replacement-server-user");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("preserves Plus membership guard, rotated dedicated identity and recurring settings", async () => {
    const { createPaymentProcess } = await import("./growPayment");
    const result = await createPaymentProcess({ product: "plus", ...customer, personalToken: "synthetic-personal-token" });
    expect(mocks.requirePlusDatabaseCheckout).toHaveBeenCalledWith(customer.email, "synthetic-personal-token");
    expect(fetchMock).toHaveBeenCalledOnce();
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("userId")).toBe("synthetic-rotated-plus-user");
    expect(form.get("pageCode")).toBe("synthetic-recurring-page");
    expect(form.get("chargeType")).toBe("1");
    expect(form.get("sum")).toBe("99");
    expect(result.checkoutMode).toBe("production");
    expect(JSON.stringify(result)).not.toContain("synthetic-rotated-plus-user");
  });

  it("keeps actual Plus callbacks fixed to hilitcaspi.com despite an untrusted caller origin", async () => {
    const origin = "https://untrusted.example.test/attempt-to-redirect";
    const { createPaymentProcess } = await import("./growPayment");
    await expect(createPaymentProcess({
      product: "plus", ...customer, origin,
      personalToken: "synthetic-personal-token",
      plusWebhookReference: "synthetic-plus-reference",
    })).resolves.toMatchObject({ processToken: "synthetic-process", checkoutMode: "production" });

    expect(mocks.requirePlusDatabaseCheckout).toHaveBeenCalledWith(customer.email, "synthetic-personal-token");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    const form = fetchMock.mock.calls[0][1].body as FormData;
    for (const key of ["successUrl", "cancelUrl", "notifyUrl"]) {
      const callback = new URL(String(form.get(key)));
      expect(callback.protocol).toBe("https:");
      expect(callback.host).toBe("hilitcaspi.com");
      expect(callback.href).not.toContain("untrusted.example.test");
    }
    expect(new URL(String(form.get("successUrl"))).pathname).toBe("/thank-you/plus");
    expect(form.get("cancelUrl")).toBe("https://hilitcaspi.com");
    expect(new URL(String(form.get("notifyUrl"))).pathname).toBe("/api/grow/webhook");
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });

  it("does not substitute ordinary credentials for a missing Plus identity", async () => {
    vi.stubEnv("GROW_PLUS_USER_ID", "");
    const { createPaymentProcess, isGrowCreateDefinitelyRejected } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "plus", ...customer })).rejects.toSatisfy(isGrowCreateDefinitelyRejected);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["database", "personal_matchmaking", "plus", undefined])("uses the correct page and rotated identity for approval (%s)", async product => {
    const { approveTransaction } = await import("./growPayment");
    const payload = { transactionToken: "synthetic-transaction-token", processToken: "synthetic-process", sum: "2550", paymentsNum: 5, fullName: customer.fullName };
    expect(await approveTransaction("123456", payload, product)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    const params = postedParams();
    expect(params.get("userId")).toBe(product === "plus" ? "synthetic-rotated-plus-user" : "synthetic-rotated-user");
    expect(params.get("pageCode")).toBe(product === "plus" ? "synthetic-recurring-page" : "synthetic-database-page");
    expect(params.get("transactionId")).toBe("123456");
    expect(params.get("transactionToken")).toBe(payload.transactionToken);
    expect(params.get("processToken")).toBe(payload.processToken);
    expect(params.get("sum")).toBe("2550");
    expect(params.get("paymentsNum")).toBe("5");
  });

  it.each(["GROW_USER_ID", "GROW_PAGE_CODE_DATABASE"])("fails approval closed without %s", async key => {
    vi.stubEnv(key, "");
    const { approveTransaction } = await import("./growPayment");
    expect(await approveTransaction("123456", {}, "database")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not approve an unknown product using the merchant ID as pageCode", async () => {
    const { approveTransaction } = await import("./growPayment");
    expect(await approveTransaction("123456", {}, "unknown-product")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps merchant credential configuration out of the browser and retires the direct experiment", async () => {
    const { readFileSync } = await import("node:fs");
    const wallet = readFileSync("client/src/components/GrowWallet.tsx", "utf8");
    const retired = readFileSync("client/src/pages/GuideTest.tsx", "utf8");
    expect(/VITE_GROW_|const\s+(?:GROW_USER_ID|PAGE_CODES)\s*=/.test(wallet)).toBe(false);
    expect(/userId|pageCode|VITE_GROW_|createPaymentProcess|fetch\(/.test(retired)).toBe(false);
    expect(retired).toContain('<Redirect to="/guide" replace />');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
