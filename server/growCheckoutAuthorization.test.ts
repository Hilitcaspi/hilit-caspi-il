import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import type { TrpcContext } from "./_core/context";

const state = vi.hoisted(() => ({ suspended: false }));
const effects = vi.hoisted(() => ({ getDb: vi.fn(), provider: vi.fn(), notify: vi.fn(), sendEmail: vi.fn(), acquisition: vi.fn(), reservation: vi.fn() }));
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(),
  get GROW_API_CHECKOUT_SUSPENDED() { return state.suspended; },
}));
vi.mock("./db", () => ({ getDb: effects.getDb, resetDb: vi.fn() }));
vi.mock("./growPayment", () => ({
  PRODUCT_CONFIGS: { database: { sum: 299 }, guide: { sum: 149 }, course: { sum: 249 }, personal_matchmaking: { sum: 2550 }, plus: { sum: 99 }, match_boost: { sum: 19.9 } },
  createPaymentProcess: effects.provider,
  getPlusCheckoutConfig: () => ({ configured: true, mode: "production" }),
  isGrowCreateDefinitelyRejected: () => false,
}));
vi.mock("./checkoutReservation", async original => ({
  ...await original<typeof import("./checkoutReservation")>(),
  withCheckoutReservation: effects.reservation,
}));
vi.mock("./brevo", () => ({ sendEmail: effects.sendEmail, addContactToList: vi.fn() }));
vi.mock("./_core/notification", () => ({ notifyOwner: effects.notify }));
vi.mock("./storage", () => ({ storagePut: vi.fn() }));
vi.mock("./acquisitionCapture", async original => ({
  ...await original<typeof import("./acquisitionCapture")>(), recordAcquisitionSafely: effects.acquisition,
}));

import { appRouter } from "./routers";
import { issueGrowCheckoutIntent, requireGrowCheckoutIntent, GROW_CHECKOUT_INTENT_TTL_MS, GROW_CHECKOUT_AUTHORIZATION_ERROR } from "./growCheckoutAuthorization";
import { GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";
import { signPersonalQuote, personalIdentityHmac } from "./personalMatchmakingQuote";
import { calculatePersonalMatchmakingPrice, PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";

const SECRET = "synthetic-checkout-secret-not-production";
const attemptId = "11111111-1111-4111-8111-111111111111";
const base = { product: "guide" as const, email: "synthetic@example.test", checkoutAttemptId: attemptId };
const customer = { fullName: "Synthetic Checkout", phone: "0500000000" };
let peer = 0;
function context() {
  return { user: null, teamMember: null, req: { protocol: "https", headers: {}, socket: { remoteAddress: `192.0.2.${++peer}` } }, res: { setHeader: vi.fn() } } as unknown as TrpcContext;
}
function caller() { return appRouter.createCaller(context()); }
function noEffects() { Object.values(effects).forEach(effect => expect(effect).not.toHaveBeenCalled()); expect(fetch).not.toHaveBeenCalled(); }
beforeEach(() => {
  vi.clearAllMocks(); state.suspended = false;
  vi.stubEnv("JWT_SECRET", SECRET);
  vi.stubEnv("NODE_ENV", "test");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External requests forbidden"); }));
  effects.getDb.mockImplementation(() => { throw new Error("Unexpected synthetic database access"); });
  effects.provider.mockImplementation(() => { throw new Error("Unexpected provider access"); });
  effects.reservation.mockImplementation(async (_input, create) => create());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("short-lived domain-separated Grow checkout authorization", () => {
  it("issues a two-minute narrowly-bound capability through the real guest procedure without side effects", async () => {
    const ctx = context();
    const result = await appRouter.createCaller(ctx).payment.issueCheckoutIntent({ ...base, sum: 1, userId: "forged", origin: "https://forged.invalid" });
    expect(result.expiresAt).toBeGreaterThan(Date.now());
    requireGrowCheckoutIntent(result.paymentIntent, base);
    const claims = JSON.parse(Buffer.from(result.paymentIntent.split(".")[1], "base64url").toString());
    expect(claims.expiresAt - claims.issuedAt).toBe(GROW_CHECKOUT_INTENT_TTL_MS);
    expect(claims.product).toBe("guide");
    expect(claims).not.toHaveProperty("sum");
    expect(claims).not.toHaveProperty("userId");
    expect(JSON.stringify(claims)).not.toContain(base.email);
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    noEffects();
  });
  it("binds normalized email and coupon aliases but byte-exact personal and quote proof", () => {
    const input = { ...base, product: "personal_matchmaking" as const, couponCode: " click ", personalToken: "synthetic-personal-proof", quoteToken: "synthetic-quote-proof-that-is-opaque" };
    const { paymentIntent } = issueGrowCheckoutIntent(input);
    expect(() => requireGrowCheckoutIntent(paymentIntent, { ...input, email: " SYNTHETIC@EXAMPLE.TEST ", couponCode: "CLICK10" })).not.toThrow();
    expect(() => requireGrowCheckoutIntent(paymentIntent, { ...input, personalToken: input.personalToken.toUpperCase() })).toThrow(GROW_CHECKOUT_AUTHORIZATION_ERROR);
    const payload = Buffer.from(paymentIntent.split(".")[1], "base64url").toString();
    expect(payload).not.toContain(input.personalToken); expect(payload).not.toContain(input.quoteToken);
    noEffects();
  });
  it.each([
    { label: "wrong product", patch: { product: "course" } },
    { label: "wrong email", patch: { email: "different@example.test" } },
    { label: "wrong attempt", patch: { checkoutAttemptId: "22222222-2222-4222-8222-222222222222" } },
    { label: "wrong coupon", patch: { couponCode: "TEST1" } },
    { label: "added personal token", patch: { personalToken: "synthetic-added-proof" } },
    { label: "added quote", patch: { quoteToken: "synthetic-added-quote-proof" } },
    { label: "changed Boost match", patch: { boostMatchId: 42 } },
    { label: "added resume token", patch: { registrationResumeToken: "a".repeat(64) } },
  ])("rejects $label in real createProcess before database/reservation/provider", async ({ patch }) => {
    const { paymentIntent } = await caller().payment.issueCheckoutIntent(base);
    await expect(caller().payment.createProcess({ ...base, ...customer, ...patch, paymentIntent } as any)).rejects.toMatchObject({ code: "FORBIDDEN", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
    noEffects();
  });
  it.each([undefined, "", "forged", "gci1.invalid." + "0".repeat(64)])("does not permit missing or forged intent (%s), including legacy future callers", async paymentIntent => {
    await expect(caller().payment.createProcess({ ...base, ...customer, paymentIntent })).rejects.toMatchObject({ code: "FORBIDDEN", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
    noEffects();
  });
  it("rejects expired, future-issued, and modified capabilities through the actual procedure", async () => {
    const now = Date.now();
    const expired = issueGrowCheckoutIntent(base, now - GROW_CHECKOUT_INTENT_TTL_MS).paymentIntent;
    const future = issueGrowCheckoutIntent(base, now + 60_000).paymentIntent;
    const valid = issueGrowCheckoutIntent(base, now).paymentIntent;
    const [prefix, payload, signature] = valid.split(".");
    for (const paymentIntent of [expired, future, `${prefix}.${payload}.${signature[0] === "0" ? "1" : "0"}${signature.slice(1)}`, `${valid}.extra`]) {
      await expect(caller().payment.createProcess({ ...base, ...customer, paymentIntent })).rejects.toMatchObject({ code: "FORBIDDEN", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
    }
    noEffects();
  });
  it("rejects a token signed directly with the existing JWT secret instead of the domain-separated key", async () => {
    const valid = issueGrowCheckoutIntent(base).paymentIntent;
    const payload = valid.split(".")[1];
    const signature = createHmac("sha256", SECRET).update(payload).digest("hex");
    await expect(caller().payment.createProcess({ ...base, ...customer, paymentIntent: `gci1.${payload}.${signature}` })).rejects.toMatchObject({ code: "FORBIDDEN" });
    noEffects();
  });
  it.each(["", "short"])("fails safely without an adequate existing secret (%s)", async secret => {
    vi.stubEnv("JWT_SECRET", secret);
    await expect(caller().payment.issueCheckoutIntent(base)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
    noEffects();
  });
  it.each([null, {}, { ...base, email: "invalid" }, { ...base, checkoutAttemptId: "not-uuid" }, { ...base, couponCode: "x".repeat(51) }])("returns generic errors for malformed issuance input", async input => {
    await expect(caller().payment.issueCheckoutIntent(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
    noEffects();
  });
});

describe("suspension stays first, even for signed intents or invalid issuance inputs", () => {
  it.each(["database", "guide", "course", "personal_matchmaking", "plus", "match_boost"] as const)("keeps %s offline", async product => {
    const input = { ...base, product };
    const token = issueGrowCheckoutIntent(input).paymentIntent;
    state.suspended = true;
    await expect(caller().payment.issueCheckoutIntent(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
    await expect(caller().payment.issueCheckoutIntent(null)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
    await expect(caller().payment.createProcess({ ...input, ...customer, paymentIntent: token })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
    await expect(caller().payment.createProcess({ ...input, ...customer })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
    expect(() => issueGrowCheckoutIntent(input)).toThrow(GROW_API_SUSPENSION_MESSAGE);
    expect(() => requireGrowCheckoutIntent(token, input)).toThrow(GROW_API_SUSPENSION_MESSAGE);
    noEffects();
  });
});

describe("future-enabled compatibility boundary: authorization supplements existing prices and bearer rules", () => {
  it("passes a valid intent into unchanged durable checkout, with no browser amount influencing the provider", async () => {
    const persist = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    const db = {
      insert: vi.fn(() => ({ values: vi.fn(() => ({ onDuplicateKeyUpdate: persist })) })),
      update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) })) })),
    };
    effects.getDb.mockResolvedValue(db);
    effects.provider.mockResolvedValue({ authCode: "synthetic-auth", processToken: "synthetic-process" });
    const { paymentIntent } = await caller().payment.issueCheckoutIntent(base);
    const result = await caller().payment.createProcess({ ...base, ...customer, paymentIntent, sum: 1, userId: "forged", amountAgorot: 1 } as any);
    expect(result.authCode).toBe("synthetic-auth");
    expect(persist).toHaveBeenCalledOnce();
    expect(effects.provider).toHaveBeenCalledWith(expect.objectContaining({ product: "guide", sum: undefined, diagnosticTest: false }));
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(effects.provider.mock.invocationCallOrder[0]);
    expect(effects.provider.mock.calls[0][0]).not.toHaveProperty("userId");
    expect(fetch).not.toHaveBeenCalled(); expect(effects.sendEmail).not.toHaveBeenCalled();
  });
  it("preserves original personal quote and replay output without invoking a new provider process", async () => {
    const input = { ...base, product: "personal_matchmaking" as const };
    const price = calculatePersonalMatchmakingPrice({ launchRequested: false, databaseCreditRequested: false, verifiedPaidDatabase: false, verifiedPaidPlus: false, now: Date.now() });
    const quoteToken = signPersonalQuote({ ...price, version: PERSONAL_MATCHMAKING_LAUNCH.policyVersion, id: "synthetic-quote", emailHmac: personalIdentityHmac(input.email), identityHmac: personalIdentityHmac(input.email), verifiedSingleId: null, issuedAt: Date.now() - 1_000_000, expiresAt: Date.now() - 1, couponCode: "" });
    const withQuote = { ...input, quoteToken };
    const original = { authCode: "synthetic-original-auth", processToken: "synthetic-original-process", amountAgorot: 255000 };
    effects.getDb.mockResolvedValue({});
    effects.reservation.mockResolvedValue(original);
    const { paymentIntent } = await caller().payment.issueCheckoutIntent(withQuote);
    await expect(caller().payment.createProcess({ ...withQuote, ...customer, paymentIntent })).resolves.toEqual(original);
    expect(effects.reservation).toHaveBeenCalledOnce();
    expect(effects.provider).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["plus", "match_boost"] as const)("does not replace %s bearer/consent requirements with intent issuance", async product => {
    const input = { ...base, product };
    const { paymentIntent } = await caller().payment.issueCheckoutIntent(input);
    effects.getDb.mockResolvedValue({});
    await expect(caller().payment.createProcess({ ...input, ...customer, paymentIntent })).rejects.toBeDefined();
    expect(effects.provider).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
