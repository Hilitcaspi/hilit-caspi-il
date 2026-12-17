import { TRPCError } from "@trpc/server";
import { and, inArray, sql } from "drizzle-orm";
import { completedPayments, growPaymentReceipts } from "../drizzle/schema";
import { canUseSessionUpgrade, isSessionUpgradeCode, MEET10_OFFER, SESSION_UPGRADE_OFFERS, type SessionUpgradeCode, type SessionUpgradeEligibility } from "../shared/sessionUpgradeOffers";
import { getDb } from "./db";
import { growReceiptKey } from "./growPaymentAccounting";

const DATABASE_PRODUCTS = ["database", "bundle", "bundle_tubav", "bundle_new_year", "bundle_november"];
const PRODUCTS = ["session", "personal_matchmaking", ...DATABASE_PRODUCTS];
const noEligibility = (): SessionUpgradeEligibility => ({ sessionPaid: false, paidDatabase: false, hasClick: false, sessionPaidAt: null });

/**
 * Price/journey eligibility only. SELECT-only; never creates or returns identity,
 * profile links, tokens, Plus benefits, or a paid flag inferred from DNA/signup.
 * Require a canonical product on BOTH the Grow ledger and independently verified
 * receipt. A 500 ILS payment for any other product is not an introductory session.
 * No refund/chargeback field exists on these sources: later provider-only refunds
 * cannot be inferred. Historical estimated/unreceipted rows fail closed.
 */
export async function getSessionUpgradeEligibility(email: string, now = Date.now()): Promise<SessionUpgradeEligibility> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || normalizedEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || !Number.isSafeInteger(now) || now <= 0) return noEligibility();
  try {
    const db = await getDb();
    if (!db) throw new Error("database_unavailable");
    // Fetch only accounting fields, not profiles, questionnaire/identity tokens,
    // contact details beyond this lookup's email, or encrypted provider secrets.
    const ledger = await db.select({
      transactionId: completedPayments.transactionId, email: completedPayments.email,
      product: completedPayments.product, amountAgorot: completedPayments.amountAgorot,
      amountSource: completedPayments.amountSource, couponCode: completedPayments.couponCode,
      paidAt: completedPayments.paidAt,
    }).from(completedPayments).where(and(
      sql`LOWER(TRIM(${completedPayments.email})) = ${normalizedEmail}`,
      inArray(completedPayments.product, PRODUCTS),
      sql`${completedPayments.amountSource} = 'grow'`,
      sql`${completedPayments.amountAgorot} > 150`,
      sql`${completedPayments.paidAt} > 0 AND ${completedPayments.paidAt} <= ${now}`,
      sql`(${completedPayments.couponCode} IS NULL OR UPPER(TRIM(${completedPayments.couponCode})) NOT LIKE 'TEST%')`,
    ));
    const candidates = ledger.filter(row => row.email.trim().toLowerCase() === normalizedEmail &&
      PRODUCTS.includes(row.product) && row.amountSource === "grow" && /^\d{3,30}$/.test(row.transactionId) &&
      Number.isSafeInteger(row.amountAgorot) && row.amountAgorot > 150 &&
      Number.isSafeInteger(row.paidAt) && row.paidAt > 0 && row.paidAt <= now &&
      !/^TEST/i.test(row.couponCode?.trim() || ""));
    if (!candidates.length) return noEligibility();
    const keys = Array.from(new Set(candidates.map(row => growReceiptKey(row.transactionId))));
    const receipts = await db.select({
      receiptKey: growPaymentReceipts.receiptKey, product: growPaymentReceipts.product,
      amountAgorot: growPaymentReceipts.amountAgorot, state: growPaymentReceipts.state,
      category: growPaymentReceipts.category, paidAt: growPaymentReceipts.paidAt,
    }).from(growPaymentReceipts).where(inArray(growPaymentReceipts.receiptKey, keys));
    const byKey = new Map(receipts.map(row => [row.receiptKey, row]));
    const result = noEligibility();
    for (const row of candidates) {
      const receipt = byKey.get(growReceiptKey(row.transactionId));
      if (!receipt || receipt.state !== "verified" || receipt.category !== "provider_confirmed" ||
        receipt.product !== row.product || receipt.amountAgorot !== row.amountAgorot ||
        !Number.isSafeInteger(receipt.paidAt) || receipt.paidAt <= 0 || receipt.paidAt > now) continue;
      if (row.product === "session" && row.amountAgorot === 50000) {
        result.sessionPaid = true;
        result.sessionPaidAt = Math.min(result.sessionPaidAt ?? row.paidAt, row.paidAt);
      }
      if (DATABASE_PRODUCTS.includes(row.product)) result.paidDatabase = true;
      if (row.product === "personal_matchmaking") result.hasClick = true;
    }
    return result;
  } catch {
    // Infrastructure failure must never look like a successful negative lookup
    // to a journey, or silently fall back to a full-price payment.
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לאמת כרגע את הזכאות להטבת השדרוג" });
  }
}

export async function assertSessionUpgradeEligibility(email: string, code: SessionUpgradeCode, now = Date.now()): Promise<SessionUpgradeEligibility> {
  const eligibility = await getSessionUpgradeEligibility(email, now);
  if (!canUseSessionUpgrade(code, eligibility)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "לא ניתן לאמת את הטבת השדרוג לפרטי הרכישה. יש לבקש הצעת מחיר חדשה" });
  }
  return eligibility;
}

/** Parent routes must intercept these codes before generic discount_codes lookup. */
export function isSessionUpgradeCoupon(code?: string | null): boolean {
  const normalized = code?.trim().toUpperCase();
  return isSessionUpgradeCode(normalized) || normalized === MEET10_OFFER.code;
}

export type SessionUpgradeCouponValidation = {
  valid: true;
  code: SessionUpgradeCode | typeof MEET10_OFFER.code;
  discountAmount?: number;
  discountPercent?: number;
  fixedPrice: number;
} | { valid: false; error: string };

/**
 * No coupon row or mail-verification gate. Price eligibility by normalized email
 * cannot authorize profile access. Revalidate in a NEW checkout callback only;
 * an existing reservation must keep its original process/price on retry.
 */
export async function validateSessionUpgradeCoupon(input: {
  code: string; product?: string | null; email?: string | null; now?: number;
}): Promise<SessionUpgradeCouponValidation> {
  const code = input.code.trim().toUpperCase();
  if (!isSessionUpgradeCoupon(code)) return { valid: false, error: "קוד ההטבה אינו תקף" };
  const isMeet = code === MEET10_OFFER.code;
  if (input.product !== (isMeet ? "database" : "personal_matchmaking")) {
    return { valid: false, error: "קוד ההטבה אינו תקף למוצר הזה" };
  }
  if (!input.email) return { valid: false, error: "יש להזין את כתובת המייל ששימשה לתשלום פגישת ההיכרות" };
  const eligibility = await getSessionUpgradeEligibility(input.email, input.now);
  if (isMeet) {
    if (!eligibility.sessionPaid || eligibility.paidDatabase || eligibility.hasClick) {
      return { valid: false, error: "לא ניתן לאמת את ההטבה לפרטי הרכישה" };
    }
    return { valid: true, code: MEET10_OFFER.code, discountPercent: MEET10_OFFER.discountPercent, fixedPrice: MEET10_OFFER.amountAgorot / 100 };
  }
  if (!isSessionUpgradeCode(code) || !canUseSessionUpgrade(code, eligibility)) {
    return { valid: false, error: "לא ניתן לאמת את ההטבה לפרטי הרכישה" };
  }
  const offer = SESSION_UPGRADE_OFFERS[code];
  // Advisory reduction is measured from 2550 ILS, not just the upgrade credit.
  // fixedPrice remains authoritative; a generic 10% on the base would be wrong.
  return { valid: true, code, discountAmount: (offer.creditAgorot + offer.discountAgorot) / 100, fixedPrice: offer.amountAgorot / 100 };
}
