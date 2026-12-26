import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), db: vi.fn(), eligibility: vi.fn() }));
vi.mock("./outageRecovery", () => ({ readOutagePromotion: mocks.read }));
vi.mock("./db", () => ({ getDb: mocks.db }));
vi.mock("./sessionUpgradeOffers", () => ({ getSessionUpgradeEligibility: mocks.eligibility, assertSessionUpgradeEligibility: vi.fn() }));
import { calculateOutageRecoveryPrice, isOutagePriceCode, validOutagePriceWindow, validateOutageRecoveryPrice } from "./outageRecoveryPricing";
import { quotePersonalMatchmaking, verifyPersonalQuote, signPersonalQuote, preparePersonalMatchmakingOrder } from "./personalMatchmakingQuote";
const start = Date.parse("2026-12-27T10:00:00+02:00");
const end = Date.parse("2026-12-30T00:00:00+02:00");
const email = "synthetic-outage@example.test";
const active = { active: true, startedAt: start, endsAt: end, pricingPolicy: "base_only" };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.JWT_SECRET = "synthetic-outage-only-secret-for-tests-32";
  mocks.read.mockResolvedValue(active);
  mocks.db.mockResolvedValue(null);
  mocks.eligibility.mockResolvedValue({ sessionPaid: false, paidDatabase: false, hasClick: false, sessionPaidAt: null });
});
describe("exact outage recovery prices", () => {
  it.each([[29900,23920],[14900,11920],[24900,19920],[336000,268800],[480000,384000],[255000,204000],[50000,40000],[1990,1592],[39900,31920]])("calculates %i agorot without whole-shekel rounding", (base, amount) => {
    expect(calculateOutageRecoveryPrice(base).amountAgorot).toBe(amount);
  });
  it.each([[0,204000],[29900,180080],[50000,164000],[80000,140000]])("20%% replaces existing 10%% after a verified credit of %i", (credit, amount) => {
    expect(calculateOutageRecoveryPrice(255000,credit)).toMatchObject({ amountAgorot: amount, creditAgorot: credit });
  });
  it.each([[0,0],[-1,0],[100,100],[100,-1],[1.5,0],[100,NaN],[NaN,0]])("rejects invalid internal price %s / %s", (base, credit) => {
    expect(() => calculateOutageRecoveryPrice(base,credit)).toThrow();
  });
  it("only recognizes the exact case-insensitive code", () => {
    expect(isOutagePriceCode(" love20 ")).toBe(true);
    for (const code of ["LOVE20+CLICK10","CLICK10","TEST1","LOVE200"]) expect(isOutagePriceCode(code)).toBe(false);
  });
  it("uses one global exclusive Tuesday deadline", () => {
    const marker = { startedAt:start, endsAt:end, creditKind:"none" as const, discountPercent:20 as const };
    expect(validOutagePriceWindow(marker,start)).toBe(true);
    expect(validOutagePriceWindow(marker,end-1)).toBe(true);
    expect(validOutagePriceWindow(marker,start-1)).toBe(false);
    expect(validOutagePriceWindow(marker,end)).toBe(false);
    expect(validOutagePriceWindow({...marker,endsAt:end+1},start)).toBe(false);
  });
  it("rejects paused window and unsupported recurring discounts", async () => {
    mocks.read.mockResolvedValue({ ...active, active:false });
    expect(await validateOutageRecoveryPrice({code:"LOVE20",product:"database",now:start})).toMatchObject({valid:false});
    expect(await validateOutageRecoveryPrice({code:"LOVE20",product:"plus",now:start})).toMatchObject({valid:false});
    expect(await validateOutageRecoveryPrice({code:"LOVE20",product:"bundle_tubav",now:start})).toMatchObject({valid:false});
  });
  it("returns an exact fixed price for advisory coupon validation", async () => {
    expect(await validateOutageRecoveryPrice({code:"LOVE20",product:"database",now:start})).toMatchObject({valid:true,fixedPrice:239.2,discountPercent:20});
  });
});
describe("real signed Click quote", () => {
  it("signs the independent 20% quote, not the launch", async () => {
    const quote = await quotePersonalMatchmaking({email,couponCode:"LOVE20",launchRequested:true},start);
    expect(quote).toMatchObject({amountAgorot:204000,databaseCreditAgorot:0,launchDiscountAgorot:51000,launchActive:false,proposalTarget:5,priorityMeeting:false});
    const claims = verifyPersonalQuote(quote.quoteToken,email,undefined,"LOVE20");
    expect(claims.outageRecovery).toMatchObject({startedAt:start,endsAt:end,creditKind:"none",discountPercent:20});
    expect(claims.clickDecemberDiscountAgorot).toBeUndefined();
    expect(() => verifyPersonalQuote(quote.quoteToken,"other@example.test",undefined,"LOVE20")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken,email,undefined,"CLICK10")).toThrow();
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it.each([[true,false,"session",164000],[true,true,"session_database",140000],[false,true,"database",180080]])("applies approved verified credit policy for %s/%s", async (sessionPaid,paidDatabase,kind,amount) => {
    mocks.read.mockResolvedValue({...active,pricingPolicy:"after_verified_credit"});
    mocks.eligibility.mockResolvedValue({sessionPaid,paidDatabase,hasClick:false,sessionPaidAt:start-1000});
    const quote = await quotePersonalMatchmaking({email,couponCode:"LOVE20",launchRequested:false},start);
    expect(quote.amountAgorot).toBe(amount);
    expect(verifyPersonalQuote(quote.quoteToken,email).outageRecovery?.creditKind).toBe(kind);
  });
  it("does not infer credits from a typed email with no paid proof", async () => {
    mocks.read.mockResolvedValue({...active,pricingPolicy:"after_verified_credit"});
    const quote = await quotePersonalMatchmaking({email,couponCode:"LOVE20",launchRequested:false},start);
    expect(quote).toMatchObject({amountAgorot:204000,databaseCreditAgorot:0});
  });
  it("does not change an old coupon or immutable old quote", async () => {
    const quote = await quotePersonalMatchmaking({email,couponCode:"DATABASE299",launchRequested:false},start);
    expect(quote.amountAgorot).toBe(225100);
    expect(verifyPersonalQuote(quote.quoteToken,email).outageRecovery).toBeUndefined();
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("rejects signed but malformed recovery claims and stacked markers", async () => {
    const quote = await quotePersonalMatchmaking({email,couponCode:"LOVE20",launchRequested:false},start);
    const claims = verifyPersonalQuote(quote.quoteToken,email);
    for (const change of [{amountAgorot:203999},{launchActive:true},{proposalTarget:6},{publicDatabaseCredit:true},{clickDecemberDiscountAgorot:25500},{outageRecovery:undefined},{expiresAt:end+1},{outageRecovery:{...claims.outageRecovery!,endsAt:end+1}}]) {
      expect(() => verifyPersonalQuote(signPersonalQuote({...claims,...change}),email)).toThrow();
    }
  });
  it("rechecks active window before a NEW order and leaves expired replay readable", async () => {
    const quote = await quotePersonalMatchmaking({email,couponCode:"LOVE20",launchRequested:false},end-1);
    const claims = verifyPersonalQuote(quote.quoteToken,email);
    mocks.read.mockResolvedValue({...active,active:false});
    expect(verifyPersonalQuote(quote.quoteToken,email).amountAgorot).toBe(204000);
    await expect(preparePersonalMatchmakingOrder(claims,{email,fullName:"Synthetic QA",trackingToken:"a".repeat(64)},end)).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.db).not.toHaveBeenCalled();
  });
});
