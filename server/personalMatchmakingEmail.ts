import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { emailLog, lifecycleMessageKeys, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { getDb } from "./db";
import { isPermanentlyBlockedEmail, sendEmailBatch } from "./brevo";
import { personalRegistrationEmailDestination } from "./personalMatchmakingRegistration";
import { buildRegistrationResumeLinkEmail } from "./registrationResumeLink";

type Destination = NonNullable<Awaited<ReturnType<typeof personalRegistrationEmailDestination>>>;
export type PersonalMatchmakingEmailResult = "sent" | "already_claimed" | "suppressed" | "unavailable" | "delivery_uncertain";
export type PersonalMatchmakingEmailDeps = {
  destination: typeof personalRegistrationEmailDestination;
  claim: (purchase: PersonalMatchmakingPurchase, subject: string, now: number) => Promise<number | null>;
  finish: (id: number, accepted: boolean, now: number) => Promise<void>;
  blocked: typeof isPermanentlyBlockedEmail;
  send: typeof sendEmailBatch;
  now: () => number;
};

/** No email, provider references or bearer token in the durable logical-message key. */
export function personalMatchmakingEmailKey(purchase: Pick<PersonalMatchmakingPurchase, "transactionId" | "email">) {
  const digest = createHash("sha256").update(`personal-payment-v1\0${purchase.transactionId}\0${purchase.email}`).digest("hex");
  return `personal-payment:v1:${digest}`;
}
export function personalMatchmakingEmailProviderKey(purchase: Pick<PersonalMatchmakingPurchase, "transactionId" | "email">) {
  const bytes = createHash("sha256").update(personalMatchmakingEmailKey(purchase)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function buildPersonalMatchmakingPaymentEmail(purchase: PersonalMatchmakingPurchase, destination: Destination) {
  const proposalTarget = purchase.proposalTarget === 6 ? 6 : 5;
  const completion = destination.kind === "profile"
    ? "הפרופיל שלך כבר קיים במאגר. אפשר להיכנס לאזור האישי דרך הכפתור למטה."
    : "כדי להתקדם, יש להשלים את הפרופיל, להוסיף תמונה ולמלא את שאלון ההתאמה וההעדפות בקישור האישי למטה.";
  return buildRegistrationResumeLinkEmail({
    firstName: purchase.fullName?.trim() || null,
    url: destination.url,
    confirmation: {
      subject: "התשלום לקליק אישי התקבל — הקישור האישי שלך בפנים",
      paragraphs: [
        "התשלום עבור קליק אישי התקבל והרכישה אושרה.",
        `המסלול כולל פגישה אישית עם הילית כספי ו־${proposalTarget} הצעות התאמה אישיות.`,
        "ההצטרפות למאגר כלולה ברכישה. אין צורך בתשלום נוסף על ההרשמה למאגר או על השלמת הפרופיל.",
        completion,
        "לאחר השלמת הפרופיל נוכל להתקדם לתיאום הפגישה האישית. תקופת הליווי מתחילה בפגישה שהתקיימה בפועל, ולא במועד התשלום.",
      ],
      ctaLabel: destination.kind === "profile" ? "לאזור האישי" : "להשלמת הפרופיל והשאלון",
      footer: "זהו מייל תפעולי שנשלח בעקבות רכישת קליק אישי. הקישור אישי; מומלץ לשמור את המייל ולא להעביר אותו לאחרים.",
    },
  });
}
function affectedRows(result: unknown) {
  const value = result as any;
  return Number(value?.[0]?.affectedRows ?? value?.affectedRows ?? value?.rowsAffected ?? 0);
}

const defaultDeps: PersonalMatchmakingEmailDeps = {
  destination: personalRegistrationEmailDestination,
  async claim(purchase, subject, now) {
    const db = await getDb(); if (!db) throw new Error("personal_email_database_unavailable");
    // Existing lifecycle claim table has a primary key. Claim + audit row commit
    // together before the external call. No migration or process-local locks.
    return db.transaction(async tx => {
      const messageKey = personalMatchmakingEmailKey(purchase);
      const claimed = await tx.execute(sql`INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at) VALUES (${messageKey}, ${now})`);
      if (affectedRows(claimed) !== 1) return null;
      const result = await tx.insert(emailLog).values({
        recipientEmail: purchase.email, journeyKey: "personal_matchmaking_payment", emailIndex: 1,
        subject, htmlBody: "<p>Transactional personal purchase confirmation. Private link omitted.</p>",
        textBody: "Transactional personal purchase confirmation. Private link omitted.",
        scheduledAt: now, createdAt: now, status: "processing", errorMessage: "delivery_inflight",
      });
      const id = Number((result as any)?.[0]?.insertId ?? (result as any)?.insertId ?? 0);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error("personal_email_claim_unavailable");
      await tx.update(lifecycleMessageKeys).set({ emailLogId: id }).where(eq(lifecycleMessageKeys.messageKey, messageKey));
      return id;
    });
  },
  async finish(id, accepted, now) {
    const db = await getDb(); if (!db) throw new Error("personal_email_database_unavailable");
    await db.update(emailLog).set(accepted
      ? { status: "sent", sentAt: now, errorMessage: null }
      : { status: "failed", errorMessage: "delivery_uncertain" })
      .where(eq(emailLog.id, id));
  },
  blocked: isPermanentlyBlockedEmail,
  send: sendEmailBatch,
  now: () => Date.now(),
};

/** INTERNAL ONLY: invoked by fulfillPersonalMatchmaking AFTER receipt + ledger +
 * exact process validation and durable purchase/access writes. Never invoke on
 * checkout creation, receipt polling, CRM reconciliation or historical backfill.
 * Marketing opt-in is irrelevant for this operational delivery; the established
 * permanent blocklist and provider SMTP blocks are never bypassed or reset. */
export async function sendPersonalMatchmakingPaymentEmail(
  purchase: PersonalMatchmakingPurchase,
  overrides: Partial<PersonalMatchmakingEmailDeps> = {},
): Promise<PersonalMatchmakingEmailResult> {
  const deps = { ...defaultDeps, ...overrides };
  if (purchase.status === "requires_review" || !/^\d{3,30}$/.test(purchase.transactionId) ||
    purchase.email !== purchase.email.trim().toLowerCase() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchase.email)) return "unavailable";
  let claimId: number | null = null;
  try {
    if (deps.blocked(purchase.email)) return "suppressed";
    const destination = await deps.destination(purchase);
    if (!destination) return "unavailable";
    // Only server-owned canonical destinations may carry a capability.
    const url = new URL(destination.url);
    if (url.origin !== "https://hilitcaspi.com" || !["/join", "/join/questionnaire", "/my-profile"].includes(url.pathname)) return "unavailable";
    const message = buildPersonalMatchmakingPaymentEmail(purchase, destination);
    claimId = await deps.claim(purchase, message.subject, deps.now());
    if (claimId == null) return "already_claimed";
    // Claim is permanent even if this process dies or the provider result is
    // uncertain. Brevo's short-lived idempotency is defense in depth, not a lease.
    const delivered = await deps.send({
      subject: message.subject, textContent: message.textContent,
      versions: [{ to: [{ email: purchase.email }], htmlContent: message.htmlContent, textContent: message.textContent }],
      idempotencyKey: personalMatchmakingEmailProviderKey(purchase),
    });
    // This request contains exactly one recipient/version. Empty IDs or a
    // duplicate response do not prove a new accepted message; keep the durable
    // claim and require review instead of inventing a sent event or retrying.
    const accepted = delivered.success === true && delivered.duplicate !== true &&
      Array.isArray(delivered.messageIds) && delivered.messageIds.length === 1 &&
      typeof delivered.messageIds[0] === "string" && delivered.messageIds[0].trim().length > 0;
    await deps.finish(claimId, accepted, deps.now());
    if (!accepted) {
      console.warn("[PersonalMatchmakingEmail] delivery_uncertain; manual review required");
      return "delivery_uncertain";
    }
    return "sent";
  } catch {
    // Never log upstream errors: they may include a bearer URL or private email.
    // Never release/delete the claim or blindly repost after a possible handoff.
    if (claimId != null) {
      await deps.finish(claimId, false, deps.now()).catch(() => {});
      console.warn("[PersonalMatchmakingEmail] delivery_uncertain; manual review required");
      return "delivery_uncertain";
    }
    console.warn("[PersonalMatchmakingEmail] delivery_unavailable; no provider call authorized");
    return "unavailable";
  }
}
