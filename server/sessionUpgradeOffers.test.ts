import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { growReceiptKey } from "./growPaymentAccounting";
import { getSessionUpgradeEligibility, isSessionUpgradeCoupon, validateSessionUpgradeCoupon } from "./sessionUpgradeOffers";
import { preparePersonalMatchmakingOrder, quotePersonalMatchmaking, signPersonalQuote, verifyPersonalQuote, type PersonalQuoteClaims } from "./personalMatchmakingQuote";
import { recommendedSessionUpgradeCode, SESSION_UPGRADE_OFFERS } from "../shared/sessionUpgradeOffers";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";
import { computeCouponPrice } from "./couponPolicy";

const now = Date.parse("2026-12-17T12:00:00+02:00"), email = "synthetic-upgrade@example.test";
const token = "synthetic-ownership-proof-123456789";
const orderInput = { email, fullName: "Synthetic Upgrade QA", trackingToken: "a".repeat(64) };
function forgedQuote(claims: PersonalQuoteClaims, untrusted: Record<string, unknown>) {
  return signPersonalQuote({ ...claims, ...untrusted });
}
function paid(product = "session", amountAgorot = 50000, overrides: Record<string, unknown> = {}) {
  return { transactionId: "123456789", email, product, amountAgorot, amountSource: "grow", couponCode: null as string | null, paidAt: now - 86400000, ...overrides };
}
function receipt(row: ReturnType<typeof paid>, overrides: Record<string, unknown> = {}) {
  return { receiptKey: growReceiptKey(row.transactionId), product: row.product, amountAgorot: row.amountAgorot,
    state: "verified", category: "provider_confirmed", paidAt: row.paidAt, ...overrides };
}
function harness(ledger: ReturnType<typeof paid>[] = [], receipts = ledger.map(row => receipt(row)), profile: any = null, plus: any = null) {
  const values = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => ({ where: () => {
      const rows = table === completedPayments ? ledger : table === growPaymentReceipts ? receipts : table === singles ? profile ? [profile] : [] : table === plusPilotMembers ? plus ? [plus] : [] : [];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows.slice(0, 1) });
    } }) })),
    insert: vi.fn(() => ({ values })), update: mocks.forbidden, delete: mocks.forbidden, execute: mocks.forbidden,
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, values, ledger, receipts };
}
const database = () => paid("database", 29900, { transactionId: "223456789" });
const click = () => paid("personal_matchmaking", 255000, { transactionId: "323456789" });
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-upgrade-policy-test-secret");
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("read-only verified session upgrade eligibility", () => {
  it("normalizes buyer email, requires exact introductory product, and returns only the journey contract", async () => {
    const h = harness([paid("session", 50000, { email: `  ${email.toUpperCase()}  ` })]);
    expect(await getSessionUpgradeEligibility(` ${email.toUpperCase()} `, now)).toEqual({ sessionPaid: true, paidDatabase: false, hasClick: false, sessionPaidAt: now - 86400000 });
    expect(h.db.insert).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
    expect(h.db.select).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["discounted intro", { amountAgorot: 45000 }], ["coaching at 500", { product: "coaching" }],
    ["course at 500", { product: "course" }], ["estimated", { amountSource: "estimated" }],
    ["test", { couponCode: " TEST1 " }], ["test variant", { couponCode: "test-new" }],
    ["refund/negative ledger", { amountAgorot: -50000 }], ["another email", { email: "other@example.test" }],
    ["missing transaction", { transactionId: "not-provider-proof" }], ["future", { paidAt: now + 1 }],
    ["unpaid timestamp", { paidAt: 0 }],
  ])("does not treat %s as an eligible paid introductory session", async (_name, change) => {
    const h = harness([paid("session", 50000, change)]);
    expect(await getSessionUpgradeEligibility(email, now)).toMatchObject({ sessionPaid: false, sessionPaidAt: null });
    expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each([
    { state: "notification_only" }, { state: "review" }, { state: "duplicate_existing" },
    { category: "test_checkout" }, { category: "provider_mismatch" }, { product: "coaching" },
    { amountAgorot: 49900 }, { receiptKey: "wrong-transaction" }, { paidAt: now + 1 }, { paidAt: 0 },
  ])("rejects pending/review/test/mismatched receipt %j", async change => {
    const row = paid(); harness([row], [receipt(row, change)]);
    expect(await getSessionUpgradeEligibility(email, now)).toMatchObject({ sessionPaid: false });
  });
  it("does not accept a paid ledger without independently verified receipt", async () => {
    harness([paid()], []); expect(await getSessionUpgradeEligibility(email, now)).toMatchObject({ sessionPaid: false });
  });
  it("does not infer paid database from DNA, signup, or free-access isPaid profile", async () => {
    harness([paid()], undefined, { id: 7, email, isPaid: true, paymentRef: "free_access_token", questionnaireToken: token });
    expect(await getSessionUpgradeEligibility(email, now)).toMatchObject({ sessionPaid: true, paidDatabase: false });
    const validation = await validateSessionUpgradeCoupon({ code: "MATCH800", product: "personal_matchmaking", email, now });
    expect(validation.valid).toBe(false);
  });
  it.each(["database", "bundle", "bundle_tubav", "bundle_new_year", "bundle_november"])("recognizes actually paid %s with exact corresponding receipt, not a Plus payment", async product => {
    harness([paid(), paid(product, 29900, { transactionId: "223456789" }), paid("plus", 9900, { transactionId: "423456789" })]);
    const result = await getSessionUpgradeEligibility(email, now);
    expect(result).toMatchObject({ sessionPaid: true, paidDatabase: true });
    expect(recommendedSessionUpgradeCode(result)).toBe("MATCH800");
  });
  it("ignores estimated, test, and pending database purchases", async () => {
    const intro = paid(), db = database();
    harness([intro, { ...db, amountSource: "estimated" }, { ...db, couponCode: "TEST1" }, db], [receipt(intro), receipt(db, { state: "notification_only" })]);
    expect(await getSessionUpgradeEligibility(email, now)).toMatchObject({ sessionPaid: true, paidDatabase: false });
  });
  it("reports verified Click independently and suppresses upgrade recommendations", async () => {
    harness([paid(), database(), click()]);
    const result = await getSessionUpgradeEligibility(email, now);
    expect(result).toMatchObject({ sessionPaid: true, paidDatabase: true, hasClick: true });
    expect(recommendedSessionUpgradeCode(result)).toBeNull();
  });
  it("returns earliest valid exact-500 purchase without counting discounted sessions", async () => {
    const first = paid("session", 50000, { transactionId: "123456788", paidAt: now - 172800000 });
    harness([paid(), first, paid("session", 45000, { transactionId: "123456787", paidAt: now - 259200000 })]);
    expect((await getSessionUpgradeEligibility(email, now)).sessionPaidAt).toBe(first.paidAt);
  });
  it("does not lookup malformed email or time and fails closed on database errors", async () => {
    expect(await getSessionUpgradeEligibility("not-email", now)).toMatchObject({ sessionPaid: false });
    expect(await getSessionUpgradeEligibility(email, NaN)).toMatchObject({ sessionPaid: false });
    expect(mocks.getDb).not.toHaveBeenCalled();
    mocks.getDb.mockResolvedValue(null);
    await expect(getSessionUpgradeEligibility(email, now)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    mocks.getDb.mockRejectedValue(new Error("synthetic database failure with private details"));
    await expect(getSessionUpgradeEligibility(email, now)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לאמת כרגע את הזכאות להטבת השדרוג" });
  });
});

describe("real upgrade quote and encrypted proof", () => {
  it.each([
    { code: "MATCH500", rows: () => [paid()], credit: 50000, discount: 20500, amount: 184500 },
    { code: "MATCH800", rows: () => [paid(), database()], credit: 80000, discount: 17500, amount: 157500 },
  ])("quotes $code at exact $amount after launch cutoff, with no mail gate or identity grant", async ({ code, rows, credit, discount, amount }) => {
    const h = harness(rows());
    const quote = await quotePersonalMatchmaking({ email: ` ${email.toUpperCase()} `, couponCode: code.toLowerCase(), launchRequested: false }, now);
    expect(quote).toMatchObject({ amountAgorot: amount, baseAgorot: 255000, databaseCreditAgorot: credit, launchDiscountAgorot: discount,
      proposalTarget: 5, priorityMeeting: false, launchActive: false, requiresIdentityVerification: false, expiresAt: now + 900000 });
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    expect(claims).toMatchObject({ couponCode: code, sessionUpgradeCreditAgorot: credit, sessionUpgradeDiscountAgorot: discount,
      amountAgorot: amount, verifiedSingleId: null, version: PERSONAL_MATCHMAKING_LAUNCH.policyVersion });
    const offer = SESSION_UPGRADE_OFFERS[code as keyof typeof SESSION_UPGRADE_OFFERS];
    expect(offer.discountPercent).toBe(10);
    expect(discount).toBe((255000 - credit) * offer.discountPercent / 100);
    expect(claims.baseAgorot - claims.databaseCreditAgorot - claims.launchDiscountAgorot).toBe(amount);
    expect(quote.quoteToken).not.toContain(email);
    await preparePersonalMatchmakingOrder(claims, orderInput, now);
    expect(h.db.insert).toHaveBeenCalledWith(personalMatchmakingOrders);
    expect(h.values).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: amount, databaseCreditAgorot: credit,
      launchDiscountAgorot: discount, launchActive: false, verifiedSingleId: null, priorityMeeting: false }));
  });
  it("preserves explicitly chosen MATCH500 even when MATCH800 is recommended", async () => {
    harness([paid(), database()]);
    expect((await quotePersonalMatchmaking({ email, couponCode: "MATCH500", launchRequested: false }, now)).amountAgorot).toBe(184500);
  });
  it.each(["MATCH500", "MATCH800"])("rejects stacking %s with launch, DATABASE299, or other coupons", async code => {
    const h = harness([paid(), database()]);
    await expect(quotePersonalMatchmaking({ email, couponCode: code, launchRequested: true }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(quotePersonalMatchmaking({ email, couponCode: `${code},DATABASE299`, launchRequested: false }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(quotePersonalMatchmaking({ email, couponCode: `${code}+MEET10`, launchRequested: false }, now)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each([["MATCH500", []], ["MATCH800", [paid()]], ["MATCH800", [database()]], ["MATCH500", [paid(), click()]]] as const)("rejects %s when paid introductory/database evidence is incomplete or Click exists", async (code, rows) => {
    harness(Array.from(rows));
    await expect(quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("stale optional personal bearer never borrows profile or Plus identity from paid email evidence", async () => {
    harness([paid(), database()], undefined, null);
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "MATCH800", launchRequested: false }, now);
    expect(verifyPersonalQuote(quote.quoteToken, email, token, "MATCH800")).toMatchObject({ verifiedSingleId: null, priorityMeeting: false, proposalTarget: 5 });
    expect(() => verifyPersonalQuote(quote.quoteToken, email, "wrong-proof", "MATCH800")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, "other@example.test", token, "MATCH800")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken, email, token, "MATCH500")).toThrow();
    expect(() => verifyPersonalQuote(quote.quoteToken.slice(0, -8) + "modified", email, token, "MATCH800")).toThrow();
  });
  it("preserves proven Plus only with its byte-exact personal identity and original launch boundary", async () => {
    const at = PERSONAL_MATCHMAKING_LAUNCH.startsAt + 10000;
    const rows = [paid("session", 50000, { paidAt: at - 1000 }), paid("database", 29900, { transactionId: "223456789", paidAt: at - 1000 })];
    const profile = { id: 7, email, questionnaireToken: token, isPaid: true, isSeed: false, market: "il", paymentRef: "223456789" };
    const plus = { status: "active", billingStatus: "active", lastPaymentAt: at - 1000, lastPaymentTransactionId: "223456788" };
    harness(rows, undefined, profile, plus);
    const quote = await quotePersonalMatchmaking({ email, personalToken: token, couponCode: "MATCH800", launchRequested: false }, at);
    expect(quote).toMatchObject({ amountAgorot: 157500, launchDiscountAgorot: 17500, launchActive: false,
      proposalTarget: 6, priorityMeeting: true, expiresAt: at + PERSONAL_MATCHMAKING_LAUNCH.quoteTtlMs });
    expect(verifyPersonalQuote(quote.quoteToken, email, token, "MATCH800").verifiedSingleId).toBe(7);
  });
  it("revalidates eligibility before a NEW immutable order and never writes after evidence is revoked", async () => {
    const h = harness([paid(), database()]);
    const quote = await quotePersonalMatchmaking({ email, couponCode: "MATCH800", launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "MATCH800");
    h.receipts[1].state = "review";
    await expect(preparePersonalMatchmakingOrder(claims, orderInput, now + 1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("existing quote stays parseable for replay after expiry/evidence change, while a new order is forbidden", async () => {
    const h = harness([paid()]);
    const quote = await quotePersonalMatchmaking({ email, couponCode: "MATCH500", launchRequested: false }, now);
    h.receipts[0].state = "review"; mocks.getDb.mockClear();
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "MATCH500");
    expect(claims.amountAgorot).toBe(184500); expect(mocks.getDb).not.toHaveBeenCalled();
    await expect(preparePersonalMatchmakingOrder(claims, orderInput, quote.expiresAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it("does not accept malformed signed upgrade price or disguise an upgrade claim as legacy DATABASE299", async () => {
    harness([paid(), database()]);
    const quote = await quotePersonalMatchmaking({ email, couponCode: "MATCH800", launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "MATCH800");
    for (const change of [{ sessionUpgradeCreditAgorot: undefined }, { sessionUpgradeCreditAgorot: 79900 }, { amountAgorot: 175100 },
      { databaseCreditAgorot: 29900 }, { baseAgorot: 255100 }, { launchActive: true }, { launchActive: undefined },
      { launchActive: 0 }, { publicDatabaseCredit: true }, { publicDatabaseCredit: "true" }, { launchDiscountAgorot: 100 },
      { sessionUpgradeDiscountAgorot: undefined }, { sessionUpgradeDiscountAgorot: null }, { sessionUpgradeDiscountAgorot: 0 },
      { sessionUpgradeDiscountAgorot: 20500 }, { launchDiscountAgorot: 20500, amountAgorot: 154500 },
      { sessionUpgradeDiscountAgorot: 20500, launchDiscountAgorot: 20500, amountAgorot: 154500 },
      { amountAgorot: 175000, launchDiscountAgorot: 0 }, { amountAgorot: 175000 }, { launchDiscountAgorot: 0 },
      { couponCode: "MATCH500" }, { couponCode: "DATABASE299" }]) {
      expect(() => verifyPersonalQuote(forgedQuote(claims, change), email)).toThrow();
    }
  });
  it.each([
    { code: "MATCH500", credit: 50000, amount: 205000 },
    { code: "MATCH800", credit: 80000, amount: 175000 },
  ])("accepts only exact legacy $code signed pricing without a new marker and never reprices replay", async ({ code, credit, amount }) => {
    const h = harness([paid(), database()]);
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now);
    const current = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    const { sessionUpgradeDiscountAgorot: _discount, ...old } = current;
    const legacy = { ...old, amountAgorot: amount, launchDiscountAgorot: 0 };
    const signed = signPersonalQuote(legacy);
    h.receipts[0].state = "review"; mocks.getDb.mockClear();
    expect(verifyPersonalQuote(signed, email, undefined, code)).toEqual(legacy);
    expect(legacy).not.toHaveProperty("sessionUpgradeDiscountAgorot");
    expect(legacy).toMatchObject({ databaseCreditAgorot: credit, sessionUpgradeCreditAgorot: credit, launchActive: false });
    expect(legacy.baseAgorot - legacy.databaseCreditAgorot - legacy.launchDiscountAgorot).toBe(amount);
    expect(mocks.getDb).not.toHaveBeenCalled();
    for (const change of [{ sessionUpgradeCreditAgorot: undefined }, { amountAgorot: amount - 1 },
      { amountAgorot: current.amountAgorot }, { launchDiscountAgorot: current.launchDiscountAgorot },
      { amountAgorot: current.amountAgorot, launchDiscountAgorot: current.launchDiscountAgorot },
      { sessionUpgradeDiscountAgorot: current.sessionUpgradeDiscountAgorot }, { sessionUpgradeDiscountAgorot: 0 },
      { sessionUpgradeDiscountAgorot: null }, { launchActive: true }, { publicDatabaseCredit: true }]) {
      expect(() => verifyPersonalQuote(forgedQuote(legacy, change), email)).toThrow();
    }
    await expect(preparePersonalMatchmakingOrder(legacy, orderInput, quote.expiresAt)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each(["MATCH500", "MATCH800"])("never stacks %s with input.launchRequested even inside the former launch window", async code => {
    await expect(quotePersonalMatchmaking({ email, couponCode: code, launchRequested: true }, PERSONAL_MATCHMAKING_LAUNCH.startsAt + 1)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["", "CLICK10", "DATABASE10", "DATABASE299"])("rejects either upgrade marker on unrelated %s signed quotes", async code => {
    const at = PERSONAL_MATCHMAKING_LAUNCH.startsAt + 1;
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, at);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    for (const change of [{ sessionUpgradeDiscountAgorot: 20500 }, { sessionUpgradeDiscountAgorot: 0 },
      { sessionUpgradeCreditAgorot: 50000 }, { sessionUpgradeCreditAgorot: 50000, sessionUpgradeDiscountAgorot: 20500 }]) {
      expect(() => verifyPersonalQuote(signPersonalQuote({ ...claims, ...change }), email)).toThrow();
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["CLICK10", "DATABASE10"])("keeps unrelated expired %s signed quote parseable for replay but cannot create a new order", async code => {
    const at = PERSONAL_MATCHMAKING_LAUNCH.startsAt + 1;
    const quote = await quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, at);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, code);
    expect(claims).toMatchObject({ launchActive: true, version: "click-personal-20261208-v1" });
    expect(claims).not.toHaveProperty("sessionUpgradeCreditAgorot");
    expect(claims).not.toHaveProperty("sessionUpgradeDiscountAgorot");
    await expect(preparePersonalMatchmakingOrder(claims, orderInput, now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("legacy DATABASE299 stays public, lookup-free and evergreen; expired CLICK10/DATABASE10 stay closed", async () => {
    const quote = await quotePersonalMatchmaking({ email, couponCode: "DATABASE299", launchRequested: false }, now);
    const claims = verifyPersonalQuote(quote.quoteToken, email, undefined, "DATABASE299");
    expect(claims).toMatchObject({ amountAgorot: 225100, verifiedSingleId: null, publicDatabaseCredit: true });
    expect(claims).not.toHaveProperty("sessionUpgradeCreditAgorot");
    expect(claims).not.toHaveProperty("sessionUpgradeDiscountAgorot");
    expect(verifyPersonalQuote(signPersonalQuote(claims), email)).toEqual(claims);
    for (const code of ["CLICK", "CLICK10", "DATABASE10"]) {
      await expect(quotePersonalMatchmaking({ email, couponCode: code, launchRequested: false }, now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});

describe("parent coupon route integration contract", () => {
  it.each(["MATCH500", "match800", " meet10 "])("recognizes reserved %s before generic coupon row lookup", code => expect(isSessionUpgradeCoupon(code)).toBe(true));
  it.each([undefined, null, "DATABASE299", "MATCH10", "PLUS50"])("leaves unrelated %s unchanged", code => expect(isSessionUpgradeCoupon(code)).toBe(false));
  it("returns exact codified MEET10 at 269.10 with no coupon row or identity token", async () => {
    const h = harness([paid()]);
    expect(await validateSessionUpgradeCoupon({ code: " meet10 ", product: "database", email, now })).toEqual({ valid: true, code: "MEET10", discountPercent: 10, fixedPrice: 269.1 });
    expect(computeCouponPrice(299, { code: "MEET10", discountPercent: 10 })).toBe(269.1);
    expect(computeCouponPrice(299, { code: "OTHER10", discountPercent: 10 })).toBe(269);
    expect(h.db.insert).not.toHaveBeenCalled();
  });
  it.each([{ rows: [] }, { rows: [paid(), database()] }, { rows: [paid(), click()] }])("rejects MEET10 without intro or after a verified database/Click purchase", async ({ rows }) => {
    harness(rows); expect((await validateSessionUpgradeCoupon({ code: "MEET10", product: "database", email, now })).valid).toBe(false);
  });
  it.each(["personal_matchmaking", "session", "guide", "plus", undefined])("rejects MEET10 for %s before any lookup", async product => {
    expect((await validateSessionUpgradeCoupon({ code: "MEET10", product, email, now })).valid).toBe(false);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["MATCH500", "MATCH800"])("returns exact %s advisory values for parent validator", async code => {
    harness([paid(), database()]);
    expect(await validateSessionUpgradeCoupon({ code, product: "personal_matchmaking", email, now })).toEqual({ valid: true, code,
      discountAmount: code === "MATCH800" ? 975 : 705, fixedPrice: code === "MATCH800" ? 1575 : 1845 });
    expect(computeCouponPrice(2550, { code, discountAmount: code === "MATCH800" ? 975 : 705 })).toBe(code === "MATCH800" ? 1575 : 1845);
    expect((await validateSessionUpgradeCoupon({ code, product: "database", email, now })).valid).toBe(false);
  });
  it("missing email and unknown coupon never cause lookup or identity issuance", async () => {
    expect((await validateSessionUpgradeCoupon({ code: "MEET10", product: "database", now })).valid).toBe(false);
    expect((await validateSessionUpgradeCoupon({ code: "UNKNOWN", product: "database", email, now })).valid).toBe(false);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
