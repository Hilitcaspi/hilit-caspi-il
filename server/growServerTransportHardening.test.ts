import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(), GROW_API_CHECKOUT_SUSPENDED: false,
}));
const mocks = vi.hoisted(() => ({ alert: vi.fn(), plus: vi.fn() }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.alert }));
vi.mock("./plusDatabaseCheckout", () => ({ requirePlusDatabaseCheckout: mocks.plus }));
const customer = { fullName: "Synthetic QA", email: "transport@example.test", phone: "0500000000" };
let transport: ReturnType<typeof vi.fn>;
function reply(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  vi.stubEnv("GROW_USER_ID", "syntheticmerchant"); vi.stubEnv("GROW_PAGE_CODE_DATABASE", "syntheticpage");
  vi.stubEnv("GROW_PLUS_USER_ID", "syntheticplusmerchant"); vi.stubEnv("GROW_PAGE_CODE_PLUS", "syntheticpluspage");
  for (const key of ["GUIDE", "COURSE", "COACHING", "COACHING_MAS", "SESSION", "PERSONAL_MATCHMAKING", "MATCH_BOOST", "LIVE_OCTOBER"]) vi.stubEnv(`GROW_PAGE_CODE_${key}`, "");
  transport = vi.fn().mockRejectedValue(new Error("Unexpected mocked transport")); vi.stubGlobal("fetch", transport);
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function assertServerRequest() {
  expect(transport).toHaveBeenCalledOnce();
  const [url, init] = transport.mock.calls[0];
  expect(url).toMatch(/^https:\/\/secure\.meshulam\.co\.il\/api\/light\/server\/1\.0\/(createPaymentProcess|approveTransaction)$/);
  expect(init.redirect).toBe("error"); expect(init.signal).toBeInstanceOf(AbortSignal);
  const headers = new Headers(init.headers);
  expect(headers.get("accept")).toBe("application/json");
  expect(headers.get("user-agent")).toBe("HilitCaspi-Server/1.0");
  for (const key of ["origin", "referer", "accept-language"]) expect(headers.has(key)).toBe(false);
  expect(headers.get("user-agent")).not.toMatch(/Mozilla|Chrome|Safari/);
}
describe("Grow server-only bounded honest transport", () => {
  it.each(["database", "plus"])("%s create uses a fixed server endpoint with no browser impersonation or redirects", async product => {
    transport.mockResolvedValueOnce(reply({ status: 1, data: { authCode: "synthetic-auth", processToken: "synthetic-process", url: "https://secure.meshulam.co.il/synthetic-hosted" } }));
    const grow = await import("./growPayment"); await grow.createPaymentProcess({ product, ...customer }); assertServerRequest();
  });
  it("acknowledgment uses a timeout, fails on non-2xx and does not log arbitrary provider status", async () => {
    transport.mockResolvedValueOnce(reply({ status: { userId: "SyntheticSecret", pageCode: "SyntheticSecret" } }, 503));
    const grow = await import("./growPayment");
    await expect(grow.approveTransaction("123456789", { transactionToken: "synthetic-token", sum: "299", processToken: "synthetic-process" }, "database")).resolves.toBe(false);
    assertServerRequest(); expect(JSON.stringify((console.log as any).mock.calls)).not.toContain("SyntheticSecret");
  });
  it("redirect/network failure stays uncertain with one request and no fallback", async () => {
    transport.mockRejectedValueOnce(new Error("redirect contains syntheticmerchant/syntheticpage"));
    const grow = await import("./growPayment");
    await expect(grow.createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(grow.isGrowCreateOutcomeUncertain);
    assertServerRequest();
    const logged = JSON.stringify([(console.log as any).mock.calls, (console.warn as any).mock.calls, (console.error as any).mock.calls]);
    expect(logged).not.toContain("syntheticmerchant"); expect(logged).not.toContain("syntheticpage");
  });
  it.each([
    { transactionToken: { token: "forged" } }, { processToken: "unsafe\r\nsecret" },
    { transactionId: "987654321" }, { sum: { amount: 299 } },
  ])("approval rejects arbitrary objects and mismatched identifiers before merchant request (%j)", async payload => {
    const grow = await import("./growPayment"); await expect(grow.approveTransaction("123456789", payload, "database")).resolves.toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });
  it.each([" https://attacker.example.test ", "unsafe\nconfiguration", "{merchant}"])("unsafe configured credentials stop create before transport (%j)", async credential => {
    vi.stubEnv("GROW_USER_ID", credential); const grow = await import("./growPayment");
    await expect(grow.createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(grow.isGrowCreateDefinitelyRejected);
    expect(transport).not.toHaveBeenCalled();
  });
  it.each([
    { authCode: { userId: "SyntheticSecret" }, processToken: "synthetic-process" },
    { authCode: "synthetic-auth", processToken: "unsafe\nsecret" },
    { authCode: "syntheticmerchant", processToken: "synthetic-process" },
  ])("unsafe one-time provider identities cannot be returned to a browser (%j)", async data => {
    transport.mockResolvedValueOnce(reply({ status: 1, data })); const grow = await import("./growPayment");
    await expect(grow.createPaymentProcess({ product: "database", ...customer })).rejects.toSatisfy(grow.isGrowCreateOutcomeUncertain);
    assertServerRequest();
  });
  it.each(["https://attacker.example.test/checkout", "https://secure.meshulam.co.il@attacker.example.test/checkout", "javascript:alert(1)", "https://secure.meshulam.co.il/checkout?userId=syntheticmerchant", "https://secure.meshulam.co.il/syntheticpluspage"])("Plus rejects an untrusted hosted URL instead of exposing it (%s)", async url => {
    transport.mockResolvedValueOnce(reply({ status: 1, data: { url, processToken: "synthetic-process" } }));
    const grow = await import("./growPayment");
    await expect(grow.createPaymentProcess({ product: "plus", ...customer })).rejects.toSatisfy(grow.isGrowCreateOutcomeUncertain); assertServerRequest();
  });
  it("approval timeout aborts its single server request without a retry", async () => {
    vi.useFakeTimers();
    transport.mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("Synthetic abort")))));
    try {
      const grow = await import("./growPayment"); const pending = grow.approveTransaction("123456789", { sum: "299" }, "database");
      await vi.advanceTimersByTimeAsync(8000); await expect(pending).resolves.toBe(false); assertServerRequest();
      expect(transport.mock.calls[0][1].signal.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
