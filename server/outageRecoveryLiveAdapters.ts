import { createHash, createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { lifecycleMarketingSettings, emailLog } from "../drizzle/schema";
import type { PurchaseRecoveryRecipient } from "../drizzle/purchaseRecoverySchema";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_ENDS_AT } from "../shared/outageRecovery";
import { getDb } from "./db";
import { isPermanentlyBlockedEmail, sendEmailBatch } from "./brevo";
import { getVibrateSmsBalance, sendSMSBulkDetailed } from "./vibrate";
import { buildSignedUnsubscribeUrl } from "./emailUnsubscribe";
import { buildSignedSmsUnsubscribeUrl } from "./smsMarketingUnsubscribe";
import { addEmailContactNotice } from "./emailContactNotice";
import { injectRecoveryTracking } from "./purchaseRecoveryCampaign";
import { buildOutageRecoveryNewsletter, buildOutageRecoverySms } from "./outageRecoveryContent";
import { readOutageLaunchApproval, outageChanged, outageRows, type OutageDb } from "./outageRecovery";
import { createOutageRecoveryCampaignDependencies, processOutageRecoveryCampaign, isRealOutageProviderId,
  type OutageCampaignAdapters, type OutageChannel, type OutageDecision, type OutageRunInput } from "./outageRecoveryCampaign";

const canonical = (email: string) => email.trim().toLowerCase();
export const OUTAGE_APPROVED_ELIGIBILITY = "ההטבה חלה על המוצרים הזכאים הפתוחים לרכישה באתר, בהתאם לתנאים המוצגים בקופה. בקליק האישי, 20% ההנחה מחושבים על היתרה לאחר קיזוז תשלום קודם מאומת, במקום 10% ולא בנוסף להם. ללא כפל קופונים. ההטבה אינה חלה על Plus.";
export const outageRecoveryOfferUrl = (channel: OutageChannel) =>
  `https://hilitcaspi.com/?coupon=LOVE20&utm_source=outage_recovery&utm_medium=${channel}&utm_campaign=${OUTAGE_RECOVERY_CAMPAIGN}`;
const templateInput = (channel: OutageChannel, unsubscribeUrl: string) => ({
  code: OUTAGE_RECOVERY_CODE, endsAt: OUTAGE_RECOVERY_ENDS_AT, offerUrl: outageRecoveryOfferUrl(channel),
  unsubscribeUrl, eligibilityFootnote: OUTAGE_APPROVED_ELIGIBILITY,
});
/** Hash this canonical neutral content contract, not per-recipient signed tokens,
 * log IDs or click pixels. Parent approves this exact hash after content review. */
export function outageRecoveryNativeContentHash(): string {
  const tokenPlaceholder = "https://hilitcaspi.com/unsubscribe?token=outage-template-token-v1";
  return createHash("sha256").update(JSON.stringify({ version: 1,
    email: buildOutageRecoveryNewsletter(templateInput("email", tokenPlaceholder)),
    sms: buildOutageRecoverySms(templateInput("sms", tokenPlaceholder)),
    tracking: "native-email-log-click-open-hmac-v1", providerAcceptance: "single-real-id-only",
  })).digest("hex");
}
export type OutageLiveBoundary = {
  fetcher: typeof fetch;
  emailSender: typeof sendEmailBatch;
  smsSender: typeof sendSMSBulkDetailed;
  smsBalance: typeof getVibrateSmsBalance;
  brevoKey(): string | undefined;
  smsReady(): boolean;
  now(): number;
};
const defaults: OutageLiveBoundary = {
  fetcher: (...args) => fetch(...args), emailSender: sendEmailBatch, smsSender: sendSMSBulkDetailed,
  smsBalance: getVibrateSmsBalance, brevoKey: () => process.env.BREVO_API_KEY,
  smsReady: () => Boolean(process.env.VIBRATE_API_KEY), now: Date.now,
};
/** Fully paginate current SMTP blocks. Incomplete/malformed/changing counts,
 * a full uncounted page limit or a failed GET all hold; no cached allow decision. */
export async function readOutageSmtpBlocks(boundary: OutageLiveBoundary, requireCompleteCount = false): Promise<Set<string>> {
  const key = boundary.brevoKey(); if (!key) throw new Error("outage_brevo_not_ready");
  const blocked = new Set<string>(); let count: number | undefined;
  const recordKeys = new Set<string>();
  for (let offset = 0; offset < 100000; offset += 100) {
    const response = await boundary.fetcher(`https://api.brevo.com/v3/smtp/blockedContacts?limit=100&offset=${offset}`, {
      method: "GET", headers: { "api-key": key, Accept: "application/json" }, signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("outage_smtp_blocks_unavailable");
    const data = await response.json();
    if (!Array.isArray(data.contacts) || data.contacts.length > 100
        || (requireCompleteCount && data.count === undefined)
        || (data.count !== undefined && (!Number.isSafeInteger(data.count) || data.count < 0))) throw new Error("outage_smtp_blocks_malformed");
    if (data.count !== undefined) {
      if (count !== undefined && count !== data.count) throw new Error("outage_smtp_blocks_changed");
      count = data.count;
    }
    for (const item of data.contacts) {
      if (!item || typeof item.email !== "string" || !item.email.includes("@")) throw new Error("outage_smtp_blocks_malformed");
      // Brevo counts block records, not distinct emails: sender/reason/date can
      // legitimately differ. Any such record still suppresses the whole email.
      const recordKey = JSON.stringify([canonical(item.email), item.senderEmail ?? null,
        item.blockedAt ?? null, item.reason ?? null]);
      if (requireCompleteCount && recordKeys.has(recordKey)) throw new Error("outage_smtp_blocks_changed");
      recordKeys.add(recordKey);
      blocked.add(canonical(item.email));
    }
    const consumed = offset + data.contacts.length;
    if (count !== undefined && consumed > count) throw new Error("outage_smtp_blocks_malformed");
    if (data.contacts.length < 100) {
      if (count !== undefined && consumed !== count) throw new Error("outage_smtp_blocks_incomplete");
      return blocked;
    }
    if (count !== undefined && consumed === count) return blocked;
  }
  throw new Error("outage_smtp_blocks_page_limit");
}
/** Explicit finite-run options only. No old caller opts in; no permissive cache.
 * Every contact GET stays fresh and failed refresh invalidates the entire snapshot. */
export type OutageLiveOptions = {
  smtpSnapshotTtlMs?: number;
  content?: {
    campaignKey: string; contentHash(): string;
    newsletter: typeof buildOutageRecoveryNewsletter; sms: typeof buildOutageRecoverySms;
    input: typeof templateInput;
  };
};
export function createOutageRecoveryLiveAdapters(db: OutageDb, overrides: Partial<OutageLiveBoundary> = {},
  options: OutageLiveOptions = {}): OutageCampaignAdapters {
  const boundary = { ...defaults, ...overrides };
  const campaignKey = options.content?.campaignKey ?? OUTAGE_RECOVERY_CAMPAIGN;
  const contentHash = options.content?.contentHash ?? outageRecoveryNativeContentHash;
  const newsletter = options.content?.newsletter ?? buildOutageRecoveryNewsletter;
  const sms = options.content?.sms ?? buildOutageRecoverySms;
  const input = options.content?.input ?? templateInput;
  const ttl = options.smtpSnapshotTtlMs;
  if (ttl !== undefined && (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 120000)) throw new Error("outage_snapshot_ttl_invalid");
  let snapshot: { blocked: Set<string>; readAt: number } | undefined;
  let loading: Promise<Set<string>> | undefined;
  const smtpBlocks = async () => {
    if (ttl === undefined) return readOutageSmtpBlocks(boundary);
    const now = boundary.now();
    if (snapshot && now >= snapshot.readAt && now - snapshot.readAt < ttl) return snapshot.blocked;
    snapshot = undefined;
    if (!loading) {
      const startedAt = now;
      loading = readOutageSmtpBlocks(boundary, true).then(blocked => {
        if (boundary.now() < startedAt || boundary.now() - startedAt >= ttl) throw new Error("outage_snapshot_expired_during_read");
        snapshot = { blocked, readAt: startedAt }; return blocked;
      }).finally(() => { loading = undefined; });
    }
    return loading;
  };
  const providerSuppression = async (row: PurchaseRecoveryRecipient, channel: OutageChannel): Promise<OutageDecision> => {
    if (channel === "sms" && row.smsConsent !== true) return { allowed: false, reason: "sms_affirmative_consent_required" };
    if (channel === "email" && isPermanentlyBlockedEmail(row.email)) return { allowed: false, reason: "local_permanent_email_block" };
    try {
      const key = boundary.brevoKey(); if (!key) return { allowed: false, reason: "brevo_not_ready" };
      const contact = await boundary.fetcher(`https://api.brevo.com/v3/contacts/${encodeURIComponent(canonical(row.email))}`, {
        method: "GET", headers: { "api-key": key, Accept: "application/json" }, signal: AbortSignal.timeout(10000),
      });
      if (contact.status !== 404) {
        if (!contact.ok) return { allowed: false, reason: "provider_suppression_unavailable" };
        const data = await contact.json();
        const flag = channel === "email" ? data.emailBlacklisted : data.smsBlacklisted;
        if (flag === true) return { allowed: false, reason: `provider_${channel}_blacklist` };
        if (flag !== false) return { allowed: false, reason: "provider_suppression_malformed" };
      }
      if (channel === "email") {
        if ((await smtpBlocks()).has(canonical(row.email))) return { allowed: false, reason: "smtp_block" };
      } else {
        if (!boundary.smsReady()) return { allowed: false, reason: "sms_not_ready" };
        const balance = await boundary.smsBalance();
        if (balance === null || !Number.isFinite(balance) || balance < 5) return { allowed: false, reason: "sms_balance_unverified_or_low" };
      }
      return { allowed: true };
    } catch { return { allowed: false, reason: "provider_suppression_unavailable" }; }
  };
  return {
    contentHash: contentHash(), providerSuppression,
    isTestIdentity: row => /(?:^|[+._-])(?:test|seed|synthetic|sandbox|qa)(?:[+._@-]|$)/i.test(row.email)
      || /@(?:example\.(?:com|org|net|test)|[^@]*\.invalid|[^@]*\.test)$/i.test(row.email)
      || /בדיקה|בדיקות|test|synthetic|sandbox|seed/i.test(row.name || ""),
    deliver: async (row, channel, gate, beforeProviderDispatch) => {
      if (!gate.active || gate.endsAt !== OUTAGE_RECOVERY_ENDS_AT || gate.contentHash !== contentHash()) {
        throw new Error("outage_content_unapproved");
      }
      const key = outageDeliveryIdempotencyKey(row.email, channel, row.phone);
      if (channel === "sms") {
        // No SMS readiness, balance or provider traffic occurs without actual consent.
        if (!row.smsConsent) throw new Error("outage_sms_not_consented");
        const unsubscribeUrl = buildSignedSmsUnsubscribeUrl({ phone: row.phone || "" });
        const message = sms(input("sms", unsubscribeUrl));
        const fresh = await beforeProviderDispatch();
        const sent = await boundary.smsSender({ messages: [{ phone: fresh.phone || "", message }], idempotencyKey: key,
          campaignId: campaignKey });
        const accepted = sent.accepted === true && !sent.error && isRealOutageProviderId(sent.providerRunId);
        return { accepted, providerId: accepted ? sent.providerRunId! : undefined };
      }
      const unsubscribeUrl = buildSignedUnsubscribeUrl({ email: row.email });
      const mail = newsletter(input("email", unsubscribeUrl));
      const content = addEmailContactNotice(mail), now = boundary.now();
      const trackingToken = outageEmailTrackingToken(row.email);
      // cancelled is worker-owned audit state, NEVER legacy pending/processing.
      const inserted: any = await db.insert(emailLog).values({ recipientEmail: row.email,
        journeyKey: campaignKey, emailIndex: 1, subject: mail.subject,
        htmlBody: content.htmlContent, textBody: content.textContent, scheduledAt: now,
        status: "cancelled", errorMessage: JSON.stringify({ version: 1, owner: campaignKey,
          trackingToken, status: "claimed", recipientId: row.id, payloadHash: gate.payloadHash }), createdAt: now });
      const logId = Number(inserted?.[0]?.insertId ?? inserted?.insertId);
      if (!Number.isSafeInteger(logId) || logId <= 0) throw new Error("outage_log_not_saved");
      // Reuse the existing native click wrapper AND open pixel. Stable HMAC token is
      // retained in the audit JSON and URL query without PII or checkout auth secrets.
      const tracked = injectRecoveryTracking(content.htmlContent, logId).replace(
        new RegExp(`(/api/email/(?:click|open)/${logId})(\\?|\")`, "g"),
        (_match, prefix, suffix) => `${prefix}?trackingToken=${trackingToken}${suffix === "?" ? "&" : "\""}`);
      const logged = await db.update(emailLog).set({ htmlBody: tracked }).where(and(eq(emailLog.id, logId), eq(emailLog.status, "cancelled")));
      if (outageChanged(logged) !== 1) throw new Error("outage_tracking_not_saved");
      const fresh = await beforeProviderDispatch();
      const sent = await boundary.emailSender({ subject: mail.subject, textContent: content.textContent,
        versions: [{ to: [{ email: fresh.email }], htmlContent: tracked, textContent: content.textContent }], idempotencyKey: key });
      const id = !sent.duplicate && sent.success === true && sent.messageIds?.length === 1
        && isRealOutageProviderId(sent.messageIds[0]) ? sent.messageIds[0] : undefined;
      // Preserve an accepted ID in campaign finish even if this audit write fails.
      let auditFailed = false;
      try {
        const saved = await db.update(emailLog).set({ status: id ? "sent" : "failed", sentAt: id ? boundary.now() : null,
          errorMessage: JSON.stringify({ version: 1, owner: campaignKey, trackingToken,
            recipientId: row.id, payloadHash: gate.payloadHash, providerMessageId: id || null,
            status: id ? "provider_accepted_not_delivered" : "unknown_permanent_hold" }) }).where(eq(emailLog.id, logId));
        if (outageChanged(saved) !== 1) throw new Error("outage_receipt_log_unconfirmed");
      } catch (error) {
        if (!id) throw error;
        auditFailed = true;
        // The permanent recipient claim is still retained; return the actual ID so
        // the durable recipient receipt can be saved, not discarded or re-sent.
      }
      return { accepted: Boolean(id), providerId: id, auditFailed };
    },
  };
}
export function outageEmailTrackingToken(email: string): string {
  const secret = process.env.JWT_SECRET; if (!secret) throw new Error("outage_tracking_secret_unavailable");
  return createHmac("sha256", secret).update(`outage-email-tracking-v1\0${OUTAGE_RECOVERY_CAMPAIGN}\0${canonical(email)}`).digest("hex");
}
export function outageDeliveryIdempotencyKey(email: string, channel: OutageChannel, phone?: string | null): string {
  return `${OUTAGE_RECOVERY_CAMPAIGN}:${channel}:${createHash("sha256").update(channel === "sms"
    ? `${canonical(email)}\0${phone || ""}` : canonical(email)).digest("hex")}`;
}

/** Parent may route ONLY authenticated provider events here. Never use the
 * legacy email/latest-message fallback, and never turn acceptance/open into Purchase.
 * Accepted receipt/claim and independently granted SMS remain immutable. */
export async function recordOutageRecoveryProviderStatus(db: OutageDb, raw: unknown,
  authenticated = false, now = Date.now()): Promise<boolean> {
  if (!authenticated) return false;
  const parsed = z.object({ email: z.string().email(), messageId: z.string().min(1).max(255),
    status: z.enum(["delivered", "deferred", "hard_bounce", "soft_bounce", "blocked", "unsubscribed"]),
    at: z.number().int().positive(),
  }).strict().safeParse(raw);
  if (!parsed.success || parsed.data.at > now || !isRealOutageProviderId(parsed.data.messageId)) return false;
  const event = parsed.data, email = canonical(event.email);
  const owned = outageRows<any>(await db.execute(sql`SELECT id FROM purchase_recovery_recipients
    WHERE campaign_key=${OUTAGE_RECOVERY_CAMPAIGN} AND LOWER(TRIM(email))=${email}
      AND email_provider_message_id=${event.messageId} AND email_state='accepted'`));
  if (owned.length !== 1) return false;
  const key = `${OUTAGE_RECOVERY_CAMPAIGN}:provider:${createHash("sha256")
    .update(JSON.stringify({messageId:event.messageId,status:event.status,at:event.at})).digest("hex")}`;
  await db.transaction(async tx => {
    await tx.execute(sql`INSERT IGNORE INTO lifecycle_run_claims
      (run_key,status,started_at,completed_at,result_json) VALUES(${key},'completed',${now},${now},
      ${JSON.stringify({version:1,campaign:OUTAGE_RECOVERY_CAMPAIGN,recipientId:owned[0].id,
        providerMessageId:event.messageId,status:event.status,at:event.at})})`);
    await tx.execute(sql`UPDATE email_log SET errorMessage=JSON_SET(errorMessage,
      '$.providerStatus',${event.status},'$.providerStatusAt',${event.at})
      WHERE journeyKey=${OUTAGE_RECOVERY_CAMPAIGN} AND LOWER(TRIM(recipientEmail))=${email}
        AND JSON_VALID(errorMessage) AND JSON_UNQUOTE(JSON_EXTRACT(errorMessage,'$.providerMessageId'))=${event.messageId}`);
    if (["hard_bounce", "blocked", "unsubscribed"].includes(event.status)) {
      await tx.update(purchaseRecoveryRecipients).set({emailConsent:false,updatedAt:now})
        .where(sql`LOWER(TRIM(${purchaseRecoveryRecipients.email}))=${email}`);
      await tx.execute(sql`UPDATE purchase_recovery_recipients SET email_state='skipped',updated_at=${now}
        WHERE LOWER(TRIM(email))=${email} AND email_state IN ('draft','held','queued')`);
    }
  });
  return true;
}

/** Only existing authenticated heartbeat owner. Fresh owner settings + active
 * immutable approval/hash required. No new cron/settings/UID, default paused/dry-run.
 * An admin request or merely caller-supplied UID never enables this wrapper. */
export async function runNativeOutageRecoveryHeartbeat(input: OutageRunInput = {}, injected?: {
  db?: OutageDb; adapters?: OutageCampaignAdapters;
}) {
  if (!input.featureEnabled || !input.managedTaskVerified || !input.taskUid || !input.approvedPayloadHash) {
    return processOutageRecoveryCampaign(input);
  }
  const db = injected?.db ?? await getDb();
  if (!db) return processOutageRecoveryCampaign({ ...input, featureEnabled: false });
  const owners = await db.select().from(lifecycleMarketingSettings)
    .where(eq(lifecycleMarketingSettings.lifecycleCronTaskUid, input.taskUid)).limit(2);
  if (owners.length !== 1 || owners[0].name !== "israel-site-lifecycle" || owners[0].isEnabled !== true) {
    return processOutageRecoveryCampaign({ ...input, managedTaskVerified: false });
  }
  const approval = await readOutageLaunchApproval(db);
  if (!approval || approval.payload.taskUid !== input.taskUid || approval.payloadHash !== input.approvedPayloadHash) {
    return processOutageRecoveryCampaign({ ...input, approvedPayloadHash: undefined });
  }
  const adapters = injected?.adapters ?? createOutageRecoveryLiveAdapters(db);
  return processOutageRecoveryCampaign(input, createOutageRecoveryCampaignDependencies(db, input.taskUid, adapters,
    owners[0].minMarketingGapHours));
}
