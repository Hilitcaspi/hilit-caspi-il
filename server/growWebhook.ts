/**
 * Grow Payment Webhook Handler
 * ─────────────────────────────────────────────────────────────────────────────
 * Receives POST from Grow after every successful payment.
 * Identifies the product from paymentDesc / paymentSum / paymentLinkProcessToken,
 * then triggers the same logic that was previously done manually via the
 * thank-you page email-input form.
 *
 * Webhook format (PaymentLinks – New system):
 * {
 *   "err": "",
 *   "status": "1",
 *   "data": {
 *     "fullName": "...",
 *     "payerEmail": "...",
 *     "payerPhone": "...",
 *     "sum": "149",
 *     "description": "...",
 *     "transactionId": "...",
 *     "paymentLinkProcessToken": "...",
 *     ...
 *   }
 * }
 *
 * Legacy format also supported (top-level fields):
 * { "fullName": "...", "payerEmail": "...", "paymentSum": 149, "paymentDesc": "...", ... }
 *
 * Configure in Grow dashboard:
 *   Webhook URL: https://hilitcaspi.com/api/grow/webhook
 *   Provider-signed ingress authentication needs a confirmed Grow contract.
 *   Untrusted notifications are never payment authority; use original checkout + inquiry.
 */

import crypto from "crypto";
import { getOriginalGrowCheckout, recordGrowPaymentOnce } from "./growPaymentAccounting";
import { claimGrowServiceDelivery, deferGrowFulfillmentEffect, getGrowFulfillmentDb as getDb, GrowReconciliationError, runGrowFulfillment, sendGrowFulfillmentEmail as sendEmail } from "./growFulfillment";
import { captureAcquisitionIfMissing } from "../shared/acquisitionAttribution";
import { and, desc as orderDesc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import { productAccessTokens, leads, singles, crmLeads, dnaQuizResults, liveEventRegistrations, completedPayments, plusPilotMembers, plusCheckoutIntents, paymentLeads, discountCodes, plusPaymentEvents } from "../drizzle/schema";
import { notifyOwner as sendOwnerNotification } from "./_core/notification";
import { queueProductFeedbackAfterPurchase } from "./feedbackAutomation";
import { getJourneyKey, startJourney } from "./automation";
import { resolveEmailRecipientGender } from "./emailRecipientGender";
import { ga4Purchase, clientIdFromEmail } from "./_core/ga4";
import { capiPurchase } from "./_core/metaCapi";
import { buildNewYearBundleAccessEmail } from "./newYearBundleEmail";
import { buildNovemberBundleAccessEmail } from "./novemberBundleAccessEmail";
import { activatePendingPlusAfterRegistration, activatePlusForSingle } from "./plusFulfillment";
import { verifyPlusCheckoutReference } from "./plusCheckoutReference";
import { ensureDatabaseNowMatchTask } from "./databaseNowFulfillment";
import { ensureLiveTicket, ensurePlusLiveTicket, LIVE_PRODUCT } from "./liveOctober";
import { verifyLiveCheckoutReference } from "./liveCheckoutReference";
import { isProductionPurchaseMeasurement, isPaidGrowMeasurementNotification, metaNotificationPaidAt, matchesMetaCheckout } from "../shared/metaPurchasePolicy";
import { verifyPurchaseRecoveryCheckoutReference, redeemPurchaseRecoveryOffer } from "./purchaseRecoveryOffers";
import { NOVEMBER_BUNDLE_PRICE, NOVEMBER_BUNDLE_PRODUCT } from "../shared/novemberBundleOffer";

const SITE_BASE = "https://hilitcaspi.com";

const notifyOwner = (input: Parameters<typeof sendOwnerNotification>[0]) =>
  deferGrowFulfillmentEffect(() => sendOwnerNotification(input));

// ─── Product detection ────────────────────────────────────────────────────────
// Map Grow payment link tokens/descriptions to internal product keys
// paymentLinkProcessToken prefix maps to payment link ID in the URL
const GROW_LINK_TO_PRODUCT: Record<string, string> = {
  // Extract from pay.grow.link URLs:
  // Database/Matchmaking: 60e9eca1047ef4a2d619c1ed0bca68a2-MzI2MDI4OQ
  "60e9eca1047ef4a2d619c1ed0bca68a2": "database",
  // Guide: 0810b574ab63e234ec29be0689a54aa7-MzI2MDM0OA
  "0810b574ab63e234ec29be0689a54aa7": "guide",
  // Course: 0428cfc2217c8ce98a6897cc1629416f-MzI2MjUxMQ
  "0428cfc2217c8ce98a6897cc1629416f": "course",
  // Coaching: 7e95519ddda0960adcffa9674ae563a5-MzI2MjUxOQ
  "7e95519ddda0960adcffa9674ae563a5": "coaching",
  // Single session: 2aed60f53da69fa3144a3cc35554f915-MzI3MDgyOQ
  "2aed60f53da69fa3144a3cc35554f915": "session",
  // Coaching המסע (12 sessions): OTkwNzQ~aa488db43ae3e0e652165d4a938bb90e-MzU2MTgzNQ
  "aa488db43ae3e0e652165d4a938bb90e": "coaching_mas",
};

// Fallback: detect by payment amount
export function detectProductByAmount(sum: number): string | null {
  if (sum >= 19 && sum <= 21) return "match_boost";
  if (sum === 399 || sum === 449) return "bundle_new_year";
  if (sum === 349) return "bundle_tubav"; // Tu B'Av bundle: database + guide
  // Current full package totals. Retain the legacy ranges below for already
  // created/captured payments; installments still require canonical identity
  // when they overlap another product (for example 420 or 480 ILS).
  if (sum === 3360) return "coaching";
  if (sum === 4800) return "coaching_mas";
  if (sum >= 3800 && sum <= 4500) return "coaching_mas"; // המסע full price (4200) or with coupon
  // ₪450 is also the discounted introductory-session charge. Without a
  // process token, canonical description, or bound checkout, do not guess
  // that it is a coaching installment.
  if (sum === 450) return null;
  if (sum >= 400 && sum <= 460) return "coaching_mas"; // המסע installment (4200/10 = 420)
  if (sum >= 2200 && sum <= 3200) return "coaching"; // הבנה full price (2960) or with coupon (2664)
  if (sum >= 340 && sum <= 400) return "coaching";   // הבנה installment (2960/8 = 370)
  if (sum >= 480 && sum <= 520) return "session";
  if (sum >= 240 && sum <= 260) return "course";
  if (sum >= 140 && sum <= 160) return "guide";
  if (sum >= 280 && sum <= 320) return "database"; // ₪299
  if (sum >= 85 && sum <= 115) return "live_event";  // ₪99 live Q&A
  return null;
}

export function shouldApplyTemporalWebhookDedupe(product: string | null, hasVerifiedBoostReference: boolean) {
  return !(product === "match_boost" && hasVerifiedBoostReference);
}

/**
 * November's dedicated discriminator is the product description plus the
 * server-created payment intent. A 349 ILS amount alone remains historical
 * Tu B'Av and can never earn this entitlement.
 */
export function isValidNovemberBundleWebhookBinding(input: {
  sum: number;
  webhookProcessToken?: string | null;
  checkoutProcessToken?: string | null;
  couponCode?: string | null;
}): boolean {
  const matchingProcess = Boolean(
    input.webhookProcessToken
    && input.checkoutProcessToken
    && input.webhookProcessToken === input.checkoutProcessToken,
  );
  if (!matchingProcess) return false;
  return input.sum === NOVEMBER_BUNDLE_PRICE
    || (input.sum === 1 && input.couponCode?.trim().toUpperCase() === "TEST1");
}

/**
 * Owner-approved checkout takeover (7.11.2026) lets a returning buyer replace an
 * abandoned November process. payment_leads keeps only the newest process token,
 * so a late payment on the replaced process no longer matches exactly. Accept it
 * only for the full November price, a canonical Grow transaction, an existing
 * November checkout lead for this email, and (enforced by the caller) a
 * provider-confirmed accounting receipt before any fulfilment.
 */
export function isSupersededNovemberProcessCandidate(input: {
  sum: number;
  transactionId: string;
  webhookProcessToken?: string | null;
  checkoutProcessToken?: string | null;
  hasNovemberCheckoutLead: boolean;
}): boolean {
  return input.sum === NOVEMBER_BUNDLE_PRICE
    && /^\d{3,30}$/.test(input.transactionId)
    && Boolean(input.webhookProcessToken)
    && input.webhookProcessToken !== input.checkoutProcessToken
    && input.hasNovemberCheckoutLead;
}

/** Owner alert text for a probable double charge in the same one-time family. */
export function buildPossibleDuplicateChargeNotification(input: {
  email: string; product: string; priorProduct: string; amountAgorot: number; priorAmountAgorot: number;
  transactionId: string; priorTransactionId: string;
}) {
  return {
    title: "⚠️ ייתכן חיוב כפול – כדאי לבדוק ב-Grow",
    content: [
      `התקבל תשלום נוסף מ־${input.email} על אותו מוצר תוך 7 ימים.`,
      `תשלום קודם: ${input.priorProduct}, ${input.priorAmountAgorot / 100} ₪ (Transaction ${input.priorTransactionId})`,
      `תשלום חדש: ${input.product}, ${input.amountAgorot / 100} ₪ (Transaction ${input.transactionId})`,
      "אם זה אותו אדם שחזר לשלם אחרי תקלה, אפשר לזכות את אחד החיובים ב-Grow.",
    ].join("\n"),
  };
}

async function notifyPossibleDuplicateCharge(input: { email: string; product: string; transactionId: string; amountAgorot: number }) {
  try {
    const { oneTimeCheckoutFamily } = await import("./checkoutReservation");
    const family = oneTimeCheckoutFamily(input.product);
    if (!family || !input.email) return;
    const db = await getDb();
    if (!db) return;
    const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const [prior] = await db.select({
      transactionId: completedPayments.transactionId,
      product: completedPayments.product,
      amountAgorot: completedPayments.amountAgorot,
    }).from(completedPayments).where(and(
      eq(completedPayments.email, input.email),
      inArray(completedPayments.product, family),
      ne(completedPayments.transactionId, input.transactionId),
      gt(completedPayments.createdAt, since),
    )).orderBy(orderDesc(completedPayments.createdAt)).limit(1);
    if (!prior) return;
    await notifyOwner(buildPossibleDuplicateChargeNotification({
      email: input.email, product: input.product, priorProduct: prior.product,
      amountAgorot: input.amountAgorot, priorAmountAgorot: Number(prior.amountAgorot) || 0,
      transactionId: input.transactionId, priorTransactionId: prior.transactionId,
    }));
  } catch {
    // An owner alert must never block or retry a confirmed payment.
    console.error("[CheckoutSafety] Possible duplicate charge check failed");
  }
}

export function completedPaymentDedupeKey(input: {
  email: string;
  product: string;
  transactionId: string;
  verifiedBoostReference?: string;
}) {
  const logicalPaymentId = input.product === "match_boost" && input.verifiedBoostReference
    ? `boost:${crypto.createHash("sha256").update(input.verifiedBoostReference).digest("hex").slice(0, 40)}`
    : input.transactionId;
  return `${input.email}|${input.product}|${logicalPaymentId}`.slice(0, 255);
}

// Fallback: detect by description
export function detectProductByDesc(desc: string): string | null {
  const d = (desc || "").toLowerCase();
  if (d.includes("סודות ההתאמה המושלמת 31.10.2026")) return LIVE_PRODUCT;
  if (d.includes("match boost") || d.includes("match_boost") || d.includes("בוסט התאמה") || d.includes("boost - הצעת התאמה")) return "match_boost";
  if (d.includes("database plus") || d.includes("מאגר פלוס") || d.includes("database+")) return "plus";
  // November deliberately has a dedicated descriptor. 349 ILS has historical
  // Tu B'Av meaning, so this product is never inferred from amount alone.
  if (d.includes("חבילת נובמבר") || d.includes("bundle_november")) return NOVEMBER_BUNDLE_PRODUCT;
  if (d.includes("חבילת שנה חדשה") || d.includes("bundle_new_year") || (d.includes("מאגר") && d.includes("מדריך") && d.includes("קורס"))) return "bundle_new_year";
  // IMPORTANT: bundle_tubav MUST be checked before guide/database because its description contains both "מדריך" and "מאגר"
  if (d.includes("חבילת טו באב") || d.includes("bundle_tubav") || (d.includes("מאגר") && d.includes("מדריך"))) return "bundle_tubav";
  // Keep the legacy descriptor for payments opened before the brand change.
  if (d.includes("קליק אישי") || d.includes("דוך שידוך") || d.includes("personal_matchmaking") || d.includes("מסלול השידוכים האישי")) return "personal_matchmaking";
  // This canonical product wording wins over generic coaching vocabulary.
  if (d.includes("פגישת היכרות") || d.includes("פגישת הכרות")) return "session";
  if (d.includes("המסע") && (d.includes("ליווי") || d.includes("12"))) return "coaching_mas";
  if (d.includes("הבנה") && (d.includes("ליווי") || d.includes("8"))) return "coaching";
  if (d.includes("ליווי") || d.includes("coaching") || d.includes("8 פגישות") || d.includes("פגישות אישיות")) return "coaching";
  if (d.includes("פגישה בודדת") || d.includes("session") || d.includes("פגישה אחת")) return "session";
  if (d.includes("קורס") || d.includes("course") || d.includes("המסע")) return "course";
  if (d.includes("מדריך") || d.includes("guide") || d.includes("לבחור נכון")) return "guide";
  if (d.includes("מאגר") || d.includes("database") || d.includes("רווקים")) return "database";
  if (d.includes("לייב") || d.includes("live") || d.includes("שאלות ותשובות") || d.includes("16.6") || d.includes("זום")) return "live_event";
  return null;
}

export function isPotentialPlusCharge(sum: number, sandboxConfigured = Boolean(
  process.env.GROW_SANDBOX_USER_ID?.trim()
  && process.env.GROW_SANDBOX_RECURRING_PAGE_CODE?.trim(),
)): boolean {
  const isProductionPlusAmount = sum >= 85 && sum <= 115;
  const isSandboxPlusAmount = sandboxConfigured && sum >= 0.5 && sum <= 1.5;
  return isProductionPlusAmount || isSandboxPlusAmount;
}

// ─── Product handlers ─────────────────────────────────────────────────────────

async function resolveLifecycleGender(email: string): Promise<"female" | "male" | null> {
  const db = await getDb();
  if (!db) return null;
  return (await resolveEmailRecipientGender(db, email)).gender;
}

async function handleGuide(email: string, name: string, opts?: { skipJourney?: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");

  // Idempotency: skip if token already exists for this email+product
  const existing = await db.select().from(productAccessTokens)
    .where(and(eq(productAccessTokens.email, email), eq(productAccessTokens.product, "guide_149")))
    .limit(1);
  if (existing.length > 0) {
    console.log("[GrowWebhook] Guide token already exists for");
    return;
  }

  await db.insert(leads).values({ name, email, phone: "", source: "paid_guide" });
  const now = Date.now();
  const guideToken = crypto.randomBytes(32).toString("hex");
  await db.insert(productAccessTokens).values({
    token: guideToken, email, name, product: "guide_149",
    expiresAt: now + 365 * 24 * 60 * 60 * 1000, accessCount: 0, createdAt: now,
  });
  const PAID_GUIDE_URL = `${SITE_BASE}/guide/view?token=${guideToken}`;
  const firstName = name.trim().split(" ")[0];
  await notifyOwner({ title: "רכישת מדריך חדשה! 💛", content: `${name} (${email}) רכש את המדריך ב-149 ₪` });
  await sendEmail({
    to: { email, name },
    subject: "המדריך שלך מחכה 💛",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">המדריך ״לבחור נכון״ מחכה לך — הקישור האישי שלך בפנים &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847;</div><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">המדריך שלך מוכן! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הקישור האישי שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">שמחתי מאוד על רכישת המדריך "לבחור נכון".</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">המדריך הזה הוא חלק מתהליך. הוא לא נועד לקריאה חטופה אחת אלא לעבודה אמיתית לאורך כמה ימים. כדאי להקדיש זמן לכל תרגיל, לחשוב ולבחון מחדש הנחות שנדמות מובנות מאליהן.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">התשובות שלך נשמרות ואפשר לצאת ולחזור אליו בכל עת דרך הקישור הזה. במסגרת ליווי, נוכל לעבוד עם התוצרים שיצאו ממנו יחד.</p><div style="text-align:center;margin:32px 0;"><a href="${PAID_GUIDE_URL}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">פתיחת המדריך</a></div><p style="font-size:13px;color:#888;margin:0 0 24px;text-align:center;">הקישור הוא אישי. כדאי לשמור אותו לגישה מכל מכשיר.</p><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">המייל נשלח בעקבות רכישת המדריך של הילית כספי.<br><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
  // Update CRM lead status to client_guide
  const existingCrmGuide = await db.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.email, email)).limit(1);
  if (existingCrmGuide.length > 0) {
    await db.update(crmLeads).set({ status: "client_guide", product: "guide", updatedAt: now }).where(eq(crmLeads.id, existingCrmGuide[0].id));
  } else {
    await db.insert(crmLeads).values({ name, email, status: "client_guide", product: "guide", source: "guide_form", createdAt: now, updatedAt: now });
  }
  // Start nurture journey (skip when called from bundle flow to avoid duplicate emails)
  if (!opts?.skipJourney) {
    const gender = await resolveLifecycleGender(email);
    if (gender) await deferGrowFulfillmentEffect(() => startJourney({ email, firstName, lastName: name.split(" ").slice(1).join(" ") || "", phone: "", gender, journeyKey: getJourneyKey(gender, "guide") }));
  }
}

async function handleCourse(
  email: string,
  name: string,
  opts: { skipJourney?: boolean; emailMode?: "standalone" | "new_year_bundle" | "november_bundle" } = {},
) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");

  const existing = await db.select().from(productAccessTokens)
    .where(and(eq(productAccessTokens.email, email), eq(productAccessTokens.product, "course_249")))
    .orderBy(orderDesc(productAccessTokens.createdAt))
    .limit(1);
  const isNewYearBundle = opts.emailMode === "new_year_bundle";
  const isNovemberBundle = opts.emailMode === "november_bundle";

  const now = Date.now();
  const existingGuide = await db.select().from(productAccessTokens)
    .where(and(eq(productAccessTokens.email, email), eq(productAccessTokens.product, "guide_149")))
    .orderBy(orderDesc(productAccessTokens.createdAt))
    .limit(1);
  const courseToken = existing[0]?.token || crypto.randomBytes(32).toString("hex");
  const guideToken = existingGuide[0]?.token || crypto.randomBytes(32).toString("hex");
  // A duplicate November callback must not resend the combined access message
  // or create any replacement access. Existing full-course behavior remains
  // unchanged for standalone and historical New Year fulfillment.
  if (isNovemberBundle && existing.length > 0 && existingGuide.length > 0) {
    console.log("[GrowWebhook] November bundle course access already exists for");
    return;
  }
  if (existing.length === 0) {
    await db.insert(leads).values({ name, email, phone: "", source: isNovemberBundle ? "november_course_gift" : "paid_course" });
    await db.insert(productAccessTokens).values({
      token: courseToken, email, name, product: "course_249",
      expiresAt: now + 365 * 24 * 60 * 60 * 1000, accessCount: 0, createdAt: now,
    });
  }
  if (existingGuide.length === 0) {
    await db.insert(productAccessTokens).values({
      token: guideToken, email, name, product: "guide_149",
      expiresAt: now + 365 * 24 * 60 * 60 * 1000, accessCount: 0, createdAt: now,
    });
  }
  const COURSE_URL = `${SITE_BASE}/course/view?token=${courseToken}`;
  const GUIDE_URL = `${SITE_BASE}/guide/view?token=${guideToken}`;
  const firstName = name.trim().split(" ")[0];
  if (isNovemberBundle) {
    await notifyOwner({ title: "גישה לקורס במתנה בחבילת נובמבר", content: `${name} (${email}) קיבל גישה לקורס המלא במסגרת חבילת נובמבר. אין חיוב נוסף עבור הקורס.` });
  } else {
    await notifyOwner({ title: "רכישת קורס חדשה! 🎓", content: `${name} (${email}) רכש את הקורס ב-249 ₪` });
  }
  if (isNewYearBundle) {
    const bundleEmail = buildNewYearBundleAccessEmail({
      firstName,
      email,
      courseUrl: COURSE_URL,
      guideUrl: GUIDE_URL,
    });
    await sendEmail({
      to: { email, name },
      ...bundleEmail,
    });
  } else if (isNovemberBundle) {
    const bundleEmail = buildNovemberBundleAccessEmail({
      firstName,
      email,
      courseUrl: COURSE_URL,
      guideUrl: GUIDE_URL,
    });
    await sendEmail({
      to: { email, name },
      ...bundleEmail,
    });
  } else {
    await sendEmail({
    to: { email, name },
    subject: "הקורס שלך מחכה! 🎓",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">תודה על הרכישה! 🎓</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הקורס שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחתי מאוד על הצטרפותך לקורס "המסע"! 5 מודולים מעשיים ליצירת תנועה מהמקום הנוכחי אל האהבה שחיפשת.</p><div style="text-align:center;margin:32px 0;"><a href="${COURSE_URL}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">כניסה לקורס</a></div><div style="background:#ffe27c;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:15px;color:#191265;font-weight:bold;margin:0 0 8px;">🎁 הבונוס שלך - המדריך הדיגיטלי</p><p style="font-size:14px;color:#191265;margin:0 0 16px;">רכישת הקורס כוללת גם את המדריך "לבחור נכון" - ללא תשלום נוסף.</p><div style="text-align:center;"><a href="${GUIDE_URL}" style="display:inline-block;background:#191265;color:#ffe27c;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">פתיחת המדריך</a></div></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת את הקורס של הילית כספי.<br><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
    });
  }
    // Update CRM lead status to client_course
  const existingCrmCourse = await db.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.email, email)).limit(1);
  if (existingCrmCourse.length > 0) {
    await db.update(crmLeads).set({ status: "client_course", product: "course", updatedAt: now }).where(eq(crmLeads.id, existingCrmCourse[0].id));
  } else {
    await db.insert(crmLeads).values({ name, email, status: "client_course", product: "course", source: "direct", createdAt: now, updatedAt: now });
  }
  if (!opts.skipJourney) {
    const gender = await resolveLifecycleGender(email);
    if (gender) await deferGrowFulfillmentEffect(() => startJourney({ email, firstName, lastName: name.split(" ").slice(1).join(" ") || "", phone: "", gender, journeyKey: getJourneyKey(gender, "course") }));
  }
}
async function handleCoaching(email: string, name: string) {
  const db = await getDb();
  if (!db) throw new Error("grow_fulfillment_database_unavailable");
  // Idempotency: skip if already processed (handles installment webhooks)
  if (db) {
    const existing = await db.select().from(leads)
      .where(and(eq(leads.email, email), eq(leads.source, "paid_coaching")))
      .limit(1);
    if (existing.length > 0) {
      console.log("[GrowWebhook] Coaching already processed for");
      return;
    }
  }
  await db.insert(leads).values({ name, email, phone: "", source: "paid_coaching" });
  const firstName = name.trim().split(" ")[0];
  await notifyOwner({ title: "רכישת ליווי אישי חדשה! 🌟", content: `${name} (${email}) רכש חבילת ליווי` });
  await sendEmail({
    to: { email, name },
    subject: "ברוכים הבאים לתהליך! 🌟",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">ברוכים הבאים לתהליך! 🌟</h1></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחנו שהחלטת להצטרף לתהליך הבנה: 8 פגישות אישיות עם הילית או עם איש מקצוע מהצוות, לעבודה על דפוסים, בחירה ויישום בדרך לקשר.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">ניצור קשר ביום העסקים הקרוב לתיאום הפגישה הראשונה עם הילית או עם איש מקצוע מצוות הליווי. התהליך אינו כולל התחייבות להצעות היכרות או לזוגיות.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">בינתיים, אם יש שאלות, אני כאן:<br><a href="https://wa.me/972552442334" style="color:#191265;font-weight:bold;">וואטסאפ</a></p><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;"><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
}

export function buildCoachingMasOwnerNotification(name: string, email: string, verifiedSum: number) {
  const amount = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 }).format(verifiedSum);
  return {
    title: "רכישת ליווי אישי חדשה! 🌟 תהליך המסע",
    content: `${name} (${email}) רכש תהליך המסע (12 פגישות) ב-${amount} ₪`,
  };
}

async function handleCoachingMas(email: string, name: string, verifiedSum: number) {
  const db = await getDb();
  if (!db) throw new Error("grow_fulfillment_database_unavailable");
  // Idempotency: skip if already processed (handles installment webhooks)
  if (db) {
    const existing = await db.select().from(leads)
      .where(and(eq(leads.email, email), eq(leads.source, "paid_coaching_mas")))
      .limit(1);
    if (existing.length > 0) {
      console.log("[GrowWebhook] CoachingMas already processed for");
      return;
    }
  }
  const firstName = name.trim().split(" ")[0];
  await notifyOwner(buildCoachingMasOwnerNotification(name, email, verifiedSum));
  if (db) {
    await db.insert(leads).values({ name, email, phone: "", source: "paid_coaching_mas" });
    const now = Date.now();
    const existingCrm = await db.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.email, email)).limit(1);
    if (existingCrm.length > 0) {
      await db.update(crmLeads).set({ status: "client_coaching", product: "coaching_mas", updatedAt: now }).where(eq(crmLeads.id, existingCrm[0].id));
    } else {
      await db.insert(crmLeads).values({ name, email, status: "client_coaching", product: "coaching_mas", source: "direct", createdAt: now, updatedAt: now });
    }
  }
  await sendEmail({
    to: { email, name },
    subject: "ברוכים הבאים לתהליך המסע! 🌟",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">ברוכים הבאים לתהליך המסע! 🌟</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">12 פגישות להעמקה, תרגול ומשוב לאורך הדרך</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחנו שהחלטת להצטרף לתהליך המסע: 12 פגישות עם הילית או עם איש מקצוע מהצוות, לעבודה אישית, יישום ומשוב לאורך הדרך. התיאום נעשה בהתאם לתנאי השירות.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">ניצור קשר ביום העסקים הקרוב לתיאום הפגישה הראשונה עם הילית או עם איש מקצוע מצוות הליווי. התהליך אינו כולל התחייבות להצעות היכרות או לזוגיות.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">בינתיים, אם יש שאלות, אני כאן:<br><a href="https://wa.me/972552442334" style="color:#191265;font-weight:bold;">וואטסאפ</a></p><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;"><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
}

async function handleSession(email: string, name: string) {
  const db = await getDb();
  if (!db) throw new Error("grow_fulfillment_database_unavailable");
  // Idempotency: skip if already processed
  if (db) {
    const existing = await db.select().from(leads)
      .where(and(eq(leads.email, email), eq(leads.source, "paid_session")))
      .limit(1);
    if (existing.length > 0) {
      console.log("[GrowWebhook] Session already processed for");
      return;
    }
    await db.insert(leads).values({ name, email, phone: "", source: "paid_session" });
  }
  const firstName = name.trim().split(" ")[0];
  await sendEmail({
    to: { email, name },
    subject: "הפגישה שלנו מחכה! 💬",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">הרכישה הושלמה! 💬</h1></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">תודה שרכשתם פגישה אישית! אני אצור קשר ביום העסקים הקרוב לתיאום מועד הפגישה.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">בינתיים, אם יש שאלות, אני כאן:<br><a href="https://wa.me/972552442334" style="color:#191265;font-weight:bold;">וואטסאפ</a></p><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;"><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
}

export async function handleDatabase(
  email: string,
  name: string,
  phone: string,
  transactionId: string = "",
  couponCode?: string | null,
  opts: { skipEmailIfAlreadyPaid?: boolean } = {},
) {
  const db = await getDb();
  if (!db) throw new Error("grow_fulfillment_database_unavailable");
  const firstName = name.trim().split(" ")[0];
  const lastName = name.trim().split(" ").slice(1).join(" ") || "";
  const now = Date.now();

  // Email is immutable checkout authority. Phone/name are metadata, not ownership.
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedPhone = phone ? phone.trim().replace(/[\s\-]/g, "") : "";
  const existingCrmProfile = await db.select({
    id: crmLeads.id,
    gender: crmLeads.gender,
    quizSessionId: crmLeads.quizSessionId,
  }).from(crmLeads)
    .where(sql`LOWER(TRIM(${crmLeads.email})) = ${normalizedEmail}`)
    .orderBy(orderDesc(crmLeads.createdAt))
    .limit(1)
    .then(r => r[0] ?? null);
  let verifiedGender = existingCrmProfile?.gender === "female" || existingCrmProfile?.gender === "male"
    ? existingCrmProfile.gender
    : null;
  if (!verifiedGender && existingCrmProfile?.quizSessionId) {
    verifiedGender = await db.select({ gender: dnaQuizResults.gender })
      .from(dnaQuizResults)
      .where(eq(dnaQuizResults.sessionId, existingCrmProfile.quizSessionId))
      .limit(1)
      .then(r => r[0]?.gender === "female" || r[0]?.gender === "male" ? r[0].gender : null);
  }
  const exactSingles = await db.select({
    id: singles.id,
    email: singles.email,
    questionnaireToken: singles.questionnaireToken,
    questionnaireCompletedAt: singles.questionnaireCompletedAt,
    isPaid: singles.isPaid,
  })
    .from(singles)
    .where(sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`)
    .limit(2);
  if (exactSingles.length > 1 || exactSingles.some(row => row.email?.trim().toLowerCase() !== normalizedEmail))
    throw new GrowReconciliationError("grow_database_email_collision");
  let singleRecord = exactSingles[0] ?? null;
  if (!singleRecord && normalizedPhone.length >= 9) {
    const collisions = await db.select({ id: singles.id, email: singles.email }).from(singles)
      .where(sql`REPLACE(REPLACE(TRIM(${singles.phone}), '-', ''), ' ', '') = ${normalizedPhone}`).limit(2);
    if (collisions.length) throw new GrowReconciliationError("grow_database_phone_collision");
  }
  if (singleRecord && !singleRecord.questionnaireToken) throw new GrowReconciliationError("grow_database_token_missing");

  // Only the November bundle uses this narrowly-scoped repeat guard. The
  // payment ledger and webhook row are the primary idempotency boundary; this
  // also prevents a late duplicate callback from issuing another join email.
  if (singleRecord?.isPaid && opts.skipEmailIfAlreadyPaid) {
    console.log("[GrowWebhook] November database access already exists for");
    return;
  }

  if (singleRecord) {
    // Existing record found (created by registerBasicProfile with isPaid=false), mark as paid + active now
    const activated = await db.update(singles)
      .set({ isPaid: true, isActive: true, paymentRef: transactionId || null, subscriptionStartedAt: now, updatedAt: now })
      .where(and(eq(singles.id, singleRecord.id), sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`));
    if (Number((activated as any)?.[0]?.affectedRows ?? 0) !== 1) throw new Error("grow_database_activation_unconfirmed");
    console.log("[GrowWebhook] Marked existing single id=");
  } else {
    if (!verifiedGender) {
      // The DB requires a gender value. Do not invent one for a paid customer:
      // preserve the confirmed payment and flag the profile for manual recovery.
      console.error("[GrowWebhook] Paid database profile missing verified gender for");
      await notifyOwner({
        title: "נדרש שחזור פרופיל לאחר תשלום",
        content: `${name} (${normalizedEmail}) שילם למאגר, אך לא נמצא מגדר מאומת ב־CRM או בשאלון DNA. לא נוצר פרופיל חלקי. Transaction: ${transactionId || "N/A"}`,
      });
      throw new GrowReconciliationError("grow_database_verified_profile_missing");
    }
    // Create singles record with personal questionnaire token
    const token = crypto.randomBytes(32).toString("hex");
    const inserted = await db.insert(singles).values({
      firstName,
      lastName,
      gender: verifiedGender,
      seekingGender: null,
      age: 0,
      city: "",
      phone: normalizedPhone || null,
      email: normalizedEmail,
      questionnaireToken: token,
      isPaid: true,
      paymentRef: transactionId || null,
      subscriptionStartedAt: now,
      isActive: true, // show in database immediately after payment (profile may be incomplete)
      createdAt: now,
      updatedAt: now,
    });
    const singleId = (inserted as any)[0].insertId as number;
    if (!Number.isSafeInteger(singleId) || singleId <= 0) throw new Error("grow_database_insert_unconfirmed");
    singleRecord = { id: singleId, email: normalizedEmail, questionnaireToken: token, questionnaireCompletedAt: null, isPaid: true };

  }

  // A CRM lead becomes a database client only after this confirmed-payment webhook,
  // whether Grow found a full pre-payment draft or had to create a fallback row.
  if (existingCrmProfile) {
    await db.update(crmLeads)
      .set({ singleId: singleRecord.id, product: "database", status: "client_database", updatedAt: now })
      .where(eq(crmLeads.id, existingCrmProfile.id));
  } else {
    await db.insert(crmLeads).values({
      name, email: normalizedEmail, phone: normalizedPhone, source: "direct",
      product: "database", status: "client_database",
      singleId: singleRecord.id, createdAt: now, updatedAt: now,
    });
  }

  await db.insert(leads).values({ name, email, phone, source: "paid_database" });

  // If a legacy Plus payment was accepted before the database membership,
  // activate it only now, after Grow has confirmed the database payment.
  await deferGrowFulfillmentEffect(() => activatePendingPlusAfterRegistration({
    id: singleRecord.id,
    email: normalizedEmail,
    firstName,
    lastName,
    questionnaireToken: singleRecord.questionnaireToken,
    isPaid: true,
    isActive: true,
  }));

  if (singleRecord.questionnaireCompletedAt) {
    await deferGrowFulfillmentEffect(() => ensureDatabaseNowMatchTask({
      singleId: singleRecord.id,
      email: normalizedEmail,
      eligibleAt: now,
      couponCode,
    }));
  }

  const joinUrl = `${SITE_BASE}/join/questionnaire?token=${singleRecord.questionnaireToken}`;

  if (opts.skipEmailIfAlreadyPaid) {
    await notifyOwner({ title: "תשלום מאגר בחבילת נובמבר", content: `${name} (${email}) הצטרף למאגר במסגרת חבילת נובמבר הכוללת את הקורס במתנה. אין רכישת קורס נפרדת. Transaction: ${transactionId || 'N/A'}` });
  } else {
    await notifyOwner({ title: "תשלום מאגר חדש! 💛", content: `${name} (${email}) שילם דמי רישום למאגר ב-299 ₪. Transaction: ${transactionId || 'N/A'}` });
  }

  // Send personal join link email
  await sendEmail({
    to: { email, name },
    subject: `${firstName}, הקישור האישי שלך למאגר 💛`,
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">הצטרפת למאגר הרווקים שלי — מלאי את השאלון המדעי ואמצא לך התאמה &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847;</div><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">ברוכים הבאים למאגר! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הקישור האישי שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחה שהחלטת להצטרף למאגר הרווקים שלי. הקישור הבא הוא אישי ומאפשר שימוש חד-פעמי בלבד.</p><div style="text-align:center;margin:32px 0;"><a href="${joinUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">מילוי השאלון המדעי</a></div><div style="background:#f0eadc;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:14px;color:#191265;font-weight:bold;margin:0 0 8px;">לפני שמתחילים:</p><ul style="font-size:14px;color:#555;margin:0;padding-right:20px;line-height:2;"><li>מומלץ למלא אותו במקום שקט ולהקדיש את הזמן</li><li>הכינו תמונה עדכונית ואמיתית</li><li>הקישור תקף ל-30 יום ולשימוש חד-פעמי בלבד</li></ul></div><p style="font-size:13px;color:#888;margin:24px 0 0;">לא ניתן להעביר את הקישור לאחרים. אם יש בעיה, כתבו לי בוואטסאפ.</p><div style="text-align:center;margin:24px 0;"><a href="https://wa.me/972552442334" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">וואטסאפ עם הילית</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת כניסה למאגר הרווקים של הילית כספי.<br><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
}

// ─── Live Event handler ─────────────────────────────────────────────────────────
async function handleLiveEvent(email: string, name: string, phone: string) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");

  // Idempotency: skip if already registered
  const existing = await db.select().from(liveEventRegistrations)
    .where(eq(liveEventRegistrations.email, email))
    .limit(1);

  const firstName = name.trim().split(" ")[0];
  const now = Date.now();

  if (existing.length > 0) {
    console.log("[GrowWebhook] Live event already registered for");
    return;
  }

  // Register in DB
  await db.insert(liveEventRegistrations).values({
    eventSlug: "live-qa-june-2026",
    name,
    email,
    phone: phone || "",
    guideSent: true,
    confirmationSent: true,
    createdAt: now,
  });

  // Generate guide token and send email
  const guideToken = crypto.randomBytes(32).toString("hex");
  await db.insert(productAccessTokens).values({
    token: guideToken, email, name, product: "guide_live_bonus",
    expiresAt: now + 365 * 24 * 60 * 60 * 1000, accessCount: 0, createdAt: now,
  });

  const GUIDE_URL = `${SITE_BASE}/guide/view?token=${guideToken}`;
  const ZOOM_LINK = "https://us06web.zoom.us/j/86584508771?pwd=XYV0VbPuuGMmaxdMHoOpCa8mmFxx2n.1";

  await notifyOwner({
    title: "נרשם/ה ללייב! 🎉",
    content: `${name} (${email}) רכש/ה כרטיס ללייב 16.6`,
  });

  await sendEmail({
    to: { email, name },
    subject: "ברוכים הבאים ללייב! 💥",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">ברוכים הבאים ללייב! 💥</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">שאלות ותשובות עם הילית כספי | יום שלישי 16.6 ב-20:30</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">שמחתי שהצטרפתם ללייב שלי! ניפגש ביום שלישי <strong>16.6 בשעה 20:30</strong> בזום.</p><div style="background:#f8f6ff;border-radius:12px;padding:20px 24px;margin:20px 0;text-align:center;"><p style="font-size:14px;color:#191265;font-weight:bold;margin:0 0 12px;">קישור הזום שלך:</p><a href="${ZOOM_LINK}" style="display:inline-block;background:#191265;color:white;font-size:16px;font-weight:bold;padding:14px 32px;border-radius:10px;text-decoration:none;">כניסה ללייב בזום</a><p style="font-size:12px;color:#888;margin:10px 0 0;">Meeting ID: 865 8450 8771 | Passcode: 696071</p></div><div style="background:#191265;border-radius:12px;padding:20px 24px;margin:20px 0;"><p style="color:#ffe27c;font-weight:bold;font-size:15px;margin:0 0 8px;">🎁 בונוס מיוחד ל-50 הנרשמים הראשונים</p><p style="color:rgba(255,255,255,0.8);font-size:14px;line-height:1.6;margin:0 0 16px;">אתם אחד מ-50 הנרשמים הראשונים וזכאים לקבל בחינם את המדריך שלי “לבחור נכון” — שווי ₪249.</p><div style="text-align:center;"><a href="${GUIDE_URL}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:16px;font-weight:bold;padding:14px 32px;border-radius:10px;text-decoration:none;">פתיחת המדריך</a></div></div><p style="font-size:14px;color:#555;line-height:1.7;margin:16px 0;">ממליצה להכין שאלות מראש — לא כל אחד יספיק לשאול בלייב. אפשר גם לשלוח שאלות מראש בווטסאפ:</p><div style="text-align:center;"><a href="https://wa.me/972552442334" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">שלחי/שלח שאלה לפני הלייב</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלתם מייל זה כי נרשמתם ללייב של הילית כספי.<br><a href="${SITE_BASE}/unsubscribe?email=${encodeURIComponent(email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
  });
}

// ─── Tu B'Av Bundle handler ─────────────────────────────────────────────────────
async function handleBundleTuBav(email: string, name: string, phone: string, transactionId: string = "") {
  // Bundle = Database + Guide. Run both handlers.
  // 1. Handle database onboarding (creates singles record, sends questionnaire email)
  await handleDatabase(email, name, phone, transactionId);
  // 2. Handle guide delivery (creates access token, sends guide email)
  // Skip the women_guide journey to avoid sending a duplicate "ברוכה הבאה לצד השני" email
  await handleGuide(email, name, { skipJourney: true });
  // 3. Notify owner about bundle purchase
  await notifyOwner({ title: "רכישת חבילת טו באב! 💜", content: `${name} (${email}) רכש/ה את חבילת טו באב (מאגר + מדריך) ב-349 ₪. Transaction: ${transactionId || 'N/A'}` });
  console.log("[GrowWebhook] Bundle Tu B");
}

// ─── New Year Bundle handler ──────────────────────────────────────────────────
async function handleBundleNewYear(email: string, name: string, phone: string, transactionId: string = "", amount: number = 399) {
  // The course handler grants both course and guide access. This creates two
  // customer emails in total: database onboarding and one digital-access email.
  await handleDatabase(email, name, phone, transactionId);
  await handleCourse(email, name, { skipJourney: true, emailMode: "new_year_bundle" });
  await notifyOwner({
    title: "רכישת חבילת שנה חדשה",
    content: `${name} (${email}) רכש/ה את חבילת השנה החדשה (מאגר + מדריך + קורס) ב־${amount} ₪. Transaction: ${transactionId || "N/A"}`,
  });
  console.log("[GrowWebhook] New Year bundle completed for");
}

// ─── November Bundle handler ──────────────────────────────────────────────────
async function handleBundleNovember(email: string, name: string, phone: string, transactionId: string = "") {
  // Database enrollment sends the personal questionnaire link. The course path
  // creates/reuses the normal full-course + included guide tokens, but sends one
  // November combined access email and deliberately skips the course nurture.
  await handleDatabase(email, name, phone, transactionId, undefined, { skipEmailIfAlreadyPaid: true });
  await handleCourse(email, name, { skipJourney: true, emailMode: "november_bundle" });
  console.log("[GrowWebhook] November bundle completed for");
}

export async function handlePlus(email: string, name: string, transactionId: string, sum: number, data: any) {
  const { hasPaidDatabaseMembership } = await import("../shared/plusDatabaseEligibility");
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const normalizedEmail = email.trim().toLowerCase();
  const original = data.original as Awaited<ReturnType<typeof getOriginalGrowCheckout>>;
  if (!original || original.product !== "plus" || original.email.trim().toLowerCase() !== normalizedEmail
    || original.amountAgorot !== Math.round(sum * 100)) throw new GrowReconciliationError("grow_plus_original_missing");
  const exactSingles = await db.select().from(singles)
    .where(sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`)
    .limit(2);
  if (exactSingles.length > 1 || exactSingles.some(row => row.email?.trim().toLowerCase() !== normalizedEmail))
    throw new GrowReconciliationError("grow_plus_email_collision");
  const single = exactSingles[0];
  if (original.verifiedSingleId && single?.id !== original.verifiedSingleId)
    throw new GrowReconciliationError("grow_plus_original_owner_mismatch");
  const now = Date.now();
  const [verifiedPayment] = transactionId
    ? await db.select().from(completedPayments).where(and(
      eq(completedPayments.transactionId, transactionId),
      eq(completedPayments.product, "plus"),
    )).limit(1)
    : [];
  if (!verifiedPayment || verifiedPayment.email?.trim().toLowerCase() !== normalizedEmail
    || verifiedPayment.amountAgorot !== original.amountAgorot || !verifiedPayment.paidAt)
    throw new Error("grow_plus_durable_payment_missing");
  const paidAt = verifiedPayment.paidAt;
  const [intent] = await db.select().from(plusCheckoutIntents)
    .where(sql`LOWER(TRIM(${plusCheckoutIntents.email})) = ${normalizedEmail}`).limit(1);
  if (!intent || intent.processToken !== original.processToken || !intent.renewalAccepted || !intent.termsAccepted || !intent.boostAccepted)
    throw new GrowReconciliationError("grow_plus_original_intent_missing");
  const [existingMember] = single ? await db.select().from(plusPilotMembers)
    .where(eq(plusPilotMembers.singleId, single.id)).limit(1) : [];
  // No inquiry contract currently supplies a independently verified recurring
  // ID. Never persist subscriptionId/recurringPaymentId/process tokens from a
  // notification; preserve the existing subscriber identity without rotation.
  const providerSubscriptionId = existingMember?.providerSubscriptionId || intent.providerSubscriptionId || null;
  const intentUpdate = await db.update(plusCheckoutIntents).set({
    status: "paid_pending_profile",
    providerTransactionId: transactionId || null,
    amountAgorot: original.amountAgorot,
    singleId: single?.id || null,
    paidAt,
    updatedAt: now,
  }).where(and(eq(plusCheckoutIntents.id, intent.id), sql`BINARY ${plusCheckoutIntents.processToken} = BINARY ${original.processToken}`));
  if (Number((intentUpdate as any)?.[0]?.affectedRows ?? 0) !== 1) throw new Error("grow_plus_intent_persistence_failed");

  if (single && hasPaidDatabaseMembership(single)) {
    const durableProof = async () => {
      const { matchBoostMemberships } = await import("../drizzle/schema");
      const [member] = await db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, single.id)).limit(1);
      const [event] = member ? await db.select().from(plusPaymentEvents).where(and(
        eq(plusPaymentEvents.plusMemberId, member.id), eq(plusPaymentEvents.providerTransactionId, transactionId))).limit(1) : [];
      const [boost] = await db.select().from(matchBoostMemberships).where(eq(matchBoostMemberships.singleId, single.id)).limit(1);
      return member?.status === "active" && member.lastPaymentTransactionId === transactionId
        && event?.amountAgorot === original.amountAgorot && boost?.status === "active"
        && boost.algorithmicDisclosureAccepted && boost.anonymousProfileAccepted && boost.termsAccepted;
    };
    if (!await durableProof()) {
      // activatePlusForSingle sends only after these durable core records. If
      // the final send fails/has unknown acceptance, retries read the proof and
      // MUST NOT re-invoke its email-sending path.
      await claimGrowServiceDelivery(transactionId, normalizedEmail, "plus_activation");
      try { await activatePlusForSingle({
      single,
      email: normalizedEmail,
      name,
      transactionId,
      amountAgorot: original.amountAgorot,
      providerSubscriptionId,
      paidAt,
      }); } catch (error) { if (!await durableProof()) throw error; }
      if (!await durableProof()) throw new Error("grow_plus_entitlement_unconfirmed");
    }
    await db.update(plusCheckoutIntents).set({ status: "active", updatedAt: now }).where(eq(plusCheckoutIntents.id, intent.id));
    return;
  }

  const [existingCrm] = await db.select({ id: crmLeads.id }).from(crmLeads)
    .where(sql`LOWER(TRIM(${crmLeads.email})) = ${email}`).limit(1);
  if (existingCrm) {
    await db.update(crmLeads).set({
      name,
      phone: data.payerPhone || data.phone || undefined,
      paymentRef: transactionId || undefined,
      updatedAt: now,
    }).where(eq(crmLeads.id, existingCrm.id));
  } else {
    await db.insert(crmLeads).values({
      name,
      email,
      phone: data.payerPhone || data.phone || null,
      source: "direct",
      status: "new_lead",
      paymentRef: transactionId || null,
      createdAt: now,
      updatedAt: now,
    });
  }

  const registrationUrl = `${SITE_BASE}/database`;
  await sendEmail({
    to: { email, name },
    subject: "התשלום ל־Database Plus התקבל",
    htmlContent: `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:620px;margin:auto;padding:28px;color:#292552"><h2 style="color:#191265">התשלום ל־Database Plus התקבל</h2><p style="line-height:1.8">המנוי עדיין לא הופעל, משום שלא נמצאה חברות מאגר פעילה בכתובת המייל שבה בוצע התשלום.</p><p style="line-height:1.8">Database Plus הוא שירות המשך לחברי המאגר בלבד. כדי להפעיל אותו יש להשלים קודם את ההצטרפות למאגר. לאחר שתשלום המאגר יאושר, מנוי Plus שכבר שולם יופעל אוטומטית ואין צורך לשלם עליו שוב.</p><p style="text-align:center;margin:28px 0"><a href="${registrationUrl}" style="display:inline-block;background:#191265;color:#ffe27c;text-decoration:none;padding:14px 24px;border-radius:12px;font-weight:bold">להצטרפות למאגר</a></p><p style="font-size:13px;color:#666;line-height:1.7">אם כבר קיימת חברות מאגר בכתובת מייל אחרת, יש לפנות אלינו כדי שנחבר בין הרשומות לפני ניסיון תשלום נוסף.</p></div>`,
  });
  await notifyOwner({ title: "נדרש טיפול: Plus שולם ללא חברות מאגר", content: `${name} (${email}) רכש/ה Plus, אך לא נמצאה חברות מאגר פעילה. אין להפעיל את Plus לפני אישור תשלום המאגר או חיבור לרשומת מאגר קיימת.` });
  throw new GrowReconciliationError("grow_plus_paid_pending_profile");
}

async function handleMatchBoost(email: string, transactionId: string, sum: number, checkoutReference?: string) {
  const { fulfillPaidBoostPayment, parseBoostCheckoutReference } = await import("./matchBoostRouter");
  const { matchBoostRequests } = await import("../drizzle/schema");
  const db = await getDb();
  if (!db) throw new Error("grow_boost_database_unavailable");
  const bound = checkoutReference && parseBoostCheckoutReference(checkoutReference);
  if (!bound) throw new GrowReconciliationError("grow_boost_original_reference_missing");
  const owners = await db.select({ id: singles.id, email: singles.email }).from(singles)
    .where(sql`LOWER(TRIM(${singles.email})) = ${email.trim().toLowerCase()}`).limit(2);
  if (owners.length !== 1 || owners[0].id !== bound.singleId)
    throw new GrowReconciliationError("grow_boost_original_owner_collision");
  const [transactionRequest] = await db.select().from(matchBoostRequests)
    .where(eq(matchBoostRequests.providerTransactionId, transactionId)).limit(1);
  if (transactionRequest && (transactionRequest.id !== bound.requestId || transactionRequest.singleId !== bound.singleId))
    throw new GrowReconciliationError("grow_boost_transaction_request_collision");
  const result = await fulfillPaidBoostPayment({
    email,
    transactionId,
    amountAgorot: Math.round(sum * 100),
    checkoutReference,
  });
  const [proof] = await db.select().from(matchBoostRequests).where(and(
    eq(matchBoostRequests.id, bound.requestId), eq(matchBoostRequests.singleId, bound.singleId))).limit(1);
  if (!proof?.paidAt || !["paid", "queued", "reviewing", "approved", "rejected", "refunded"].includes(proof.status))
    throw new Error("grow_boost_entitlement_unconfirmed");
  if (!result.alreadyProcessed) {
    await notifyOwner({
      title: result.delivered ? "Boost נרכש ונשלח" : "Boost נרכש ונשמר כקרדיט",
      content: result.delivered
        ? `עסקת Boost בסך ${sum} ש״ח אושרה וההצעה האלגוריתמית נשלחה.`
        : `עסקת Boost בסך ${sum} ש״ח אושרה, אך המועמד/ת לא היו זמינים בבדיקה הסופית. נשמר קרדיט אוטומטי.`,
    });
  }
  return result;
}

// ─── UTM extraction helper ────────────────────────────────────────────────────
// Grow passes back any extra query params from the payment URL in the webhook body.
// We look for utm_source / utm_medium / utm_campaign / utm_content in multiple places:
// 1. data.utm_source (Grow may forward query params as top-level fields)
// 2. data.extraParams / data.customFields (some Grow versions nest them)
// 3. data.paymentLinkUrl (the original URL we sent the user to — parse its query string)
function extractUtmFromWebhook(data: any): { utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string } {
  // Helper to pull a value from multiple possible locations
  const get = (key: string): string | undefined => {
    const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()); // utm_source → utmSource
    return (
      data[key] ||
      data[camel] ||
      data.extraParams?.[key] ||
      data.customFields?.[key] ||
      undefined
    ) || undefined;
  };
  // Also try to parse from the original payment link URL if Grow echoes it back
  let fromUrl: Record<string, string> = {};
  try {
    const urlStr = data.paymentLinkUrl || data.returnUrl || "";
    if (urlStr) {
      const u = new URL(urlStr);
      fromUrl = Object.fromEntries(u.searchParams.entries());
    }
  } catch {}
  return {
    utmSource:   get("utm_source")   || fromUrl["utm_source"]   || undefined,
    utmMedium:   get("utm_medium")   || fromUrl["utm_medium"]   || undefined,
    utmCampaign: get("utm_campaign") || fromUrl["utm_campaign"] || undefined,
    utmContent:  get("utm_content")  || fromUrl["utm_content"]  || undefined,
  };
}

// ─── Main webhook handler (exported, registered in index.ts) ──────────────────
export async function handleGrowWebhook(body: any, context: { boostCheckoutReference?: string; plusCheckoutReference?: string; liveCheckoutReference?: string; recoveryCheckoutReference?: string; accountingRetry?: boolean } = {}): Promise<void> {
  // Support both PaymentLinks (new) and legacy formats
  const data = body?.data ?? body;
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const scalarFields = ["payerEmail", "email", "fullName", "payer_name", "payerPhone", "phone", "sum", "paymentSum", "description", "paymentDesc", "transactionId", "transactionCode", "transactionToken", "processToken", "paymentLinkProcessToken", "processId", "statusCode", "paymentDate"];
  for (const field of scalarFields) {
    const value = data[field];
    if (value !== undefined && value !== null && (typeof value !== "string" && typeof value !== "number"
      || String(value).length > 2000 || /[\r\n\x00]/.test(String(value)))) return;
  }
  // SDK/redirect success is not a Grow transaction and must not reach storage,
  // merchant inquiry, approval, fulfillment, messaging or conversion side effects.
  if (!/^\d{3,30}$/.test(String(data.transactionId || data.transactionCode || "").trim())
    || !/^[A-Za-z0-9]{12,200}$/.test(String(data.transactionToken || ""))) return;
  let email: string = (data.payerEmail || data.email || "").trim().toLowerCase();
  let name: string = (data.fullName || data.payer_name || "").trim();
  let phone: string = (data.payerPhone || data.phone || "").trim();
  const sumRaw = data.sum ?? data.paymentSum ?? 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(sumRaw))) return;
  const sum = Number(sumRaw);
  if (!Number.isFinite(sum) || sum <= 0 || !Number.isSafeInteger(Math.round(sum * 100))) return;
  const desc: string = data.description || data.paymentDesc || "";
  const transactionId: string = String(data.transactionId || data.transactionCode || "").trim();
  const processToken: string = data.paymentLinkProcessToken || data.processToken || "";
  const hasVerifiedPlusReference = verifyPlusCheckoutReference(context.plusCheckoutReference, email);
  const verifiedLiveTier = verifyLiveCheckoutReference(context.liveCheckoutReference, email);
  const verifiedRecoveryReference = verifyPurchaseRecoveryCheckoutReference(context.recoveryCheckoutReference, email);
  if (context.recoveryCheckoutReference && !verifiedRecoveryReference) throw new Error("purchase_recovery_reference_invalid");
  // A CreatePaymentProcess checkout uses processToken; Payment Links also carry
  // paymentLinkProcessToken, which may identify a different object.
  const liveProcessToken = String(data.processToken || data.paymentLinkProcessToken || "").trim();
  let verifiedBoostReference: string | undefined;
  if (context.boostCheckoutReference) {
    try {
      const { parseBoostCheckoutReference } = await import("./matchBoostRouter");
      if (parseBoostCheckoutReference(context.boostCheckoutReference)) {
        verifiedBoostReference = context.boostCheckoutReference;
      }
    } catch (error) {
      console.warn("[GrowWebhook] Boost checkout reference verification failed");
    }
  }
  // Extract UTM attribution data from the webhook payload
  let utm = extractUtmFromWebhook(data);
  if (utm.utmSource) console.log("[GrowWebhook] UTM detected from webhook: source=");
  // If webhook has no UTM, fall back to UTM saved in crm_leads during createProcess
  // (Grow does not forward UTM params in the webhook, but we save them when the user initiates payment)
  // Always fetch from DB to get ga4ClientId; also fill UTM if not in webhook
  let storedGa4ClientId: string | undefined;
  let storedGa4SessionId: string | undefined;
  if (email) {
    try {
      const db = await getDb();
      if (db) {
        const [crmRow] = await db.select({
          utmSource: crmLeads.utmSource,
          utmMedium: crmLeads.utmMedium,
          utmCampaign: crmLeads.utmCampaign,
          utmContent: crmLeads.utmContent,
          ga4ClientId: crmLeads.ga4ClientId,
          ga4SessionId: crmLeads.ga4SessionId,
        }).from(crmLeads).where(eq(crmLeads.email, email)).limit(1);
        if (crmRow?.utmSource && !utm.utmSource) {
          utm = {
            utmSource: crmRow.utmSource ?? undefined,
            utmMedium: crmRow.utmMedium ?? undefined,
            utmCampaign: crmRow.utmCampaign ?? undefined,
            utmContent: crmRow.utmContent ?? undefined,
          };
          console.log("[GrowWebhook] UTM from DB fallback: source=");
        }
        if (crmRow?.ga4ClientId) {
          storedGa4ClientId = crmRow.ga4ClientId;
          console.log("[GrowWebhook] ga4ClientId from DB:");
        }
        if (crmRow?.ga4SessionId) {
          storedGa4SessionId = crmRow.ga4SessionId;
          console.log("[GrowWebhook] ga4SessionId from DB:");
        }
      }
    } catch (e) {
      console.warn("[GrowWebhook] UTM/GA4 DB fallback failed:");
    }
  }

   if (!email) {
    console.warn("[GrowWebhook] Missing email or name, skipping:");
    return;
  }

  // Detect product
  let product: string | null = null;

  // 1. Try to match by payment link token prefix (most reliable)
  if (processToken) {
    for (const [prefix, prod] of Object.entries(GROW_LINK_TO_PRODUCT)) {
      if (processToken.startsWith(prefix) || processToken.includes(prefix)) {
        product = prod;
        break;
      }
    }
  }
  // 2. Try by description (takes priority over processToken for bundle detection)
  const descProduct = detectProductByDesc(desc);
  if (descProduct) {
    // Description is more specific than processToken for bundles (bundle_tubav uses same pageCode as database)
    if (descProduct === "bundle_tubav" || descProduct === "bundle_new_year" || descProduct === NOVEMBER_BUNDLE_PRODUCT || descProduct === "match_boost" || descProduct === "plus" || descProduct === LIVE_PRODUCT || !product) {
      product = descProduct;
    }
  }
  if (hasVerifiedPlusReference) product = "plus";
  if (verifiedLiveTier) product = verifiedLiveTier.startsWith("database_live") ? "database" : LIVE_PRODUCT;
  if (verifiedRecoveryReference) product = verifiedRecoveryReference.product;
  // 3. A 99₪ charge is ambiguous with the historical live event, and the temporary
  // Plus Sandbox uses 1₪. If this email has a pending Plus checkout, prefer Plus;
  // otherwise continue to the normal amount fallback.
  if (!product && isPotentialPlusCharge(sum) && email) {
    try {
      const db = await getDb();
      if (db) {
        const [pendingPlus] = await db.select({ id: plusCheckoutIntents.id })
          .from(plusCheckoutIntents)
          .where(and(eq(plusCheckoutIntents.email, email), eq(plusCheckoutIntents.status, "pending")))
          .limit(1);
        if (pendingPlus) product = "plus";
      }
    } catch (error) {
      console.warn("[GrowWebhook] Plus pending lookup failed");
    }
  }
  // 4. If still no product, detect by amount.
  if (!product) product = detectProductByAmount(sum);
  if (liveProcessToken && (product === "personal_matchmaking" || descProduct === "personal_matchmaking")) {
    const { personalMatchmakingOrders } = await import("../drizzle/schema");
    const db = await getDb();
    const [order] = db ? await db.select().from(personalMatchmakingOrders)
      .where(sql`BINARY ${personalMatchmakingOrders.processToken} = BINARY ${liveProcessToken}`).limit(1) : [];
    if (order?.processToken === liveProcessToken) product = "personal_matchmaking";
  }
  // 5. Final override: if processToken matched "database" or "guide" but sum is 349 (bundle price), it's actually bundle_tubav
  // The bundle uses the DATABASE pageCode, but Grow may return a processToken that matches guide hash.
  if ((product === "database" || product === "guide") && sum === 349) {
    console.log("[GrowWebhook] Overriding product from");
    product = "bundle_tubav";
  }
  if (product !== "personal_matchmaking" && product !== "bundle_new_year" && product !== NOVEMBER_BUNDLE_PRODUCT && (sum === 399 || sum === 449)) {
    console.log("[GrowWebhook] Overriding product from");
    product = "bundle_new_year";
  }
  if (product !== "personal_matchmaking" && product !== "match_boost" && sum >= 19 && sum <= 21) {
    console.log("[GrowWebhook] Overriding product from");
    product = "match_boost";
  }

  const original = await getOriginalGrowCheckout({ processToken: liveProcessToken });
  if (original) {
    // Product and recipient come only from the server-stored checkout. Do not
    // relabel a verified original from payer-controlled name/description/phone.
    product = original.product;
  }
  let purchaseTracking: {
    id: number;
    name: string;
    phone: string;
    couponCode: string | null;
    providerProcessToken: string | null;
    confirmedTransactionId: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    utmContent: string | null;
    confirmedAt: number | null;
    purchaseEventId: string | null;
    fbp: string | null;
    fbc: string | null;
    clientIp: string | null;
    clientUserAgent: string | null;
    attributionExpiresAt: number | null;
  } | null = null;
  if (product && email) {
    try {
      const db = await getDb();
      if (db) {
        // November cannot use the legacy email/product fallback: its 349 ILS
        // price historically identifies Tu B'Av. The callback must resolve to
        // this exact server-created process before the later binding check.
        const trackingWhere = and(sql`BINARY ${paymentLeads.providerProcessToken} = BINARY ${liveProcessToken}`,
          sql`LOWER(TRIM(${paymentLeads.email})) = ${email}`, eq(paymentLeads.product, product));
        const [row] = await db.select({
          id: paymentLeads.id,
          name: paymentLeads.name,
          phone: paymentLeads.phone,
          couponCode: paymentLeads.couponCode,
          providerProcessToken: paymentLeads.providerProcessToken,
          confirmedTransactionId: paymentLeads.confirmedTransactionId,
          utmSource: paymentLeads.utmSource,
          utmMedium: paymentLeads.utmMedium,
          utmCampaign: paymentLeads.utmCampaign,
          utmContent: paymentLeads.utmContent,
          confirmedAt: paymentLeads.confirmedAt,
          purchaseEventId: paymentLeads.purchaseEventId,
          fbp: paymentLeads.fbp,
          fbc: paymentLeads.fbc,
          clientIp: paymentLeads.clientIp,
          clientUserAgent: paymentLeads.clientUserAgent,
          attributionExpiresAt: paymentLeads.attributionExpiresAt,
        }).from(paymentLeads)
          .where(trackingWhere)
          .orderBy(orderDesc(paymentLeads.createdAt))
          .limit(1);
        if (row) purchaseTracking = row;
      }
    } catch (error) {
      console.warn("[PurchaseTracking] Checkout attribution lookup failed");
    }
  }

  // payment_leads is mutable per email/product: a later production checkout can
  // overwrite the TEST1 binding before its first callback or a verified retry.
  // Hold every unbound/unauthorized 1 ILS notification BEFORE receipt dedupe or
  // any approval, fulfillment, measurement or messaging. Amount alone does not
  // prove TEST1. Preserve a genuine non-TEST1 coupon only when this same provider
  // process is bound to its server-created lead; never the legacy email fallback.
  let boundTestCheckout = Boolean(
    purchaseTracking?.couponCode?.trim().toUpperCase() === "TEST1"
    && purchaseTracking.providerProcessToken
    && purchaseTracking.providerProcessToken === liveProcessToken
    && sum === 1
  );
  if (boundTestCheckout) {
    const { isLiveTestCheckout } = await import("./liveTestCoupon");
    boundTestCheckout = isLiveTestCheckout(product || "", purchaseTracking?.couponCode, email);
  }
  const boundRegularCouponCheckout = Boolean(
    purchaseTracking?.couponCode?.trim()
    && purchaseTracking.couponCode.trim().toUpperCase() !== "TEST1"
    && liveProcessToken
    && purchaseTracking.providerProcessToken === liveProcessToken
  );
  if (sum === 1 && !boundTestCheckout && !boundRegularCouponCheckout) {
    console.warn("[CheckoutSafety] One-shekel notification held: exact authorized binding required; manual review, no funding or activation");
    return;
  }

  // The new 349 ILS November bundle is intentionally not a price discriminator.
  // It must carry the dedicated canonical description and bind to the exact
  // server-created payment intent/process token. This retains historical 349
  // Tu B'Av callback behavior while rejecting fabricated or mismatched claims.
  let novemberSupersededProcess = false;
  if (product === NOVEMBER_BUNDLE_PRODUCT) {
    if (!isValidNovemberBundleWebhookBinding({
      sum,
      webhookProcessToken: liveProcessToken,
      checkoutProcessToken: purchaseTracking?.providerProcessToken,
      couponCode: purchaseTracking?.couponCode,
    })) {
      let hasNovemberCheckoutLead = false;
      if (sum === NOVEMBER_BUNDLE_PRICE && email) {
        try {
          const db = await getDb();
          const [lead] = db ? await db.select({ id: paymentLeads.id }).from(paymentLeads)
            .where(and(eq(paymentLeads.email, email), eq(paymentLeads.product, NOVEMBER_BUNDLE_PRODUCT))).limit(1) : [];
          hasNovemberCheckoutLead = Boolean(lead);
        } catch {
          hasNovemberCheckoutLead = false;
        }
      }
      if (!isSupersededNovemberProcessCandidate({
        sum, transactionId,
        webhookProcessToken: liveProcessToken,
        checkoutProcessToken: purchaseTracking?.providerProcessToken,
        hasNovemberCheckoutLead,
      })) {
        throw new Error("November bundle payment is not bound to the exact server checkout or price");
      }
      novemberSupersededProcess = true;
      console.warn("[CheckoutSafety] November payment on a superseded server process; fulfilment requires provider-confirmed accounting");
    }
  }

  console.log("[GrowWebhook] Payment notification received; product=");

  if (!product) {
    console.warn("[GrowWebhook] Product classification unavailable");

    return;
  }

  // Grow's ApproveTransaction acknowledges a notification; it does NOT verify
  // a payment. New live offers require a signed checkout and an independent
  // GetTransactionInfo read from Grow before any idempotency/paid record write.
  if (product === LIVE_PRODUCT && !verifiedLiveTier) throw new Error("Live checkout missing signed reference");
  if (verifiedLiveTier) {
    const { matchesPaidLiveCheckout } = await import("./liveOctober");
    if (verifiedLiveTier.endsWith("_test")) {
      const { isLiveTestCheckout } = await import("./liveTestCoupon");
      if (!isLiveTestCheckout(product || "", purchaseTracking?.couponCode, email))
        throw new Error("TEST1 checkout no longer authorized");
    }
    if (!purchaseTracking || !matchesPaidLiveCheckout({
      tier: verifiedLiveTier, product, couponCode: purchaseTracking.couponCode,
      webhookProcessToken: liveProcessToken, orderProcessToken: purchaseTracking.providerProcessToken,
      transactionId, transactionToken: String(data.transactionToken || ""),
      statusCode: data.statusCode, status: data.status, sum,
    })) {
      throw new Error("Live payment or checkout not verified");
    }
  }

  // Forward-only accounting is independent of fulfillment and legacy SDK callbacks.
  // Uncertain/mismatched notifications are retained for review, never guessed into revenue.
  const accountingInput = {
    transactionId, transactionToken: String(data.transactionToken || ""),
    processId: String(data.processId || ""), processToken: liveProcessToken,
    product, email, amountAgorot: Math.round(sum * 100), receivedAt: Date.now(),
    paymentDate: data.paymentDate, statusCode: data.statusCode,
    couponCode: measurementCheckoutUtm()?.couponCode,
    testCheckout: boundTestCheckout,
    requireCheckoutBinding: true,
    utmSource: measurementCheckoutUtm()?.utmSource, utmMedium: measurementCheckoutUtm()?.utmMedium,
    utmCampaign: measurementCheckoutUtm()?.utmCampaign, utmContent: measurementCheckoutUtm()?.utmContent,
  };
  function measurementCheckoutUtm() {
    return purchaseTracking && purchaseTracking.providerProcessToken === liveProcessToken && liveProcessToken
      ? purchaseTracking : null;
  }
  // Propagate receipt-storage failures so the provider can retry the same identity.
  const accountingResult = await recordGrowPaymentOnce(accountingInput);
  if (accountingResult === "pending") {
    context.accountingRetry = true;
    return;
  }
  // A persisted review receipt is not proof of payment. Leave it for
  // reconciliation without activating a product, acknowledging or emailing.
  if (accountingResult === "review") return;
  // Development/disabled accounting is not confirmation. Every product must stop
  // before paid state, measurement, acknowledgment or delivery without a proof.
  if (!["recorded", "duplicate"].includes(accountingResult)) return;
  // A superseded November process is fulfilled only after Grow confirmed this
  // exact transaction and amount (recorded / duplicate), never on notification alone.
  if (novemberSupersededProcess && !["recorded", "duplicate"].includes(accountingResult)) {
    console.warn("[CheckoutSafety] Superseded November payment held: provider confirmation required");
    return;
  }
  if (novemberSupersededProcess && accountingResult === "recorded") {
    await notifyOwner({
      title: "תשלום נובמבר התקבל בתהליך תשלום קודם",
      content: `התקבל תשלום של ${sum} ₪ מ־${email} בתהליך תשלום שנפתח קודם. Grow אישר את העסקה, והחבילה מופעלת כרגיל. Transaction: ${transactionId}`,
    }).catch(() => false);
  }
  // Owner-approved returning-buyer takeover can rarely lead to two payments.
  // Alert once per newly recorded receipt so the owner can refund in Grow.
  if (accountingResult === "recorded" && !accountingInput.testCheckout && product) {
    await notifyPossibleDuplicateCharge({ email, product, transactionId, amountAgorot: accountingInput.amountAgorot });
  }

  // Terminalize only the authorization of a provider-confirmed paid receipt.
  // This bookkeeping never charges, fulfills a product or sends a message.
  if (process.env.NODE_ENV === "production" && liveProcessToken &&
      ["recorded", "duplicate"].includes(accountingResult) && /^\d{3,30}$/.test(transactionId)) {
    try {
      const { markCheckoutReservationProviderConfirmed } = await import("./checkoutReservation");
      await markCheckoutReservationProviderConfirmed(liveProcessToken);
    } catch {
      // Paid ledger/profile checks remain an independent safeguard. Never expose
      // provider identity or block fulfillment of an already confirmed payment.
      console.error("[CheckoutSafety] Could not persist verified completion marker");
    }
  }

  // TEST1 is a provider diagnostic only. After the exact, bound ₪1 receipt is
  // durably recorded, no approval, fulfillment, subscription/match mutation,
  // email/SMS, campaign queue, or conversion event may run.
  if (accountingInput.testCheckout) return;
  if (!original) {
    await runGrowFulfillment({ transactionId, processToken: liveProcessToken, email, product, amountAgorot: accountingInput.amountAgorot },
      async () => { throw new GrowReconciliationError("grow_original_checkout_missing"); });
    return;
  }
  if (original.email.trim().toLowerCase() !== email || original.amountAgorot !== accountingInput.amountAgorot
    || original.processToken !== liveProcessToken || original.processId && original.processId !== String(data.processId || "")) {
    throw new Error("grow_original_checkout_mismatch");
  }
  email = original.email.trim().toLowerCase();
  name = original.fullName?.trim() || "";
  phone = original.phone?.trim() || "";
  if (product === "match_boost") {
    if (!original.boostCheckoutReference || context.boostCheckoutReference !== original.boostCheckoutReference)
      throw new Error("grow_boost_original_reference_mismatch");
    verifiedBoostReference = original.boostCheckoutReference;
  }
  if (product === "plus" && original.plusCheckoutReference && context.plusCheckoutReference !== original.plusCheckoutReference)
    throw new Error("grow_plus_original_reference_mismatch");

  if (verifiedRecoveryReference) {
    await redeemPurchaseRecoveryOffer({
      reference: context.recoveryCheckoutReference,
      email, product: verifiedRecoveryReference.product,
      processToken: liveProcessToken, transactionId,
      amountAgorot: accountingInput.amountAgorot,
    });
  }

  // Measurement is separate from legacy fulfillment lookup: never attach another checkout's cookies.
  const measurementTracking = purchaseTracking && matchesMetaCheckout({
    processToken: liveProcessToken, checkoutProcessToken: purchaseTracking.providerProcessToken,
    confirmedTransactionId: purchaseTracking.confirmedTransactionId, transactionId,
  }) ? purchaseTracking : null;
  const measurementPaidAt = metaNotificationPaidAt(data.paymentDate, Date.now());
  // Measurement runs before legacy dedupe so a provider retry can repair an enqueue failure.
  // Test checkouts and zero-value gifts never train the purchase campaigns.
  const measureProductionPurchase = isProductionPurchaseMeasurement({
    amount: sum, couponCode: purchaseTracking?.couponCode,
    testCheckout: Boolean(verifiedLiveTier?.endsWith("_test")),
  });
  const paidMeasurementNotification = isPaidGrowMeasurementNotification({
    statusCode: data.statusCode, transactionId, transactionToken: String(data.transactionToken || ""), paymentDate: data.paymentDate,
  });
  if (!["review", "pending"].includes(accountingResult) && paidMeasurementNotification && measureProductionPurchase && measurementPaidAt !== null) {
    await capiPurchase({
      email, name: name || measurementTracking?.name,
      phone: phone || measurementTracking?.phone,
      product, sum, transactionId: transactionId || undefined,
      eventId: measurementTracking?.purchaseEventId || undefined,
      paidAt: measurementPaidAt,
      fbp: measurementTracking?.attributionExpiresAt && measurementTracking.attributionExpiresAt >= Date.now() ? measurementTracking.fbp || undefined : undefined,
      fbc: measurementTracking?.attributionExpiresAt && measurementTracking.attributionExpiresAt >= Date.now() ? measurementTracking.fbc || undefined : undefined,
      ip: measurementTracking?.attributionExpiresAt && measurementTracking.attributionExpiresAt >= Date.now() ? measurementTracking.clientIp || undefined : undefined,
      userAgent: measurementTracking?.attributionExpiresAt && measurementTracking.attributionExpiresAt >= Date.now() ? measurementTracking.clientUserAgent || undefined : undefined,
    }).catch(() => console.error("[MetaCAPI] durable measurement enqueue failed"));
  }


  // Mark the originating checkout as paid before product fulfillment. Recovery
  // senders re-check this flag immediately before delivery, so a slow handler
  // cannot leave a paid customer inside the abandoned-payment window.
  if (purchaseTracking && transactionId && sum > 0) {
    try {
      const db = await getDb();
      if (db) {
        await db.update(paymentLeads).set({
          confirmedTransactionId: transactionId,
          confirmedAmountAgorot: Math.round(sum * 100),
          confirmedAt: Date.now(),
        }).where(eq(paymentLeads.id, purchaseTracking.id));
      }
    } catch (error) {
      console.error("[PurchaseTracking] Failed to mark checkout confirmed before fulfillment");
    }
  }


  const fulfillmentResult = await runGrowFulfillment({ transactionId, processToken: liveProcessToken, email, product,
    amountAgorot: accountingInput.amountAgorot }, async () => {
    let businessActionAlreadyProcessed = false;
    switch (product) {
      case "personal_matchmaking": {
        const { fulfillPersonalMatchmaking } = await import("./personalMatchmakingService");
        const result = await fulfillPersonalMatchmaking({ transactionId, processToken: liveProcessToken, email, amountAgorot: accountingInput.amountAgorot, fullName: name, phone });
        if (result.requiresReview) throw new GrowReconciliationError("grow_personal_requires_review");
        return;
      }
      case "guide":    await handleGuide(email, name); break;
      case "course":   await handleCourse(email, name); break;
      case "coaching":     await handleCoaching(email, name); break;
      case "coaching_mas": await handleCoachingMas(email, name, accountingInput.amountAgorot / 100); break;
      case "session":  await handleSession(email, name); break;
      case "database": {
        if (verifiedLiveTier !== "database_live_test") {
          await handleDatabase(email, name, phone, transactionId, purchaseTracking?.couponCode);
        }
        if (verifiedLiveTier === "database_live" || verifiedLiveTier === "database_live_test") {
          await ensureLiveTicket({ email, name, source: "database_live", transactionId, amountAgorot: 0,
            testCheckout: verifiedLiveTier === "database_live_test" });
        }
        if (verifiedLiveTier === "database_live_test") businessActionAlreadyProcessed = true;
        break;
      }
      case "bundle_tubav": await handleBundleTuBav(email, name, phone, transactionId); break;
      case "bundle_new_year": await handleBundleNewYear(email, name, phone, transactionId, sum); break;
      case NOVEMBER_BUNDLE_PRODUCT: await handleBundleNovember(email, name, phone, transactionId); break;
      case "live_event": await handleLiveEvent(email, name, phone); break;
      case "live_october": {
        if (!verifiedLiveTier || verifiedLiveTier.startsWith("database_live")) throw new Error("Live ticket tier missing");
        await ensureLiveTicket({ email, name, source: verifiedLiveTier === "friends" ? "friends" : "standalone",
          transactionId, amountAgorot: Math.round(sum * 100), testCheckout: verifiedLiveTier === "standalone_test" });
        if (verifiedLiveTier === "standalone_test") businessActionAlreadyProcessed = true;
        break;
      }
      case "match_boost": {
        const boostResult = await handleMatchBoost(email, transactionId, sum, verifiedBoostReference);
        businessActionAlreadyProcessed = Boolean(boostResult.alreadyProcessed);
        break;
      }
      case "plus": {
        await handlePlus(email, name, transactionId, sum, { original });
        if (verifiedRecoveryReference) {
          const db = await getDb();
          if (!db) throw new Error("purchase_recovery_database_unavailable");
          const { grantPurchaseRecoveryPlusGift } = await import("./purchaseRecoveryGift");
          await grantPurchaseRecoveryPlusGift(db, { email, transactionId });
        }
        const { ensurePaidPlusLiveTicket } = await import("./liveOctober");
        await ensurePaidPlusLiveTicket(email).catch(() => console.warn("[GrowWebhook] Plus live voucher awaits an active membership"));
        break;
      }
      default: throw new GrowReconciliationError("grow_product_fulfillment_unsupported");
    }

    if (transactionId && product && !businessActionAlreadyProcessed) {
      await deferGrowFulfillmentEffect(() => queueProductFeedbackAfterPurchase({
        product,
        transactionId,
        contactName: name,
        contactEmail: email,
      }));
    }

    // Revenue was recorded atomically from the canonical provider notification above.
    // No SDK/fulfillment callback may create a second ledger row.

    if (purchaseTracking && transactionId && sum > 0 && !businessActionAlreadyProcessed) {
      try {
        const db = await getDb();
        if (db) {
          await db.update(paymentLeads).set({
            confirmedTransactionId: transactionId,
            confirmedAmountAgorot: Math.round(sum * 100),
            confirmedAt: Date.now(),
          }).where(eq(paymentLeads.id, purchaseTracking.id));
          if (purchaseTracking.couponCode && !purchaseTracking.confirmedAt) {
            await db.update(discountCodes)
              .set({ usedCount: sql`${discountCodes.usedCount} + 1` })
              .where(eq(discountCodes.code, purchaseTracking.couponCode));
          }
        }
      } catch (error) {
        console.error("[PurchaseTracking] Failed to mark checkout confirmed");
      }
    }

    // Preserve acquisition in CRM. Checkout/closing UTM remains on the payment.
    if (utm.utmSource || utm.utmMedium || utm.utmCampaign) {
      try {
        const db = await getDb();
        if (db) {
          const existingCrm = await db.select({ id: crmLeads.id, utmSource: crmLeads.utmSource, utmMedium: crmLeads.utmMedium, utmCampaign: crmLeads.utmCampaign, utmContent: crmLeads.utmContent, utmTerm: crmLeads.utmTerm, metaCampaignId: crmLeads.metaCampaignId, metaAdSetId: crmLeads.metaAdSetId, metaAdId: crmLeads.metaAdId })
            .from(crmLeads)
            .where(eq(crmLeads.email, email))
            .limit(1)
            .then(r => r[0] ?? null);
          if (existingCrm) {
            const acquisitionPatch = captureAcquisitionIfMissing(existingCrm, utm);
            if (Object.keys(acquisitionPatch).length > 0) {
              await db.update(crmLeads)
                .set({ ...acquisitionPatch, updatedAt: Date.now() })
                .where(eq(crmLeads.id, existingCrm.id));
            }
          }
        }
      } catch (utmErr) {
        console.error("[GrowWebhook] Acquisition attribution persistence unavailable");
      }
    }

    // Fire GA4 purchase event server-side via Measurement Protocol
    const GA4_KEYS = ["guide", "course", "coaching", "coaching_mas", "session", "database", "bundle_tubav", "bundle_new_year", NOVEMBER_BUNDLE_PRODUCT, "match_boost", "plus", "live_event", "live_october"] as const;
    type GA4Key = typeof GA4_KEYS[number];
    if (GA4_KEYS.includes(product as GA4Key) && !businessActionAlreadyProcessed && measureProductionPurchase && paidMeasurementNotification) {
      // Prefer the real browser client_id (from _ga cookie) for accurate DebugView stitching
      const ga4ClientId = storedGa4ClientId || clientIdFromEmail(email);
      await deferGrowFulfillmentEffect(() => ga4Purchase(ga4ClientId, product as GA4Key, purchaseTracking?.purchaseEventId || transactionId || undefined, utm, storedGa4SessionId, sum));
    }

    console.log("[GrowWebhook] \u2713 Processed");
  }, { transactional: !["plus", "match_boost", "personal_matchmaking", "live_october"].includes(product) && !verifiedLiveTier });
  if (fulfillmentResult !== "completed") return;
  // A provider acknowledgment never precedes durable service proof. Exact retries
  // repair incomplete work and acknowledge already-completed transactions safely.
  const { approveTransaction } = await import("./growPayment");
  await approveTransaction(transactionId, data, product, { credentialVersion: original.credentialVersion, diagnosticTest: false });
}
