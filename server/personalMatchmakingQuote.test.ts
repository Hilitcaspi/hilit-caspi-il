import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { completedPayments, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { calculatePersonalMatchmakingPrice, isPersonalMatchmakingLaunchActive, normalizePersonalMatchmakingCouponCode, personalMatchmakingServiceEndsAt, PERSONAL_MATCHMAKING_LAUNCH as policy } from "../shared/personalMatchmakingLaunch";
import { preparePersonalMatchmakingOrder, quotePersonalMatchmaking, signPersonalQuote, verifyPersonalQuote } from "./personalMatchmakingQuote";
const now = policy.startsAt + 12 * 3600000;
const email = "synthetic@example.test", token = "synthetic-proof-123456789";
const profile = { id: 7, email, questionnaireToken: token, isPaid: true, isSeed: false, market: "il", isActive: false, paymentRef: "123456789" };
const paidPlus = { status: "active", billingStatus: "active", lastPaymentAt: now - 1000, lastPaymentTransactionId: "123456789" };
const publicPrices = [
  { code: "DATABASE10", amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, launchActive: true },
  { code: "DATABASE299", amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, launchActive: false },
  { code: "CLICK10", amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500, launchActive: true },
  { code: "CLICK", amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500, launchActive: true },
];
function installMember(p: any = profile, plus: any = null, receipt: any = null) {
  const db = { select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles ? p ? [p] : [] : table === completedPayments ? receipt ? [receipt] : [] : table === plusPilotMembers ? plus ? [plus] : [] : [] }) }) })), insert: mocks.forbidden, update: mocks.forbidden };
  mocks.getDb.mockResolvedValue(db); return db;
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-personal-quote-test-secret"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("Click Personal integer policy", () => {
  it.each([[false, false, 255000], [true, false, 229500], [false, true, 225100], [true, true, 202590]])("launch=%s credit=%s yields %s agorot", (launch, credit, expected) => {
    expect(calculatePersonalMatchmakingPrice({ launchRequested: !!launch, databaseCreditRequested: !!credit, verifiedPaidDatabase: true, verifiedPaidPlus: false, now }).amountAgorot).toBe(expected);
  });
  it.each([[policy.startsAt - 1, false], [policy.startsAt, true], [policy.endsAt - 1, true], [policy.endsAt, false]])("checks exclusive Jerusalem boundary %s", (at, active) => expect(isPersonalMatchmakingLaunchActive(Number(at))).toBe(active));
  it.each([[undefined, ""], ["", ""], ["  click  ", "CLICK10"], ["click10", "CLICK10"], [" database299 ", "DATABASE299"], ["database10", "DATABASE10"], [" save10 ", "SAVE10"]])("canonicalizes %s to %s", (value, expected) => expect(normalizePersonalMatchmakingCouponCode(value)).toBe(expected));
  it("starts three calendar months at actual meeting, handles clamping and DST", () => {
    expect(personalMatchmakingServiceEndsAt(Date.parse("2026-12-08T14:30:00+02:00"))).toBe(Date.parse("2027-03-08T14:30:00+02:00"));
    expect(personalMatchmakingServiceEndsAt(Date.parse("2027-01-31T14:30:00+02:00"))).toBe(Date.parse("2027-04-30T14:30:00+03:00"));
  });
  it("keeps DATABASE10 public credit window-bound and never grants Plus from public credit", () => {
    const price = (at: number) => calculatePersonalMatchmakingPrice({ launchRequested: true, databaseCreditRequested: true, publicLaunchCredit: true, verifiedPaidDatabase: false, verifiedPaidPlus: true, now: at });
    expect(price(now)).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
    expect(price(policy.startsAt - 1)).toMatchObject({ amountAgorot: 255000, databaseCreditAgorot: 0 });
    expect(price(policy.endsAt)).toMatchObject({ amountAgorot: 255000, databaseCreditAgorot: 0 });
  });
  it.each([policy.startsAt - 1, now, policy.endsAt, policy.endsAt + 86400000])("keeps trusted public DATABASE299 credit evergreen but not membership at %s", at => {
    expect(calculatePersonalMatchmakingPrice({ launchRequested: false, databaseCreditRequested: true, publicDatabaseCredit: true, verifiedPaidDatabase: false, verifiedPaidPlus: true, now: at })).toMatchObject({ amountAgorot: 225100, databaseCreditAgorot: 29900, priorityMeeting: false, proposalTarget: 5, launchActive: false });
    expect(calculatePersonalMatchmakingPrice({ launchRequested: false, databaseCreditRequested: true, verifiedPaidDatabase: false, verifiedPaidPlus: false, now: at }).databaseCreditAgorot).toBe(0);
  });
});
describe("Personal public pricing and bound identity", () => {
  it.each(publicPrices)("issues public $code without a token or membership lookup", async ({ code, ...price }) => {
    const couponCode = ` ${code.toLowerCase()} `;
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, now);
    expect(quote).toMatchObject({ ...price, requiresIdentityVerification: false, proposalTarget: 5, priorityMeeting: false });
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, couponCode)).toMatchObject({ ...price, verifiedSingleId: null, couponCode: normalizePersonalMatchmakingCouponCode(code), version: "click-personal-20261208-v1" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["CLICK", "CLICK10", " click ", " click10 "])("accepts %s on both sides of canonical signed CLICK10 proof", async code => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    for (const alias of ["CLICK", "CLICK10", " click ", " click10 "]) {
      expect(verifyPersonalQuote(quote.quoteToken, email, undefined, alias)).toMatchObject({ couponCode: "CLICK10", amountAgorot: 229500 });
    }
    expect(() => verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE10")).toThrow();
  });
  it.each([policy.startsAt, policy.endsAt - 1])("allows public DATABASE10 only inside original launch boundary %s", async at => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, at);
    expect(quote).toMatchObject({ amountAgorot: 202590, requiresIdentityVerification: false });
    expect(quote.expiresAt).toBeLessThanOrEqual(policy.endsAt);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([policy.startsAt - 1, policy.endsAt, policy.endsAt + 86400000])("DATABASE299 remains public and nonlaunch at %s", async at => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: false }, at);
    expect(quote).toMatchObject({ amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, launchActive: false, requiresIdentityVerification: false });
    expect(quote.expiresAt).toBe(at + policy.quoteTtlMs);
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE299").verifiedSingleId).toBeNull();
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("allows anonymous launch and base quotes without checking typed email membership", async () => {
    expect(await quotePersonalMatchmaking({ email, launchRequested: true }, now)).toMatchObject({ amountAgorot: 229500, priorityMeeting: false, proposalTarget: 5 });
    expect(await quotePersonalMatchmaking({ email, launchRequested: false }, now)).toMatchObject({ amountAgorot: 255000 });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("public DATABASE299 combines only when launch explicitly requested", async () => {
    expect(await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: false }, now)).toMatchObject({ amountAgorot: 225100, launchDiscountAgorot: 0 });
    expect(await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: true }, now)).toMatchObject({ amountAgorot: 202590, launchDiscountAgorot: 22510 });
  });
  it.each(["DATABASE10", "CLICK10", "CLICK", "DATABASE299+launch"].flatMap(code => [policy.startsAt - 1, policy.endsAt, policy.endsAt + 1].map(at => ({ code, at }))))("$code fails closed outside the 10% launch window at $at", async ({ code, at }) => {
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: code === "DATABASE299+launch" ? "DATABASE299" : code, launchRequested: code === "DATABASE299+launch" }, at)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("rejects other codes instead of stacking", async () => {
    await expect(quotePersonalMatchmaking({ email, couponCode: "SAVE10", launchRequested: true }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it.each(publicPrices.flatMap(price => [
    { reason: "stale", p: null },
    { reason: "wrong token case", p: { ...profile, questionnaireToken: token.toUpperCase() } },
    { reason: "wrong email", p: { ...profile, email: "someone-else@example.test" } },
    { reason: "unpaid", p: { ...profile, isPaid: false, paymentRef: "" } },
    { reason: "seed", p: { ...profile, isSeed: true } },
    { reason: "foreign market", p: { ...profile, market: "other" } },
  ].map(identity => ({ ...price, ...identity }))))("$code tolerates $reason identity failure but grants no profile/Plus privileges", async ({ code, p, reason: _reason, ...price }) => {
    const db = installMember(p, paidPlus);
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now);
    expect(quote).toMatchObject({ ...price, priorityMeeting: false, proposalTarget: 5, requiresIdentityVerification: false });
    const claims = verifyPersonalQuote(quote.quoteToken, email, token, code);
    expect(claims.verifiedSingleId).toBeNull();
    expect(() => verifyPersonalQuote(quote.quoteToken, email)).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "another-proof")).toThrow();
    expect(db.select).toHaveBeenCalledOnce();
  });
  it.each(publicPrices)("$code public credit does not invent paid membership or Plus for free-access history", async ({ code, ...price }) => {
    const db = installMember({ ...profile, paymentRef: "free_access_token" }, paidPlus);
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now);
    expect(quote).toMatchObject({ ...price, priorityMeeting: false, proposalTarget: 5, requiresIdentityVerification: false });
    const claims = verifyPersonalQuote(quote.quoteToken, email, token, code);
    expect(claims.verifiedSingleId).toBe(7);
    const values = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    db.insert = vi.fn(() => ({ values })) as any;
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", personalToken: token, trackingToken: "a".repeat(64) }, now)).resolves.toEqual(expect.any(String));
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: price.amountAgorot, verifiedSingleId: 7, priorityMeeting: false, proposalTarget: 5 }));
    expect(db.insert).toHaveBeenCalledWith(personalMatchmakingOrders);
  });
  it("does not retroactively authorize public credit on historical DATABASE299 claims", async () => {
    const db = installMember({ ...profile, paymentRef: "free_access_token" });
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE299", launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, token, "DATABASE299");
    expect(claims.publicDatabaseCredit).toBe(true);
    const historical = { ...claims }; delete historical.publicDatabaseCredit;
    const original = verifyPersonalQuote(signPersonalQuote(historical), email, token, "DATABASE299");
    await expect(preparePersonalMatchmakingOrder(original, { email, fullName: "Synthetic QA", personalToken: token, trackingToken: "a".repeat(64) }, now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(() => verifyPersonalQuote(signPersonalQuote({ ...claims, version: "different-policy" }), email, token, "DATABASE299")).toThrow();
  });
  it.each(publicPrices.flatMap(({ code }) => [
    new Error("synthetic database unavailable"),
    new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "synthetic query failure" }),
    new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "synthetic unavailable" }),
    new TRPCError({ code: "UNAUTHORIZED", message: "not a permitted identity fallback" }),
  ].map(error => ({ code, error }))))("$code never masks non-FORBIDDEN failure: $error", async ({ code, error }) => {
    mocks.getDb.mockRejectedValueOnce(error);
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now)).rejects.toBe(error);
  });
  it.each(publicPrices)("$code fails closed when member lookup database is unavailable", async ({ code }) => {
    mocks.getDb.mockResolvedValueOnce(null);
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });
  it.each(publicPrices)("$code preserves authenticated paid Plus benefits", async ({ code, ...price }) => {
    installMember(profile, paidPlus);
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now);
    expect(quote).toMatchObject({ ...price, proposalTarget: 6, priorityMeeting: true });
    expect(verifyPersonalQuote(quote.quoteToken, email, token, code).verifiedSingleId).toBe(7);
    expect(quote.quoteToken).not.toContain(email); expect(quote.quoteToken).not.toContain(token);
  });
  it.each(["active", "cancelled"])("grants target6 and coordination priority for paid Plus %s entitlement", async billingStatus => {
    installMember(profile, { ...paidPlus, status: billingStatus === "active" ? "active" : "churned", billingStatus, billingCycleEndsAt: now + 10000 });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 6, priorityMeeting: true, amountAgorot: 229500 });
  });
  it.each(["past_due", "pending", "ended"])("does not grant bonus for %s Plus", async billingStatus => {
    installMember(profile, { ...paidPlus, billingStatus });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 5, priorityMeeting: false });
  });
  it("does not grant a paid Plus bonus without a prior paid transaction", async () => {
    installMember(profile, { status: "active", billingStatus: "active" });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 5 });
  });
  it("requires byte-exact bearer ownership when no public coupon was selected", async () => {
    installMember({ ...profile, questionnaireToken: token.toUpperCase() });
    await expect(quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it.each(publicPrices)("$code binds quote to exact buyer, bearer, coupon, policy and authenticated contents", async ({ code }) => {
    installMember(); const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: code, launchRequested: false }, now);
    expect(() => verifyPersonalQuote(quote.quoteToken, "other@example.test", token)).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "other-personal-proof-123")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, token, code === "DATABASE10" ? "CLICK10" : "DATABASE10")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken.slice(0, -8) + "modified", email, token)).toThrow();
  });
  it("expiry permits parsing retry proof but blocks a NEW order before DB writes", async () => {
    const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email);
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) }, quote.expiresAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["DATABASE10", "CLICK10", "CLICK"])("launch-close $code proof stays parseable for retries but cannot prepare a new order", async couponCode => {
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, policy.endsAt - 1);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, couponCode);
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) }, policy.endsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
