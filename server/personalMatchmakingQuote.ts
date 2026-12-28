import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { completedPayments, personalMatchmakingOrders, plusPilotMembers, singles } from "../drizzle/schema";
import { getDb } from "./db";
import { hasActivePlusCouponEntitlement } from "./couponPolicy";
import { calculatePersonalMatchmakingPrice, isPersonalMatchmakingClickDecemberActive, isPersonalMatchmakingLaunchActive, normalizePersonalMatchmakingCouponCode, PERSONAL_MATCHMAKING_CLICK_DECEMBER, PERSONAL_MATCHMAKING_LAUNCH, PERSONAL_MATCHMAKING_LOVE299, type PersonalMatchmakingPrice, type PersonalMatchmakingQuote } from "../shared/personalMatchmakingLaunch";
import { isSessionUpgradeCode, SESSION_UPGRADE_OFFERS } from "../shared/sessionUpgradeOffers";
import { assertSessionUpgradeEligibility } from "./sessionUpgradeOffers";
import { calculateOutageRecoveryPrice, isOutagePersonalPriceCode, outageCreditAmount, requireOutagePriceWindow, validOutagePriceWindow, type OutageCreditKind, type OutagePriceMarker } from "./outageRecoveryPricing";
import { readOutagePromotion } from "./outageRecovery";

export const PERSONAL_CODES = ["CLICK", "CLICK10", "DATABASE299", "DATABASE10", "MATCH500", "MATCH800"] as const;
export type PersonalQuoteInput = { email: string; personalToken?: string; couponCode?: string; launchRequested: boolean };
export interface PersonalQuoteClaims extends PersonalMatchmakingPrice {
  version: string;
  id: string;
  emailHmac: string;
  identityHmac: string;
  verifiedSingleId: number | null;
  issuedAt: number;
  expiresAt: number;
  couponCode: string;
  /** New authorization only; older DATABASE299 claims retain their member gate. */
  publicDatabaseCredit?: boolean;
  /** Additive encrypted claim; absent on every legacy quote. */
  sessionUpgradeCreditAgorot?: number;
  /** Post-credit upgrade discount, NOT launch authorization; absent on old MATCH quotes. */
  sessionUpgradeDiscountAgorot?: number;
  /** Separate CLICK-only restoration; absent on legacy quotes and never Plus authority. */
  clickDecemberDiscountAgorot?: number;
  /** Independent, immutable approved recovery window ending Tuesday. */
  outageRecovery?: OutagePriceMarker;
}
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 16) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לאמת כרגע את הצעת המחיר" });
  return value;
}
export function personalIdentityHmac(email: string, token = "") {
  return createHmac("sha256", secret()).update(`click-personal-identity-v1\0${email.trim().toLowerCase()}\0${token}`).digest("hex");
}
function quoteKey() { return createHash("sha256").update(`click-personal-quote-v1:${secret()}`).digest(); }
export function signPersonalQuote(claims: PersonalQuoteClaims): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", quoteKey(), iv);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(claims), "utf8"), cipher.final()]);
  return ["cp1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), bytes.toString("base64url")].join(".");
}
export function verifyPersonalQuote(token: string, email: string, personalToken?: string, couponCode?: string): PersonalQuoteClaims {
  try {
    const [prefix, iv, tag, bytes, extra] = token.split(".");
    if (prefix !== "cp1" || extra || !iv || !tag || !bytes) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", quoteKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const claims: PersonalQuoteClaims = JSON.parse(Buffer.concat([decipher.update(Buffer.from(bytes, "base64url")), decipher.final()]).toString("utf8"));
    if (claims.version !== PERSONAL_MATCHMAKING_LAUNCH.policyVersion || !claims.id ||
      claims.emailHmac !== personalIdentityHmac(email) || claims.identityHmac !== personalIdentityHmac(email, personalToken) ||
      !Number.isSafeInteger(claims.amountAgorot) || claims.amountAgorot <= 0 || !Number.isSafeInteger(claims.expiresAt) ||
      (couponCode !== undefined && normalizePersonalMatchmakingCouponCode(couponCode) !== claims.couponCode)) throw new Error();
    if (isOutagePersonalPriceCode(claims.couponCode)) {
      const marker = claims.outageRecovery;
      if (!marker || !validOutagePriceWindow(marker, claims.issuedAt)) throw new Error();
      // The new public credit cannot be borrowed by LOVE20, nor can LOVE299
      // inherit a verified 500/800 credit. Canonical code and marker are signed.
      if (claims.couponCode === PERSONAL_MATCHMAKING_LOVE299.code ? marker.creditKind !== "public_database"
        : claims.couponCode !== "LOVE20" || marker.creditKind === "public_database") throw new Error();
      const price = calculateOutageRecoveryPrice(PERSONAL_MATCHMAKING_LAUNCH.baseAgorot, outageCreditAmount(marker.creditKind));
      if (claims.baseAgorot !== price.baseAgorot || claims.databaseCreditAgorot !== price.creditAgorot || claims.launchDiscountAgorot !== price.discountAgorot ||
        claims.amountAgorot !== price.amountAgorot || claims.launchActive !== false || claims.priorityMeeting !== false || claims.proposalTarget !== 5 ||
        claims.publicDatabaseCredit !== undefined || claims.sessionUpgradeCreditAgorot !== undefined || claims.sessionUpgradeDiscountAgorot !== undefined ||
        claims.clickDecemberDiscountAgorot !== undefined || !Number.isSafeInteger(claims.issuedAt) || claims.expiresAt <= claims.issuedAt ||
        claims.expiresAt > Math.min(claims.issuedAt + PERSONAL_MATCHMAKING_LAUNCH.quoteTtlMs, marker.endsAt)) throw new Error();
    } else if (claims.outageRecovery !== undefined) throw new Error();
    if (claims.clickDecemberDiscountAgorot !== undefined) {
      if (claims.couponCode !== "CLICK10" || claims.clickDecemberDiscountAgorot !== PERSONAL_MATCHMAKING_CLICK_DECEMBER.discountAgorot ||
        claims.baseAgorot !== PERSONAL_MATCHMAKING_LAUNCH.baseAgorot || claims.databaseCreditAgorot !== 0 ||
        claims.launchDiscountAgorot !== PERSONAL_MATCHMAKING_CLICK_DECEMBER.discountAgorot ||
        claims.amountAgorot !== claims.baseAgorot - claims.launchDiscountAgorot || claims.launchActive !== false ||
        claims.priorityMeeting !== false || claims.proposalTarget !== 5 || claims.publicDatabaseCredit !== undefined ||
        claims.sessionUpgradeCreditAgorot !== undefined || claims.sessionUpgradeDiscountAgorot !== undefined ||
        !Number.isSafeInteger(claims.issuedAt) || !isPersonalMatchmakingClickDecemberActive(claims.issuedAt) ||
        claims.expiresAt <= claims.issuedAt || claims.expiresAt > Math.min(claims.issuedAt + PERSONAL_MATCHMAKING_LAUNCH.quoteTtlMs, PERSONAL_MATCHMAKING_CLICK_DECEMBER.endsAt)) throw new Error();
    }
    if (claims.couponCode === "CLICK10" && !claims.launchActive && claims.launchDiscountAgorot > 0 && claims.clickDecemberDiscountAgorot === undefined) throw new Error();
    if (isSessionUpgradeCode(claims.couponCode)) {
      const offer = SESSION_UPGRADE_OFFERS[claims.couponCode];
      if (claims.sessionUpgradeCreditAgorot !== offer.creditAgorot ||
        claims.baseAgorot !== PERSONAL_MATCHMAKING_LAUNCH.baseAgorot || claims.databaseCreditAgorot !== offer.creditAgorot ||
        claims.launchActive !== false || (claims.publicDatabaseCredit !== undefined && claims.publicDatabaseCredit !== false)) throw new Error();
      // Keep the global policy version and exact old signed amounts. Only the new
      // additive marker permits a nonzero discount in the immutable legacy slot.
      const legacy = claims.sessionUpgradeDiscountAgorot === undefined;
      if (legacy ? claims.launchDiscountAgorot !== 0 || claims.amountAgorot !== claims.baseAgorot - offer.creditAgorot
        : claims.sessionUpgradeDiscountAgorot !== offer.discountAgorot || claims.launchDiscountAgorot !== offer.discountAgorot || claims.amountAgorot !== offer.amountAgorot) throw new Error();
      if (claims.baseAgorot - claims.databaseCreditAgorot - claims.launchDiscountAgorot !== claims.amountAgorot) throw new Error();
    } else if (claims.sessionUpgradeCreditAgorot !== undefined || claims.sessionUpgradeDiscountAgorot !== undefined) throw new Error();
    // Expiry is checked only in the reservation-winning callback. A retry must
    // retain and replay the original open process without repricing after expiry.
    return claims;
  } catch {
    throw new TRPCError({ code: "FORBIDDEN", message: "הצעת המחיר אינה תואמת לפרטי הרכישה. יש לאמת שוב את הפרטים" });
  }
}

/** Token ownership is byte-exact; an inactive historical profile is allowed for credit.
 * isPaid alone is insufficient because free-access profiles also carry that flag. */
export async function verifiedPersonalMember(email: string, token?: string, now = Date.now()) {
  if (!token) return null;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לאמת כרגע את חברות המאגר" });
  const normalizedEmail = email.trim().toLowerCase();
  const [profile] = await db.select().from(singles).where(and(
    sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`, sql`BINARY ${singles.questionnaireToken} = BINARY ${token}`,
  )).limit(1);
  if (!profile || profile.questionnaireToken !== token || profile.email?.trim().toLowerCase() !== normalizedEmail ||
    !profile.isPaid || profile.isSeed || (profile.market != null && profile.market !== "il")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "יש לפתוח את הקישור האישי של חברות המאגר כדי לאמת זכאות" });
  }
  const [purchase] = await db.select({ id: completedPayments.id }).from(completedPayments).where(and(
    sql`LOWER(TRIM(${completedPayments.email})) = ${normalizedEmail}`,
    inArray(completedPayments.product, ["database", "bundle", "bundle_tubav", "bundle_new_year", "bundle_november"]),
    eq(completedPayments.amountSource, "grow"), sql`${completedPayments.amountAgorot} > 100`,
    sql`(${completedPayments.couponCode} IS NULL OR UPPER(TRIM(${completedPayments.couponCode})) <> 'TEST1')`,
  )).limit(1);
  // Legacy numeric Grow paymentRef is trusted historical paid evidence. Free
  // access tokens and Plus intents cannot satisfy this fallback.
  const paidDatabase = Boolean(purchase || /^\d{3,30}$/.test(profile.paymentRef || ""));
  const [plus] = paidDatabase ? await db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, profile.id)).limit(1) : [];
  const paidPlus = Boolean(plus?.lastPaymentAt && /^\d{3,30}$/.test(plus.lastPaymentTransactionId || "") && hasActivePlusCouponEntitlement(plus, now));
  return { singleId: profile.id, paidDatabase, paidPlus };
}

function hasPublicDatabase10Credit(code: string, now: number) {
  return code === "DATABASE10" && isPersonalMatchmakingLaunchActive(now);
}

export async function quotePersonalMatchmaking(input: PersonalQuoteInput, now = Date.now()): Promise<PersonalMatchmakingQuote> {
  const code = normalizePersonalMatchmakingCouponCode(input.couponCode);
  if (isOutagePersonalPriceCode(code)) return quoteOutagePersonalMatchmaking(input, now);
  if (code && !(PERSONAL_CODES as readonly string[]).includes(code)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "קוד ההטבה אינו תקף לקליק אישי. אין שילוב עם קופון אחר" });
  }
  const sessionUpgrade = isSessionUpgradeCode(code) ? SESSION_UPGRADE_OFFERS[code] : null;
  if (sessionUpgrade && input.launchRequested) throw new TRPCError({ code: "BAD_REQUEST", message: "הטבת השדרוג אינה ניתנת לשילוב עם הנחת השקה או הטבה אחרת" });
  const clickDecemberRequested = code === "CLICK10" && isPersonalMatchmakingClickDecemberActive(now);
  // Existing browser intent also marks CLICK as launchRequested. Only this exact
  // public code may use the new window; bare intent and DATABASE299 cannot.
  const launchRequested = !clickDecemberRequested && (input.launchRequested || code === "CLICK10" || code === "DATABASE10");
  if (launchRequested && !isPersonalMatchmakingLaunchActive(now)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: code === "CLICK10" ? "הטבת CLICK10 אינה בתוקף. יש לבחור במפורש הצעת מחיר ללא ההטבה" : "הטבת ההשקה הסתיימה. יש לבחור במפורש הצעת מחיר ללא ההטבה" });
  }
  const databaseCreditRequested = code === "DATABASE299" || code === "DATABASE10";
  const publicLaunchCredit = hasPublicDatabase10Credit(code, now);
  const publicDatabaseCredit = code === "DATABASE299";
  const publicCoupon = publicDatabaseCredit || publicLaunchCredit || code === "CLICK10" || !!sessionUpgrade;
  if (isSessionUpgradeCode(code)) await assertSessionUpgradeEligibility(input.email, code, now);
  let member: Awaited<ReturnType<typeof verifiedPersonalMember>> = null;
  try {
    member = await verifiedPersonalMember(input.email, input.personalToken, now);
  } catch (error) {
    // A stale/unrelated bearer may use the public promotion, never account or
    // Plus privileges. Infrastructure failures must still fail closed.
    if (!publicCoupon || !(error instanceof TRPCError) || error.code !== "FORBIDDEN") throw error;
  }
  const standardPrice = calculatePersonalMatchmakingPrice({ launchRequested, databaseCreditRequested, publicLaunchCredit, publicDatabaseCredit, clickDecemberRequested, verifiedPaidDatabase: !!member?.paidDatabase, verifiedPaidPlus: !!member?.paidPlus, now });
  // The legacy immutable order's credit slot carries the ENTIRE exclusive upgrade
  // credit (500/800), never 299 plus another discount. This preserves the existing
  // base-credit-discount=paid invariant and open-process resume without a migration.
  // The legacy discount slot carries the post-credit 10%, identified by its new
  // encrypted claim. It does NOT reopen the launch or authorize launch stacking.
  const price = sessionUpgrade ? { ...standardPrice, amountAgorot: sessionUpgrade.amountAgorot,
    databaseCreditAgorot: sessionUpgrade.creditAgorot, launchDiscountAgorot: sessionUpgrade.discountAgorot, launchActive: false } : standardPrice;
  const requiresIdentityVerification = false;
  const expiresAt = Math.min(now + PERSONAL_MATCHMAKING_LAUNCH.quoteTtlMs, clickDecemberRequested ? PERSONAL_MATCHMAKING_CLICK_DECEMBER.endsAt : Number.MAX_SAFE_INTEGER,
    price.launchActive || price.priorityMeeting ? PERSONAL_MATCHMAKING_LAUNCH.endsAt : Number.MAX_SAFE_INTEGER);
  const claims: PersonalQuoteClaims = { ...price, version: PERSONAL_MATCHMAKING_LAUNCH.policyVersion, id: randomUUID(),
    emailHmac: personalIdentityHmac(input.email), identityHmac: personalIdentityHmac(input.email, input.personalToken),
    verifiedSingleId: member?.singleId ?? null, issuedAt: now, expiresAt, couponCode: code,
    ...(clickDecemberRequested ? { clickDecemberDiscountAgorot: PERSONAL_MATCHMAKING_CLICK_DECEMBER.discountAgorot } : {}),
    ...(publicDatabaseCredit ? { publicDatabaseCredit: true } : {}),
    ...(sessionUpgrade ? { sessionUpgradeCreditAgorot: sessionUpgrade.creditAgorot,
      sessionUpgradeDiscountAgorot: sessionUpgrade.discountAgorot } : {}) };
  return { ...price, expiresAt, requiresIdentityVerification, quoteToken: requiresIdentityVerification ? "" : signPersonalQuote(claims) };
}

async function verifiedOutageCredit(email: string, kind: OutageCreditKind, now: number) {
  if (kind === "none" || kind === "public_database") return;
  const { getSessionUpgradeEligibility } = await import("./sessionUpgradeOffers");
  const evidence = await getSessionUpgradeEligibility(email, now);
  if (evidence.hasClick || (kind === "database" && !evidence.paidDatabase) ||
    (kind === "session" && !evidence.sessionPaid) || (kind === "session_database" && (!evidence.sessionPaid || !evidence.paidDatabase))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הזכאות לקיזוז השתנתה. יש לבקש הצעת מחיר חדשה" });
  }
}

async function quoteOutagePersonalMatchmaking(input: PersonalQuoteInput, now: number): Promise<PersonalMatchmakingQuote> {
  const code = normalizePersonalMatchmakingCouponCode(input.couponCode);
  const marker = await requireOutagePriceWindow(now);
  const publicCredit = code === PERSONAL_MATCHMAKING_LOVE299.code;
  let kind: OutageCreditKind = publicCredit ? "public_database" : "none";
  // This is an approved pricing policy, never a client flag or a second coupon.
  // LOVE299 is an exclusive public offer even when verified 500/800 exists.
  const state = publicCredit ? null : await readOutagePromotion(now);
  if (state?.pricingPolicy === "after_verified_credit") {
    const { getSessionUpgradeEligibility } = await import("./sessionUpgradeOffers");
    const evidence = await getSessionUpgradeEligibility(input.email, now);
    if (!evidence.hasClick) kind = evidence.sessionPaid ? (evidence.paidDatabase ? "session_database" : "session") : evidence.paidDatabase ? "database" : "none";
  }
  let member: Awaited<ReturnType<typeof verifiedPersonalMember>> = null;
  try { member = await verifiedPersonalMember(input.email, input.personalToken, now); }
  catch (error) { if (!(error instanceof TRPCError) || error.code !== "FORBIDDEN") throw error; }
  const calculated = calculateOutageRecoveryPrice(PERSONAL_MATCHMAKING_LAUNCH.baseAgorot, outageCreditAmount(kind));
  const price: PersonalMatchmakingPrice = { baseAgorot: calculated.baseAgorot, databaseCreditAgorot: calculated.creditAgorot,
    launchDiscountAgorot: calculated.discountAgorot, amountAgorot: calculated.amountAgorot, proposalTarget: 5, priorityMeeting: false, launchActive: false };
  const expiresAt = Math.min(now + PERSONAL_MATCHMAKING_LAUNCH.quoteTtlMs, marker.endsAt);
  const claims: PersonalQuoteClaims = { ...price, version: PERSONAL_MATCHMAKING_LAUNCH.policyVersion, id: randomUUID(),
    emailHmac: personalIdentityHmac(input.email), identityHmac: personalIdentityHmac(input.email, input.personalToken),
    verifiedSingleId: member?.singleId ?? null, issuedAt: now, expiresAt, couponCode: code,
    outageRecovery: { ...marker, creditKind: kind } };
  return { ...price, expiresAt, requiresIdentityVerification: false, quoteToken: signPersonalQuote(claims) };
}

export async function preparePersonalMatchmakingOrder(claims: PersonalQuoteClaims, input: { email: string; fullName: string; phone?: string; personalToken?: string; trackingToken: string }, now = Date.now()): Promise<string> {
  if (claims.expiresAt <= now || claims.issuedAt > now ||
    (claims.clickDecemberDiscountAgorot !== undefined && !isPersonalMatchmakingClickDecemberActive(now)) ||
    ((claims.launchActive || claims.priorityMeeting) && !isPersonalMatchmakingLaunchActive(now))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "תוקף הצעת המחיר הסתיים. יש לבקש הצעה חדשה לפני פתיחת תשלום" });
  }
  // Called only by the reservation-winning new-order callback. Parsing an old
  // signed quote for an existing process must never reprice or recheck eligibility.
  if (isSessionUpgradeCode(claims.couponCode)) await assertSessionUpgradeEligibility(input.email, claims.couponCode, now);
  if (claims.outageRecovery) {
    const current = await requireOutagePriceWindow(now);
    if (current.startedAt !== claims.outageRecovery.startedAt || current.endsAt !== claims.outageRecovery.endsAt) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "חלון ההטבה השתנה. יש לבקש הצעת מחיר חדשה" });
    }
    await verifiedOutageCredit(input.email, claims.outageRecovery.creditKind, now);
  }
  const member = claims.verifiedSingleId ? await verifiedPersonalMember(input.email, input.personalToken, now) : null;
  const publicDatabaseCredit = (claims.publicDatabaseCredit === true && claims.couponCode === "DATABASE299") ||
    (claims.launchActive && hasPublicDatabase10Credit(claims.couponCode, claims.issuedAt)) || isSessionUpgradeCode(claims.couponCode) || Boolean(claims.outageRecovery);
  if (claims.verifiedSingleId && (member?.singleId !== claims.verifiedSingleId ||
    (claims.databaseCreditAgorot > 0 && !publicDatabaseCredit && !member.paidDatabase) || (claims.priorityMeeting && !member.paidPlus))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הזכאות השתנתה. יש לאמת הצעת מחיר חדשה" });
  }
  const db = await getDb();
  if (!db) throw new Error("personal_order_database_unavailable");
  if (!/^[a-f0-9]{64}$/.test(input.trackingToken)) throw new Error("personal_order_tracking_proof_invalid");
  const id = randomUUID();
  await db.insert(personalMatchmakingOrders).values({
    id, email: input.email.trim().toLowerCase(), fullName: input.fullName.trim().slice(0, 200), phone: input.phone || "",
    policyVersion: claims.version, identityHmac: claims.identityHmac, verifiedSingleId: claims.verifiedSingleId,
    trackingTokenHash: createHash("sha256").update(input.trackingToken).digest("hex"),
    amountAgorot: claims.amountAgorot, baseAgorot: claims.baseAgorot, databaseCreditAgorot: claims.databaseCreditAgorot,
    launchDiscountAgorot: claims.launchDiscountAgorot, proposalTarget: claims.proposalTarget,
    priorityMeeting: claims.priorityMeeting, launchActive: claims.launchActive, createdAt: now,
  });
  return id;
}
export async function bindPersonalMatchmakingProcess(orderId: string, processToken?: string) {
  if (!processToken || processToken.length > 255) throw new Error("personal_order_missing_process");
  const db = await getDb(); if (!db) throw new Error("personal_order_database_unavailable");
  await db.update(personalMatchmakingOrders).set({ processToken }).where(and(eq(personalMatchmakingOrders.id, orderId), sql`${personalMatchmakingOrders.processToken} IS NULL`));
  const [bound] = await db.select().from(personalMatchmakingOrders).where(eq(personalMatchmakingOrders.id, orderId)).limit(1);
  if (!bound || bound.processToken !== processToken) throw new Error("personal_order_process_binding_failed");
}
