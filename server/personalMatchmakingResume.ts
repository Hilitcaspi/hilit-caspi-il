import { createHash, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";
import { SESSION_UPGRADE_OFFERS } from "../shared/sessionUpgradeOffers";
import { checkoutStatusInputSchema, type CheckoutStatusInput } from "./checkoutPaymentStatus";
import { getDb } from "./db";
import { decryptGrowReferences } from "./growPaymentAccounting";

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RECEIPT_LIMIT = 501;
const FORBIDDEN = "לא ניתן לאמת את הבקשה לחידוש התשלום.";
const LOCKED = "לא ניתן לחדש את התשלום בבטחה כרגע. יש לפנות לתמיכה לפני ניסיון נוסף.";
const PAID = "התשלום כבר זוהה. אין צורך לשלם שוב.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;
interface ReadClient {
  execute(query: string, values?: unknown[]): Promise<[unknown, unknown]>;
}

function conflict(message = LOCKED): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function forbidden(): never {
  throw new TRPCError({ code: "FORBIDDEN", message: FORBIDDEN });
}
async function select(client: ReadClient, query: string, values: unknown[] = []): Promise<Row[]> {
  const [rows] = await client.execute(query, values);
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) conflict();
  return rows as Row[];
}
function integer(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= 2147483647;
}
function timestamp(value: unknown, now: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= now && now - value <= MAX_AGE_MS;
}
function boolean(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  return conflict();
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

const RESERVATION_SQL = `SELECT reservation_key, scope_kind, attempt_id, state, result_json, diagnostic_test, created_at, updated_at
  FROM checkout_reservations
  WHERE BINARY scope_kind = BINARY 'personal_matchmaking' AND diagnostic_test = 0
    AND BINARY (CASE WHEN JSON_VALID(result_json) THEN JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.processToken')) ELSE NULL END) = BINARY ?
  LIMIT 2`;

/**
 * Replay only: the bearer proves ownership of an immutable order, not permission
 * to create/rotate/take over a checkout. Never invoke the provider or write here.
 * Call again immediately before each wallet opening; quoteToken cannot create a
 * new process and its display expiry does not extend the original order's age.
 */
export async function resumePersonalMatchmakingCheckout(input: CheckoutStatusInput) {
  const parsed = checkoutStatusInputSchema.safeParse(input);
  if (!parsed.success || parsed.data.expectedProduct !== "personal_matchmaking") forbidden();
  const proof = parsed.data;

  try {
    const db = await getDb();
    const client = (db as unknown as { $client?: ReadClient } | null)?.$client;
    if (!client || typeof client.execute !== "function") conflict();
    const now = Date.now();
    const orders = await select(client, `SELECT id, email, full_name, phone, tracking_token_hash, process_token,
      amount_agorot, base_agorot, database_credit_agorot, launch_discount_agorot,
      proposal_target, priority_meeting, launch_active, created_at
      FROM personal_matchmaking_orders WHERE BINARY process_token = BINARY ? LIMIT 2`, [proof.processToken]);
    const order = orders[0];
    // Keep all invalid ownership proofs indistinguishable, including legacy orders
    // without a tracking hash. Never fall back to an email supplied by the caller.
    if (orders.length !== 1 || order.process_token !== proof.processToken ||
        typeof order.tracking_token_hash !== "string" || !/^[a-f0-9]{64}$/.test(order.tracking_token_hash) ||
        !timingSafeEqual(createHash("sha256").update(proof.trackingToken).digest(), Buffer.from(order.tracking_token_hash, "hex"))) forbidden();

    if (!timestamp(order.created_at, now) || !text(order.id, 36) || !UUID.test(order.id) ||
        !text(order.full_name, 200) || !text(order.email, 320) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.email) ||
        !text(order.phone, 30) || !/^\+?[0-9 ()-]{7,30}$/.test(order.phone) || order.phone.replace(/\D/g, "").length < 7 ||
        !integer(order.amount_agorot, 1) || !integer(order.base_agorot, 1) ||
        !integer(order.database_credit_agorot) || !integer(order.launch_discount_agorot) ||
        order.base_agorot - order.database_credit_agorot - order.launch_discount_agorot !== order.amount_agorot ||
        (order.proposal_target !== 5 && order.proposal_target !== 6)) conflict();
    const priorityMeeting = boolean(order.priority_meeting);
    const launchActive = boolean(order.launch_active);
    // MATCH discounts are immutable upgrade pricing, not an active launch. Keep
    // legacy zero-discount orders valid; only these exact positive tuples qualify.
    const exactUpgradeTuple = order.base_agorot === PERSONAL_MATCHMAKING_LAUNCH.baseAgorot &&
      Object.values(SESSION_UPGRADE_OFFERS).some(offer =>
        order.database_credit_agorot === offer.creditAgorot &&
        order.launch_discount_agorot === offer.discountAgorot &&
        order.amount_agorot === offer.amountAgorot);
    if (order.proposal_target !== (priorityMeeting ? 6 : 5) ||
        (!launchActive && order.launch_discount_agorot !== 0 && !exactUpgradeTuple)) conflict();

    const reservations = await select(client, RESERVATION_SQL, [proof.processToken]);
    if (reservations.length !== 1) conflict();
    const reservation = reservations[0];
    if (reservation.scope_kind !== "personal_matchmaking" || boolean(reservation.diagnostic_test) ||
        !text(reservation.attempt_id, 36) || !UUID.test(reservation.attempt_id)) conflict();
    if (reservation.state === "completed") conflict(PAID);
    if (reservation.state !== "open" || !timestamp(reservation.created_at, now) || !timestamp(reservation.updated_at, now) ||
        reservation.updated_at < reservation.created_at || typeof reservation.result_json !== "string") conflict();
    const original: unknown = JSON.parse(reservation.result_json);
    if (!original || typeof original !== "object" || Array.isArray(original)) conflict();
    const result = original as Row;
    if (result.processToken !== proof.processToken || result.purchaseTrackingToken !== proof.trackingToken ||
        !text(result.authCode, 4096) || (result.testCheckout !== undefined && result.testCheckout !== false)) conflict();

    // The mutable lead is optional and may only supply a display coupon. Its
    // identity never substitutes for the immutable order or the original result.
    const leads = await select(client, `SELECT email, product, provider_process_token, tracking_token, coupon_code,
      confirmed_at, confirmed_transaction_id, confirmed_amount_agorot FROM payment_leads
      WHERE BINARY provider_process_token = BINARY ? AND BINARY product = BINARY 'personal_matchmaking' LIMIT 2`, [proof.processToken]);
    if (leads.length > 1) conflict();
    let couponCode: string | undefined;
    for (const lead of leads) {
      if (lead.provider_process_token !== proof.processToken || lead.product !== "personal_matchmaking") conflict();
      if (lead.confirmed_at != null || lead.confirmed_transaction_id != null || lead.confirmed_amount_agorot != null) conflict(PAID);
      if (lead.tracking_token === proof.trackingToken && typeof lead.email === "string" &&
          lead.email.trim().toLowerCase() === order.email.trim().toLowerCase() && lead.coupon_code != null) {
        if (lead.coupon_code !== "" && !text(lead.coupon_code, 100)) conflict();
        if (typeof lead.coupon_code === "string" && lead.coupon_code.trim()) {
          if (lead.coupon_code.trim().toUpperCase() === "TEST1") conflict();
          couponCode = lead.coupon_code;
        }
      }
    }

    // Receipts deliberately have encrypted references and no process column.
    // Inspect the bounded, post-order window using the existing local decryptor;
    // an unreadable/overflowing window is uncertain, never permission to repay.
    const receipts = await select(client, `SELECT state, category, references_encrypted FROM grow_payment_receipts
      WHERE BINARY product = BINARY 'personal_matchmaking' AND received_at >= ? LIMIT ${RECEIPT_LIMIT}`, [order.created_at]);
    if (receipts.length >= RECEIPT_LIMIT) conflict();
    for (const receipt of receipts) {
      if (typeof receipt.references_encrypted !== "string") conflict();
      const references = decryptGrowReferences(receipt.references_encrypted);
      if (!references || typeof references !== "object" || Array.isArray(references)) conflict();
      // recordGrowPaymentOnce explicitly stores malformed SDK events as audit
      // rows, not provider transaction identities. An unbound nonnumeric SDK ID
      // with no provider credentials cannot globally lock every other buyer.
      // Any numeric/partially bound/unreadable receipt remains fail-closed.
      const unboundSdkAudit = receipt.state === "review" && receipt.category === "missing_provider_identity"
        && text(references.transactionId, 200) && /[^0-9]/.test(references.transactionId)
        && references.transactionToken === "" && references.processId === "" && references.processToken === "";
      if (unboundSdkAudit) continue;
      if (typeof references.processToken !== "string" || !references.processToken) conflict();
      if (references.processToken === proof.processToken) {
        if (receipt.state === "verified" || receipt.state === "duplicate_existing") conflict(PAID);
        conflict(); // notification_only/review/unknown: a charge may be in flight.
      }
    }

    // Detect an open -> uncertain/completed transition while the receipt checks
    // ran. No lock, owner election, takeover, or timestamp refresh is performed.
    const current = await select(client, RESERVATION_SQL, [proof.processToken]);
    if (current.length !== 1) conflict();
    if (current[0].state === "completed") conflict(PAID);
    if (current[0].state !== "open" || current[0].reservation_key !== reservation.reservation_key ||
        current[0].attempt_id !== reservation.attempt_id || current[0].scope_kind !== reservation.scope_kind ||
        current[0].diagnostic_test !== reservation.diagnostic_test || current[0].result_json !== reservation.result_json ||
        current[0].created_at !== reservation.created_at || current[0].updated_at !== reservation.updated_at) conflict();

    // Last read before releasing authorization: any personal purchase for this
    // email OR this exact order/process wins, including a changed-email receipt.
    // completed_payments has no process column; exact lead transaction binding
    // covers that case without inventing one or trusting a typed email.
    const paid = await select(client, `SELECT 1 AS paid FROM completed_payments cp
      WHERE BINARY cp.product = BINARY 'personal_matchmaking' AND (LOWER(TRIM(cp.email)) = ? OR EXISTS (
        SELECT 1 FROM payment_leads pl WHERE BINARY pl.provider_process_token = BINARY ?
          AND BINARY pl.product = BINARY 'personal_matchmaking' AND BINARY pl.confirmed_transaction_id = BINARY cp.transaction_id))
      UNION ALL SELECT 1 AS paid FROM personal_matchmaking_purchases
        WHERE LOWER(TRIM(email)) = ? OR BINARY order_id = BINARY ? OR BINARY process_token = BINARY ?
      UNION ALL SELECT 1 AS paid FROM payment_leads
        WHERE BINARY product = BINARY 'personal_matchmaking' AND BINARY provider_process_token = BINARY ?
          AND (confirmed_at IS NOT NULL OR confirmed_transaction_id IS NOT NULL OR confirmed_amount_agorot IS NOT NULL)
      LIMIT 1`, [order.email.trim().toLowerCase(), proof.processToken, order.email.trim().toLowerCase(), order.id, proof.processToken, proof.processToken]);
    if (paid.length) conflict(PAID);

    return {
      attemptId: reservation.attempt_id,
      fullName: order.full_name,
      email: order.email,
      phone: order.phone,
      ...(couponCode === undefined ? {} : { couponCode }),
      authCode: result.authCode,
      processToken: proof.processToken,
      purchaseTrackingToken: proof.trackingToken,
      quote: {
        amountAgorot: order.amount_agorot,
        baseAgorot: order.base_agorot,
        databaseCreditAgorot: order.database_credit_agorot,
        launchDiscountAgorot: order.launch_discount_agorot,
        proposalTarget: order.proposal_target as 5 | 6,
        priorityMeeting,
        launchActive,
        quoteToken: "resume-only" as const,
        expiresAt: now + 15 * 60 * 1000,
      },
    };
  } catch (error) {
    // Never expose SQL, provider secrets, PII or raw database errors.
    if (error instanceof TRPCError && (error.code === "FORBIDDEN" || error.code === "CONFLICT")) throw error;
    return conflict();
  }
}
