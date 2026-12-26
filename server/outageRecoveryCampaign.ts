import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { purchaseRecoveryRecipients, type PurchaseRecoveryRecipient } from "../drizzle/purchaseRecoverySchema";
import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";
import { normalizeIsraeliPhone } from "../shared/profileValidation";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_EVIDENCE,
  OUTAGE_RECOVERY_CONSENT_SOURCE, isOutagePromotionWindowActive } from "../shared/outageRecovery";
import { readOutageLaunchApproval, readOutagePromotion, outageRows, outageChanged, type OutageDb } from "./outageRecovery";

export type OutageChannel = "email" | "sms";
export type OutageCampaignGate = {
  active: boolean; suspended: boolean; taskUid: string | null;
  startedAt: number | null; endsAt: number | null;
  payloadHash: string | null; contentHash: string | null; audienceHash: string | null;
};
export type OutageDecision = { allowed: boolean; reason?: string };
export type OutageCampaignDependencies = {
  readGate(now: number): Promise<OutageCampaignGate>;
  readDue(channel: OutageChannel, afterId: number, limit: number): Promise<PurchaseRecoveryRecipient[]>;
  refreshEligibility(row: PurchaseRecoveryRecipient, channel: OutageChannel, now: number): Promise<OutageDecision>;
  claim(row: PurchaseRecoveryRecipient, channel: OutageChannel, now: number): Promise<boolean>;
  finish(row: PurchaseRecoveryRecipient, channel: OutageChannel, state: "accepted" | "failed" | "skipped", now: number, providerId?: string): Promise<void>;
  deliver(row: PurchaseRecoveryRecipient, channel: OutageChannel, gate: OutageCampaignGate): Promise<{ accepted: boolean; providerId?: string }>;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (email: string) => email.trim().toLowerCase();
const stateField = (channel: OutageChannel) => channel === "email" ? purchaseRecoveryRecipients.emailState : purchaseRecoveryRecipients.smsState;
export function outageRecoveryClaimKeys(email: string, channel: OutageChannel, phone?: string | null): string[] {
  const keys = [`${OUTAGE_RECOVERY_CAMPAIGN}:${channel}:email:${digest(canonical(email))}`];
  if (channel === "sms") {
    const normalized = normalizeIsraeliPhone(phone || "");
    if (!normalized || !/^05\d{8}$/.test(normalized)) throw new Error("outage_sms_mobile_required");
    keys.push(`${OUTAGE_RECOVERY_CAMPAIGN}:sms:phone:${digest(normalized)}`);
  }
  return keys;
}
function stagedForAudience(row: PurchaseRecoveryRecipient, audienceHash: string | null): boolean {
  try { return !!audienceHash && JSON.parse(row.metadata || "{}").outageApprovedAudienceHash === audienceHash; }
  catch { return false; }
}
function consented(row: PurchaseRecoveryRecipient, channel: OutageChannel): boolean {
  return channel === "email" ? row.emailConsent === true : row.smsConsent === true;
}
function gateMatches(gate: OutageCampaignGate, input: OutageRunInput, now: number): boolean {
  return gate.active && !gate.suspended && !!gate.payloadHash && !!gate.contentHash && !!gate.audienceHash
    && gate.taskUid === input.taskUid && gate.payloadHash === input.approvedPayloadHash
    && isOutagePromotionWindowActive(gate.startedAt, gate.endsAt, now);
}
export type OutageRunInput = {
  featureEnabled?: boolean; managedTaskVerified?: boolean; taskUid?: string; approvedPayloadHash?: string;
  dryRun?: boolean; limit?: number; scanLimit?: number; now?: number;
};

/** Parent integration: call ONLY from the existing authenticated, enabled native
 * lifecycle heartbeat with verified task ownership. Default is paused + dry-run.
 * No timer, audience staging, provider adapter, or launch happens implicitly. */
export async function processOutageRecoveryCampaign(input: OutageRunInput = {}, deps?: OutageCampaignDependencies) {
  const result = { campaign: OUTAGE_RECOVERY_CAMPAIGN, dryRun: input.dryRun !== false, skipped: "",
    scanned: 0, eligible: 0, claims: 0, accepted: 0, held: 0, unknown: 0, errors: 0,
    scanLimitReached: false };
  if (!input.featureEnabled || !input.managedTaskVerified || !input.taskUid || !input.approvedPayloadHash || !deps) {
    result.skipped = "paused_or_unverified"; return result;
  }
  const clock = () => input.now ?? Date.now();
  const initial = await deps.readGate(clock());
  if (!gateMatches(initial, input, clock())) { result.skipped = "inactive_or_unapproved"; return result; }
  const limit = Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(50, input.limit!)) : 30;
  const scanLimit = Number.isSafeInteger(input.scanLimit) ? Math.max(limit, Math.min(2000, input.scanLimit!)) : 500;
  const handled = new Set<string>();
  for (const channel of ["email", "sms"] as const) {
    let afterId = 0;
    while (result.scanned < scanLimit && result.claims < limit) {
      const pageSize = Math.min(100, scanLimit - result.scanned);
      const page = await deps.readDue(channel, afterId, pageSize);
      if (!page.length) break;
      for (const row of page) {
        afterId = Math.max(afterId, row.id); result.scanned++;
        let claimed = false;
        try {
          const now = clock(), gate = await deps.readGate(now);
          if (!gateMatches(gate, input, now)) { result.skipped = "gate_changed"; return result; }
          if (row.campaignKey !== OUTAGE_RECOVERY_CAMPAIGN || !consented(row, channel)
              || (channel === "email" ? row.emailState : row.smsState) !== "queued"
              || row.suppressionReason || !stagedForAudience(row, gate.audienceHash)
              || !row.sendAt || row.sendAt > now || !row.sendExpiresAt || row.sendExpiresAt <= now) {
            result.held++; continue;
          }
          const keys = outageRecoveryClaimKeys(row.email, channel, row.phone);
          if (keys.some(key => handled.has(key))) { result.held++; continue; }
          const before = await deps.refreshEligibility(row, channel, now);
          if (!before.allowed) { result.held++; continue; }
          keys.forEach(key => handled.add(key)); result.eligible++;
          if (result.dryRun) continue;
          claimed = await deps.claim(row, channel, now);
          if (!claimed) { result.held++; continue; }
          result.claims++;
          // Recheck security/window, local consent and provider suppression after
          // irreversible claim, immediately before the actual provider adapter.
          const final = await deps.refreshEligibility(row, channel, clock());
          const finalGate = await deps.readGate(clock());
          if (!gateMatches(finalGate, input, clock()) || !final.allowed) {
            await deps.finish(row, channel, "skipped", clock()); result.held++; continue;
          }
          const delivered = await deps.deliver(row, channel, finalGate);
          if (delivered.accepted && delivered.providerId) {
            await deps.finish(row, channel, "accepted", clock(), delivered.providerId); result.accepted++;
          } else {
            await deps.finish(row, channel, "failed", clock()); result.unknown++;
          }
        } catch {
          result.errors++;
          if (claimed) {
            result.unknown++;
            try { await deps.finish(row, channel, "failed", clock()); } catch { /* processing + permanent keys remain a hold */ }
          } else result.held++;
        }
        if (result.claims >= limit || result.scanned >= scanLimit) break;
      }
      if (page.length < pageSize) break;
    }
  }
  result.scanLimitReached = result.scanned >= scanLimit;
  return result;
}

/** Intentionally mandatory adapters: no default provider calls or inferred test
 * exemptions. Content adapter must use approved outageRecoveryContent templates,
 * signed opt-out links and no personal checkout/auth tokens or tracking pixels.
 * Provider suppression adapter is READ-only and must fail closed if unavailable. */
export type OutageCampaignAdapters = {
  contentHash: string;
  providerSuppression(row: PurchaseRecoveryRecipient, channel: OutageChannel): Promise<OutageDecision>;
  isTestIdentity(row: PurchaseRecoveryRecipient): boolean;
  deliver: OutageCampaignDependencies["deliver"];
};
export function createOutageRecoveryCampaignDependencies(db: OutageDb, taskUid: string,
  adapters: OutageCampaignAdapters, minMarketingGapHours = 20): OutageCampaignDependencies {
  const gapMs = Math.max(20, Number.isFinite(minMarketingGapHours) ? minMarketingGapHours : 20) * 3600000;
  const field = (channel: OutageChannel) => stateField(channel);
  class ClaimHeld extends Error {}
  const refresh: OutageCampaignDependencies["refreshEligibility"] = async (row, channel, now) => {
    const [fresh] = await db.select().from(purchaseRecoveryRecipients).where(and(
      eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN))).limit(1);
    if (!fresh || canonical(fresh.email) !== canonical(row.email) || fresh.phone !== row.phone
        || !consented(fresh, channel) || fresh.suppressionReason || adapters.isTestIdentity(fresh)
        || !["queued", "processing"].includes(channel === "email" ? fresh.emailState : fresh.smsState)) {
      return { allowed: false, reason: "current_consent_or_identity_hold" };
    }
    // Explicit facts only: no permission inferred from CRM/DNA/email presence.
    // Staged broad audiences may carry approved independent evidence, but raw
    // outage interests must retain their dedicated source and actual timestamp.
    if (!fresh.evidenceAt || fresh.evidenceAt > now || !fresh.consentSource
        || (fresh.evidence === OUTAGE_RECOVERY_EVIDENCE && fresh.consentSource !== OUTAGE_RECOVERY_CONSENT_SOURCE)) {
      return { allowed: false, reason: "consent_evidence_missing" };
    }
    const email = canonical(row.email), phone = normalizeIsraeliPhone(row.phone || "");
    const checks = outageRows<{ blocked: number }>(await db.execute(sql`
      SELECT CASE WHEN
        EXISTS(SELECT 1 FROM crm_leads WHERE LOWER(TRIM(email))=${email} AND emailUnsubscribed=1)
        OR EXISTS(SELECT 1 FROM singles WHERE LOWER(TRIM(email))=${email}
          AND (isSeed=1 OR boostExcluded=1 OR market='us'
            OR (isActive=0 AND (isPaid=1 OR COALESCE(paymentRef,'')<>''))
            OR (${channel}='email' AND consentEmailMarketing=0)))
        OR EXISTS(SELECT 1 FROM purchase_recovery_recipients WHERE campaign_key=${OUTAGE_RECOVERY_CAMPAIGN}
          AND (LOWER(TRIM(email))=${email} OR (${channel}='sms' AND phone=${phone})) AND suppression_reason IS NOT NULL)
        OR (${channel}='sms' AND EXISTS(SELECT 1 FROM sms_optouts WHERE phone=${phone}))
        OR EXISTS(SELECT 1 FROM email_log WHERE LOWER(TRIM(recipientEmail))=${email} AND status='sent'
          AND sentAt>${now - gapMs} AND journeyKey NOT LIKE 'match_%' AND journeyKey NOT LIKE 'service:%'
          AND journeyKey NOT LIKE 'transactional:%')
      THEN 1 ELSE 0 END AS blocked`));
    if (Number(checks[0]?.blocked) !== 0) return { allowed: false, reason: "local_suppression_or_gap" };
    if (channel === "sms" && (!phone || !/^05\d{8}$/.test(phone))) return { allowed: false, reason: "sms_mobile_required" };
    // No completed_payments/isPaid purchase exclusion: this is a general message.
    return adapters.providerSuppression(fresh, channel);
  };
  return {
    readGate: async now => {
      const promotion = await readOutagePromotion(now, db), approval = await readOutageLaunchApproval(db);
      return { active: promotion.active && approval?.payload.contentHash === adapters.contentHash,
        suspended: GROW_API_CHECKOUT_SUSPENDED, startedAt: promotion.startedAt, endsAt: promotion.endsAt,
        taskUid: approval?.payload.taskUid || null, payloadHash: approval?.payloadHash || null,
        contentHash: approval?.payload.contentHash || null, audienceHash: approval?.payload.audienceHash || null };
    },
    readDue: (channel, afterId, limit) => db.select().from(purchaseRecoveryRecipients).where(and(
      eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN), eq(field(channel), "queued"),
      eq(purchaseRecoveryRecipients.scheduleCronTaskUid, taskUid), sql`${purchaseRecoveryRecipients.id}>${afterId}`))
      .orderBy(asc(purchaseRecoveryRecipients.id)).limit(limit),
    refreshEligibility: refresh,
    claim: async (row, channel, now) => {
      try {
        return await db.transaction(async tx => {
          // Both email/channel and phone/channel keys commit with the row claim;
          // duplicate phone under another email rolls everything back. Never delete.
          for (const key of outageRecoveryClaimKeys(row.email, channel, row.phone)) {
            const inserted = await tx.execute(sql`INSERT IGNORE INTO lifecycle_message_keys(message_key,created_at) VALUES(${key},${now})`);
            if (outageChanged(inserted) !== 1) throw new ClaimHeld();
          }
          if (channel === "email") {
            const recipientHash = digest(canonical(row.email));
            await tx.execute(sql`INSERT IGNORE INTO lifecycle_recipient_locks(recipient_hash,locked_until,updated_at) VALUES(${recipientHash},0,${now})`);
            const locked = await tx.execute(sql`UPDATE lifecycle_recipient_locks SET locked_until=${now + gapMs},updated_at=${now}
              WHERE recipient_hash=${recipientHash} AND locked_until<=${now}`);
            if (outageChanged(locked) !== 1) throw new ClaimHeld();
          }
          const updated = await tx.update(purchaseRecoveryRecipients).set(channel === "email"
            ? { emailState: "processing", updatedAt: now } : { smsState: "processing", updatedAt: now }).where(and(
            eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN),
            eq(field(channel), "queued"), eq(channel === "email" ? purchaseRecoveryRecipients.emailConsent : purchaseRecoveryRecipients.smsConsent, true),
            eq(purchaseRecoveryRecipients.email, row.email), eq(purchaseRecoveryRecipients.phone, row.phone || ""),
            sql`${purchaseRecoveryRecipients.suppressionReason} IS NULL`));
          if (outageChanged(updated) !== 1) throw new ClaimHeld();
          return true;
        });
      } catch (error) { if (error instanceof ClaimHeld) return false; throw error; }
    },
    finish: async (row, channel, state, now, providerId) => {
      const updated = await db.update(purchaseRecoveryRecipients).set(channel === "email"
        ? { emailState: state, emailSentAt: state === "accepted" ? now : null, emailProviderMessageId: providerId || null, updatedAt: now }
        : { smsState: state, smsSentAt: state === "accepted" ? now : null, smsProviderMessageId: providerId || null, updatedAt: now })
        .where(and(eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN),
          eq(field(channel), "processing")));
      if (outageChanged(updated) !== 1) throw new Error("outage_finish_unconfirmed");
    },
    deliver: async (row, channel, gate) => {
      if (!gate.active || gate.suspended || gate.contentHash !== adapters.contentHash
          || !stagedForAudience(row, gate.audienceHash)) throw new Error("outage_dispatch_unapproved");
      return adapters.deliver(row, channel, gate);
    },
  };
}
