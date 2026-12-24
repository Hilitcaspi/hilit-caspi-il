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

vi.mock("./paymentFailureAlert", () => ({
  notifyPaymentFailure: mocks.notifyPaymentFailure,
}));
vi.mock("./plusDatabaseCheckout", () => ({
  requirePlusDatabaseCheckout: mocks.requirePlusDatabaseCheckout,
}));

let createPaymentProcess: typeof import("./growPayment")["createPaymentProcess"];
let isGrowCreateDefinitelyRejected: typeof import("./growPayment")["isGrowCreateDefinitelyRejected"];
let isGrowCreateOutcomeUncertain: typeof import("./growPayment")["isGrowCreateOutcomeUncertain"];
const customer = {
  fullName: "Synthetic QA",
  email: "synthetic@example.test",
  phone: "0500000000",
};

function reply(status: number, body: string, contentType = "application/json"): Response {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

function enablePlus(): void {
  vi.stubEnv("GROW_PLUS_USER_ID", "synthetic-plus-user");
  vi.stubEnv("GROW_PAGE_CODE_PLUS", "synthetic-plus-page");
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("GROW_USER_ID", "synthetic-ambiguity-user");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic-ambiguity-page");
  for (const key of ["GUIDE", "COURSE", "COACHING", "COACHING_MAS", "SESSION", "PERSONAL_MATCHMAKING", "MATCH_BOOST", "LIVE_OCTOBER", "PLUS"]) {
    vi.stubEnv(`GROW_PAGE_CODE_${key}`, "");
  }
  vi.stubEnv("GROW_PLUS_USER_ID", "");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected offline test request")));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  ({ createPaymentProcess, isGrowCreateDefinitelyRejected, isGrowCreateOutcomeUncertain } = await import("./growPayment"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Grow createPaymentProcess ambiguity safeguards", () => {
  it.each(["timeout", "connection reset"])("makes exactly one POST and retains an uncertain outcome after %s", async reason => {
    const fetchMock = vi.fn().mockRejectedValue(new Error(reason));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toContain("secure.meshulam.co.il");
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("keeps an Incapsula 403 HTML response uncertain after one POST and no Worker retry", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValue(new Error("Unexpected offline test request"))
      .mockResolvedValueOnce(reply(403, "<html>Request unsuccessful - Incapsula</html>", "text/html"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("workers.dev"))).toHaveLength(0);
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("does not repost an ambiguous HTTP 200 HTML response", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request"))
      .mockResolvedValueOnce(reply(200, "<html>temporary upstream page</html>", "text/html"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("treats a malformed successful response as uncertain without reposting", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request"))
      .mockResolvedValueOnce(reply(200, "not json", "application/json"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("requires a Plus process token even when Grow returns a hosted URL", async () => {
    enablePlus();
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request")).mockResolvedValueOnce(reply(200, JSON.stringify({
      status: true,
      data: { url: "https://secure.meshulam.co.il/hosted-form" },
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "plus", ...customer, personalToken: "synthetic-personal-token-long-enough" }))
      .rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("makes exactly one bounded Plus POST after a timeout", async () => {
    enablePlus();
    const fetchMock = vi.fn().mockRejectedValue(new Error("The operation was aborted"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "plus", ...customer, personalToken: "synthetic-personal-token-long-enough" }))
      .rejects.toSatisfy(isGrowCreateOutcomeUncertain);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  });

  it("keeps the normal one-time response flow, price and callbacks intact", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request")).mockResolvedValueOnce(reply(200, JSON.stringify({
      status: 1,
      data: { authCode: "auth-normal", processToken: "process-normal" },
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({
      product: "match_boost",
      ...customer,
      webhookReference: "boost-reference",
      personalToken: "personal-token",
    })).resolves.toEqual({ authCode: "auth-normal", processToken: "process-normal" });

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = String(fetchMock.mock.calls[0][1]?.body);
    expect(body).toContain("sum=19.9");
    expect(body).toContain("paymentNum=1");
    expect(decodeURIComponent(body)).toContain("boost_ref=boost-reference");
    expect(body).toContain("successUrl=");
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });

  it.each([
    { product: "personal_matchmaking", diagnosticTest: false, successUrl: "https://hilitcaspi.com/thank-you/personal-matchmaking", sum: "2550" },
    { product: "personal_matchmaking", diagnosticTest: true, successUrl: "https://hilitcaspi.com/?test_checkout=1", sum: "1" },
    { product: "session", diagnosticTest: false, successUrl: "https://hilitcaspi.com/thank-you/session", sum: "500" },
  ])("keeps the offline $product redirect product-specific (diagnostic: $diagnosticTest)", async ({ product, diagnosticTest, successUrl, sum }) => {
    // Intercept every outbound request. No provider, DB, or delivery runs here.
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request")).mockResolvedValueOnce(reply(200, JSON.stringify({
      status: 1,
      data: { authCode: "auth-personal-redirect", processToken: "process-personal-redirect" },
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({
      product, ...customer, diagnosticTest,
      ...(diagnosticTest ? { sum: 1 } : {}),
    })).resolves.toEqual({ authCode: "auth-personal-redirect", processToken: "process-personal-redirect" });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    const body = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.get("successUrl")).toBe(successUrl);
    expect(body.get("sum")).toBe(sum);
    if (product === "personal_matchmaking" && !diagnosticTest) {
      expect(body.get("maxPaymentNum")).toBe("5");
      expect(body.has("paymentNum")).toBe(false);
    } else {
      expect(body.get("paymentNum")).toBe("1");
      expect(body.has("maxPaymentNum")).toBe(false);
    }
    expect(body.get("notifyUrl")).toBe("https://hilitcaspi.com/api/grow/webhook");
    expect(body.get("cancelUrl")).toBe("https://hilitcaspi.com");
    expect(new URL(body.get("successUrl")!).searchParams.has("email")).toBe(false);
    expect(mocks.requirePlusDatabaseCheckout).not.toHaveBeenCalled();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });

  it("keeps Plus TEST1 on the normal one-time path without a duplicate POST", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request")).mockResolvedValueOnce(reply(200, JSON.stringify({
      status: 1,
      data: { authCode: "auth-plus-test", processToken: "process-plus-test" },
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({
      product: "plus",
      ...customer,
      diagnosticTest: true,
      personalToken: "synthetic-personal-token-long-enough",
      sum: 1,
    })).resolves.toEqual({ authCode: "auth-plus-test", processToken: "process-plus-test" });

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = String(fetchMock.mock.calls[0][1]?.body);
    expect(body).toContain("sum=1");
    expect(body).toContain("paymentNum=1");
    expect(decodeURIComponent(body)).toContain("test_checkout=1");
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });

  it("marks explicit provider validation rejection as definitely rejected", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request")).mockResolvedValueOnce(reply(400, JSON.stringify({
      status: 0,
      err: { id: 946, message: "phone invalid" },
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(createPaymentProcess({ product: "database", ...customer }))
      .rejects.toSatisfy(isGrowCreateDefinitelyRejected);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
  });
});
