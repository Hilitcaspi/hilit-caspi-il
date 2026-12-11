import { normalizePersonalMatchmakingCouponCode } from "@shared/personalMatchmakingLaunch";

export const PERSONAL_MATCHMAKING_THANK_YOU_PATH = "/thank-you/personal-matchmaking";
export const PERSONAL_MATCHMAKING_PROOF_KEY = "personal_matchmaking_checkout_proof";
export const PERSONAL_MATCHMAKING_PRODUCT = "personal_matchmaking" as const;
const PROOF_LIFETIME_MS = 24 * 60 * 60 * 1_000;

export type PersonalMatchmakingCheckoutProof = {
  trackingToken: string;
  processToken: string;
  expectedProduct: typeof PERSONAL_MATCHMAKING_PRODUCT;
  storedAt: number;
};
export type PersonalMatchmakingReceiptStatus = "checking" | "pending" | "confirmed" | "unavailable" | "needs_help";

function isCheckoutProof(value: unknown): value is PersonalMatchmakingCheckoutProof {
  if (!value || typeof value !== "object") return false;
  const proof = value as Partial<PersonalMatchmakingCheckoutProof>;
  return proof.expectedProduct === PERSONAL_MATCHMAKING_PRODUCT &&
    typeof proof.trackingToken === "string" && /^[a-f0-9]{64}$/.test(proof.trackingToken) &&
    typeof proof.processToken === "string" && proof.processToken.trim().length > 0 &&
    proof.processToken.length <= 255 &&
    typeof proof.storedAt === "number" && Number.isSafeInteger(proof.storedAt) &&
    proof.storedAt > 0 && proof.storedAt <= Date.now() &&
    Date.now() - proof.storedAt < PROOF_LIFETIME_MS;
}

/** Save the exact createProcess proof, not SDK success or a shared analytics token.
 * The checkout owner should call this before any provider redirect can occur.
 * Browser storage is only a bearer-proof handoff; the server still verifies payment.
 */
export function rememberPersonalMatchmakingCheckoutProof(input: {
  trackingToken?: unknown;
  processToken?: unknown;
}): boolean {
  const proof = {
    trackingToken: input.trackingToken,
    processToken: input.processToken,
    expectedProduct: PERSONAL_MATCHMAKING_PRODUCT,
    storedAt: Date.now(),
  };
  try {
    // Remove a previous checkout first, including when the new proof is malformed.
    window.sessionStorage.removeItem(PERSONAL_MATCHMAKING_PROOF_KEY);
    if (!isCheckoutProof(proof)) return false;
    window.sessionStorage.setItem(PERSONAL_MATCHMAKING_PROOF_KEY, JSON.stringify(proof));
    return true;
  } catch {
    return false;
  }
}

export function readPersonalMatchmakingCheckoutProof(): PersonalMatchmakingCheckoutProof | undefined {
  try {
    const raw = window.sessionStorage.getItem(PERSONAL_MATCHMAKING_PROOF_KEY);
    const proof: unknown = raw ? JSON.parse(raw) : undefined;
    return isCheckoutProof(proof) ? proof : undefined;
  } catch {
    return undefined;
  }
}

/** A route visit, SDK callback, or analytics claim never proves a paid purchase. */
export function personalMatchmakingReceiptStatus(result: unknown): PersonalMatchmakingReceiptStatus {
  if (!result || typeof result !== "object") return "needs_help";
  const receipt = result as Record<string, unknown>;
  if (receipt.status === "pending") return "pending";
  if (receipt.status === "invalid") return "unavailable";
  if (receipt.status === "confirmed" && receipt.product === PERSONAL_MATCHMAKING_PRODUCT && receipt.currency === "ILS" &&
    typeof receipt.amountAgorot === "number" && Number.isSafeInteger(receipt.amountAgorot) && receipt.amountAgorot > 0 &&
    typeof receipt.confirmedAt === "number" && Number.isSafeInteger(receipt.confirmedAt) &&
    receipt.confirmedAt > 0 && receipt.confirmedAt <= Date.now()) return "confirmed";
  return "needs_help";
}

export const PERSONAL_MATCHMAKING_PRIORITY_TEXT = "קדימות בקבלת תאריך לפגישה עם הילית, בהתאם לזמינות. מספר שעות הפגישה מוגבל.";
export const PERSONAL_MATCHMAKING_LAUNCH_CODE = "CLICK10";

export type PersonalMatchmakingQuoteInput = {
  email: string;
  personalToken?: string;
  couponCode?: string;
  launchRequested: boolean;
};
export type PersonalMatchmakingQuote = {
  amountAgorot: number;
  baseAgorot: number;
  databaseCreditAgorot: number;
  launchDiscountAgorot: number;
  proposalTarget: 5 | 6;
  priorityMeeting: boolean;
  launchActive: boolean;
  quoteToken: string;
  expiresAt: number;
  requiresIdentityVerification?: boolean;
};

/** Campaign parameters express intent only. They never establish membership. */
export function personalMatchmakingLaunchFromSearch(search: string): boolean {
  return normalizePersonalMatchmakingCouponCode(new URLSearchParams(search).get("offer") || undefined) === PERSONAL_MATCHMAKING_LAUNCH_CODE;
}

export function personalMatchmakingQuoteInput(input: {
  email: string;
  personalToken?: string;
  couponCode?: string;
  launchRequested: boolean;
}): PersonalMatchmakingQuoteInput {
  const couponCode = normalizePersonalMatchmakingCouponCode(input.couponCode) || undefined;
  // A different manual coupon must not silently stack with the campaign.
  const allowsCampaign = !couponCode || couponCode === "DATABASE299" || couponCode === "DATABASE10" || couponCode === PERSONAL_MATCHMAKING_LAUNCH_CODE;
  return {
    email: input.email.trim().toLowerCase(),
    personalToken: input.personalToken || undefined,
    couponCode,
    launchRequested: couponCode === PERSONAL_MATCHMAKING_LAUNCH_CODE || couponCode === "DATABASE10" || (input.launchRequested && allowsCampaign),
  };
}

/** In-memory only: the identity proof must never be persisted or logged. */
export function personalMatchmakingQuoteKey(input: PersonalMatchmakingQuoteInput): string {
  return JSON.stringify([input.email, input.personalToken || "", input.couponCode || "", input.launchRequested]);
}

export function readPersonalMatchmakingQuote(value: unknown, now = Date.now()): PersonalMatchmakingQuote | undefined {
  if (!value || typeof value !== "object") return undefined;
  const quote = value as PersonalMatchmakingQuote;
  const amounts = [quote.amountAgorot, quote.baseAgorot, quote.databaseCreditAgorot, quote.launchDiscountAgorot];
  if (!amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0) || quote.amountAgorot < 1 || quote.baseAgorot < 1 ||
      quote.amountAgorot > quote.baseAgorot || quote.databaseCreditAgorot + quote.launchDiscountAgorot > quote.baseAgorot ||
      (quote.proposalTarget !== 5 && quote.proposalTarget !== 6) || typeof quote.priorityMeeting !== "boolean" ||
      typeof quote.launchActive !== "boolean" || typeof quote.quoteToken !== "string" ||
      (!quote.quoteToken.trim() && quote.requiresIdentityVerification !== true) ||
      !Number.isSafeInteger(quote.expiresAt) || quote.expiresAt <= now ||
      (quote.requiresIdentityVerification !== undefined && typeof quote.requiresIdentityVerification !== "boolean")) return undefined;
  // Never invent an amount, round to whole shekels, or derive entitlements here.
  return quote;
}

export function formatPersonalMatchmakingMoney(amountAgorot: number): string {
  return new Intl.NumberFormat("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amountAgorot / 100) + " ₪";
}

/** Server-authenticated snapshot of an existing open process, never a new quote. */
export type PersonalMatchmakingResume = {
  attemptId: string;
  fullName: string;
  email: string;
  phone: string;
  couponCode?: string;
  authCode: string;
  processToken: string;
  purchaseTrackingToken: string;
  quote: PersonalMatchmakingQuote;
};

export function readPersonalMatchmakingResume(value: unknown): PersonalMatchmakingResume | undefined {
  if (!value || typeof value !== "object") return undefined;
  const resume = value as PersonalMatchmakingResume;
  if (!/^[a-f0-9-]{36}$/i.test(resume.attemptId || "") ||
      typeof resume.fullName !== "string" || !resume.fullName.trim() ||
      typeof resume.email !== "string" || !resume.email.includes("@") ||
      typeof resume.phone !== "string" || !resume.phone ||
      typeof resume.authCode !== "string" || !resume.authCode.trim() || resume.authCode.length > 4096 ||
      typeof resume.processToken !== "string" || !resume.processToken.trim() || resume.processToken.length > 255 ||
      !/^[a-f0-9]{64}$/.test(resume.purchaseTrackingToken || "") ||
      resume.quote?.quoteToken !== "resume-only" || !readPersonalMatchmakingQuote(resume.quote) ||
      resume.quote.requiresIdentityVerification) return undefined;
  return resume;
}

export type PersonalMatchmakingReceiptBenefits = {
  proposalTarget: 5 | 6;
  priorityMeeting: boolean;
};

/** Read entitlement snapshots only from the same strictly confirmed server receipt. */
export function personalMatchmakingReceiptBenefits(result: unknown): PersonalMatchmakingReceiptBenefits | undefined {
  if (personalMatchmakingReceiptStatus(result) !== "confirmed") return undefined;
  // Dedicated receiptStatus internally repeats the original checkout proof.
  // Pending/review purchases do not confer entitlement claims in the browser.
  const data = result as Partial<PersonalMatchmakingReceiptBenefits> & { serviceStatus?: unknown };
  if (!["pending_profile", "awaiting_meeting", "active", "continuing", "completed"].includes(String(data.serviceStatus))) return undefined;
  if ((data.proposalTarget !== 5 && data.proposalTarget !== 6) || typeof data.priorityMeeting !== "boolean") return undefined;
  return { proposalTarget: data.proposalTarget, priorityMeeting: data.priorityMeeting };
}

export type PersonalMatchmakingReceiptLinks = { registrationUrl?: string; personalAreaUrl?: string };

/** Links are server-provided receipt metadata, not reconstructed from typed email. */
export function personalMatchmakingReceiptLinks(result: unknown, origin: string): PersonalMatchmakingReceiptLinks | undefined {
  if (!personalMatchmakingReceiptBenefits(result)) return undefined;
  const receipt = result as Record<string, unknown>;
  const safePath = (value: unknown, paths: string[]): string | undefined => {
    if (typeof value !== "string" || !value || value.length > 4096) return undefined;
    try {
      const url = new URL(value, origin);
      if (![origin, "https://hilitcaspi.com"].includes(url.origin) || !paths.includes(url.pathname) || url.username || url.password) return undefined;
      return url.origin === origin ? url.pathname + url.search + url.hash : url.toString();
    } catch { return undefined; }
  };
  return {
    registrationUrl: safePath(receipt.registrationUrl, ["/join", "/join/questionnaire"]),
    // The actual backend field can carry either registration or an existing-member URL.
    personalAreaUrl: safePath(receipt.personalAreaUrl || receipt.registrationUrl, ["/my-profile"]),
  };
}
