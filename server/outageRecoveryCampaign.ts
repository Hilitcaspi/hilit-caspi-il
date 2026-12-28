import { createHash, createHmac } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { lifecycleMarketingSettings } from "../drizzle/schema";
import { purchaseRecoveryRecipients, type PurchaseRecoveryRecipient } from "../drizzle/purchaseRecoverySchema";
import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";
import { normalizeIsraeliPhone } from "../shared/profileValidation";
import { OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_ENDS_AT,
  OUTAGE_RECOVERY_COHORT_FROM, isOutagePromotionWindowActive } from "../shared/outageRecovery";
import { readOutageLaunchApproval, readOutagePromotion, outageRows, outageChanged, type OutageDb } from "./outageRecovery";

export type OutageChannel = "email" | "sms";
export type OutageCampaignGate = {
  active: boolean; suspended: boolean; taskUid: string | null;
  startedAt: number | null; endsAt: number | null;
  payloadHash: string | null; contentHash: string | null; audienceHash: string | null;
  audienceCutoff: number | null;
};
export type OutageDecision = { allowed: boolean; reason?: string; row?: PurchaseRecoveryRecipient };
export type OutageCampaignDependencies = {
  readGate(now: number): Promise<OutageCampaignGate>;
  readDue(channel: OutageChannel, afterId: number, limit: number): Promise<PurchaseRecoveryRecipient[]>;
  refreshEligibility(row: PurchaseRecoveryRecipient, channel: OutageChannel, now: number, gate: OutageCampaignGate): Promise<OutageDecision>;
  claim(row: PurchaseRecoveryRecipient, channel: OutageChannel, now: number, gate: OutageCampaignGate): Promise<boolean>;
  finish(row: PurchaseRecoveryRecipient, channel: OutageChannel, state: "accepted" | "failed" | "skipped", now: number, providerId?: string): Promise<void>;
  deliver(row: PurchaseRecoveryRecipient, channel: OutageChannel, gate: OutageCampaignGate): Promise<{ accepted: boolean; providerId?: string; auditFailed?: boolean }>;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (email: string) => email.trim().toLowerCase();
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const referenceSchema = z.string().min(1).max(240).regex(/^[A-Za-z0-9_:/.-]+$/);
const stamp = z.number().int().positive();
export const outageAttemptMetadataSchema = z.object({
  version: z.literal(1), outageApprovedAudienceHash: hashSchema,
  outageAttemptSources: z.array(z.object({
    source: z.enum(["payment_leads", "checkout_reservations", "personal_matchmaking_orders", "match_boost_requests", "plus_checkout_intents"]),
    reference: referenceSchema, at: stamp,
  }).strict()).min(1).max(20),
  outageAudienceCutoff: stamp,
  channelConsents: z.object({
    email: z.object({ source: referenceSchema, reference: referenceSchema, at: stamp }).strict().optional(),
    sms: z.object({ source: referenceSchema, reference: referenceSchema, at: stamp,
      phone: z.string().regex(/^05\d{8}$/) }).strict().optional(),
  }).strict(),
}).strict();
export type OutageAttemptMetadata = z.infer<typeof outageAttemptMetadataSchema>;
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
/** Legacy email-only suppression must not revoke independently granted SMS consent. */
export function outageChannelSuppressed(reason: string | null, channel: OutageChannel): boolean {
  if (!reason) return false;
  if (channel === "sms" && /^(email[_:]|crm_unsubscribed|hard_bounce|smtp[_:]|brevo_email)/i.test(reason)) return false;
  return true;
}
function consented(row: PurchaseRecoveryRecipient, channel: OutageChannel): boolean {
  return channel === "email" ? row.emailConsent === true : row.smsConsent === true;
}
export function qualifiedOutageMetadata(row: PurchaseRecoveryRecipient, channel: OutageChannel,
  gate: OutageCampaignGate, now: number, expectedState: "queued" | "processing"): OutageAttemptMetadata | null {
  if (row.campaignKey !== OUTAGE_RECOVERY_CAMPAIGN || row.offerCode !== OUTAGE_RECOVERY_CODE
      || row.scheduleCronTaskUid !== gate.taskUid || !consented(row, channel)
      || (channel === "email" ? row.emailState : row.smsState) !== expectedState
      || outageChannelSuppressed(row.suppressionReason, channel)
      || !Number.isSafeInteger(row.sendAt) || row.sendAt! < gate.startedAt! || row.sendAt! > now
      || row.sendExpiresAt !== OUTAGE_RECOVERY_ENDS_AT || row.sendExpiresAt <= now
      || !Number.isSafeInteger(row.evidenceAt) || row.evidenceAt < OUTAGE_RECOVERY_COHORT_FROM
      || row.evidenceAt > now || !row.consentSource
      || row.evidence !== "identified_purchase_attempt" || !row.metadata || row.metadata.length > 16384) return null;
  try {
    const metadata = outageAttemptMetadataSchema.parse(JSON.parse(row.metadata));
    const consent = metadata.channelConsents[channel];
    if (metadata.outageApprovedAudienceHash !== gate.audienceHash
        || metadata.outageAudienceCutoff !== gate.audienceCutoff
        || metadata.outageAudienceCutoff < OUTAGE_RECOVERY_COHORT_FROM
        || metadata.outageAudienceCutoff > now || metadata.outageAudienceCutoff > gate.startedAt!
        || metadata.outageAttemptSources.some(attempt => attempt.at < OUTAGE_RECOVERY_COHORT_FROM
          || attempt.at > metadata.outageAudienceCutoff || /(?:test|seed|sandbox|ambiguous)/i.test(attempt.reference))
        || !metadata.outageAttemptSources.some(attempt => attempt.at === row.evidenceAt)
        || !consent || consent.at > now || consent.at > metadata.outageAudienceCutoff
        || /(?:test|seed|sandbox|inferred|absence)/i.test(consent.source)
        || (channel === "sms" && metadata.channelConsents.sms!.phone !== normalizeIsraeliPhone(row.phone || ""))) return null;
    return metadata;
  } catch { return null; }
}
function gateMatches(gate: OutageCampaignGate, input: OutageRunInput, now: number): boolean {
  return gate.active && !gate.suspended && hashSchema.safeParse(gate.payloadHash).success
    && hashSchema.safeParse(gate.contentHash).success && hashSchema.safeParse(gate.audienceHash).success
    && Number.isSafeInteger(gate.audienceCutoff) && gate.audienceCutoff! <= gate.startedAt!
    && gate.taskUid === input.taskUid && gate.payloadHash === input.approvedPayloadHash
    && gate.endsAt === OUTAGE_RECOVERY_ENDS_AT && isOutagePromotionWindowActive(gate.startedAt, gate.endsAt, now);
}
function sameBinding(original: PurchaseRecoveryRecipient, fresh: PurchaseRecoveryRecipient): boolean {
  return ["id", "campaignKey", "email", "phone", "product", "offerCode", "scheduleCronTaskUid", "sendAt", "sendExpiresAt",
    "evidence", "evidenceAt", "consentSource", "metadata"].every(key => original[key as keyof PurchaseRecoveryRecipient] === fresh[key as keyof PurchaseRecoveryRecipient]);
}
export type OutageRunInput = {
  featureEnabled?: boolean; managedTaskVerified?: boolean; taskUid?: string; approvedPayloadHash?: string;
  dryRun?: boolean; limit?: number; scanLimit?: number; now?: number;
};
/** Explicit additive policy; omitted by every historical caller. Claims deliberately
 * stay in outageRecoveryClaimKeys' original cross-wave namespace. */
export type OutageCampaignPolicy = {
  campaignKey: string;
  qualifiedMetadata(...args: Parameters<typeof qualifiedOutageMetadata>): any | null;
  readGate(now: number): Promise<OutageCampaignGate>;
  verifySources(db: OutageDb, row: PurchaseRecoveryRecipient, metadata: any): Promise<boolean>;
  verifyConsent(db: OutageDb, row: PurchaseRecoveryRecipient, metadata: any, channel: OutageChannel): Promise<boolean>;
};
/** No timer, staging or launch; default paused + dry-run. */
export async function processOutageRecoveryCampaign(input: OutageRunInput = {}, deps?: OutageCampaignDependencies,
  policy?: OutageCampaignPolicy) {
  const qualify = policy?.qualifiedMetadata ?? qualifiedOutageMetadata;
  const result = { campaign: policy?.campaignKey ?? OUTAGE_RECOVERY_CAMPAIGN, dryRun: input.dryRun !== false, skipped: "",
    scanned: 0, eligible: 0, claims: 0, accepted: 0, held: 0, unknown: 0, errors: 0, scanLimitReached: false };
  if (!input.featureEnabled || !input.managedTaskVerified || !input.taskUid || !input.approvedPayloadHash || !deps) {
    result.skipped = "paused_or_unverified"; return result;
  }
  const clock = () => input.now ?? Date.now();
  if (!gateMatches(await deps.readGate(clock()), input, clock())) { result.skipped = "inactive_or_unapproved"; return result; }
  const limit = Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(50, input.limit!)) : 30;
  const scanLimit = Number.isSafeInteger(input.scanLimit) ? Math.max(limit, Math.min(2000, input.scanLimit!)) : 500;
  const handled = new Set<string>();
  for (const channel of ["email", "sms"] as const) {
    let afterId = 0;
    while (result.scanned < scanLimit && result.claims < limit) {
      const pageSize = Math.min(100, scanLimit - result.scanned);
      const page = await deps.readDue(channel, afterId, pageSize);
      if (!page.length) break;
      for (const original of page) {
        afterId = Math.max(afterId, original.id); result.scanned++;
        let claimed = false, receipt: string | undefined;
        let row = original;
        try {
          const now = clock(), gate = await deps.readGate(now);
          if (!gateMatches(gate, input, now)) { result.skipped = "gate_changed"; return result; }
          if (!qualify(row, channel, gate, now, "queued")) { result.held++; continue; }
          const keys = outageRecoveryClaimKeys(row.email, channel, row.phone);
          if (keys.some(key => handled.has(key))) { result.held++; continue; }
          const before = await deps.refreshEligibility(row, channel, now, gate);
          if (!before.allowed || !before.row || !sameBinding(original, before.row)
              || !qualify(before.row, channel, gate, clock(), "queued")) { result.held++; continue; }
          row = before.row;
          keys.forEach(key => handled.add(key)); result.eligible++;
          if (result.dryRun) continue;
          const claimGate = await deps.readGate(clock());
          if (!gateMatches(claimGate, input, clock()) || !qualify(row, channel, claimGate, clock(), "queued")) { result.held++; continue; }
          claimed = await deps.claim(row, channel, clock(), claimGate);
          if (!claimed) { result.held++; continue; }
          result.claims++;
          const finalGate = await deps.readGate(clock());
          const final = await deps.refreshEligibility(row, channel, clock(), finalGate);
          if (!gateMatches(finalGate, input, clock()) || !final.allowed || !final.row || !sameBinding(original, final.row)
              || !qualify(final.row, channel, finalGate, clock(), "processing")) {
            await deps.finish(row, channel, "skipped", clock()); result.held++; continue;
          }
          row = final.row;
          const delivered = await deps.deliver(row, channel, finalGate);
          if (delivered.accepted && isRealOutageProviderId(delivered.providerId)) {
            receipt = delivered.providerId;
            await deps.finish(row, channel, "accepted", clock(), receipt);
            if (delivered.auditFailed) { result.unknown++; result.errors++; } else result.accepted++;
          } else {
            await deps.finish(row, channel, "failed", clock()); result.unknown++;
          }
        } catch {
          result.errors++;
          if (claimed) {
            result.unknown++;
            // A known receipt survives even when the first post-send DB write failed.
            try { await deps.finish(row, channel, receipt ? "accepted" : "failed", clock(), receipt); }
            catch { /* processing + permanent keys are an automatic terminal hold */ }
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
export function isRealOutageProviderId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255 && value === value.trim()
    && !/[\s\u0000-\u001f]/.test(value) && !/^(blocked|duplicate|unknown|missing|null|undefined|accepted|success|preview)$/i.test(value);
}
/** Native content uses signed opt-outs, stable app tracking and provider receipts.
 * Suppression is READ-only and must fail closed. No enroll or unblock calls. */
export type OutageCampaignAdapters = {
  contentHash: string;
  providerSuppression(row: PurchaseRecoveryRecipient, channel: OutageChannel): Promise<OutageDecision>;
  isTestIdentity(row: PurchaseRecoveryRecipient): boolean;
  deliver(row: PurchaseRecoveryRecipient, channel: OutageChannel, gate: OutageCampaignGate,
    beforeProviderDispatch: () => Promise<PurchaseRecoveryRecipient>): Promise<{ accepted: boolean; providerId?: string; auditFailed?: boolean }>;
};

/** Read only the exact original identity/FK/HMAC; never join anonymous visits or
 * current CRM identity to historical attempts. Ambiguity is a hold. */
export async function verifyOutageAttemptSources(db: OutageDb, row: PurchaseRecoveryRecipient, metadata: OutageAttemptMetadata): Promise<boolean> {
  const email = canonical(row.email);
  for (const attempt of metadata.outageAttemptSources) {
    if (["payment_leads", "match_boost_requests", "plus_checkout_intents"].includes(attempt.source)
        && !/^[1-9]\d{0,14}$/.test(attempt.reference)) return false;
    let proof: any[];
    if (attempt.source === "payment_leads") {
      proof = outageRows(await db.execute(sql`SELECT id,email,product,name,utm_source AS utmSource,
        utm_medium AS utmMedium,utm_campaign AS utmCampaign,created_at AS at FROM payment_leads
        WHERE id=${attempt.reference} AND LOWER(TRIM(email))=${email} AND created_at=${attempt.at}`));
      if (proof.length !== 1 || !proof[0].product
          || /test|seed|sandbox|synthetic|בדיקה/i.test([proof[0].product, proof[0].name,
            proof[0].utmSource, proof[0].utmMedium, proof[0].utmCampaign].filter(Boolean).join(" "))) return false;
    } else if (attempt.source === "personal_matchmaking_orders") {
      proof = outageRows(await db.execute(sql`SELECT id FROM personal_matchmaking_orders WHERE id=${attempt.reference}
        AND LOWER(TRIM(email))=${email} AND created_at=${attempt.at} AND amount_agorot>0
        AND identity_hmac REGEXP '^[a-f0-9]{64}$' AND tracking_token_hash REGEXP '^[a-f0-9]{64}$'`));
      if (proof.length !== 1) return false;
    } else if (attempt.source === "plus_checkout_intents") {
      proof = outageRows(await db.execute(sql`SELECT id FROM plus_checkout_intents WHERE id=${attempt.reference}
        AND LOWER(TRIM(email))=${email} AND created_at=${attempt.at} AND checkout_mode='production'
        AND status<>'cancelled' AND terms_accepted=1 AND renewal_accepted=1`));
      if (proof.length !== 1) return false;
    } else if (attempt.source === "checkout_reservations") {
      proof = outageRows(await db.execute(sql`SELECT reservation_key AS reservationKey,scope_kind AS scopeKind,attempt_id AS attemptId,
        binding_hmac AS bindingHmac FROM checkout_reservations WHERE reservation_key=${attempt.reference}
        AND created_at=${attempt.at} AND diagnostic_test=0`));
      if (proof.length !== 1 || !reservationBelongsTo(proof[0], email)) return false;
    } else {
      // Current singles.email alone is NOT original purchase identity. Require a
      // production reservation bound by its original HMAC and exact paid request FK.
      proof = outageRows(await db.execute(sql`SELECT b.id,r.reservation_key AS reservationKey,r.scope_kind AS scopeKind,
        r.attempt_id AS attemptId,r.binding_hmac AS bindingHmac FROM match_boost_requests b
        JOIN checkout_reservations r ON JSON_VALID(r.result_json)
          AND JSON_UNQUOTE(JSON_EXTRACT(r.result_json,'$.boostRequestId'))=CAST(b.id AS CHAR)
        WHERE b.id=${attempt.reference} AND b.created_at=${attempt.at} AND b.source='paid' AND b.amount_agorot>0
          AND b.status NOT IN ('refunded','cancelled','rejected') AND r.diagnostic_test=0`));
      if (proof.length !== 1 || !reservationBelongsTo(proof[0], email)) return false;
    }
  }
  return true;
}
function reservationBelongsTo(proof: any, email: string): boolean {
  const secret = process.env.JWT_SECRET;
  if (!secret || !hashSchema.safeParse(proof.bindingHmac).success || !hashSchema.safeParse(proof.reservationKey).success
      || !proof.scopeKind || /diagnostic|sandbox|test/i.test(proof.scopeKind)) return false;
  const hmac = (parts: string[]) => createHmac("sha256", secret).update(parts.join("\0")).digest("hex");
  return proof.reservationKey === hmac(["checkout-reservation-v1", email, proof.scopeKind])
    || (proof.scopeKind === "personal_matchmaking" && typeof proof.attemptId === "string"
      && proof.reservationKey === hmac(["checkout-personal-attempt-v1", email, proof.scopeKind, proof.attemptId]));
}
export async function verifyOutageChannelConsent(db: OutageDb, row: PurchaseRecoveryRecipient,
  metadata: OutageAttemptMetadata, channel: OutageChannel): Promise<boolean> {
  const consent = metadata.channelConsents[channel];
  if (!consent) return false;
  const email = canonical(row.email);
  if (channel === "email" && consent.source === "singles.consentEmailMarketing") {
    const proof = outageRows(await db.execute(sql`SELECT id FROM singles WHERE id=${consent.reference}
      AND LOWER(TRIM(email))=${email} AND consentEmailMarketing=1`));
    return proof.length === 1;
  }
  if (consent.source === "outage_interest") {
    const proof = outageRows<any>(await db.execute(sql`SELECT email,phone,email_consent AS emailConsent,
      sms_consent AS smsConsent,metadata FROM purchase_recovery_recipients
      WHERE id=${consent.reference} AND LOWER(TRIM(email))=${email} AND evidence='outage_interest_submitted'`));
    if (proof.length !== 1 || (channel === "email" ? !proof[0].emailConsent : !proof[0].smsConsent)) return false;
    try {
      const stored = JSON.parse(proof[0].metadata || "{}");
      const original = stored.outageV1 ?? stored;
      return original.consentedAt === consent.at && original[`${channel}Consent`] === true
        && (channel === "email" || normalizeIsraeliPhone(proof[0].phone || "") === metadata.channelConsents.sms!.phone);
    } catch { return false; }
  }
  // For independent explicit consent, parent must reference a completed ORIGINAL
  // consent audit (not this staging metadata or an inferred CRM absence).
  if (consent.source === "lifecycle_run_claims") {
    const proof = outageRows<any>(await db.execute(sql`SELECT result_json AS resultJson FROM lifecycle_run_claims
      WHERE run_key=${consent.reference} AND status='completed'`));
    if (proof.length !== 1) return false;
    try {
      const original = z.object({ version: z.literal(1), purpose: z.literal("outage_update_and_offer"),
        channel: z.enum(["email", "sms"]), email: z.string().email(), phone: z.string().optional(),
        affirmative: z.literal(true), at: stamp, originalReference: referenceSchema,
      }).strict().parse(JSON.parse(proof[0].resultJson));
      return canonical(original.email) === email && original.channel === channel && original.at === consent.at
        && (channel === "email" || original.phone === metadata.channelConsents.sms!.phone);
    } catch { return false; }
  }
  return false;
}
export function createOutageRecoveryCampaignDependencies(db: OutageDb, taskUid: string,
  adapters: OutageCampaignAdapters, minMarketingGapHours = 20, policy?: OutageCampaignPolicy): OutageCampaignDependencies {
  const campaignKey = policy?.campaignKey ?? OUTAGE_RECOVERY_CAMPAIGN;
  const qualify = policy?.qualifiedMetadata ?? qualifiedOutageMetadata;
  const verifySources = policy?.verifySources ?? verifyOutageAttemptSources;
  const verifyConsent = policy?.verifyConsent ?? verifyOutageChannelConsent;
  const gapMs = Math.max(20, Number.isFinite(minMarketingGapHours) ? minMarketingGapHours : 20) * 3600000;
  const field = (channel: OutageChannel) => stateField(channel);
  class ClaimHeld extends Error {}
  const readGate = policy?.readGate ?? (async (now: number): Promise<OutageCampaignGate> => {
    const owners = await db.select().from(lifecycleMarketingSettings)
      .where(eq(lifecycleMarketingSettings.lifecycleCronTaskUid, taskUid)).limit(2);
    const ownerVerified = owners.length === 1 && owners[0].name === "israel-site-lifecycle"
      && owners[0].isEnabled === true;
    const promotion = await readOutagePromotion(now, db), approval = await readOutageLaunchApproval(db);
    return { active: ownerVerified && promotion.active && approval?.payload.contentHash === adapters.contentHash,
      suspended: GROW_API_CHECKOUT_SUSPENDED, startedAt: promotion.startedAt, endsAt: promotion.endsAt,
      taskUid: approval?.payload.taskUid || null, payloadHash: approval?.payloadHash || null,
      contentHash: approval?.payload.contentHash || null, audienceHash: approval?.payload.audienceHash || null,
      audienceCutoff: approval?.payload.audienceCutoff ?? null };
  });
  const refresh: OutageCampaignDependencies["refreshEligibility"] = async (row, channel, now, gate) => {
    const [fresh] = await db.select().from(purchaseRecoveryRecipients).where(and(
      eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, campaignKey))).limit(1);
    const expectedState = channel === "email" ? fresh?.emailState : fresh?.smsState;
    const metadata = fresh && ["queued", "processing"].includes(expectedState)
      ? qualify(fresh, channel, gate, now, expectedState as "queued" | "processing") : null;
    if (!fresh || !sameBinding(row, fresh) || !metadata || adapters.isTestIdentity(fresh)) {
      return { allowed: false, reason: "current_consent_or_binding_hold" };
    }
    if (!await verifySources(db, fresh, metadata)) return { allowed: false, reason: "original_attempt_unproven" };
    if (!await verifyConsent(db, fresh, metadata, channel)) return { allowed: false, reason: "original_channel_consent_unproven" };
    const email = canonical(fresh.email), phone = normalizeIsraeliPhone(fresh.phone || "");
    const checks = outageRows<{ blocked: number }>(await db.execute(sql`
      SELECT CASE WHEN
        EXISTS(SELECT 1 FROM crm_leads WHERE LOWER(TRIM(email))=${email}
          AND (status IN ('not_relevant','client_coaching') OR (${channel}='email' AND emailUnsubscribed=1)))
        OR EXISTS(SELECT 1 FROM singles WHERE LOWER(TRIM(email))=${email}
          AND (isSeed=1 OR boostExcluded=1 OR COALESCE(market,'')<>'il' OR isCoachingClient=1
            OR (isActive=0 AND (isPaid=1 OR COALESCE(paymentRef,'')<>''))
            OR (${channel}='email' AND consentEmailMarketing=0)))
        OR EXISTS(SELECT 1 FROM purchase_recovery_recipients WHERE (${policy !== undefined} OR campaign_key=${OUTAGE_RECOVERY_CAMPAIGN})
          AND (LOWER(TRIM(email))=${email} OR (${channel}='sms' AND phone=${phone}))
          AND ((${channel}='email' AND email_consent=0)
            OR (suppression_reason IS NOT NULL AND (${channel}='email'
              OR suppression_reason NOT REGEXP '^(email[_:]|crm_unsubscribed|hard_bounce|smtp[_:]|brevo_email)'))))
        OR (${channel}='sms' AND EXISTS(SELECT 1 FROM sms_optouts WHERE phone=${phone}))
        OR (${channel}='email' AND EXISTS(SELECT 1 FROM email_log WHERE LOWER(TRIM(recipientEmail))=${email}
          AND errorMessage REGEXP '(hard_bounce|hardBounce|permanent_block|unsubscribed|blacklisted)'))
        OR EXISTS(SELECT 1 FROM email_log WHERE LOWER(TRIM(recipientEmail))=${email} AND status='sent'
          AND sentAt>${now - gapMs} AND journeyKey NOT LIKE ${`${OUTAGE_RECOVERY_CAMPAIGN}%`}
          AND journeyKey NOT LIKE 'match_%' AND journeyKey NOT LIKE 'service:%'
          AND journeyKey NOT LIKE 'transactional:%')
      THEN 1 ELSE 0 END AS blocked`));
    if (checks.length !== 1 || Number(checks[0]?.blocked) !== 0) return { allowed: false, reason: "local_suppression_or_gap" };
    if (channel === "sms" && (!phone || !/^05\d{8}$/.test(phone))) return { allowed: false, reason: "sms_mobile_required" };
    const provider = await adapters.providerSuppression(fresh, channel);
    return provider.allowed ? { allowed: true, row: fresh } : provider;
  };
  const readCurrent = async (row: PurchaseRecoveryRecipient) => {
    const [current] = await db.select().from(purchaseRecoveryRecipients).where(and(
      eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, campaignKey))).limit(1);
    return current;
  };
  return {
    readGate,
    readDue: (channel, afterId, limit) => db.select().from(purchaseRecoveryRecipients).where(and(
      eq(purchaseRecoveryRecipients.campaignKey, campaignKey), eq(field(channel), "queued"),
      eq(purchaseRecoveryRecipients.scheduleCronTaskUid, taskUid), sql`${purchaseRecoveryRecipients.id}>${afterId}`))
      .orderBy(asc(purchaseRecoveryRecipients.id)).limit(limit),
    refreshEligibility: refresh,
    claim: async (row, channel, now, gate) => {
      if (!qualify(row, channel, gate, now, "queued")) return false;
      try {
        return await db.transaction(async tx => {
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
            eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, campaignKey),
            eq(field(channel), "queued"), eq(channel === "email" ? purchaseRecoveryRecipients.emailConsent : purchaseRecoveryRecipients.smsConsent, true),
            eq(purchaseRecoveryRecipients.email, row.email), sql`${purchaseRecoveryRecipients.phone}<=>${row.phone}`,
            eq(purchaseRecoveryRecipients.product, row.product), eq(purchaseRecoveryRecipients.offerCode, OUTAGE_RECOVERY_CODE),
            eq(purchaseRecoveryRecipients.scheduleCronTaskUid, taskUid), eq(purchaseRecoveryRecipients.metadata, row.metadata!),
            eq(purchaseRecoveryRecipients.evidence, row.evidence), eq(purchaseRecoveryRecipients.evidenceAt, row.evidenceAt),
            eq(purchaseRecoveryRecipients.consentSource, row.consentSource!), eq(purchaseRecoveryRecipients.sendAt, row.sendAt!),
            eq(purchaseRecoveryRecipients.sendExpiresAt, OUTAGE_RECOVERY_ENDS_AT),
            sql`${purchaseRecoveryRecipients.suppressionReason}<=>${row.suppressionReason}`));
          if (outageChanged(updated) !== 1) throw new ClaimHeld();
          return true;
        });
      } catch (error) { if (error instanceof ClaimHeld) return false; throw error; }
    },
    finish: async (row, channel, state, now, providerId) => {
      const updated = await db.update(purchaseRecoveryRecipients).set(channel === "email"
        ? { emailState: state, emailSentAt: state === "accepted" ? now : null, emailProviderMessageId: providerId || null, updatedAt: now }
        : { smsState: state, smsSentAt: state === "accepted" ? now : null, smsProviderMessageId: providerId || null, updatedAt: now })
        .where(and(eq(purchaseRecoveryRecipients.id, row.id), eq(purchaseRecoveryRecipients.campaignKey, campaignKey),
          eq(purchaseRecoveryRecipients.email, row.email), eq(field(channel), "processing")));
      if (outageChanged(updated) !== 1) throw new Error("outage_finish_unconfirmed");
    },
    deliver: async (row, channel, previousGate) => {
      // Third fresh DB + provider boundary check: never dispatch the staged/original row.
      const now = Date.now(), gate = await readGate(now);
      const fresh = await refresh(row, channel, now, gate);
      if (!gateMatches(gate, { taskUid, approvedPayloadHash: previousGate.payloadHash! }, now)
          || gate.contentHash !== adapters.contentHash || !fresh.allowed || !fresh.row
          || !qualify(fresh.row, channel, gate, now, "processing")) throw new Error("outage_dispatch_unapproved");
      return adapters.deliver(fresh.row, channel, gate, async () => {
        const dispatchAt = Date.now(), dispatchGate = await readGate(dispatchAt);
        const dispatch = await refresh(fresh.row!, channel, dispatchAt, dispatchGate);
        const readyAt = Date.now(), readyGate = await readGate(readyAt);
        const current = await readCurrent(fresh.row!);
        if (!gateMatches(dispatchGate, { taskUid, approvedPayloadHash: gate.payloadHash! }, dispatchAt)
            || !gateMatches(readyGate, { taskUid, approvedPayloadHash: gate.payloadHash! }, readyAt)
            || !dispatch.allowed || !current || !sameBinding(fresh.row!, current)
            || !qualify(current, channel, readyGate, Date.now(), "processing")) {
          throw new Error("outage_final_dispatch_hold");
        }
        return current;
      });
    },
  };
}
