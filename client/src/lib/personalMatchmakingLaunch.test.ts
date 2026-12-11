import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  personalMatchmakingLaunchFromSearch,
  personalMatchmakingQuoteInput,
  personalMatchmakingQuoteKey,
  readPersonalMatchmakingQuote,
  formatPersonalMatchmakingMoney,
  personalMatchmakingReceiptBenefits,
  personalMatchmakingReceiptLinks,
  personalMatchmakingReceiptStatus,
  PERSONAL_MATCHMAKING_PRIORITY_TEXT,
} from "./personalMatchmakingCheckout";

const now = Date.UTC(2026, 11, 8, 12);
const quote = {
  amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900,
  launchDiscountAgorot: 22510, proposalTarget: 6 as const, priorityMeeting: true,
  launchActive: true, quoteToken: "synthetic-quote-only", expiresAt: now + 60000,
  requiresIdentityVerification: false,
};
const receipt = {
  status: "confirmed", product: "personal_matchmaking", currency: "ILS",
  amountAgorot: 202590, confirmedAt: now,
  proposalTarget: 6, priorityMeeting: true, serviceStatus: "awaiting_meeting",
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.useRealTimers(); });

describe("Click Personal launch intent is not ownership", () => {
  it("accepts explicit CLICK10 or CLICK offer only, never UTM, audience or Plus URL claims", () => {
    expect(personalMatchmakingLaunchFromSearch("?offer=click10")).toBe(true);
    expect(personalMatchmakingLaunchFromSearch("?offer=CLICK10&audience=isPlus")).toBe(true);
    expect(personalMatchmakingLaunchFromSearch("?offer=click")).toBe(true);
    expect(personalMatchmakingLaunchFromSearch("?utm_campaign=click10&audience=isPlus&isPlus=true")).toBe(false);
  });
  it("normalizes manual CLICK10 and DATABASE10, and preserves the sole manual field", () => {
    expect(personalMatchmakingQuoteInput({ email: " Synthetic@Example.test ", couponCode: "click10", launchRequested: false })).toEqual({
      email: "synthetic@example.test", personalToken: undefined, couponCode: "CLICK10", launchRequested: true,
    });
    expect(personalMatchmakingQuoteInput({ email: "synthetic@example.test", couponCode: " click ", launchRequested: false })).toMatchObject({
      couponCode: "CLICK10", launchRequested: true,
    });
    expect(personalMatchmakingQuoteInput({ email: "synthetic@example.test", couponCode: "database10", launchRequested: false }).launchRequested).toBe(true);
    expect(personalMatchmakingQuoteInput({ email: "synthetic@example.test", couponCode: "database299", launchRequested: false }).launchRequested).toBe(false);
    expect(personalMatchmakingQuoteInput({ email: "synthetic@example.test", couponCode: "database299", launchRequested: true }).launchRequested).toBe(true);
  });
  it("never silently combines a different manual coupon with CLICK10", () => {
    expect(personalMatchmakingQuoteInput({ email: "synthetic@example.test", couponCode: "OTHER20", launchRequested: true })).toMatchObject({ couponCode: "OTHER20", launchRequested: false });
  });
  it("invalidates keys for email, coupon and identity proof changes", () => {
    const input = personalMatchmakingQuoteInput({ email: "one@example.test", launchRequested: true });
    for (const updated of [{ ...input, email: "two@example.test" }, { ...input, personalToken: "synthetic-identity" }, { ...input, couponCode: "DATABASE10" }]) {
      expect(personalMatchmakingQuoteKey(updated)).not.toBe(personalMatchmakingQuoteKey(input));
    }
  });
});

describe("server quote display, no client pricing", () => {
  it("preserves 202590 agorot and 229500 agorot without rounding shekels", () => {
    expect(readPersonalMatchmakingQuote(quote)?.amountAgorot).toBe(202590);
    expect(formatPersonalMatchmakingMoney(202590)).toBe("2,025.90 ₪");
    expect(readPersonalMatchmakingQuote({ ...quote, amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500, proposalTarget: 5, priorityMeeting: false })?.amountAgorot).toBe(229500);
    expect(formatPersonalMatchmakingMoney(229500)).toBe("2,295.00 ₪");
  });
  it("rejects expired, malformed and unsafe quote fields", () => {
    for (const update of [{ expiresAt: now }, { expiresAt: "2026-12-12" }, { amountAgorot: 202590.5 }, { amountAgorot: -1 }, { quoteToken: "" }, { proposalTarget: 7 }, { priorityMeeting: "true" }, { databaseCreditAgorot: 999999 }]) {
      expect(readPersonalMatchmakingQuote({ ...quote, ...update })).toBeUndefined();
    }
  });
  it("retains identity-required quotes for a blocked verification UI", () => {
    expect(readPersonalMatchmakingQuote({ ...quote, requiresIdentityVerification: true, quoteToken: "" })?.requiresIdentityVerification).toBe(true);
  });
});

describe("strict server receipt entitlement gate", () => {
  it("reads benefits only alongside positive strict confirmed payment", () => {
    expect(personalMatchmakingReceiptBenefits(receipt)).toEqual({ proposalTarget: 6, priorityMeeting: true });
    expect(personalMatchmakingReceiptBenefits({ ...receipt, proposalTarget: 5, priorityMeeting: false })).toEqual({ proposalTarget: 5, priorityMeeting: false });
  });
  it("rejects SDK success, URL claims, pending receipts and wrong products", () => {
    for (const update of [{ status: 1 }, { status: "pending" }, { status: "confirmed", product: "plus" }, { currency: "USD" }, { amountAgorot: 0 }, { confirmedAt: now + 1 }]) {
      expect(personalMatchmakingReceiptBenefits({ ...receipt, ...update })).toBeUndefined();
    }
    expect(personalMatchmakingReceiptBenefits({ status: 1, data: { confirmation_number: "123" }, proposalTarget: 6, priorityMeeting: true })).toBeUndefined();
  });
  it("does not invent default five proposals when metadata is absent or invalid", () => {
    expect(personalMatchmakingReceiptStatus({ ...receipt, proposalTarget: undefined })).toBe("confirmed");
    expect(personalMatchmakingReceiptBenefits({ ...receipt, proposalTarget: undefined })).toBeUndefined();
    expect(personalMatchmakingReceiptBenefits({ ...receipt, proposalTarget: 9 })).toBeUndefined();
    expect(personalMatchmakingReceiptBenefits({ ...receipt, serviceStatus: "requires_review" })).toBeUndefined();
  });
  it("uses the exact priority wording without an immediate meeting promise", () => {
    expect(PERSONAL_MATCHMAKING_PRIORITY_TEXT).toBe("קדימות בקבלת תאריך לפגישה עם הילית, בהתאם לזמינות. מספר שעות הפגישה מוגבל.");
  });
  it("only exposes server-provided same-origin paid registration links", () => {
    const origin = "https://synthetic.example.test";
    expect(personalMatchmakingReceiptLinks({ ...receipt, registrationUrl: "/join?free_token=synthetic-invite" }, origin)?.registrationUrl).toBe("/join?free_token=synthetic-invite");
    expect(personalMatchmakingReceiptLinks({ ...receipt, registrationUrl: "https://hilitcaspi.com/join/questionnaire?token=synthetic-personal" }, origin)?.registrationUrl).toBe("https://hilitcaspi.com/join/questionnaire?token=synthetic-personal");
    expect(personalMatchmakingReceiptLinks({ ...receipt, personalAreaUrl: "/my-profile?token=synthetic-personal" }, origin)?.personalAreaUrl).toBe("/my-profile?token=synthetic-personal");
    expect(personalMatchmakingReceiptLinks({ ...receipt, registrationUrl: "https://hilitcaspi.com/my-profile?token=synthetic-personal" }, origin)?.personalAreaUrl).toBe("https://hilitcaspi.com/my-profile?token=synthetic-personal");
    for (const registrationUrl of ["https://other.example.test/join", "javascript:alert(1)", "//other.example.test/join", "/checkout"]) {
      expect(personalMatchmakingReceiptLinks({ ...receipt, registrationUrl }, origin)?.registrationUrl).toBeUndefined();
    }
    expect(personalMatchmakingReceiptLinks({ ...receipt, serviceStatus: "requires_review", registrationUrl: "/join" }, origin)).toBeUndefined();
    expect(personalMatchmakingReceiptLinks({ status: 1, registrationUrl: "/join" }, origin)).toBeUndefined();
  });
});
