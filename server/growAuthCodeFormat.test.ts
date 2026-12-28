import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GROW_PAGE_ASSOCIATIONS,
  safeGrowAuthCode,
  safeGrowCredential,
  safeGrowOpaqueIdentifier,
  safeGrowTransactionIdentifiers,
} from "./growCredentials";

// Only external effects are mocked; validators and createPaymentProcess are real.
const mocks = vi.hoisted(() => ({ notifyPaymentFailure: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.notifyPaymentFailure }));

// Public SDK documentation example, NOT a captured owner/provider response:
// https://developers.grow.business/reference/growin-wallet-sdk
const documentedData = {
  authCode: "beb1064aa495042a69c9c5e2dc384180%NDEzMTM0",
  processToken: "92ab69240c00aa073eb818dc646e2c32",
};
const documentedReply = { status: 1, data: documentedData };
const customer = { fullName: "Synthetic Auth Format QA", email: "auth-format@example.test", phone: "0500000000" };
const credentials = {
  GROW_USER_ID: "synthetic-auth-format-merchant",
  GROW_PAGE_CODE_DATABASE: "synthetic-auth-format-wallet-page",
  GROW_PAGE_CODE_GUIDE: "synthetic-auth-format-guide-page",
};
const privateValues = [...Object.values(customer), ...Object.values(credentials), ...Object.values(documentedData)];
let fetchMock: ReturnType<typeof vi.fn>;

const validCodes = [
  { name: "documented hash and base64 suffix", value: documentedData.authCode },
  { name: "existing synthetic opaque code", value: "Synthetic_Auth-123" },
  { name: "one-character opaque prefix", value: "a" },
  { name: "200-character opaque prefix", value: "a".repeat(200) },
  { name: "single-character suffix", value: "a%b" },
  { name: "base64 and URL-safe suffix alphabet", value: "Hash_123-%Ab09+/_-" },
  { name: "one padding character", value: "hash%YWI=" },
  { name: "two padding characters", value: "hash%YQ==" },
  { name: "maximum prefix and suffix", value: `${"a".repeat(200)}%${"b".repeat(128)}==` },
];
const invalidCodes: { name: string; value: unknown }[] = [
  { name: "missing", value: undefined },
  { name: "null", value: null },
  { name: "number", value: 123 },
  { name: "boolean", value: true },
  { name: "object", value: { authCode: documentedData.authCode } },
  { name: "array", value: [documentedData.authCode] },
  { name: "empty", value: "" },
  { name: "missing prefix", value: "%YQ==" },
  { name: "missing suffix", value: "hash%" },
  { name: "multiple percent separators", value: "hash%YQ%YQ" },
  { name: "percent-encoded separator", value: "hash%25YQ%3D" },
  { name: "prefix exceeds 200", value: `${"a".repeat(201)}%YQ==` },
  { name: "opaque prefix exceeds 200", value: "a".repeat(201) },
  { name: "suffix exceeds 128", value: `hash%${"b".repeat(129)}` },
  { name: "overall exceeds 512", value: "a".repeat(513) },
  { name: "unbounded input", value: `hash%${"b".repeat(10000)}` },
  { name: "padding without separator", value: "hash==" },
  { name: "padding-only suffix", value: "hash%==" },
  { name: "three padding characters", value: "hash%YQ===" },
  { name: "interior padding", value: "hash%Y=Q" },
  { name: "repeated padding", value: "hash%YQ==YQ==" },
  { name: "leading space", value: " hash%YQ==" },
  { name: "trailing space", value: "hash%YQ== " },
  { name: "interior space", value: "hash%Y Q" },
  { name: "tab", value: "hash%YQ\t" },
  { name: "embedded newline", value: "hash%Y\nQ" },
  { name: "final newline", value: "hash%YQ==\n" },
  { name: "final carriage return", value: "hash%YQ==\r" },
  { name: "final CRLF", value: "hash%YQ==\r\n" },
  { name: "null byte", value: "hash%YQ\u0000" },
  { name: "control byte", value: "hash%YQ\u001f" },
  { name: "unicode prefix", value: "האיש%YQ==" },
  { name: "unicode suffix", value: "hash%ＡＢ" },
  { name: "unicode line separator", value: "hash%YQ==\u2028" },
  { name: "unicode paragraph separator", value: "hash%YQ==\u2029" },
  { name: "zero-width unicode", value: "hash%YQ\u200b" },
  { name: "URL", value: "https://example.test/hash%YQ==" },
  { name: "query fragment", value: "hash%YQ==?userId=private" },
  { name: "query separator", value: "hash%YQ==&pageCode=private" },
  { name: "URL fragment", value: "hash%YQ==#private" },
  { name: "slash in prefix", value: "hash/path%YQ==" },
  { name: "plus in prefix", value: "hash+prefix%YQ==" },
  { name: "dot in suffix", value: "hash%Y.Q" },
];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  // No environment file, real owner, database, or provider credential is used.
  for (const key of new Set(Object.values(GROW_PAGE_ASSOCIATIONS))) vi.stubEnv(key, "");
  vi.stubEnv("GROW_PLUS_USER_ID", "");
  for (const [key, value] of Object.entries(credentials)) vi.stubEnv(key, value);
  // Every extra outbound request fails locally instead of reaching a provider.
  fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request"));
  vi.stubGlobal("fetch", fetchMock);
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function expectPrivate(text: string, authCode?: unknown): void {
  for (const value of privateValues) expect(text).not.toContain(value);
  if (typeof authCode === "string" && authCode.length > 1) expect(text).not.toContain(authCode);
}

function expectPrivateLogs(authCode?: unknown): void {
  expectPrivate(JSON.stringify([
    ...vi.mocked(console.log).mock.calls,
    ...vi.mocked(console.warn).mock.calls,
    ...vi.mocked(console.error).mock.calls,
  ]), authCode);
}

function providerReply(data: unknown, status: number | boolean | string = 1): void {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status, data }), {
    status: 200, headers: { "content-type": "application/json" },
  }));
}

async function expectUncertain(data: unknown): Promise<void> {
  providerReply(data);
  const grow = await import("./growPayment");
  const error = await grow.createPaymentProcess({ product: "guide", ...customer, diagnosticTest: true, sum: 1 }).then(
    () => { throw new Error("Expected malformed offline create to reject"); },
    error => error,
  );
  expect(error).toBeInstanceOf(grow.GrowCreateProcessError);
  expect(error).toMatchObject({ outcome: "uncertain", safeRejected: false });
  expect(grow.isGrowCreateOutcomeUncertain(error)).toBe(true);
  expect(grow.isGrowCreateDefinitelyRejected(error)).toBe(false);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  expect(vi.mocked(console.warn).mock.calls).toStrictEqual([["[GrowPayment] create_failure", {
    product: "guide", phase: "provider_response", outcome: "uncertain", httpStatus: 200,
  }]]);
  const authCode = (data as { authCode?: unknown })?.authCode;
  expectPrivate(error.message, authCode);
  expectPrivate(mocks.notifyPaymentFailure.mock.calls[0][0].errorMessage, authCode);
  expectPrivateLogs(authCode);
}

describe("bounded Wallet auth-code format only", () => {
  it.each(validCodes)("accepts $name", ({ value }) => {
    expect(safeGrowAuthCode(value)).toBe(true);
  });

  it.each(invalidCodes)("rejects $name", ({ value }) => {
    expect(safeGrowAuthCode(value)).toBe(false);
  });

  it("does not broaden credentials, opaque process identifiers, or transaction identifiers", () => {
    expect(safeGrowAuthCode(documentedData.authCode)).toBe(true);
    expect(safeGrowOpaqueIdentifier(documentedData.authCode)).toBe(false);
    expect(safeGrowCredential(documentedData.authCode)).toBe(false);
    expect(safeGrowTransactionIdentifiers("123456789", documentedData.authCode)).toBe(false);
    expect(safeGrowOpaqueIdentifier("a".repeat(255))).toBe(true);
    expect(safeGrowOpaqueIdentifier("a".repeat(256))).toBe(false);
    expect(safeGrowCredential("a".repeat(200))).toBe(true);
    expect(safeGrowCredential("a".repeat(201))).toBe(false);
  });
});

describe("actual offline createPaymentProcess Wallet response", () => {
  it.each([false, true])("returns the documented SDK success unchanged (TEST1: %s)", async diagnosticTest => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(documentedReply), {
      status: 200, headers: { "content-type": "application/json" },
    }));
    const { createPaymentProcess } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "guide", ...customer, diagnosticTest, ...(diagnosticTest ? { sum: 1 } : {}) }))
      .resolves.toStrictEqual(documentedData);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = new URLSearchParams(String(init.body));
    expect(body.get("userId")).toBe(credentials.GROW_USER_ID);
    expect(body.get("pageCode")).toBe(credentials.GROW_PAGE_CODE_GUIDE);
    expect(body.get("sum")).toBe(diagnosticTest ? "1" : "149");
    expect(body.get("paymentNum")).toBe("1");
    expect(body.get("successUrl")).toBe(diagnosticTest ? "https://hilitcaspi.com/?test_checkout=1" : "https://hilitcaspi.com/thank-you/digital");
    expect(body.get("notifyUrl")).toBe("https://hilitcaspi.com/api/grow/webhook");
    expect(body.get("cancelUrl")).toBe("https://hilitcaspi.com");
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
    expect(vi.mocked(console.warn).mock.calls).toEqual([]);
    expectPrivateLogs();
  });

  it.each(validCodes)("preserves $name without decoding, trimming or rewriting", async ({ value }) => {
    const data = { authCode: value, processToken: documentedData.processToken };
    providerReply(data);
    const { createPaymentProcess } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "guide", ...customer })).resolves.toStrictEqual(data);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
    expectPrivateLogs(value);
  });

  it.each(invalidCodes)("keeps malformed $name uncertain after one POST without leaking references", async ({ value }) => {
    await expectUncertain({ authCode: value, processToken: documentedData.processToken });
  });

  it("still rejects the same percent-format value as a processToken", async () => {
    await expectUncertain({ authCode: documentedData.authCode, processToken: documentedData.authCode });
  });

  it.each(["GROW_USER_ID", "GROW_PAGE_CODE_GUIDE"] as const)("still rejects authCode equal to %s", async key => {
    await expectUncertain({ authCode: credentials[key], processToken: documentedData.processToken });
  });

  it.each(["GROW_USER_ID", "GROW_PAGE_CODE_GUIDE"] as const)("still rejects processToken equal to %s", async key => {
    await expectUncertain({ authCode: documentedData.authCode, processToken: credentials[key] });
  });

  it("keeps the existing optional processToken contract", async () => {
    providerReply({ authCode: documentedData.authCode });
    const { createPaymentProcess } = await import("./growPayment");
    await expect(createPaymentProcess({ product: "guide", ...customer }))
      .resolves.toStrictEqual({ authCode: documentedData.authCode, processToken: undefined });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
    expectPrivateLogs();
  });
});
