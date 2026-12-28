import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { lifecycleMarketingSettings, lifecycleRunClaims } from "../drizzle/schema";
import { purchaseRecoveryRecipients, type PurchaseRecoveryRecipient } from "../drizzle/purchaseRecoverySchema";
import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";
import { normalizeIsraeliPhone } from "../shared/profileValidation";
import { OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_ENDS_AT } from "../shared/outageRecovery";
import { outageRows, readOutageLaunchApproval, readOutagePromotion, type OutageDb } from "./outageRecovery";
import { createOutageRecoveryCampaignDependencies, processOutageRecoveryCampaign, outageChannelSuppressed,
  verifyOutageAttemptSources, verifyOutageChannelConsent, type OutageAttemptMetadata,
  type OutageCampaignAdapters, type OutageCampaignGate, type OutageCampaignPolicy, type OutageChannel,
  type OutageRunInput } from "./outageRecoveryCampaign";
import { createOutageRecoveryLiveAdapters, type OutageLiveBoundary } from "./outageRecoveryLiveAdapters";
import { dnaEmailConsentKey } from "./dnaEmailConsent";
import { OUTAGE_WEEK_CAMPAIGN, buildOutageRecoveryWeekNewsletter, buildOutageRecoveryWeekSms,
  outageRecoveryWeekNativeContentHash, outageRecoveryWeekOfferUrl, OUTAGE_WEEK_ELIGIBILITY } from "./outageRecoveryWeekContent";

export { OUTAGE_WEEK_CAMPAIGN, outageRecoveryWeekNativeContentHash } from "./outageRecoveryWeekContent";
export const OUTAGE_WEEK_APPROVAL_KEY = `${OUTAGE_WEEK_CAMPAIGN}:approved:v1`;
export const OUTAGE_WEEK_AUTHORIZATION_AT = Date.parse("2026-12-28T14:46:11+02:00");
export const OUTAGE_WEEK_PRODUCT = "week_general";
export const OUTAGE_WEEK_EVIDENCE = "identified_weekly_registration_or_attempt";
const WEEK_MS = 7 * 24 * 3600000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (value: string) => value.trim().toLowerCase();
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const stamp = z.number().int().positive();
const reference = z.string().min(1).max(240).regex(/^[A-Za-z0-9_:/.-]+$/);
const attemptSources = ["payment_leads", "checkout_reservations", "personal_matchmaking_orders", "match_boost_requests", "plus_checkout_intents"] as const;
export const outageWeekSourceSchema = z.object({
  source: z.enum(["singles", "dna_quiz_results", "outage_interest", ...attemptSources]), reference, at: stamp,
  /** DNA has no contact field: require an exact, explicit original FK/session bridge. */
  identity: z.object({ source: z.enum(["singles", "crm_leads"]), reference }).strict().optional(),
}).strict().refine(value => (value.source === "dna_quiz_results") === Boolean(value.identity), "dna_identity_bridge_required");
const emailConsent = z.union([
  z.object({ source: z.enum(["dna-email-consent:v1", "outage_interest", "lifecycle_run_claims"]), reference, at: stamp }).strict(),
  // This profile flag has no consent-granted timestamp. Preserve the real read
  // observation, never relabel createdAt/updatedAt as the time of consent.
  z.object({ source: z.literal("singles.consentEmailMarketing"), reference, at: z.null(), observedAt: stamp }).strict(),
]);
const smsConsent = z.object({ source: z.enum(["outage_interest", "lifecycle_run_claims"]), reference, at: stamp, phone: z.string().regex(/^05\d{8}$/) }).strict();
export const outageWeekChannelConsentsSchema = z.object({ email: emailConsent.optional(), sms: smsConsent.optional() }).strict();
export const outageWeekMetadataSchema = z.object({
  version: z.literal(1), campaign: z.literal(OUTAGE_WEEK_CAMPAIGN),
  outageApprovedAudienceHash: hashSchema, outageAudienceFrom: stamp, outageAudienceCutoff: stamp,
  outageWeekSources: z.array(outageWeekSourceSchema).min(1).max(20),
  channelConsents: outageWeekChannelConsentsSchema,
}).strict();
export type OutageWeekMetadata = z.infer<typeof outageWeekMetadataSchema>;
export const outageWeekPayloadSchema = z.object({
  version: z.literal(1), campaign: z.literal(OUTAGE_WEEK_CAMPAIGN), code: z.literal("LOVE20"), percent: z.literal(20),
  endsAt: z.literal(OUTAGE_RECOVERY_ENDS_AT), userAuthorizationAt: z.literal(OUTAGE_WEEK_AUTHORIZATION_AT),
  contentHash: hashSchema, audienceHash: hashSchema, audienceFrom: stamp,
  audienceCutoff: stamp.min(OUTAGE_WEEK_AUTHORIZATION_AT).max(OUTAGE_RECOVERY_ENDS_AT - 1),
  audiencePolicy: z.literal("last7day_identified_registrations_dna_attempts_interest_v1"),
  pricingPolicy: z.literal("after_verified_credit"), plusPolicy: z.literal("excluded"),
  taskUid: z.string().min(1).max(65).regex(/^[A-Za-z0-9_:-]+$/),
  /** Historical reference only, never rewritten or artificially refreshed. */
  originalLaunchPayloadHash: hashSchema, originalLaunchStartedAt: stamp,
}).strict().refine(value => value.audienceFrom === value.audienceCutoff - WEEK_MS, "exact_last7days_required");
export type OutageWeekPayload = z.infer<typeof outageWeekPayloadSchema>;
export const outageWeekApprovalSchema = z.object({ version: z.literal(1), payload: outageWeekPayloadSchema,
  payloadHash: hashSchema, confirmedContent: z.literal(true), confirmedAudience: z.literal(true),
  confirmedWeeklySend: z.literal(true), approvedAt: stamp,
}).strict();
export type OutageWeekApproval = z.infer<typeof outageWeekApprovalSchema>;
export const outageRecoveryWeekPayloadHash = (raw: OutageWeekPayload) => digest(JSON.stringify(outageWeekPayloadSchema.parse(raw)));
export const outageWeekCandidateSchema = z.object({
  email: z.string().max(254).trim().toLowerCase().pipe(z.string().email()), name: z.string().max(255).nullable(),
  phone: z.string().max(32).nullable().transform(value => value ? normalizeIsraeliPhone(value) : null),
  sources: z.array(outageWeekSourceSchema).min(1).max(20), channelConsents: outageWeekChannelConsentsSchema,
}).strict();
export type OutageWeekCandidate = z.input<typeof outageWeekCandidateSchema>;
function canonicalCandidates(raw: OutageWeekCandidate[]) {
  const candidates = z.array(outageWeekCandidateSchema).max(20000).parse(raw).map(row => ({ ...row,
    sources: [...row.sources].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) })).sort((a, b) => a.email.localeCompare(b.email));
  if (new Set(candidates.map(row => row.email)).size !== candidates.length) throw new Error("outage_week_duplicate_identity");
  return candidates;
}
/** Hash exact normalized snapshot INCLUDING provenance and independent channel consent. */
export function outageRecoveryWeekAudienceHash(raw: OutageWeekCandidate[]) { return digest(JSON.stringify(canonicalCandidates(raw))); }

export function qualifiedOutageWeekMetadata(row: PurchaseRecoveryRecipient, channel: OutageChannel,
  gate: OutageCampaignGate, now: number, expectedState: "queued" | "processing"): OutageWeekMetadata | null {
  if (row.campaignKey !== OUTAGE_WEEK_CAMPAIGN || row.product !== OUTAGE_WEEK_PRODUCT || row.offerCode !== OUTAGE_RECOVERY_CODE
      || row.scheduleCronTaskUid !== gate.taskUid || row.evidence !== OUTAGE_WEEK_EVIDENCE
      || row.consentSource !== "approved-week-channel-evidence-v1" || !row.metadata || row.metadata.length > 16384
      || (channel === "email" ? !row.emailConsent || row.emailState !== expectedState : !row.smsConsent || row.smsState !== expectedState)
      || outageChannelSuppressed(row.suppressionReason, channel)
      || !Number.isSafeInteger(row.sendAt) || row.sendAt! < gate.startedAt! || row.sendAt! > now
      || row.sendExpiresAt !== OUTAGE_RECOVERY_ENDS_AT || now >= row.sendExpiresAt) return null;
  try {
    const value = outageWeekMetadataSchema.parse(JSON.parse(row.metadata)), consent = value.channelConsents[channel];
    const consentTimingValid = consent?.at === null
      ? consent.observedAt >= value.outageAudienceCutoff && consent.observedAt <= gate.startedAt! && consent.observedAt <= now
      : consent !== undefined && consent.at <= value.outageAudienceCutoff;
    if (value.outageApprovedAudienceHash !== gate.audienceHash || value.outageAudienceCutoff !== gate.audienceCutoff
        || value.outageAudienceFrom !== value.outageAudienceCutoff - WEEK_MS
        || value.outageAudienceCutoff < OUTAGE_WEEK_AUTHORIZATION_AT || value.outageAudienceCutoff > gate.startedAt!
        || value.outageAudienceCutoff > now || !consent || !consentTimingValid
        || value.outageWeekSources.some(source => source.at < value.outageAudienceFrom || source.at > value.outageAudienceCutoff
          || /test|seed|sandbox|synthetic|ambiguous/i.test(source.reference))
        || !value.outageWeekSources.some(source => source.at === row.evidenceAt)
        || (channel === "sms" && value.channelConsents.sms!.phone !== normalizeIsraeliPhone(row.phone || ""))) return null;
    return value;
  } catch { return null; }
}
export async function readOutageRecoveryWeekApproval(db: OutageDb): Promise<OutageWeekApproval | null> {
  const [row] = await db.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, OUTAGE_WEEK_APPROVAL_KEY)).limit(1);
  if (row?.status !== "completed" || !row.resultJson || row.resultJson.length > 8192) return null;
  try {
    const value = outageWeekApprovalSchema.parse(JSON.parse(row.resultJson));
    return value.payloadHash === outageRecoveryWeekPayloadHash(value.payload)
      && value.approvedAt >= value.payload.audienceCutoff && value.approvedAt < OUTAGE_RECOVERY_ENDS_AT ? value : null;
  } catch { return null; }
}
async function readOwner(db: OutageDb, taskUid: string) {
  const owners = await db.select().from(lifecycleMarketingSettings).where(eq(lifecycleMarketingSettings.lifecycleCronTaskUid, taskUid)).limit(2);
  return owners.length === 1 && owners[0].name === "israel-site-lifecycle" && owners[0].isEnabled === true ? owners[0] : null;
}
async function historicalLaunchMatches(db: OutageDb, payload: OutageWeekPayload, now: number) {
  const original = await readOutageLaunchApproval(db), promotion = await readOutagePromotion(now, db);
  return original?.payloadHash === payload.originalLaunchPayloadHash && original.startedAt === payload.originalLaunchStartedAt
    && original.payload.taskUid === payload.taskUid && promotion.active === true && promotion.endsAt === OUTAGE_RECOVERY_ENDS_AT
    && promotion.startedAt === original.startedAt && !GROW_API_CHECKOUT_SUSPENDED;
}
export async function readOutageRecoveryWeekGate(db: OutageDb, taskUid: string, contentHash: string, now = Date.now()): Promise<OutageCampaignGate> {
  const approval = await readOutageRecoveryWeekApproval(db), owner = await readOwner(db, taskUid);
  return { active: Boolean(owner && approval && approval.payload.taskUid === taskUid && approval.payload.contentHash === contentHash
      && approval.approvedAt <= now && await historicalLaunchMatches(db, approval.payload, now)),
    suspended: GROW_API_CHECKOUT_SUSPENDED, taskUid: approval?.payload.taskUid ?? null,
    startedAt: approval?.approvedAt ?? null, endsAt: approval?.payload.endsAt ?? null,
    payloadHash: approval?.payloadHash ?? null, contentHash: approval?.payload.contentHash ?? null,
    audienceHash: approval?.payload.audienceHash ?? null, audienceCutoff: approval?.payload.audienceCutoff ?? null };
}
/** One plain INSERT into the existing audit store. Does not touch launch settings,
 * restoration evidence, historical approval, claims, timers or provider APIs. */
export async function approveOutageRecoveryWeek(db: OutageDb, raw: {
  payload: OutageWeekPayload; approvedPayloadHash: string; confirmedContent: true; confirmedAudience: true; confirmedWeeklySend: true;
}, now = Date.now()): Promise<OutageWeekApproval> {
  const input = z.object({ payload: outageWeekPayloadSchema, approvedPayloadHash: hashSchema,
    confirmedContent: z.literal(true), confirmedAudience: z.literal(true), confirmedWeeklySend: z.literal(true) }).strict().parse(raw);
  if (GROW_API_CHECKOUT_SUSPENDED || !Number.isSafeInteger(now) || now < input.payload.audienceCutoff || now >= OUTAGE_RECOVERY_ENDS_AT
      || input.approvedPayloadHash !== outageRecoveryWeekPayloadHash(input.payload)
      || input.payload.contentHash !== outageRecoveryWeekNativeContentHash()) throw new Error("outage_week_unapproved_payload");
  const approval: OutageWeekApproval = { version: 1, payload: input.payload, payloadHash: input.approvedPayloadHash,
    confirmedContent: true, confirmedAudience: true, confirmedWeeklySend: true, approvedAt: now };
  await db.transaction(async tx => {
    if (!await readOwner(tx, input.payload.taskUid) || !await historicalLaunchMatches(tx, input.payload, now)) throw new Error("outage_week_launch_or_owner_hold");
    const [existing] = await tx.select().from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, OUTAGE_WEEK_APPROVAL_KEY)).limit(1);
    if (existing) throw new Error("outage_week_existing_approval_held");
    await tx.insert(lifecycleRunClaims).values({ runKey: OUTAGE_WEEK_APPROVAL_KEY, status: "completed", startedAt: now,
      completedAt: now, resultJson: JSON.stringify(approval) });
  });
  const saved = await readOutageRecoveryWeekApproval(db);
  if (JSON.stringify(saved) !== JSON.stringify(approval)) throw new Error("outage_week_approval_unconfirmed");
  return approval;
}
function consentMetadata(metadata: OutageWeekMetadata): OutageAttemptMetadata {
  return { version: 1, outageApprovedAudienceHash: metadata.outageApprovedAudienceHash,
    outageAudienceCutoff: metadata.outageAudienceCutoff, outageAttemptSources: [],
    channelConsents: { email: metadata.channelConsents.email?.at === null ? undefined : metadata.channelConsents.email,
      sms: metadata.channelConsents.sms } };
}
export async function verifyOutageWeekChannelConsent(db: OutageDb, row: PurchaseRecoveryRecipient, metadata: OutageWeekMetadata, channel: OutageChannel) {
  const consent = metadata.channelConsents[channel];
  if (channel === "email" && consent?.source === "singles.consentEmailMarketing") {
    if (!/^[1-9]\d{0,14}$/.test(consent.reference) || consent.at !== null
        || !Number.isSafeInteger(consent.observedAt) || consent.observedAt < metadata.outageAudienceCutoff
        || consent.observedAt > Date.now()) return false;
    const proof = outageRows(await db.execute(sql`SELECT id FROM singles WHERE id=${consent.reference}
      AND LOWER(TRIM(email))=${canonical(row.email)} AND consentEmailMarketing=1`));
    return proof.length === 1;
  }
  if (channel === "email" && consent?.source === "dna-email-consent:v1") {
    if (consent.reference !== dnaEmailConsentKey(row.email)) return false;
    const proof = outageRows(await db.execute(sql`SELECT message_key FROM lifecycle_message_keys
      WHERE message_key=${consent.reference} AND created_at=${consent.at}`));
    return proof.length === 1;
  }
  return verifyOutageChannelConsent(db, row, consentMetadata(metadata), channel);
}
/** Identity must be stored by the source itself or the exact documented DNA FK/session
 * bridge. Current CRM email matching alone and anonymous visits never prove identity. */
export async function verifyOutageWeekSources(db: OutageDb, row: PurchaseRecoveryRecipient, metadata: OutageWeekMetadata): Promise<boolean> {
  const email = canonical(row.email);
  for (const source of metadata.outageWeekSources) {
    if (source.source !== "checkout_reservations" && source.source !== "personal_matchmaking_orders" && !/^[1-9]\d{0,14}$/.test(source.reference)) return false;
    if (attemptSources.includes(source.source as any)) {
      const adapted = { ...consentMetadata(metadata), outageAttemptSources: [source] } as OutageAttemptMetadata;
      if (!await verifyOutageAttemptSources(db, row, adapted)) return false;
    } else if (source.source === "singles") {
      const proof = outageRows(await db.execute(sql`SELECT id FROM singles WHERE id=${source.reference}
        AND LOWER(TRIM(email))=${email} AND createdAt=${source.at} AND isSeed=0 AND boostExcluded=0
        AND market='il' AND isCoachingClient=0 AND CONCAT_WS(' ',firstName,lastName,utmSource,utmMedium,utmCampaign)
          NOT REGEXP '(test|seed|sandbox|synthetic|בדיקה)'`));
      if (proof.length !== 1) return false;
    } else if (source.source === "outage_interest") {
      const proof = outageRows(await db.execute(sql`SELECT id FROM purchase_recovery_recipients WHERE id=${source.reference}
        AND campaign_key='outage-recovery-dec2026' AND LOWER(TRIM(email))=${email}
        AND evidence='outage_interest_submitted' AND evidence_at=${source.at}`));
      if (proof.length !== 1) return false;
    } else {
      if (!source.identity || !/^[1-9]\d{0,14}$/.test(source.identity.reference)) return false;
      const proof = outageRows<any>(await db.execute(sql`SELECT 'singles' AS source,s.id AS reference,s.email FROM dna_quiz_results q
        JOIN singles s ON s.id=q.singleId WHERE q.id=${source.reference} AND UNIX_TIMESTAMP(q.createdAt)*1000=${source.at}
        AND CONCAT_WS(' ',q.utmSource,q.utmMedium,q.utmCampaign) NOT REGEXP '(test|seed|sandbox|synthetic)'
        UNION ALL SELECT 'crm_leads' AS source,c.id AS reference,c.email FROM dna_quiz_results q
        JOIN crm_leads c ON c.quizSessionId=q.sessionId WHERE q.id=${source.reference} AND UNIX_TIMESTAMP(q.createdAt)*1000=${source.at}
        AND CONCAT_WS(' ',q.utmSource,q.utmMedium,q.utmCampaign) NOT REGEXP '(test|seed|sandbox|synthetic)'`));
      if (!proof.length || proof.some(item => typeof item.email !== "string" || canonical(item.email) !== email)
          || proof.filter(item => item.source === source.identity!.source && String(item.reference) === source.identity!.reference).length !== 1) return false;
    }
  }
  return true;
}
export function isOutageWeekSmsHour(now: number) {
  if (!Number.isSafeInteger(now)) return false;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour >= 9 && hour < 20;
}
export function createOutageRecoveryWeekPolicy(db: OutageDb, taskUid: string, contentHash = outageRecoveryWeekNativeContentHash()): OutageCampaignPolicy {
  return { campaignKey: OUTAGE_WEEK_CAMPAIGN,
    qualifiedMetadata: (row, channel, gate, now, state) => channel === "sms" && !isOutageWeekSmsHour(now)
      ? null : qualifiedOutageWeekMetadata(row, channel, gate, now, state),
    readGate: now => readOutageRecoveryWeekGate(db, taskUid, contentHash, now),
    verifySources: verifyOutageWeekSources,
    verifyConsent: (storage, row, metadata, channel) => channel === "sms" && !isOutageWeekSmsHour(Date.now())
      ? Promise.resolve(false) : verifyOutageWeekChannelConsent(storage, row, metadata, channel) };
}
export function createOutageRecoveryWeekDependencies(db: OutageDb, taskUid: string, adapters: OutageCampaignAdapters, minMarketingGapHours = 20) {
  const deps = createOutageRecoveryCampaignDependencies(db, taskUid, adapters, minMarketingGapHours,
    createOutageRecoveryWeekPolicy(db, taskUid, adapters.contentHash));
  const refresh = deps.refreshEligibility;
  deps.refreshEligibility = async (row, channel, now, gate) => channel === "sms" && !isOutageWeekSmsHour(now)
    ? { allowed: false, reason: "sms_quiet_hours" } : refresh(row, channel, now, gate);
  return deps;
}
export function createOutageRecoveryWeekLiveAdapters(db: OutageDb, overrides: Partial<OutageLiveBoundary> = {}, options: { smtpSnapshotTtlMs?: number } = {}) {
  return createOutageRecoveryLiveAdapters(db, overrides, { ...options, content: { campaignKey: OUTAGE_WEEK_CAMPAIGN,
    contentHash: outageRecoveryWeekNativeContentHash, newsletter: buildOutageRecoveryWeekNewsletter, sms: buildOutageRecoveryWeekSms,
    input: (channel, unsubscribeUrl) => ({ code: "LOVE20", endsAt: OUTAGE_RECOVERY_ENDS_AT, offerUrl: outageRecoveryWeekOfferUrl(channel), unsubscribeUrl, eligibilityFootnote: OUTAGE_WEEK_ELIGIBILITY }) } });
}
/** Finite authenticated parent-operated runner only; no endpoint or timer added. */
export async function runOutageRecoveryWeek(db: OutageDb, input: OutageRunInput = {}, adapters?: OutageCampaignAdapters) {
  if (!input.featureEnabled || !input.managedTaskVerified || !input.taskUid || !input.approvedPayloadHash) return processOutageRecoveryCampaign(input);
  const owner = await readOwner(db, input.taskUid);
  if (!owner) return processOutageRecoveryCampaign({ ...input, managedTaskVerified: false });
  const live = adapters ?? createOutageRecoveryWeekLiveAdapters(db, {}, { smtpSnapshotTtlMs: 120000 });
  return processOutageRecoveryCampaign(input, createOutageRecoveryWeekDependencies(db, input.taskUid, live, owner.minMarketingGapHours),
    createOutageRecoveryWeekPolicy(db, input.taskUid, live.contentHash));
}
/** All-or-nothing exact-snapshot staging. Plain INSERT only, existing rows are
 * byte-compared and NEVER renewed/reset. No providers, no delivery claims. */
export async function stageOutageRecoveryWeek(db: OutageDb, input: { candidates: OutageWeekCandidate[]; approvedPayloadHash: string }, now = Date.now()) {
  const candidates = canonicalCandidates(input.candidates), approval = await readOutageRecoveryWeekApproval(db);
  if (!approval || input.approvedPayloadHash !== approval.payloadHash || outageRecoveryWeekAudienceHash(input.candidates) !== approval.payload.audienceHash)
    throw new Error("outage_week_snapshot_unapproved");
  const gate = await readOutageRecoveryWeekGate(db, approval.payload.taskUid, outageRecoveryWeekNativeContentHash(), now);
  if (!gate.active || gate.suspended || now < approval.approvedAt || now >= OUTAGE_RECOVERY_ENDS_AT) throw new Error("outage_week_stage_gate_hold");
  const result = { campaign: OUTAGE_WEEK_CAMPAIGN, inserted: 0, existing: 0, emailQueued: 0, smsQueued: 0, held: 0 };
  await db.transaction(async tx => {
    const currentGate = await readOutageRecoveryWeekGate(tx, approval.payload.taskUid, outageRecoveryWeekNativeContentHash(), now);
    if (!currentGate.active || currentGate.payloadHash !== gate.payloadHash) throw new Error("outage_week_stage_gate_changed");
    for (const candidate of candidates) {
      const metadata: OutageWeekMetadata = { version: 1, campaign: OUTAGE_WEEK_CAMPAIGN,
        outageApprovedAudienceHash: approval.payload.audienceHash, outageAudienceFrom: approval.payload.audienceFrom,
        outageAudienceCutoff: approval.payload.audienceCutoff, outageWeekSources: candidate.sources, channelConsents: candidate.channelConsents };
      const row = { campaignKey: OUTAGE_WEEK_CAMPAIGN, email: candidate.email, name: candidate.name, phone: candidate.phone,
        product: OUTAGE_WEEK_PRODUCT, evidence: OUTAGE_WEEK_EVIDENCE, evidenceAt: Math.min(...candidate.sources.map(source => source.at)),
        emailConsent: Boolean(candidate.channelConsents.email), smsConsent: Boolean(candidate.channelConsents.sms),
        consentSource: "approved-week-channel-evidence-v1", offerCode: "LOVE20", sendAt: approval.approvedAt,
        sendExpiresAt: OUTAGE_RECOVERY_ENDS_AT, scheduleCronTaskUid: approval.payload.taskUid, metadata: JSON.stringify(metadata),
        suppressionReason: null, emailState: candidate.channelConsents.email ? "queued" : "held",
        smsState: candidate.channelConsents.sms ? "queued" : "held", createdAt: now, updatedAt: now } as const;
      const probe = row as unknown as PurchaseRecoveryRecipient;
      if (metadata.outageWeekSources.some(source => source.at < approval.payload.audienceFrom || source.at > approval.payload.audienceCutoff)
          || !await verifyOutageWeekSources(tx, probe, metadata)) throw new Error("outage_week_source_unproven");
      for (const channel of ["email", "sms"] as const) {
        if (metadata.channelConsents[channel] && (!qualifiedOutageWeekMetadata(probe, channel, currentGate, now, "queued")
            || !await verifyOutageWeekChannelConsent(tx, probe, metadata, channel))) throw new Error("outage_week_channel_consent_unproven");
      }
      const [existing] = await tx.select().from(purchaseRecoveryRecipients).where(and(eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_WEEK_CAMPAIGN),
        eq(purchaseRecoveryRecipients.email, candidate.email), eq(purchaseRecoveryRecipients.product, OUTAGE_WEEK_PRODUCT))).limit(1);
      if (existing) {
        if (!["email", "name", "phone", "product", "evidence", "evidenceAt", "consentSource", "offerCode", "sendAt", "sendExpiresAt", "scheduleCronTaskUid", "metadata"].every(key =>
          existing[key as keyof PurchaseRecoveryRecipient] === row[key as keyof typeof row])) throw new Error("outage_week_existing_binding_held");
        result.existing++; continue;
      }
      await tx.insert(purchaseRecoveryRecipients).values(row);
      const [saved] = await tx.select().from(purchaseRecoveryRecipients).where(and(eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_WEEK_CAMPAIGN),
        eq(purchaseRecoveryRecipients.email, candidate.email), eq(purchaseRecoveryRecipients.product, OUTAGE_WEEK_PRODUCT))).limit(1);
      if (!saved || saved.metadata !== row.metadata || saved.emailConsent !== row.emailConsent || saved.smsConsent !== row.smsConsent) throw new Error("outage_week_stage_unconfirmed");
      result.inserted++; if (row.emailConsent) result.emailQueued++; if (row.smsConsent) result.smsQueued++;
      if (!row.emailConsent && !row.smsConsent) result.held++;
    }
  });
  return result;
}
