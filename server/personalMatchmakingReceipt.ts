import { createHash, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders } from "../drizzle/schema";
import { getDb } from "./db";
import { checkoutStatusInputSchema, getCheckoutPaymentStatus, type CheckoutPaymentStatus, type CheckoutStatusInput } from "./checkoutPaymentStatus";
import { decryptGrowReferences, growReceiptKey } from "./growPaymentAccounting";

/** Same strict receipt proof as legacy checkout, but bound to an immutable order.
 * The bearer hash survives any later email/product payment lead upsert.
 * Never accepts a quote token, typed email, audience flag or SDK success. */
export async function getPersonalMatchmakingPaymentProof(input: CheckoutStatusInput): Promise<CheckoutPaymentStatus> {
  if (input.expectedProduct !== "personal_matchmaking" || !checkoutStatusInputSchema.safeParse(input).success) return { status: "invalid" };
  if (process.env.NODE_ENV !== "production") return { status: "unavailable" };
  try {
    const db = await getDb(); if (!db) return { status: "unavailable" };
    const [order] = await db.select().from(personalMatchmakingOrders).where(sql`BINARY ${personalMatchmakingOrders.processToken} = BINARY ${input.processToken}`).limit(1);
    if (!order || !order.trackingTokenHash) return getCheckoutPaymentStatus(input); // Legacy pre-rollout proof only.
    const expected = createHash("sha256").update(input.trackingToken).digest();
    if (order.processToken !== input.processToken || !/^[a-f0-9]{64}$/.test(order.trackingTokenHash) ||
      !timingSafeEqual(expected, Buffer.from(order.trackingTokenHash, "hex"))) return { status: "invalid" };
    // Locate independently verified encrypted process receipt without a mutable
    // lead or email fallback. Bound scan uses purchase transaction identity.
    const { personalMatchmakingPurchases } = await import("../drizzle/schema");
    const [purchase] = await db.select().from(personalMatchmakingPurchases).where(sql`BINARY ${personalMatchmakingPurchases.processToken} = BINARY ${input.processToken}`).limit(1);
    if (!purchase) return { status: "pending" };
    if (purchase.processToken !== input.processToken || purchase.orderId !== order.id || purchase.email !== order.email ||
      purchase.amountAgorot !== order.amountAgorot || !/^\d{3,30}$/.test(purchase.transactionId)) return { status: "review" };
    const receiptKey = growReceiptKey(purchase.transactionId);
    const [receipt] = await db.select().from(growPaymentReceipts).where(eq(growPaymentReceipts.receiptKey, receiptKey)).limit(1);
    if (!receipt) return { status: "pending" };
    if (receipt.state === "notification_only") return { status: "pending" };
    if (receipt.receiptKey !== receiptKey || receipt.state !== "verified" || receipt.category !== "provider_confirmed" ||
      receipt.product !== "personal_matchmaking" || receipt.amountAgorot !== order.amountAgorot || receipt.amountAgorot <= 0) return { status: "review" };
    const refs = decryptGrowReferences(receipt.referencesEncrypted);
    if (refs.transactionId !== purchase.transactionId || refs.processToken !== input.processToken) return { status: "review" };
    const [ledger] = await db.select().from(completedPayments).where(eq(completedPayments.transactionId, purchase.transactionId)).limit(1);
    if (!ledger) return { status: "pending" };
    if (ledger.transactionId !== purchase.transactionId || ledger.product !== "personal_matchmaking" || ledger.amountSource !== "grow" ||
      ledger.amountAgorot !== order.amountAgorot || ledger.email.trim().toLowerCase() !== order.email ||
      ledger.couponCode?.trim().toUpperCase() === "TEST1" || !Number.isSafeInteger(purchase.paidAt) || purchase.paidAt <= 0) return { status: "review" };
    return { status: "confirmed", product: "personal_matchmaking", amountAgorot: order.amountAgorot, currency: "ILS", confirmedAt: purchase.paidAt };
  } catch { return { status: "unavailable" }; }
}
