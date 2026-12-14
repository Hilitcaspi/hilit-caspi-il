import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { completedPayments, growPaymentReceipts, paymentLeads, personalMatchmakingOrders, personalMatchmakingPurchases, singles, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { getDb } from "./db";
import { decryptGrowReferences, growReceiptKey } from "./growPaymentAccounting";
import { type CheckoutStatusInput } from "./checkoutPaymentStatus";
import { getPersonalMatchmakingPaymentProof } from "./personalMatchmakingReceipt";
import { personalMatchmakingServiceEndsAt, PERSONAL_MATCHMAKING_LAUNCH, type PersonalMatchmakingPurchaseView } from "../shared/personalMatchmakingLaunch";
import { loadPersonalProposalProgress } from "./personalMatchmakingProposals";
import { ensurePersonalRegistration, personalRegistrationUrl } from "./personalMatchmakingRegistration";

async function requireDb() { const db = await getDb(); if (!db) throw new Error("personal_service_database_unavailable"); return db; }
const normalized = (email: string) => email.trim().toLowerCase();
function eligibleProfile(profile: typeof singles.$inferSelect | undefined) {
  return Boolean(profile && !profile.isSeed && (profile.market == null || profile.market === "il") &&
    profile.isActive && profile.questionnaireCompletedAt && profile.age >= 18 && profile.city &&
    profile.photoUrl && profile.dnaType &&
    (profile.gender === "male" || profile.gender === "female"));
}
export function personalPurchaseView(row: PersonalMatchmakingPurchase, now = Date.now()): PersonalMatchmakingPurchaseView {
  return {
    id: row.id, email: row.email, fullName: row.fullName, phone: row.phone, singleId: row.singleId,
    amountAgorot: row.amountAgorot, baseAgorot: row.baseAgorot, databaseCreditAgorot: row.databaseCreditAgorot,
    launchDiscountAgorot: row.launchDiscountAgorot, proposalTarget: row.proposalTarget === 6 ? 6 : 5,
    priorityMeeting: row.priorityMeeting, launchActive: row.launchActive,
    status: row.status === "active" && row.serviceEndsAt != null && row.serviceEndsAt <= now ? "continuing" : row.status,
    paidAt: row.paidAt, meetingAt: row.meetingAt, serviceEndsAt: row.serviceEndsAt,
    deliveredPersonalCount: 0, remainingPersonalCount: row.proposalTarget, proposalTrackingStatus: "explicit_assignment", assignedProposals: [], externalProposals: [],
  };
}

/** Independent verified receipt proof; 'duplicate_existing' is never enough.
 * No fulfillment may rely on notification amount, mutable payment leads, or email alone. */
export async function fulfillPersonalMatchmaking(input: { transactionId: string; processToken: string; email: string; amountAgorot: number; fullName: string; phone: string }) {
  const db = await requireDb();
  if (!/^\d{3,30}$/.test(input.transactionId) || !input.processToken) throw new Error("personal_payment_identity_invalid");
  const [receipt] = await db.select().from(growPaymentReceipts).where(eq(growPaymentReceipts.receiptKey, growReceiptKey(input.transactionId))).limit(1);
  const [ledger] = await db.select().from(completedPayments).where(eq(completedPayments.transactionId, input.transactionId)).limit(1);
  if (!receipt || receipt.state !== "verified" || receipt.category !== "provider_confirmed" ||
    receipt.product !== "personal_matchmaking" || receipt.amountAgorot !== input.amountAgorot ||
    !ledger || ledger.transactionId !== input.transactionId || ledger.product !== "personal_matchmaking" || ledger.amountSource !== "grow" ||
    ledger.amountAgorot !== input.amountAgorot || ledger.email.trim().toLowerCase() !== normalized(input.email) ||
    ledger.couponCode?.trim().toUpperCase() === "TEST1") throw new Error("personal_payment_not_verified");
  const refs = decryptGrowReferences(receipt.referencesEncrypted);
  if (refs.transactionId !== input.transactionId || refs.processToken !== input.processToken) throw new Error("personal_payment_process_mismatch");
  const [order] = await db.select().from(personalMatchmakingOrders).where(sql`BINARY ${personalMatchmakingOrders.processToken} = BINARY ${input.processToken}`).limit(1);
  const boundOrder = order && order.processToken === input.processToken && order.email === normalized(input.email) &&
    order.amountAgorot === receipt.amountAgorot && order.policyVersion === PERSONAL_MATCHMAKING_LAUNCH.policyVersion;
  // Every independently confirmed personal purchase is visible, including legacy
  // orders or an amount mismatch. Unbound/mismatched receipts grant NO benefits.
  const requiresReview = !boundOrder && (Boolean(order) || receipt.amountAgorot !== PERSONAL_MATCHMAKING_LAUNCH.baseAgorot);
  const now = Date.now();
  await db.insert(personalMatchmakingPurchases).values({
    orderId: boundOrder ? order.id : null,
    transactionId: input.transactionId, processToken: input.processToken,
    email: normalized(input.email), fullName: boundOrder ? order.fullName : input.fullName.trim().slice(0, 200),
    phone: boundOrder ? order.phone : input.phone.slice(0, 30),
    amountAgorot: receipt.amountAgorot, baseAgorot: boundOrder ? order.baseAgorot : PERSONAL_MATCHMAKING_LAUNCH.baseAgorot,
    databaseCreditAgorot: boundOrder ? order.databaseCreditAgorot : 0, launchDiscountAgorot: boundOrder ? order.launchDiscountAgorot : 0,
    proposalTarget: boundOrder ? order.proposalTarget : 5, priorityMeeting: boundOrder ? order.priorityMeeting : false,
    launchActive: boundOrder ? order.launchActive : false,
    status: requiresReview ? "requires_review" : "pending_profile", paidAt: receipt.paidAt || ledger.paidAt,
    createdAt: now, updatedAt: now,
  }).onDuplicateKeyUpdate({ set: { id: sql`${personalMatchmakingPurchases.id}` } });
  const [purchase] = await db.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.transactionId, input.transactionId)).limit(1);
  if (!purchase || purchase.transactionId !== input.transactionId || purchase.processToken !== input.processToken ||
    purchase.amountAgorot !== input.amountAgorot || purchase.email !== normalized(input.email)) throw new Error("personal_purchase_identity_conflict");
  // Exact tracking only; never confirm a later attempt's lead by email fallback.
  await db.update(paymentLeads).set({ confirmedTransactionId: input.transactionId, confirmedAmountAgorot: receipt.amountAgorot, confirmedAt: purchase.paidAt })
    .where(and(sql`BINARY ${paymentLeads.providerProcessToken} = BINARY ${input.processToken}`, eq(paymentLeads.product, "personal_matchmaking"),
      sql`LOWER(TRIM(${paymentLeads.email})) = ${normalized(input.email)}`));
  if (purchase.status !== "requires_review") {
    await ensurePersonalRegistration(purchase);
    await linkPersonalPurchase(purchase);
    // Transactional delivery belongs to this verified payment event, never to
    // public receipt reads or CRM reconciliation. A mail outage cannot undo or
    // hide the successful durable purchase, nor prevent provider acknowledgment.
    try {
      const { sendPersonalMatchmakingPaymentEmail } = await import("./personalMatchmakingEmail");
      await sendPersonalMatchmakingPaymentEmail(purchase);
    } catch {
      console.warn("[PersonalMatchmakingEmail] delivery_unavailable; purchase retained");
    }
  }
  return { purchaseId: purchase.id, requiresReview };
}

async function linkPersonalPurchase(purchase: PersonalMatchmakingPurchase) {
  if (purchase.status === "requires_review" || purchase.singleId != null) return;
  const db = await requireDb();
  const [profile] = await db.select().from(singles).where(sql`LOWER(TRIM(${singles.email})) = ${purchase.email}`).limit(1);
  if (!eligibleProfile(profile)) return;
  // The confirmed personal service includes database access. Never activate an
  // incomplete profile, manufacture consent, or use personal queue dates as a clock.
  await db.transaction(async tx => {
    await tx.update(singles).set({ isPaid: true, isPersonalMatchmaking: true,
      personalMatchmakingStartedAt: profile.personalMatchmakingStartedAt || purchase.paidAt,
      updatedAt: Date.now() }).where(eq(singles.id, profile.id));
    await tx.update(personalMatchmakingPurchases).set({ singleId: profile.id, status: purchase.meetingAt ? "active" : "awaiting_meeting", updatedAt: Date.now() })
      .where(and(eq(personalMatchmakingPurchases.id, purchase.id), isNull(personalMatchmakingPurchases.singleId), eq(personalMatchmakingPurchases.status, "pending_profile")));
  });
}

/** Enables existing profile completion flow after payment, without a new email/SMS.
 * Ownership is checked before access. No fabricated active profile or consent. */
export async function activatePersonalMatchmakingProfile(input: { email: string; personalToken: string }) {
  const db = await requireDb();
  const [profile] = await db.select().from(singles).where(and(sql`LOWER(TRIM(${singles.email})) = ${normalized(input.email)}`,
    sql`BINARY ${singles.questionnaireToken} = BINARY ${input.personalToken}`)).limit(1);
  if (!profile || profile.questionnaireToken !== input.personalToken || profile.isSeed || (profile.market != null && profile.market !== "il")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "יש להיכנס באמצעות הקישור האישי התקף" });
  }
  const purchases = await db.select().from(personalMatchmakingPurchases).where(and(eq(personalMatchmakingPurchases.email, normalized(input.email)),
    sql`${personalMatchmakingPurchases.status} <> 'requires_review'`)).orderBy(desc(personalMatchmakingPurchases.id)).limit(20);
  if (!purchases.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "לא נמצאה רכישת קליק אישי מאומתת" });
  await db.update(singles).set({ isPaid: true, updatedAt: Date.now() }).where(eq(singles.id, profile.id));
  for (const purchase of purchases) await linkPersonalPurchase(purchase);
  return { success: true as const, profileCompleted: eligibleProfile(profile) };
}

/** Native questionnaire-completion hook. Ordinary database members have no
 * personal purchase; that is a no-op, not a registration failure. */
export async function linkPersonalMatchmakingAfterQuestionnaire(input: { email: string; personalToken: string }) {
  try {
    return await activatePersonalMatchmakingProfile(input);
  } catch (error) {
    if (error instanceof TRPCError && error.code === "PRECONDITION_FAILED") return null;
    throw error;
  }
}

export async function listPersonalMatchmakingPurchases(input: { cursor?: number; limit?: number }) {
  const db = await requireDb(); const limit = input.limit || 50;
  // Bounded reconciliation also links completed profiles absent at payment time.
  const pending = await db.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.status, "pending_profile"))
    .orderBy(desc(personalMatchmakingPurchases.id)).limit(limit);
  for (const purchase of pending) await linkPersonalPurchase(purchase);
  const rows = await db.select().from(personalMatchmakingPurchases)
    .where(input.cursor ? lt(personalMatchmakingPurchases.id, input.cursor) : sql`1 = 1`)
    .orderBy(desc(personalMatchmakingPurchases.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  // Page-local reconciliation avoids starving an older purchase behind many new pending profiles.
  for (const purchase of page) await linkPersonalPurchase(purchase);
  const refreshed = page.length ? await db.select().from(personalMatchmakingPurchases).where(inArray(personalMatchmakingPurchases.id, page.map(p => p.id)))
    .orderBy(desc(personalMatchmakingPurchases.id)) : [];
  const progress = await loadPersonalProposalProgress(refreshed);
  return { items: refreshed.map(row => {
    const view = { ...personalPurchaseView(row), ...progress.get(row.id) };
    if (view.deliveredPersonalCount >= view.proposalTarget && row.status !== "requires_review") view.status = "completed";
    return view;
  }), nextCursor: rows.length > limit ? page[page.length - 1].id : null };
}

export async function setPersonalMatchmakingMeeting(input: { purchaseId: number; meetingAt: number }) {
  const db = await requireDb(); const now = Date.now();
  const [purchase] = await db.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.id, input.purchaseId)).limit(1);
  if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "רכישה לא נמצאה" });
  if (purchase.status === "requires_review") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש להשלים בדיקת תשלום לפני הפעלת השירות" });
  if (input.meetingAt > now || input.meetingAt < purchase.paidAt) throw new TRPCError({ code: "BAD_REQUEST", message: "יש להזין מועד פגישה שהתקיימה בפועל לאחר הרכישה" });
  const serviceEndsAt = personalMatchmakingServiceEndsAt(input.meetingAt);
  await db.update(personalMatchmakingPurchases).set({ meetingAt: input.meetingAt, serviceEndsAt,
    status: purchase.singleId == null ? "pending_profile" : serviceEndsAt <= now ? "continuing" : "active", updatedAt: now })
    .where(eq(personalMatchmakingPurchases.id, input.purchaseId));
  return { success: true as const, meetingAt: input.meetingAt, serviceEndsAt };
}

export async function personalMatchmakingReceiptStatus(input: CheckoutStatusInput) {
  if (input.expectedProduct !== "personal_matchmaking") return { status: "invalid" as const };
  const payment = await getPersonalMatchmakingPaymentProof(input);
  if (payment.status !== "confirmed") return payment;
  try {
    const db = await requireDb();
    const [purchase] = await db.select().from(personalMatchmakingPurchases).where(sql`BINARY ${personalMatchmakingPurchases.processToken} = BINARY ${input.processToken}`).limit(1);
    if (!purchase || purchase.processToken !== input.processToken || purchase.amountAgorot !== payment.amountAgorot) return { status: "pending" as const };
    const [ledger] = await db.select().from(completedPayments).where(eq(completedPayments.transactionId, purchase.transactionId)).limit(1);
    if (!ledger || ledger.transactionId !== purchase.transactionId || ledger.product !== "personal_matchmaking" || ledger.amountSource !== "grow" ||
      ledger.email.trim().toLowerCase() !== purchase.email || ledger.amountAgorot !== purchase.amountAgorot) return { status: "review" as const };
    const view = personalPurchaseView(purchase);
    const progress = (await loadPersonalProposalProgress([purchase], { includeExternalDetails: false })).get(purchase.id);
    if (progress && progress.deliveredPersonalCount >= view.proposalTarget && view.status !== "requires_review") view.status = "completed";
    // Only a strictly verified receipt may hand off its opaque measurement ID.
    // Derive it from immutable purchase identity, never a later mutable lead.
    const { resolvePurchaseEventId } = await import("./_core/metaCapi");
    const purchaseEventId = /^\d{3,30}$/.test(purchase.transactionId) &&
      payment.currency === "ILS" && Number.isSafeInteger(payment.amountAgorot) && payment.amountAgorot > 150 &&
      Number.isSafeInteger(payment.confirmedAt) && payment.confirmedAt <= Date.now() &&
      Date.now() - payment.confirmedAt < 24 * 60 * 60 * 1000
      ? resolvePurchaseEventId({ product: "personal_matchmaking", transactionId: purchase.transactionId }) : undefined;
    return { ...payment, proposalTarget: view.proposalTarget, priorityMeeting: view.priorityMeeting, serviceStatus: view.status,
      purchaseEventId,
      meetingAt: view.meetingAt, serviceEndsAt: view.serviceEndsAt, proposalTrackingStatus: view.proposalTrackingStatus,
      registrationUrl: await personalRegistrationUrl(purchase) };
  } catch { return { status: "unavailable" as const }; }
}
