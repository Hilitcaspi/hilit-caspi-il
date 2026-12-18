import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({ forbidden: vi.fn(() => { throw new Error("No real database, provider, or messaging effects allowed"); }) }));
vi.mock("./db", () => ({ getDb: mocks.forbidden, resetDb: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./growPayment", () => ({ createPaymentProcess: mocks.forbidden }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./storage", () => ({ storagePut: mocks.forbidden }));

import { appRouter } from "./routers";
import { calculatePersonalMatchmakingPrice, isPersonalMatchmakingClickDecemberActive, isPersonalMatchmakingLaunchActive,
  PERSONAL_MATCHMAKING_CLICK_DECEMBER as december, PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT,
  PERSONAL_MATCHMAKING_LAUNCH as launch } from "../shared/personalMatchmakingLaunch";
import { preparePersonalMatchmakingOrder, quotePersonalMatchmaking, signPersonalQuote, verifyPersonalQuote } from "./personalMatchmakingQuote";

const email = "click-december-qa@example.invalid";
const dec18 = Date.parse("2026-12-18T14:00:00+02:00");
const dec31 = Date.parse("2026-12-31T12:00:00+02:00");
const jan1 = Date.parse("2027-01-01T00:00:00+02:00");
const aliases = ["CLICK10", "CLICK", " click10 ", " cLiCk "];
const context = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
const caller = () => appRouter.createCaller(context);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "synthetic-click-december-secret-20261218");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.spyOn(Date, "now").mockReturnValue(dec18);
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("independent December CLICK-only restoration", () => {
  it("keeps the original launch/version fixed and uses an exclusive Jerusalem year-end boundary", () => {
    expect(launch.endsAt).toBe(Date.parse("2026-12-15T00:00:00+02:00"));
    expect(launch.policyVersion).toBe("click-personal-20261208-v1");
    expect(december.endsAt).toBe(jan1);
    expect(PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT).toBe("סוף יום חמישי, 31.12.2026, לפי שעון ישראל");
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "long" }).format(jan1 - 1)).toBe("Thursday");
    for (const at of [dec18, dec31, jan1 - 1]) {
      expect(isPersonalMatchmakingClickDecemberActive(at)).toBe(true);
      expect(isPersonalMatchmakingLaunchActive(at)).toBe(false);
    }
    for (const at of [december.startsAt - 1, jan1, jan1 + 1]) expect(isPersonalMatchmakingClickDecemberActive(at)).toBe(false);
  });
  it.each(aliases.flatMap(code => [december.startsAt, dec18, dec31, jan1 - 1].map(at => ({ code, at }))))(
    "issues real $code quote at $at without any membership/email-verification gate", async ({ code, at }) => {
      // launchRequested=true is the existing browser input for both CLICK aliases.
      const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: true }, at);
      expect(quote).toMatchObject({ amountAgorot: 229500, baseAgorot: 255000, databaseCreditAgorot: 0,
        launchDiscountAgorot: 25500, launchActive: false, priorityMeeting: false, proposalTarget: 5, requiresIdentityVerification: false });
      expect(quote.expiresAt).toBe(Math.min(at + launch.quoteTtlMs, jan1));
      for (const alias of aliases) expect(verifyPersonalQuote(quote.quoteToken, email, undefined, alias)).toMatchObject({
        couponCode: "CLICK10", clickDecemberDiscountAgorot: 25500, verifiedSingleId: null,
        amountAgorot: 229500, version: launch.policyVersion, issuedAt: at, expiresAt: quote.expiresAt,
      });
    }
  );
  it.each(aliases.flatMap(code => [jan1, jan1 + 1].map(at => ({ code, at }))))("rejects new $code quotes at $at", async ({ code, at }) => {
    await expect(quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, at)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it.each([dec18, dec31, jan1 - 1, jan1])("never reopens DATABASE10, DATABASE299+launch, or bare launch intent at %s", async at => {
    for (const input of [{ couponCode: "DATABASE10", launchRequested: false }, { couponCode: "DATABASE299", launchRequested: true }, { launchRequested: true }]) {
      await expect(quotePersonalMatchmaking({ email, ...input }, at)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    expect(await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: false }, at)).toMatchObject({
      amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, launchActive: false, priorityMeeting: false, proposalTarget: 5,
    });
    expect(await quotePersonalMatchmaking({ email, launchRequested: false }, at)).toMatchObject({ amountAgorot: 255000 });
  });
  it("does not let trusted Plus evidence or database credit inherit the restored code window", () => {
    const common = { launchRequested: true, verifiedPaidDatabase: true, verifiedPaidPlus: true, now: dec18 };
    expect(calculatePersonalMatchmakingPrice({ ...common, databaseCreditRequested: false, clickDecemberRequested: true })).toMatchObject({
      amountAgorot: 229500, priorityMeeting: false, proposalTarget: 5, launchActive: false,
    });
    expect(calculatePersonalMatchmakingPrice({ ...common, databaseCreditRequested: true, publicDatabaseCredit: true, clickDecemberRequested: true })).toMatchObject({
      amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, priorityMeeting: false, proposalTarget: 5, launchActive: false,
    });
  });
  it.each([dec18, jan1 - 1])("authenticates buyer, bearer, code, ciphertext and exact separate-discount claims at %s", async at => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK", launchRequested: false }, at);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "CLICK10");
    expect(() => verifyPersonalQuote(quote.quoteToken, "someone-else@example.invalid", undefined, "CLICK10")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "synthetic-wrong-bearer", "CLICK10")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE10")).toThrow();
    const parts = quote.quoteToken.split("."); const ciphertext = Buffer.from(parts[3], "base64url"); ciphertext[0] ^= 1; parts[3] = ciphertext.toString("base64url");
    expect(() => verifyPersonalQuote(parts.join("."), email, undefined, "CLICK10")).toThrow();
    for (const change of [
      { clickDecemberDiscountAgorot: undefined }, { clickDecemberDiscountAgorot: 1 }, { couponCode: "DATABASE10" },
      { databaseCreditAgorot: 29900 }, { amountAgorot: 202590 }, { launchActive: true }, { priorityMeeting: true },
      { proposalTarget: 6 as const }, { publicDatabaseCredit: true }, { sessionUpgradeCreditAgorot: 50000 },
      { sessionUpgradeDiscountAgorot: 20500 }, { issuedAt: december.startsAt - 1 }, { expiresAt: jan1 + 1 },
    ]) expect(() => verifyPersonalQuote(signPersonalQuote({ ...claims, ...change }), email)).toThrow();
  });
  it.each(["ttl", "year-end"])("keeps %s-expired proof parseable for replay, but blocks every new order before DB/provider", async boundary => {
    const at = boundary === "year-end" ? jan1 - 1 : dec18;
    const quote = await quotePersonalMatchmaking({ email, couponCode: "CLICK10", launchRequested: false }, at);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "CLICK");
    await expect(preparePersonalMatchmakingOrder(claims, { email, fullName: "Synthetic QA", trackingToken: "a".repeat(64) }, quote.expiresAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(verifyPersonalQuote(quote.quoteToken, email, undefined, "CLICK").amountAgorot).toBe(229500);
  });
});

describe("actual coupons.validate route, no generic coupon row or email gate", () => {
  it.each(aliases.flatMap(code => [dec18, dec31, jan1 - 1].map(at => ({ code, at }))))("validates $code at $at without an email or personal token", async ({ code, at }) => {
    vi.mocked(Date.now).mockReturnValue(at);
    expect(await caller().coupons.validate({ code, product: "personal_matchmaking" })).toMatchObject({ valid: true, code: "CLICK10", discountPercent: 10, fixedPrice: 2295 });
  });
  it.each(aliases.flatMap(code => [jan1, jan1 + 1].map(at => ({ code, at }))))("rejects expired $code at $at without querying a potentially stale generic row", async ({ code, at }) => {
    vi.mocked(Date.now).mockReturnValue(at);
    expect(await caller().coupons.validate({ code, product: "personal_matchmaking" })).toMatchObject({ valid: false });
  });
  it.each([undefined, "database", "guide", "course", "session", "coaching", "coaching_mas", "plus", "match_boost", "bundle_november", "live_october", "personal_matchmaking_us"])("blocks both CLICK aliases on product %s", async product => {
    for (const code of aliases) expect(await caller().coupons.validate({ code, product })).toMatchObject({ valid: false });
  });
  it.each([dec18, dec31, jan1 - 1, jan1])("keeps DATABASE10 expired at %s regardless of typed identity", async at => {
    vi.mocked(Date.now).mockReturnValue(at);
    expect(await caller().coupons.validate({ code: " database10 ", product: "personal_matchmaking", email, personalToken: "synthetic-stale-proof" })).toMatchObject({ valid: false });
  });
});

describe("code-specific landing and checkout deadline wiring", () => {
  it("uses the December label only for CLICK, gates the old launch by time and never advertises restored Plus", () => {
    const page = readFileSync(new URL("../client/src/pages/PersonalMatchmakingSales.tsx", import.meta.url), "utf8");
    const wallet = readFileSync(new URL("../client/src/components/GrowWallet.tsx", import.meta.url), "utf8");
    expect(page).toContain('const memberLaunch = isPersonalMatchmakingLaunchActive()');
    expect(page).toContain('requestedCoupon === "CLICK10" && isPersonalMatchmakingClickDecemberActive()');
    expect(page).toContain("{showLaunchNotice &&");
    const decemberNotice = page.slice(page.indexOf("{clickDecember &&"), page.indexOf("{showLaunchNotice &&"));
    expect(decemberNotice).toContain("PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT");
    expect(decemberNotice).not.toMatch(/DATABASE10|Plus|הטבת השקה/);
    expect(wallet).toContain("10% הנחת CLICK10");
    expect(wallet).toContain("isClickDecemberCoupon ?");
    expect(wallet).toContain("{isPersonalMatchmakingLaunchActive() &&");
    expect(wallet).toContain("{isClickDecemberQuote &&");
    expect(wallet).toContain("PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT");
    expect(wallet).not.toContain("בחירה בהסרת קוד ההשקה");
  });
});
