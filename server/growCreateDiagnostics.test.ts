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

const EVENT = "[GrowPayment] create_failure";
const customer = { fullName: "Synthetic Diagnostics QA", email: "diagnostics@example.test", phone: "0500000000" };
const personalToken = "synthetic-diagnostics-personal-token";
const authCode = "synthetic-private-auth-code";
const processToken = "synthetic-private-process-token";
const credentials = {
  GROW_USER_ID: "synthetic-diagnostics-merchant",
  GROW_PLUS_USER_ID: "synthetic-diagnostics-plus-merchant",
  GROW_PAGE_CODE_DATABASE: "synthetic-diagnostics-one-time-page",
  GROW_PAGE_CODE_PLUS: "synthetic-diagnostics-recurring-page",
};
const providerMessage = "synthetic-private-provider-message";
const privateValues = [
  ...Object.values(customer), personalToken, authCode, processToken,
  ...Object.values(credentials), providerMessage,
];
const taintedText = privateValues.join(" | ");
const products = ["database", "plus"] as const;
let fetchMock: ReturnType<typeof vi.fn>;

type Diagnostic = {
  product: string;
  phase: "provider_response" | "configuration" | "transport";
  outcome: "safe_rejected" | "uncertain";
  httpStatus?: number;
  providerErrorCode?: number;
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  // Every configuration value is synthetic; no environment file is loaded.
  for (const [key, value] of Object.entries(credentials)) vi.stubEnv(key, value);
  for (const key of ["GUIDE", "COURSE", "COACHING", "COACHING_MAS", "SESSION", "PERSONAL_MATCHMAKING", "MATCH_BOOST", "LIVE_OCTOBER"]) {
    vi.stubEnv(`GROW_PAGE_CODE_${key}`, "");
  }
  vi.stubEnv("VITE_GROW_USER_ID", "synthetic-unused-browser-merchant");
  // Even an unexpected extra request is intercepted and cannot reach a provider.
  fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected offline test request"));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

function reply(status: number, body: unknown, contentType = "application/json"): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": contentType },
  });
}

function taintedPayload(status: boolean | number, err: unknown) {
  return {
    status,
    err,
    data: { authCode, processToken, url: `https://example.test/${processToken}` },
    customer,
    userId: credentials.GROW_USER_ID,
    pageCode: credentials.GROW_PAGE_CODE_DATABASE,
    personalToken,
  };
}

function expectSanitized(text: string): void {
  for (const value of privateValues) expect(text).not.toContain(value);
}

function expectDiagnostic(expected: Diagnostic): void {
  const warnings = vi.mocked(console.warn).mock.calls.filter(args => args[0] === EVENT);
  // Strict equality also rejects extra keys with undefined values or presence flags.
  expect(warnings).toStrictEqual([[EVENT, expected]]);
  expectSanitized(JSON.stringify([
    ...vi.mocked(console.warn).mock.calls,
    ...vi.mocked(console.log).mock.calls,
    ...vi.mocked(console.error).mock.calls,
  ]));
}

function expectAlertCode(code?: number): void {
  expect(mocks.notifyPaymentFailure).toHaveBeenCalledOnce();
  const alert = mocks.notifyPaymentFailure.mock.calls[0][0];
  expect(alert.stage).toBe("createProcess");
  expect(typeof alert.errorMessage).toBe("string");
  // Existing recipient/customer context is retained; diagnostic text must not echo it.
  expectSanitized(alert.errorMessage);
  if (code !== undefined) expect(alert.errorMessage).toContain(`code ${code}`);
  else expect(alert.errorMessage).not.toMatch(/\bcode\s+\d+/i);
}

async function rejectCreate(product: string, outcome: Diagnostic["outcome"]): Promise<Error> {
  const grow = await import("./growPayment");
  const error = await grow.createPaymentProcess({ product, ...customer, personalToken }).then(
    () => { throw new Error("Expected offline createPaymentProcess to reject"); },
    error => error,
  );
  expect(error).toBeInstanceOf(grow.GrowCreateProcessError);
  expect(error).toMatchObject({ outcome, safeRejected: outcome === "safe_rejected" });
  expectSanitized(error.message);
  return error;
}

describe("bounded Grow provider error codes", () => {
  it("accepts integer numeric err.id values only within the inclusive bounds", async () => {
    const { getGrowProviderErrorCode } = await import("./growPayment");
    for (const id of [0, 1, 412, 999999]) {
      expect(getGrowProviderErrorCode({ err: { id, message: taintedText } })).toBe(id);
    }
  });

  it("accepts one to six decimal digits, including zero and leading zeros", async () => {
    const { getGrowProviderErrorCode } = await import("./growPayment");
    for (const [id, expected] of [["0", 0], ["000000", 0], ["000001", 1], ["00412", 412], ["999999", 999999]] as const) {
      expect(getGrowProviderErrorCode({ err: { id } })).toBe(expected);
    }
  });

  it("rejects out-of-range, non-integer, coercible and noncanonical IDs", async () => {
    const { getGrowProviderErrorCode } = await import("./growPayment");
    const invalidIds = [
      -1, 1.5, 1000000, NaN, Infinity, -Infinity, null, undefined, true, false,
      "", "1000000", "0000000", "-1", "+1", "1.0", "1.5", "1e3", "1E3",
      " 412", "412 ", "\t412", "412\n", "0x10", "１２", "4 12", {}, [], [412], { value: 412 },
    ];
    for (const id of invalidIds) {
      expect(getGrowProviderErrorCode({ err: { id } }), `invalid err.id: ${String(id)}`).toBeUndefined();
    }
  });

  it("rejects absent/malformed err and never extracts numbers from free provider text", async () => {
    const { getGrowProviderErrorCode } = await import("./growPayment");
    const invalidPayloads = [
      undefined, null, false, 412, "412", [], {}, { id: 412 }, { err: undefined },
      { err: null }, { err: true }, { err: 412 }, { err: "412" },
      { err: `code 412 ${taintedText}` }, { err: [] }, { err: [412] },
      { err: Object.assign([], { id: 412 }) }, { err: {} }, { err: { message: "412" } },
    ];
    for (const payload of invalidPayloads) expect(getGrowProviderErrorCode(payload)).toBeUndefined();
  });
});

describe("sanitized createPaymentProcess failure diagnostics", () => {
  it("retains code 713 for an inactive shared Boost page without claiming infrastructure failure or retrying", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { status: 0, err: { id: 713, message: "עמוד לא פעיל" } }));
    const error = await rejectCreate("match_boost", "safe_rejected");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product: "match_boost", phase: "provider_response", outcome: "safe_rejected", httpStatus: 200, providerErrorCode: 713 });
    expectAlertCode(713);
    expect(error.message).toContain("code 713");
    expect(error.message).not.toContain("עמוד לא פעיל");
  });

  it.each(products)("logs a bounded code and preserves a single HTTP 200 rejection for %s", async product => {
    const code = product === "plus" ? 0 : 412;
    fetchMock.mockResolvedValueOnce(reply(200, taintedPayload(false, {
      id: product === "plus" ? "000000" : "00412", message: taintedText,
    })));

    await rejectCreate(product, "safe_rejected");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "provider_response", outcome: "safe_rejected", httpStatus: 200, providerErrorCode: code });
    expectAlertCode(code);
    if (product === "plus") expect(mocks.requirePlusDatabaseCheckout).toHaveBeenCalledWith(customer.email, personalToken);
  });

  it.each(products)("omits unsafe error IDs and raw provider strings for %s", async product => {
    for (const err of [taintedText, { id: "1e3", message: taintedText }]) {
      vi.clearAllMocks();
      fetchMock.mockResolvedValueOnce(reply(200, taintedPayload(false, err)));

      await rejectCreate(product, "safe_rejected");

      expect(fetchMock).toHaveBeenCalledOnce();
      expectDiagnostic({ product, phase: "provider_response", outcome: "safe_rejected", httpStatus: 200 });
      expectAlertCode();
    }
  });

  it.each(products)("keeps HTTP 500 uncertain without retry while retaining a safe code for %s", async product => {
    fetchMock.mockResolvedValueOnce(reply(500, taintedPayload(false, { id: 777, message: taintedText })));

    await rejectCreate(product, "uncertain");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "provider_response", outcome: "uncertain", httpStatus: 500, providerErrorCode: 777 });
    expectAlertCode(777);
  });

  it.each(products)("keeps malformed HTTP 200 responses uncertain and private for %s", async product => {
    fetchMock.mockResolvedValueOnce(reply(200, `<html>${taintedText}</html>`, "text/html"));

    await rejectCreate(product, "uncertain");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "provider_response", outcome: "uncertain", httpStatus: 200 });
    expectAlertCode();
  });

  it.each(products)("does not mistake accepted but incomplete provider identity for success for %s", async product => {
    const payload = taintedPayload(true, { message: taintedText });
    const data = product === "plus" ? { url: `https://example.test/${authCode}` } : { processToken };
    fetchMock.mockResolvedValueOnce(reply(200, { ...payload, data }));

    await rejectCreate(product, "uncertain");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "provider_response", outcome: "uncertain", httpStatus: 200 });
    expectAlertCode();
  });

  it.each(products)("logs transport failures without exception text, HTTP fields or retry for %s", async product => {
    fetchMock.mockRejectedValueOnce(new Error(taintedText));

    await rejectCreate(product, "uncertain");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "transport", outcome: "uncertain" });
    expectAlertCode();
  });

  it.each(products)("preserves the existing phone-code classification without leaking provider text for %s", async product => {
    fetchMock.mockResolvedValueOnce(reply(200, taintedPayload(false, { id: 946, message: taintedText })));
    const error = await rejectCreate(product, "safe_rejected");
    const { PAYMENT_PHONE_INVALID } = await import("./growPayment");

    expect(fetchMock).toHaveBeenCalledOnce();
    expectDiagnostic({ product, phase: "provider_response", outcome: "safe_rejected", httpStatus: 200, providerErrorCode: 946 });
    if (product === "database") {
      expect(error.message).toBe(PAYMENT_PHONE_INVALID);
      expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
    } else {
      // Plus already reports provider rejection rather than the one-time phone
      // sentinel. Diagnostics must not introduce a separate behavior change.
      expect(error.message).toContain("Grow Live rejected the request");
      expectAlertCode(946);
    }
  });

  it.each([
    { product: "database", key: "GROW_USER_ID", value: "" },
    { product: "personal_matchmaking", key: "GROW_PAGE_CODE_DATABASE", value: "" },
    { product: "plus", key: "GROW_PLUS_USER_ID", value: "   " },
    { product: "plus", key: "GROW_PAGE_CODE_PLUS", value: "" },
  ])("logs only safe configuration diagnostics when $key is absent for $product", async ({ product, key, value }) => {
    vi.stubEnv(key, value);

    await rejectCreate(product, "safe_rejected");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.notifyPaymentFailure).not.toHaveBeenCalled();
    expectDiagnostic({ product, phase: "configuration", outcome: "safe_rejected" });
  });

  it("keeps HTTP 403 HTML uncertain with one official request, no Worker and private diagnostics", async () => {
    fetchMock.mockResolvedValueOnce(reply(403, `<html>Request unsuccessful - Incapsula ${taintedText}</html>`, "text/html"));

    await rejectCreate("database", "uncertain");

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("workers.dev"))).toHaveLength(0);
    expectDiagnostic({ product: "database", phase: "provider_response", outcome: "uncertain", httpStatus: 403 });
    expectAlertCode();
  });

  it("keeps explicit HTTP 403 JSON rejection safe with one official request, no Worker and private diagnostics", async () => {
    fetchMock.mockResolvedValueOnce(reply(403, taintedPayload(false, { id: 403, message: taintedText })));

    await rejectCreate("database", "safe_rejected");

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("workers.dev"))).toHaveLength(0);
    expectDiagnostic({ product: "database", phase: "provider_response", outcome: "safe_rejected", httpStatus: 403, providerErrorCode: 403 });
    expectAlertCode(403);
  });
});
