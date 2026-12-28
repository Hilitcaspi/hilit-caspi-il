import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Explicit approved-open policy, with no real provider, database or credentials.
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: false,
}));
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), fetch: vi.fn(), forbidden: vi.fn(() => {
    throw new Error("Unexpected external payment failure delivery");
  }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./paymentFailureAlert", () => ({ notifyPaymentFailure: mocks.forbidden }));

import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";
import { createPaymentProcess } from "./growPayment";
import { GROW_CREDENTIAL_VERSION, resolveGrowCredentials } from "./growCredentials";

const member = {
  product: "plus", fullName: "Synthetic Paid Member", email: "member@example.test",
  phone: "0500000000", personalToken: "synthetic-personal-token-123456",
};
function paidDatabaseMemberDb() {
  const profile = { id: 7, gender: "female", isPaid: true, isActive: true, isSeed: false, market: "il" };
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit: vi.fn().mockResolvedValue([profile]) })),
      })),
    })),
  };
}

describe("TEST1 one-time Grow process", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JWT_SECRET", "synthetic-live-test-signing-key");
    vi.stubEnv("GROW_USER_ID", "synthetic-one-time-user");
    vi.stubEnv("GROW_PAGE_CODE_DATABASE", "synthetic-one-time-page");
    vi.stubEnv("GROW_PLUS_USER_ID", "synthetic-recurring-user");
    vi.stubEnv("GROW_PAGE_CODE_PLUS", "synthetic-recurring-page");
    mocks.getDb.mockResolvedValue(paidDatabaseMemberDb());
    mocks.fetch.mockRejectedValue(new Error("Unexpected offline provider request"));
    vi.stubGlobal("fetch", mocks.fetch);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses a one-time ₪1 authCode flow for Plus rather than a recurring hosted subscription", async () => {
    expect(GROW_API_CHECKOUT_SUSPENDED).toBe(false);
    expect(resolveGrowCredentials("plus", { diagnosticTest: true })).toEqual({
      userId: "synthetic-one-time-user", pageCode: "synthetic-one-time-page",
      credentialVersion: GROW_CREDENTIAL_VERSION,
      userAssociation: "GROW_USER_ID", pageAssociation: "GROW_PAGE_CODE_DATABASE",
    });
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      status: 1, data: { authCode: "diagnostic-auth", processToken: "diagnostic-process" },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await createPaymentProcess({ ...member, sum: 1, diagnosticTest: true });

    expect(result).toEqual({ authCode: "diagnostic-auth", processToken: "diagnostic-process" });
    expect(mocks.getDb).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url, request] = mocks.fetch.mock.calls[0]!;
    expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(request).toMatchObject({ method: "POST", redirect: "error" });
    const form = new URLSearchParams(String(request.body));
    expect(form.get("userId")).toBe("synthetic-one-time-user");
    expect(form.get("pageCode")).toBe("synthetic-one-time-page");
    expect(form.get("sum")).toBe("1");
    expect(form.get("paymentNum")).toBe("1");
    expect(form.get("description")).toContain("Database Plus");
    expect(form.get("chargeType")).toBeNull();
    expect(form.get("successUrl")).toContain("?test_checkout=1");
    expect(form.get("successUrl")).not.toContain("/thank-you/plus");
    expect(mocks.forbidden).not.toHaveBeenCalled();
  });

  it("keeps normal Plus subscription configuration separate from the diagnostic marker", async () => {
    expect(resolveGrowCredentials("plus")).toEqual({
      userId: "synthetic-recurring-user", pageCode: "synthetic-recurring-page",
      credentialVersion: GROW_CREDENTIAL_VERSION,
      userAssociation: "GROW_PLUS_USER_ID", pageAssociation: "GROW_PAGE_CODE_PLUS",
    });
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify({
      status: 1, data: { processToken: "ordinary-plus-process", url: "https://secure.meshulam.co.il/synthetic-hosted" },
    }), { status: 200, headers: { "content-type": "application/json" } }));

    const result = await createPaymentProcess(member);

    expect(result).toEqual({ authCode: "", processToken: "ordinary-plus-process",
      url: "https://secure.meshulam.co.il/synthetic-hosted", checkoutMode: "production" });
    expect(mocks.getDb).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url, request] = mocks.fetch.mock.calls[0]!;
    expect(url).toBe("https://secure.meshulam.co.il/api/light/server/1.0/createPaymentProcess");
    expect(request).toMatchObject({ method: "POST", redirect: "error" });
    expect(request.body).toBeInstanceOf(FormData);
    const form = request.body as FormData;
    expect(form.get("userId")).toBe("synthetic-recurring-user");
    expect(form.get("pageCode")).toBe("synthetic-recurring-page");
    expect(form.get("sum")).toBe("99");
    expect(form.get("chargeType")).toBe("1");
    expect(form.get("paymentNum")).toBeNull();
    expect(form.get("description")).toBe("Database Plus Monthly");
    expect(new URL(String(form.get("successUrl"))).pathname).toBe("/thank-you/plus");
    expect(form.get("successUrl")).not.toContain("test_checkout");
    expect(mocks.forbidden).not.toHaveBeenCalled();
  });
});
