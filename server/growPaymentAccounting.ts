import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, checkoutReservations } from "../drizzle/schema";
import { getDb } from "./db";
import { verifyGrowTransaction } from "./growInquiry";

// Only new provider notifications enter this mechanism. No historical backfill.
export const GROW_ACCOUNTING_ROLLOUT_AT = Date.parse("2026-10-13T10:20:00Z");
type References = { transactionId: string; transactionToken: string; processId?: string; processToken?: string };
export type AccountingInput = References & {
  product: string; email: string; amountAgorot: number; receivedAt: number; paymentDate?: unknown;
  statusCode?: unknown; couponCode?: string | null;
  /** Server-derived only: a bound TEST1 diagnostic checkout. */
  testCheckout?: boolean;
  /** Actual webhook lane: new fulfillment requires original server-stored checkout evidence. */
  requireCheckoutBinding?: boolean;
  utmSource?: string | null; utmMedium?: string | null; utmCampaign?: string | null; utmContent?: string | null;
};
export type AccountingResult = "recorded" | "duplicate" | "review" | "pending" | "disabled";
function encryptionKey(secret = process.env.JWT_SECRET) {
  if (!secret) throw new Error("grow_reference_encryption_unavailable");
  return crypto.createHash("sha256").update(`grow-accounting:v1:${secret}`).digest();
}
export function encryptGrowReferences(value: References, secret?: string) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const bytes = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), bytes.toString("base64")].join(".");
}
export function decryptGrowReferences(value: string, secret?: string): References {
  const [iv, tag, bytes] = value.split(".");
  if (!iv || !tag || !bytes) throw new Error("grow_reference_invalid");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(bytes, "base64")), decipher.final()]).toString("utf8"));
}
/** Identity is provider transaction, not the purchaser, product, time or SDK token. */
export function growReceiptKey(transactionId: string) {
  return crypto.createHash("sha256").update(`hilitcaspi-il:grow:transaction:v1:${transactionId.trim()}`).digest("hex");
}
export function classifyGrowAccounting(input: AccountingInput) {
  if (!Number.isSafeInteger(input.amountAgorot) || input.amountAgorot <= 0) return "invalid_amount";
  if (!/^\d{3,30}$/.test(input.transactionId) || !/^[A-Za-z0-9]{12,200}$/.test(input.transactionToken)) return "missing_provider_identity";
  if (input.statusCode != null && Number(input.statusCode) !== 2) return "non_paid_status";
  if (typeof input.paymentDate !== "string") return "missing_provider_date";
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(input.paymentDate);
  if (!parts) return "invalid_provider_date";
  const year = parts[3].length === 2 ? `20${parts[3]}` : parts[3];
  const providerDay = `${year}-${parts[2].padStart(2,"0")}-${parts[1].padStart(2,"0")}`;
  const date = new Date(`${providerDay}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== providerDay) return "invalid_provider_date";
  const receivedDay = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(input.receivedAt));
  const rolloutDay = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(GROW_ACCOUNTING_ROLLOUT_AT));
  if (providerDay < rolloutDay || input.receivedAt < GROW_ACCOUNTING_ROLLOUT_AT) return "historical_notification";
  if (providerDay > receivedDay) return "future_provider_date";
  return "eligible";
}
export function growReceiptConflict(row: {product: string; amountAgorot: number}, input: Pick<AccountingInput,"product"|"amountAgorot">) {
  return row.product !== input.product || row.amountAgorot !== input.amountAgorot;
}
type OriginalCheckout = { product: string; email: string; amountAgorot: number; processToken: string; processId?: string };
/** Read original checkout rows only. Mutable payment_leads has no original price. */
async function originalCheckout(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, input: AccountingInput): Promise<OriginalCheckout | null> {
  if (!input.processToken || !/^[A-Za-z0-9_-]{1,255}$/.test(input.processToken)) return null;
  // Search by process independent of the claimed product, so a forged descriptor
  // cannot relabel an existing personal checkout as a cheaper legacy product.
  const [order] = await db.select().from(personalMatchmakingOrders)
    .where(sql`BINARY ${personalMatchmakingOrders.processToken} = BINARY ${input.processToken}`).limit(1);
  if (order?.processToken === input.processToken) {
    return { product: "personal_matchmaking", email: order.email, amountAgorot: order.amountAgorot, processToken: order.processToken };
  }
  // Existing result_json may hold an internal checkoutBinding in future. Old
  // results containing only SDK authCode/processToken are not price authority.
  const [reservation] = await db.select().from(checkoutReservations).where(sql`
    ${checkoutReservations.state} IN ('open','uncertain','completed') AND
    BINARY (CASE WHEN JSON_VALID(${checkoutReservations.resultJson}) THEN
      JSON_UNQUOTE(JSON_EXTRACT(${checkoutReservations.resultJson}, '$.processToken')) ELSE NULL END) = BINARY ${input.processToken}`).limit(1);
  if (!reservation?.resultJson) return null;
  try {
    const result: unknown = JSON.parse(reservation.resultJson);
    if (!result || typeof result !== "object" || Array.isArray(result)) return null;
    const stored = result as { processToken?: unknown; checkoutBinding?: unknown };
    const b = stored.checkoutBinding as Partial<OriginalCheckout> | null;
    if (stored.processToken !== input.processToken || !b || typeof b !== "object" || Array.isArray(b)
      || typeof b.product !== "string" || !/^[a-z0-9_]{1,50}$/.test(b.product)
      || typeof b.email !== "string" || b.email.length > 320
      || !Number.isSafeInteger(b.amountAgorot) || Number(b.amountAgorot) <= 0
      || b.processToken !== input.processToken
      || b.processId !== undefined && (typeof b.processId !== "string" || !/^\d{1,30}$/.test(b.processId))) return null;
    return b as OriginalCheckout;
  } catch { return null; }
}
/** Never approve a charge, fulfill a product, send mail or mutate an existing ledger row. */
export async function recordGrowPaymentOnce(input: AccountingInput): Promise<AccountingResult> {
  if (process.env.NODE_ENV !== "production") return "disabled";
  const db = await getDb();
  if (!db) throw new Error("grow_accounting_database_unavailable");
  const canonical = /^\d{3,30}$/.test(input.transactionId);
  // Invalid SDK notifications are audit events, not an alternative transaction identity.
  const key = canonical ? growReceiptKey(input.transactionId)
    : crypto.createHash("sha256").update(`unverified-event:${input.transactionId || crypto.randomUUID()}:${input.amountAgorot}:${input.product}`).digest("hex");
  const [existing] = await db.select().from(growPaymentReceipts).where(eq(growPaymentReceipts.receiptKey, key)).limit(1);
  if (input.requireCheckoutBinding && existing && ["verified", "duplicate_existing"].includes(existing.state)) {
    // Previously verified proofs do not need a provider requery. A caller may
    // not reuse that proof for a different process, purchaser, product or amount.
    if (growReceiptConflict(existing, input)) return "review";
    try {
      const refs = decryptGrowReferences(existing.referencesEncrypted);
      if (refs.transactionId !== input.transactionId || refs.transactionToken !== input.transactionToken
        || refs.processToken !== input.processToken) return "review";
      const [ledger] = await db.select().from(completedPayments)
        .where(eq(completedPayments.transactionId, input.transactionId)).limit(1);
      if (existing.category !== "test_checkout" && (!ledger || growReceiptConflict(ledger, input)
        || ledger.email.trim().toLowerCase() !== input.email.trim().toLowerCase())) return "review";
      return "duplicate";
    } catch { return "review"; }
  }
  if (existing && growReceiptConflict(existing,input)) {
    await db.update(growPaymentReceipts).set({state:"review",category:"conflicting_notification",updatedAt:input.receivedAt}).where(eq(growPaymentReceipts.receiptKey,key));
    return "review";
  }
  if (existing && ["verified","duplicate_existing"].includes(existing.state)) return "duplicate";
  const diagnosticTest = input.testCheckout === true
    && input.couponCode?.trim().toUpperCase() === "TEST1"
    && input.amountAgorot === 100;
  const binding = input.requireCheckoutBinding ? await originalCheckout(db, input) : null;
  const bindingMismatch = Boolean(binding && (binding.product !== input.product
    || binding.email.trim().toLowerCase() !== input.email.trim().toLowerCase()
    || binding.amountAgorot !== input.amountAgorot || binding.processToken !== input.processToken
    || binding.processId !== undefined && binding.processId !== input.processId));
  let category = bindingMismatch ? "checkout_binding_mismatch" : diagnosticTest ? "test_checkout" : classifyGrowAccounting(input);
  const [previous] = canonical ? await db.select({product:completedPayments.product,amountAgorot:completedPayments.amountAgorot,email:completedPayments.email})
    .from(completedPayments).where(eq(completedPayments.transactionId,input.transactionId)).limit(1) : [];
  const inquiry = !bindingMismatch && (!input.requireCheckoutBinding || Boolean(binding)) && (category === "eligible" || diagnosticTest) && (!previous || input.requireCheckoutBinding)
    ? await verifyGrowTransaction({product:input.product,transactionId:input.transactionId,transactionToken:input.transactionToken,expectedAmountAgorot:binding?.amountAgorot ?? input.amountAgorot,
      ...(binding ? {expectedProcessToken:binding.processToken, expectedProcessId:binding.processId ?? (input.processId || undefined)} : {})})
    : null;
  const confirmed = inquiry?.state === "confirmed";
  const paidDate = confirmed && inquiry.verified.paymentDate ? inquiry.verified.paymentDate : input.paymentDate;
  if (!diagnosticTest && confirmed && classifyGrowAccounting({...input,paymentDate:paidDate}) !== "eligible") category = "provider_date_review";
  if (inquiry?.state === "mismatch") category = "provider_mismatch";
  if (previous && (growReceiptConflict(previous,input) || input.requireCheckoutBinding
    && previous.email?.trim().toLowerCase() !== input.email.trim().toLowerCase())) category = "conflicting_existing_transaction";
  const review = category !== "eligible" && category !== "test_checkout";
  const trustedPrevious = previous && (!input.requireCheckoutBinding || confirmed);
  const state = review ? "review" as const : trustedPrevious ? "duplicate_existing" as const : confirmed ? "verified" as const : "notification_only" as const;
  const referencesEncrypted = encryptGrowReferences({transactionId:input.transactionId,transactionToken:input.transactionToken,processId:input.processId,processToken:input.processToken});
  const providerDate = growProviderDate(paidDate);
  const paidAt = growAccountingPaidAt(paidDate,input.receivedAt);
  const receipt = {receiptKey:key,product:input.product,amountAgorot:input.amountAgorot,state,
    category:diagnosticTest ? "test_checkout" : review ? category : trustedPrevious ? "existing_ledger" : confirmed ? "provider_confirmed" : "provider_inquiry_unavailable",
    referencesEncrypted,providerDate,paidAt,receivedAt:input.receivedAt,updatedAt:input.receivedAt};
  try {
    return await db.transaction(async tx => {
      if (existing) {
        // CAS serializes promotion: only one retry can change the pending receipt.
        const result = await tx.update(growPaymentReceipts).set(receipt).where(sql`${growPaymentReceipts.receiptKey} = ${key}
          AND ${growPaymentReceipts.updatedAt} = ${existing.updatedAt} AND ${growPaymentReceipts.state} = ${existing.state}`);
        if (Number((result as any)?.[0]?.affectedRows || 0) !== 1) return "pending" as const;
      } else await tx.insert(growPaymentReceipts).values(receipt);
      if (review) return "review" as const;
      if (trustedPrevious) return "duplicate" as const;
      if (!confirmed) return "pending" as const; // NEVER counts as revenue without provider confirmation.
      // An exact, server-bound TEST1 payment remains in the encrypted receipt
      // audit trail but never becomes a completed-payment/revenue row.
      if (diagnosticTest) return "recorded" as const;
      await tx.insert(completedPayments).values({transactionId:input.transactionId,dedupeKey:`grow-v2:${key}`,email:input.email,product:input.product,
        couponCode:input.couponCode || null,utmSource:input.utmSource || null,utmMedium:input.utmMedium || null,
        utmCampaign:input.utmCampaign || null,utmContent:input.utmContent || null,amountAgorot:input.amountAgorot,
        amountSource:"grow",paidAt,createdAt:input.receivedAt});
      return "recorded" as const;
    });
  } catch (error: any) {
    const code = error?.code || error?.cause?.code;
    if (code === "ER_DUP_ENTRY" || Number(error?.errno || error?.cause?.errno) === 1062) {
      // A uniqueness race does not prove the winning callback was verified.
      const [winner] = await db.select().from(growPaymentReceipts).where(eq(growPaymentReceipts.receiptKey,key)).limit(1);
      if (input.requireCheckoutBinding) return "pending"; // retry verifies the winning immutable proof.
      return winner && ["verified","duplicate_existing"].includes(winner.state) && !growReceiptConflict(winner,input)
        ? "duplicate" : "pending";
    }
    throw new Error("grow_accounting_persistence_failed");
  }
}
export function growProviderDate(value: unknown): string | null {
  if(typeof value !== "string") return null;
  const p=/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value); if(!p)return null;
  const date=`${p[3].length===2?`20${p[3]}`:p[3]}-${p[2].padStart(2,"0")}-${p[1].padStart(2,"0")}`;
  const d=new Date(`${date}T09:00:00Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===date?date:null;
}
/** Same-day receipt preserves order; delayed date-only notification uses a day anchor, not an invented exact payment time. */
export function growAccountingPaidAt(value:unknown,receivedAt:number) {
  const day=growProviderDate(value);if(!day)return receivedAt;
  const receivedDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(receivedAt));
  return day===receivedDay?receivedAt:Date.parse(`${day}T09:00:00Z`);
}
/** Staff aggregate only; no reference, token, purchaser or invoice identifiers. */
export async function growAccountingSummary(start: number, end: number) {
  const db = await getDb(); if (!db) return {available:false as const,rows:[]};
  const [rows] = await db.execute(sql`SELECT state, category, product, COUNT(*) AS count, SUM(amount_agorot) AS amountAgorot
    FROM grow_payment_receipts WHERE received_at >= ${start} AND received_at < ${end} GROUP BY state,category,product`) as any;
  return {available:true as const,rows:rows.map((r:any)=>({...r,count:Number(r.count),amountAgorot:Number(r.amountAgorot)}))};
}
