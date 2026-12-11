import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { completedPayments, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { calculatePersonalMatchmakingPrice, isPersonalMatchmakingLaunchActive, personalMatchmakingServiceEndsAt, PERSONAL_MATCHMAKING_LAUNCH as policy } from "../shared/personalMatchmakingLaunch";
import { preparePersonalMatchmakingOrder, quotePersonalMatchmaking, verifyPersonalQuote } from "./personalMatchmakingQuote";
const now = policy.startsAt + 12 * 3600000;
const email = "synthetic@example.test", token = "synthetic-proof-123456789";
const profile = { id: 7, email, questionnaireToken: token, isPaid: true, isSeed: false, market: "il", isActive: false, paymentRef: "123456789" };
function installMember(p = profile, plus: any = null, receipt: any = null) {
  const db = { select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === singles ? [p] : table === completedPayments ? receipt ? [receipt] : [] : table === plusPilotMembers ? plus ? [plus] : [] : [] }) }) })), insert: mocks.forbidden, update: mocks.forbidden };
  mocks.getDb.mockResolvedValue(db); return db;
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-personal-quote-test-secret"); vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", ""); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("Click Personal integer policy", () => {
  it.each([[false, false, 255000], [true, false, 229500], [false, true, 225100], [true, true, 202590]])("launch=%s credit=%s yields %s agorot", (launch, credit, expected) => {
    expect(calculatePersonalMatchmakingPrice({ launchRequested: !!launch, databaseCreditRequested: !!credit, verifiedPaidDatabase: true, verifiedPaidPlus: false, now }).amountAgorot).toBe(expected);
  });
  it.each([[policy.startsAt - 1, false], [policy.startsAt, true], [policy.endsAt - 1, true], [policy.endsAt, false]])("checks exclusive Jerusalem boundary %s", (at, active) => expect(isPersonalMatchmakingLaunchActive(Number(at))).toBe(active));
  it("starts three calendar months at actual meeting, handles clamping and DST", () => {
    expect(personalMatchmakingServiceEndsAt(Date.parse("2026-12-08T14:30:00+02:00"))).toBe(Date.parse("2027-03-08T14:30:00+02:00"));
    expect(personalMatchmakingServiceEndsAt(Date.parse("2027-01-31T14:30:00+02:00"))).toBe(Date.parse("2027-04-30T14:30:00+03:00"));
  });
});
describe("Personal quote identity and combined alias", () => {
  it.each(["DATABASE10", "database10", " database10 "])("normalizes %s and applies 10 percent once after credit", async couponCode => {
    installMember();
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode, launchRequested: true }, now);
    expect(quote).toMatchObject({ amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, proposalTarget: 5, requiresIdentityVerification: false });
    expect(verifyPersonalQuote(quote.quoteToken, email, token, couponCode)).toMatchObject({ amountAgorot: 202590, verifiedSingleId: 7 });
    expect(quote.quoteToken).not.toContain(email); expect(quote.quoteToken).not.toContain(token);
  });
  it("DATABASE299 still requires ownership proof for a typed email", async () => {
    const couponCode = "DATABASE299";
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, now);
    expect(quote).toMatchObject({ requiresIdentityVerification: true, quoteToken: "", databaseCreditAgorot: 0, proposalTarget: 5, priorityMeeting: false });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["DATABASE10", "database10", " database10 "])("issues public %s without a token or membership lookup", async couponCode => {
    const quote = await quotePersonalMatchmaking({ email, couponCode, launchRequested: false }, now);
    expect(quote).toMatchObject({ amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, launchActive: true, requiresIdentityVerification: false, proposalTarget: 5, priorityMeeting: false });
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, couponCode)).toMatchObject({ verifiedSingleId: null, amountAgorot: 202590, version: "click-personal-20261208-v1" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([policy.startsAt, policy.endsAt - 1])("allows public DATABASE10 only inside the original launch boundary %s", async at => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, at);
    expect(quote).toMatchObject({ amountAgorot: 202590, requiresIdentityVerification: false });
    expect(quote.expiresAt).toBeLessThanOrEqual(policy.endsAt);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("allows anonymous launch and base quotes without checking typed email membership", async () => {
    expect(await quotePersonalMatchmaking({ email, launchRequested: true }, now)).toMatchObject({ amountAgorot: 229500, priorityMeeting: false, proposalTarget: 5 });
    expect(await quotePersonalMatchmaking({ email, launchRequested: false }, now)).toMatchObject({ amountAgorot: 255000 });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("DATABASE299 combines only when launch explicitly requested", async () => {
    installMember();
    expect(await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE299", launchRequested: false }, now)).toMatchObject({ amountAgorot: 225100, launchDiscountAgorot: 0 });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE299", launchRequested: true }, now)).toMatchObject({ amountAgorot: 202590 });
  });
  it.each([policy.startsAt - 1, policy.endsAt, policy.endsAt + 1])("DATABASE10 expires without credit-only downgrade at %s", async at => {
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: false }, at)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("rejects other codes instead of stacking", async () => {
    await expect(quotePersonalMatchmaking({ email, couponCode: "SAVE10", launchRequested: true }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("grants public credit, not paid database or Plus privileges, to free-access history", async () => {
    const db = installMember({ ...profile, paymentRef: "free_access_token" }, { status: "active", billingStatus: "active", lastPaymentAt: now, lastPaymentTransactionId: "123456789" });
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: false }, now);
    expect(quote).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5, requiresIdentityVerification: false });
    const claims = verifyPersonalQuote(quote.quoteToken, email, token);
    expect(claims.verifiedSingleId).toBe(7);
    const values = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    db.insert = vi.fn(() => ({ values })) as any;
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", personalToken: token, trackingToken: "a".repeat(64) }, now)).resolves.toEqual(expect.any(String));
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: 202590, verifiedSingleId: 7, priorityMeeting: false, proposalTarget: 5 }));
    expect(db.insert).toHaveBeenCalledWith(personalMatchmakingOrders);
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE299", launchRequested: true }, now)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it.each([
    { ...profile, questionnaireToken: token.toUpperCase() },
    { ...profile, email: "someone-else@example.test" },
    { ...profile, isPaid: false, paymentRef: "" },
    { ...profile, isSeed: true },
    { ...profile, market: "other" },
  ])("allows public promotion for an ineligible bearer without leaking profile or Plus privileges", async p => {
    installMember(p, { status: "active", billingStatus: "active", lastPaymentAt: now, lastPaymentTransactionId: "123456789" });
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: false }, now);
    expect(quote).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5, requiresIdentityVerification: false });
    expect(verifyPersonalQuote(quote.quoteToken, email, token)).toMatchObject({ verifiedSingleId: null });
    expect(() => verifyPersonalQuote(quote.quoteToken, email)).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "another-proof")).toThrow();
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE299", launchRequested: false }, now)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).toHaveBeenCalledTimes(2);
  });
  it.each([
    new Error("synthetic database unavailable"),
    new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "synthetic query failure" }),
    new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "synthetic unavailable" }),
  ])("never converts infrastructure errors to a public bearer fallback: %s", async error => {
    mocks.getDb.mockRejectedValueOnce(error);
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: false }, now)).rejects.toBe(error);
  });
  it("fails closed when the member lookup database is unavailable", async () => {
    mocks.getDb.mockResolvedValueOnce(null);
    await expect(quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: false }, now)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });
  it.each(["active", "cancelled"])("grants target6 and coordination priority for paid Plus %s entitlement", async billingStatus => {
    installMember(profile, { status: billingStatus === "active" ? "active" : "churned", billingStatus, billingCycleEndsAt: now + 10000, lastPaymentAt: now - 1000, lastPaymentTransactionId: "123456789" });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 6, priorityMeeting: true, amountAgorot: 229500 });
  });
  it.each(["past_due", "pending", "ended"])("does not grant bonus for %s Plus", async billingStatus => {
    installMember(profile, { status: "active", billingStatus, lastPaymentAt: now, lastPaymentTransactionId: "123456789" });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 5, priorityMeeting: false });
  });
  it("does not grant a paid Plus bonus without a prior paid transaction", async () => {
    installMember(profile, { status: "active", billingStatus: "active" });
    expect(await quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).toMatchObject({ proposalTarget: 5 });
  });
  it("requires byte-exact personal bearer ownership even on a case-insensitive DB", async () => {
    installMember({ ...profile, questionnaireToken: token.toUpperCase() });
    await expect(quotePersonalMatchmaking({ email, personalToken: token, launchRequested: true }, now)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("binds quote to exact buyer, personal proof, coupon and authenticated contents", async () => {
    installMember(); const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "DATABASE10", launchRequested: true }, now);
    expect(() => verifyPersonalQuote(quote.quoteToken, "other@example.test", token)).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "other-personal-proof-123")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, token, "CLICK10")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken.slice(0, -8) + "modified", email, token)).toThrow();
  });
  it("expiry permits parsing retry proof but blocks a NEW order before DB writes", async () => {
    const quote = await quotePersonalMatchmaking({ email, launchRequested: true }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email);
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) }, quote.expiresAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("public credit is window-bound and never grants Plus in the price calculator", () => {
    const price = (at: number) => calculatePersonalMatchmakingPrice({ launchRequested: true, databaseCreditRequested: true, publicLaunchCredit: true, verifiedPaidDatabase: false, verifiedPaidPlus: true, now: at });
    expect(price(now)).toMatchObject({ amountAgorot: 202590, priorityMeeting: false, proposalTarget: 5 });
    expect(price(policy.startsAt - 1)).toMatchObject({ amountAgorot: 255000, databaseCreditAgorot: 0 });
    expect(price(policy.endsAt)).toMatchObject({ amountAgorot: 255000, databaseCreditAgorot: 0 });
  });
  it("launch-close public proof stays parseable for retries but cannot prepare a new order", async () => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE10", launchRequested: false }, policy.endsAt - 1);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE10");
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) }, policy.endsAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
