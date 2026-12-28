import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { completedPayments, growPaymentReceipts, personalMatchmakingOrders, checkoutReservations } from "../drizzle/schema";
import { getDb } from "./db";
import { verifyGrowTransaction } from "./growInquiry";
import { parseOriginalGrowCheckout, type OriginalGrowCheckout } from "./growCheckoutBinding";
import { isCurrentGrowCredentialVersion, safeGrowOpaqueIdentifier, safeGrowTransactionIdentifiers } from "./growCredentials";
export type { OriginalGrowCheckout } from "./growCheckoutBinding";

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
  if (!/^\d{3,30}$/.test(input.transactionId) || !safeGrowTransactionIdentifiers(input.transactionId, input.transactionToken)) return "missing_provider_identity";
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
type OriginalResolution = { binding: OriginalGrowCheckout | null; invalid: boolean };
/** Search by exact process independently of a notification's claimed product.
 * Original personal orders are price/identity authority; current and independent
 * history reservation rows carry immutable fulfillment and credential context.
 */
async function resolveOriginalCheckout(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, processToken: string): Promise<OriginalResolution> {
  if (!safeGrowOpaqueIdentifier(processToken)) return { binding: null, invalid: true };
  const [order] = await db.select().from(personalMatchmakingOrders)
    .where(sql`BINARY ${personalMatchmakingOrders.processToken} = BINARY ${processToken}`).limit(1);
  let original: OriginalGrowCheckout | null = null;
  if (order?.processToken === processToken) {
    original = parseOriginalGrowCheckout({ product: "personal_matchmaking", email: order.email,
      amountAgorot: order.amountAgorot, processToken, ...(order.fullName ? {fullName:order.fullName} : {}),
      ...(order.phone ? {phone:order.phone} : {}), ...(order.verifiedSingleId != null ? {verifiedSingleId:order.verifiedSingleId} : {}) }, processToken);
    if (!original) return { binding:null, invalid:true };
  }
  const reservations = await db.select().from(checkoutReservations).where(sql`
    BINARY (CASE WHEN JSON_VALID(${checkoutReservations.resultJson}) THEN
      JSON_UNQUOTE(JSON_EXTRACT(${checkoutReservations.resultJson}, '$.processToken')) ELSE NULL END) = BINARY ${processToken}`).limit(100);
  for (const reservation of reservations) {
    if (!reservation.resultJson) continue;
    let result: any;
    try { result = JSON.parse(reservation.resultJson); } catch { return {binding:null,invalid:true}; }
    if (result?.processToken !== processToken) continue;
    if (result.checkoutBinding === undefined) continue; // Old SDK-only result is not price authority.
    const binding = parseOriginalGrowCheckout(result.checkoutBinding, processToken);
    if (!binding) return {binding:null,invalid:true};
    if (original && (original.product !== binding.product || original.email.trim().toLowerCase() !== binding.email.trim().toLowerCase()
      || original.amountAgorot !== binding.amountAgorot)) return {binding:null,invalid:true};
    if (original && Object.keys(original).some(key => key in binding
      && key !== "email" && original![key as keyof OriginalGrowCheckout] !== binding[key as keyof OriginalGrowCheckout])) return {binding:null,invalid:true};
    original = {...original,...binding};
  }
  if (original) return {binding:original,invalid:false};
  // Previously verified ledger + encrypted provider proof is authority even when
  // an old overwritten reservation predates history preservation. No requery,
  // latest lead, current catalogue price, or credential relabeling is involved.
  const client = (db as any).$client;
  if (client?.execute) {
    const [rows] = await client.execute(`SELECT r.product, r.amount_agorot AS amountAgorot,
      r.references_encrypted AS referencesEncrypted, p.email, p.transaction_id AS transactionId FROM grow_payment_receipts r
      INNER JOIN completed_payments p ON r.receipt_key = SHA2(CONCAT('hilitcaspi-il:grow:transaction:v1:', p.transaction_id), 256)
      WHERE r.state IN ('verified','duplicate_existing') AND p.product = r.product AND p.amount_agorot = r.amount_agorot`);
    for (const row of rows as any[]) {
      try {
        const refs = decryptGrowReferences(row.referencesEncrypted);
        if (refs.processToken !== processToken || refs.transactionId !== row.transactionId) continue;
        const binding = parseOriginalGrowCheckout({product:row.product,email:row.email,amountAgorot:row.amountAgorot,
          processToken, ...(refs.processId ? {processId:refs.processId} : {})}, processToken);
        if (!binding) return {binding:null,invalid:true};
        if (original && (original.product !== binding.product || original.email !== binding.email || original.amountAgorot !== binding.amountAgorot)) return {binding:null,invalid:true};
        original = binding;
      } catch { /* Unreadable proof never authorizes a callback. */ }
    }
  }
  return {binding:original,invalid:false};
}
/** Server-only webhook API. Never infer original metadata from newest leads. */
export async function getOriginalGrowCheckout(input: {processToken:string}): Promise<OriginalGrowCheckout | null> {
  if (!safeGrowOpaqueIdentifier(input.processToken)) return null;
  const db = await getDb();
  if (!db) throw new Error("grow_accounting_database_unavailable");
  return (await resolveOriginalCheckout(db,input.processToken)).binding;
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
        || refs.processToken !== input.processToken || input.processId !== undefined && refs.processId !== input.processId) return "review";
      const [ledger] = await db.select().from(completedPayments)
        .where(eq(completedPayments.transactionId, input.transactionId)).limit(1);
      if (existing.category !== "test_checkout" && (!ledger || growReceiptConflict(ledger, input)
        || ledger.email.trim().toLowerCase() !== input.email.trim().toLowerCase())) return "review";
      return "duplicate";
    } catch { return "review"; }
  }
  if (existing && ["verified","duplicate_existing"].includes(existing.state)) {
    return growReceiptConflict(existing,input) ? "review" : "duplicate";
  }
  if (existing && growReceiptConflict(existing,input)) {
    await db.update(growPaymentReceipts).set({state:"review",category:"conflicting_notification",updatedAt:input.receivedAt}).where(eq(growPaymentReceipts.receiptKey,key));
    return "review";
  }
  if (existing && ["verified","duplicate_existing"].includes(existing.state)) return "duplicate";
  const diagnosticTest = input.testCheckout === true
    && input.couponCode?.trim().toUpperCase() === "TEST1"
    && input.amountAgorot === 100;
  const resolution = input.requireCheckoutBinding
    ? await resolveOriginalCheckout(db,input.processToken || "") : {binding:null,invalid:false};
  const binding = resolution.binding;
  const missingBoostContext = Boolean(binding?.product === "match_boost"
    && (!binding.boostRequestId || !binding.boostCheckoutReference));
  const obsoleteContext = Boolean(input.requireCheckoutBinding && binding
    && !isCurrentGrowCredentialVersion(binding.credentialVersion));
  const bindingMismatch = Boolean(binding && (binding.product !== input.product
    || binding.email.trim().toLowerCase() !== input.email.trim().toLowerCase()
    || binding.amountAgorot !== input.amountAgorot || binding.processToken !== input.processToken
    || binding.processId !== undefined && binding.processId !== input.processId));
  let category = resolution.invalid ? "checkout_binding_invalid" : missingBoostContext ? "checkout_boost_context_missing" : bindingMismatch ? "checkout_binding_mismatch" : diagnosticTest ? "test_checkout" : classifyGrowAccounting(input);
  const [previous] = canonical ? await db.select({product:completedPayments.product,amountAgorot:completedPayments.amountAgorot,email:completedPayments.email})
    .from(completedPayments).where(eq(completedPayments.transactionId,input.transactionId)).limit(1) : [];
  const inquiry = !resolution.invalid && !missingBoostContext && !obsoleteContext && !bindingMismatch && (!input.requireCheckoutBinding || Boolean(binding)) && (category === "eligible" || diagnosticTest) && (!previous || input.requireCheckoutBinding)
    ? await verifyGrowTransaction({product:input.product,transactionId:input.transactionId,transactionToken:input.transactionToken,expectedAmountAgorot:binding?.amountAgorot ?? input.amountAgorot,
      ...(binding ? {expectedProcessToken:binding.processToken, expectedProcessId:binding.processId ?? (input.processId || undefined), credentialVersion:binding.credentialVersion, diagnosticTest} : {})})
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
    category:review ? category : diagnosticTest ? "test_checkout" : trustedPrevious ? "existing_ledger" : confirmed ? "provider_confirmed" : obsoleteContext ? "legacy_credential_context_unavailable" : "provider_inquiry_unavailable",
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
