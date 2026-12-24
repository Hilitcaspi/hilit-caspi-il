import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Test-only approved-future contracts; this does not reopen actual checkout.
vi.mock("../shared/growApiSecurity", async importOriginal => ({
  ...await importOriginal<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));
import { verifyGrowTransaction } from "./growInquiry";

function setProductionCredentials() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("GROW_USER_ID", "syntheticmerchantuser");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "syntheticdatabasepage");
}

function mockFetchResponse(body: unknown, ok = true) {
  // Full native fetch replacement; every unexpected request fails offline.
  return vi.fn().mockRejectedValue(new Error("Unexpected offline test request"))
    .mockResolvedValueOnce(new Response(JSON.stringify(body), {
      status: ok ? 200 : 503,
      headers: { "content-type": "application/json" },
    }));
}

const validInput = {
  product: "database" as const,
  transactionId: "33500000",
  transactionToken: "syntheticTransactionToken123456",
  expectedAmountAgorot: 1990,
};

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("GROW_USER_ID", "");
  vi.stubEnv("GROW_PAGE_CODE_DATABASE", "");
  vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected offline test request")));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("verifyGrowTransaction", () => {
  it("does not call Grow outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({ state: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not call Grow when the product credentials are not configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({ state: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("posts only documented lookup fields to the official production endpoint and confirms an exact paid sum", async () => {
    setProductionCredentials();
    const fetchMock = mockFetchResponse({
      status: 1,
      data: {
        status: "שולם", statusCode: 2, sum: "19.90", paymentDate: "21/9/23",
        // Synthetic private fields deliberately must not appear in the result.
        cardSuffix: "1234", cardExp: "1111", fullName: "Synthetic Sensitive Customer",
        payerEmail: "synthetic-customer@example.test",
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({
      state: "confirmed",
      verified: { providerStatus: "שולם", providerStatusCode: 2, providerAmountAgorot: 1990, paymentDate: "21/9/23" },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/getTransactionInfo");
    expect(init).toMatchObject({
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    });
    expect(new URLSearchParams(init.body as string)).toEqual(new URLSearchParams({
      userId: "syntheticmerchantuser", pageCode: "syntheticdatabasepage",
      transactionId: validInput.transactionId, transactionToken: validInput.transactionToken,
    }));
  });

  it("reports a documented paid transaction with a different sum as a mismatch", async () => {
    setProductionCredentials();
    vi.stubGlobal("fetch", mockFetchResponse({
      status: "1", data: { status: "שולם", statusCode: "2", sum: "20", paymentDate: "1/10/2026" },
    }));
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({
      state: "mismatch",
      verified: { providerStatus: "שולם", providerStatusCode: 2, providerAmountAgorot: 2000, paymentDate: "1/10/2026" },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["syntheticpersonalpage", "syntheticpersonalpage"],
    [undefined, "syntheticdatabasepage"],
  ])("verifies personal matchmaking using its checkout page or database fallback (%s)", async (configured, expectedPage) => {
    setProductionCredentials();
    vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", configured ?? "");
    const fetchMock = mockFetchResponse({ status: 1, data: { status: "שולם", statusCode: 2, sum: "2025.90" } });
    vi.stubGlobal("fetch", fetchMock);
    await expect(verifyGrowTransaction({ ...validInput, product: "personal_matchmaking", expectedAmountAgorot: 202590 })).resolves.toMatchObject({
      state: "confirmed", verified: { providerAmountAgorot: 202590 },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const form = new URLSearchParams(fetchMock.mock.calls[0][1].body);
    expect(form.get("userId")).toBe("syntheticmerchantuser");
    expect(form.get("pageCode")).toBe(expectedPage);
  });

  it("keeps personal matchmaking unavailable without either checkout page", async () => {
    setProductionCredentials();
    vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "");
    vi.stubEnv("GROW_PAGE_CODE_DATABASE", "");
    await expect(verifyGrowTransaction({ ...validInput, product: "personal_matchmaking", expectedAmountAgorot: 202590 })).resolves.toEqual({ state: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a personal quote amount that differs from the provider amount", async () => {
    setProductionCredentials();
    vi.stubEnv("GROW_PAGE_CODE_PERSONAL_MATCHMAKING", "syntheticpersonalpage");
    vi.stubGlobal("fetch", mockFetchResponse({ status: 1, data: { status: "שולם", statusCode: 2, sum: "2025.91" } }));
    await expect(verifyGrowTransaction({ ...validInput, product: "personal_matchmaking", expectedAmountAgorot: 202590 })).resolves.toMatchObject({ state: "mismatch" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("never calls the personal live inquiry from development", async () => {
    setProductionCredentials();
    vi.stubEnv("NODE_ENV", "development");
    await expect(verifyGrowTransaction({ ...validInput, product: "personal_matchmaking", expectedAmountAgorot: 202590 })).resolves.toEqual({ state: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not invent payment confirmation from an undocumented or non-paid response", async () => {
    setProductionCredentials();
    vi.stubGlobal("fetch", mockFetchResponse({ status: 1, data: { status: "ממתין", statusCode: 1, sum: "19.90" } }));
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({ state: "unavailable" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("classifies network failures as unavailable without a fallback request", async () => {
    setProductionCredentials();
    const fetchMock = vi.fn().mockRejectedValue(new Error("Synthetic provider failure"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(verifyGrowTransaction(validInput)).resolves.toEqual({ state: "unavailable" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
