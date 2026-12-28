import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { lifecycleMarketingSettings, lifecycleRunClaims } from "../drizzle/schema";
import { purchaseRecoveryRecipients } from "../drizzle/purchaseRecoverySchema";
import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";
import {
  OUTAGE_RECOVERY_CAMPAIGN, OUTAGE_RECOVERY_CODE, OUTAGE_RECOVERY_PERCENT,
  OUTAGE_RECOVERY_ENDS_AT, OUTAGE_RECOVERY_EVIDENCE, OUTAGE_RECOVERY_CONSENT_SOURCE,
  outageRecoveryInterestInput, inactiveOutagePromotion, assertOutagePromotionWindow,
  isOutagePromotionWindowActive, type OutageRecoveryInterest, type OutagePromotion,
  type OutageRecoveryStatus,
} from "../shared/outageRecovery";
import { getDb } from "./db";
import { GROW_PAYMENT_MAX_RATE_KEYS, GROW_PAYMENT_RATE_LIMIT_WINDOW_MS } from "./growPaymentRateLimit";

export type OutageDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export const OUTAGE_LAUNCH_SETTING = "outage-recovery-dec2026:launch:v1";
export const OUTAGE_LAUNCH_APPROVAL_KEY = "outage-recovery-dec2026:approved-launch:v1";
export const OUTAGE_UNAVAILABLE_MESSAGE = "לא ניתן להשלים את הבקשה כרגע. יש לנסות שוב מאוחר יותר.";
export const outageRows = <T>(value: any): T[] => Array.isArray(value?.[0]) ? value[0] : Array.isArray(value) ? value : [];
export const outageChanged = (value: any): number => Number(value?.[0]?.affectedRows ?? value?.affectedRows ?? 0);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const OUTAGE_CONDITIONAL_AUTHORIZATION_AT = Date.parse("2026-12-28T12:48:07+02:00");
export const outageRestorationEvidenceSchema = z.object({
  version: z.literal(1), provider: z.literal("grow"), mode: z.literal("production"),
  kind: z.literal("provider_process_and_wallet_ready"),
  reference: z.string().min(1).max(240).regex(/^[A-Za-z0-9_:/.-]+$/),
  evidenceHash: hashSchema,
  checkoutOpenedAt: z.number().int().positive(), verifiedAt: z.number().int().positive(),
  checkoutBindingVerified: z.literal(true), providerAcknowledged: z.literal(true), walletUiOpened: z.literal(true),
}).strict().refine(value => value.checkoutOpenedAt >= OUTAGE_CONDITIONAL_AUTHORIZATION_AT
  && value.verifiedAt >= value.checkoutOpenedAt && value.verifiedAt < OUTAGE_RECOVERY_ENDS_AT,
  "outage_restoration_evidence_range");

/** Plus is deliberately excluded until recurring billing can implement the policy.
 * Approving exclusion requires content/audience approval for that exact payload.
 * No endpoint, health check or environment variable can authorize this service. */
export const outageLaunchPayloadSchema = z.object({
  contentHash: hashSchema, audienceHash: hashSchema,
  pricingPolicy: z.literal("after_verified_credit"),
  plusPolicy: z.literal("excluded"),
  taskUid: z.string().min(1).max(65).regex(/^[A-Za-z0-9_:-]+$/),
  audienceCutoff: z.number().int().min(OUTAGE_CONDITIONAL_AUTHORIZATION_AT).max(OUTAGE_RECOVERY_ENDS_AT - 1),
  conditionalUserAuthorizationAt: z.literal(OUTAGE_CONDITIONAL_AUTHORIZATION_AT),
  restorationEvidence: outageRestorationEvidenceSchema,
}).strict();
export type OutageLaunchPayload = z.infer<typeof outageLaunchPayloadSchema>;
export function outageRecoveryPayloadHash(payload: OutageLaunchPayload): string {
  const value = outageLaunchPayloadSchema.parse(payload);
  return hash(JSON.stringify({ campaign: OUTAGE_RECOVERY_CAMPAIGN, code: OUTAGE_RECOVERY_CODE,
    percent: OUTAGE_RECOVERY_PERCENT, endsAt: OUTAGE_RECOVERY_ENDS_AT,
    contentHash: value.contentHash, audienceHash: value.audienceHash,
    pricingPolicy: value.pricingPolicy, plusPolicy: value.plusPolicy, taskUid: value.taskUid,
    audienceCutoff: value.audienceCutoff, conditionalUserAuthorizationAt: value.conditionalUserAuthorizationAt,
    restorationEvidence: value.restorationEvidence }));
}
const approvalSchema = z.object({
  version: z.literal(1), payload: outageLaunchPayloadSchema, payloadHash: hashSchema,
  confirmedGrow: z.literal(true), confirmedContent: z.literal(true), confirmedAudience: z.literal(true),
  confirmedPricing: z.literal(true), confirmedLaunchNow: z.literal(true),
  startedAt: z.number().int().positive(), endsAt: z.number().int().positive(),
}).strict();
export type OutageLaunchApproval = z.infer<typeof approvalSchema>;

/** Parent records real, sanitized checkout/provider verification in the existing
 * audit store. Hash the EXACT stored JSON bytes; flags or health alone cannot pass. */
export async function verifyOutageRestorationEvidence(db: OutageDb, payload: OutageLaunchPayload): Promise<boolean> {
  const evidence = payload.restorationEvidence;
  const [record] = await db.select({ status: lifecycleRunClaims.status, resultJson: lifecycleRunClaims.resultJson })
    .from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, evidence.reference)).limit(1);
  if (record?.status !== "completed" || !record.resultJson || record.resultJson.length > 8192
      || hash(record.resultJson) !== evidence.evidenceHash || evidence.reference === OUTAGE_LAUNCH_APPROVAL_KEY) return false;
  try {
    const proof = z.object({ version: z.literal(1), provider: z.literal("grow"), mode: z.literal("production"),
      kind: z.literal("provider_process_and_wallet_ready"),
      checkoutOpenedAt: z.number().int(), verifiedAt: z.number().int(),
      checkoutBindingVerified: z.literal(true), providerAcknowledged: z.literal(true), walletUiOpened: z.literal(true),
      checkoutProofHash: hashSchema, providerProofHash: hashSchema,
    }).strict().parse(JSON.parse(record.resultJson));
    return proof.checkoutOpenedAt === evidence.checkoutOpenedAt && proof.verifiedAt === evidence.verifiedAt;
  } catch { return false; }
}

export async function readOutageLaunchApproval(db: OutageDb): Promise<OutageLaunchApproval | null> {
  const [row] = await db.select({ resultJson: lifecycleRunClaims.resultJson, status: lifecycleRunClaims.status })
    .from(lifecycleRunClaims).where(eq(lifecycleRunClaims.runKey, OUTAGE_LAUNCH_APPROVAL_KEY)).limit(1);
  if (row?.status !== "completed" || !row.resultJson || row.resultJson.length > 8192) return null;
  try {
    const approval = approvalSchema.parse(JSON.parse(row.resultJson));
    assertOutagePromotionWindow(approval.startedAt, approval.endsAt);
    if (approval.payload.restorationEvidence.verifiedAt > approval.startedAt
        || approval.payload.audienceCutoff > approval.startedAt) return null;
    if (approval.payloadHash !== outageRecoveryPayloadHash(approval.payload)) return null;
    if (!await verifyOutageRestorationEvidence(db, approval.payload)) return null;
    return approval;
  } catch { return null; }
}

export function createOutageRecoveryService(deps: {
  getDb?: () => Promise<OutageDb | null>; now?: () => number; suspended?: () => boolean;
} = {}) {
  const loadDb = deps.getDb ?? getDb;
  const clock = deps.now ?? Date.now;
  const suspended = deps.suspended ?? (() => GROW_API_CHECKOUT_SUSPENDED);
  async function connection(db?: OutageDb): Promise<OutageDb> {
    const value = db ?? await loadDb();
    if (!value) throw new Error("outage_storage_unavailable");
    return value;
  }
  async function readPromotion(now = clock(), db?: OutageDb): Promise<OutagePromotion> {
    const storage = await connection(db);
    const [setting] = await storage.select({ isEnabled: lifecycleMarketingSettings.isEnabled,
      launchedAt: lifecycleMarketingSettings.launchedAt })
      .from(lifecycleMarketingSettings).where(eq(lifecycleMarketingSettings.name, OUTAGE_LAUNCH_SETTING)).limit(1);
    if (!setting) return inactiveOutagePromotion();
    const approval = await readOutageLaunchApproval(storage);
    if (!approval || setting.launchedAt !== approval.startedAt) {
      return inactiveOutagePromotion();
    }
    return {
      ...inactiveOutagePromotion(), startedAt: approval.startedAt, endsAt: approval.endsAt,
      pricingPolicy: approval.payload.pricingPolicy, plusPolicy: approval.payload.plusPolicy,
      active: !suspended() && setting.isEnabled === true
        && isOutagePromotionWindowActive(approval.startedAt, approval.endsAt, now),
    };
  }
  async function status(): Promise<OutageRecoveryStatus> {
    const promotion = await readPromotion();
    return { suspended: suspended(), promotion: { active: promotion.active, code: promotion.code,
      percent: promotion.percent, startedAt: promotion.startedAt, endsAt: promotion.endsAt } };
  }
  async function saveInterest(raw: unknown): Promise<{ success: true }> {
    const input = outageRecoveryInterestInput.parse(raw);
    const now = clock();
    if (!Number.isSafeInteger(now) || now <= 0) throw new Error("outage_invalid_timestamp");
    const db = await connection();
    // A single atomic upsert modifies contact/consent evidence ONLY. It never
    // resets delivery states, provider receipts, old suppression or opt-outs.
    // Exact current consents are saved (not OR-merged into perpetual permission).
    await db.insert(purchaseRecoveryRecipients).values({
      campaignKey: OUTAGE_RECOVERY_CAMPAIGN, ...input,
      evidence: OUTAGE_RECOVERY_EVIDENCE, evidenceAt: now,
      consentSource: OUTAGE_RECOVERY_CONSENT_SOURCE, offerCode: OUTAGE_RECOVERY_CODE,
      emailState: "draft", smsState: "draft", createdAt: now, updatedAt: now,
      metadata: JSON.stringify({ version: 1, purpose: "outage_update_and_offer", consentedAt: now,
        emailConsent: input.emailConsent, smsConsent: input.smsConsent }),
    }).onDuplicateKeyUpdate({ set: {
      name: input.name, phone: input.phone, emailConsent: input.emailConsent, smsConsent: input.smsConsent,
      evidence: OUTAGE_RECOVERY_EVIDENCE, evidenceAt: now, consentSource: OUTAGE_RECOVERY_CONSENT_SOURCE,
      updatedAt: now,
      // New evidence for both choices without erasing previously stored metadata.
      metadata: sql`JSON_SET(CASE WHEN JSON_VALID(${purchaseRecoveryRecipients.metadata})
        THEN ${purchaseRecoveryRecipients.metadata} ELSE '{}' END, '$.outageV1',
        JSON_OBJECT('purpose','outage_update_and_offer','consentedAt',${now},
          'emailConsent',${input.emailConsent},'smsConsent',${input.smsConsent}))`,
    } });
    const [saved] = await db.select({ name: purchaseRecoveryRecipients.name, email: purchaseRecoveryRecipients.email,
      phone: purchaseRecoveryRecipients.phone, product: purchaseRecoveryRecipients.product,
      emailConsent: purchaseRecoveryRecipients.emailConsent, smsConsent: purchaseRecoveryRecipients.smsConsent,
      consentSource: purchaseRecoveryRecipients.consentSource, evidence: purchaseRecoveryRecipients.evidence,
      evidenceAt: purchaseRecoveryRecipients.evidenceAt })
      .from(purchaseRecoveryRecipients).where(and(eq(purchaseRecoveryRecipients.campaignKey, OUTAGE_RECOVERY_CAMPAIGN),
        eq(purchaseRecoveryRecipients.email, input.email), eq(purchaseRecoveryRecipients.product, input.product))).limit(1);
    if (!saved || !matchesSubmittedInterest(saved, input) || saved.consentSource !== OUTAGE_RECOVERY_CONSENT_SOURCE
        || saved.evidence !== OUTAGE_RECOVERY_EVIDENCE || saved.evidenceAt !== now) {
      throw new Error("outage_save_unconfirmed");
    }
    return { success: true };
  }
  async function approveLaunch(raw: {
    payload: OutageLaunchPayload; approvedPayloadHash: string; confirmedGrow: true;
    confirmedContent: true; confirmedAudience: true; confirmedPricing: true; confirmedLaunchNow: true;
  }): Promise<OutagePromotion> {
    // This check precedes all storage access. Source-controlled security hold wins.
    if (suspended()) throw new Error("outage_security_suspended");
    const input = z.object({ payload: outageLaunchPayloadSchema, approvedPayloadHash: hashSchema,
      confirmedGrow: z.literal(true), confirmedContent: z.literal(true), confirmedAudience: z.literal(true),
      confirmedPricing: z.literal(true), confirmedLaunchNow: z.literal(true) }).strict().parse(raw);
    if (input.approvedPayloadHash !== outageRecoveryPayloadHash(input.payload)) throw new Error("outage_payload_not_approved");
    const startedAt = clock(), endsAt = OUTAGE_RECOVERY_ENDS_AT;
    assertOutagePromotionWindow(startedAt, endsAt);
    if (input.payload.restorationEvidence.verifiedAt > startedAt || input.payload.audienceCutoff > startedAt) {
      throw new Error("outage_future_evidence_or_audience");
    }
    const db = await connection();
    await db.transaction(async tx => {
      if (!await verifyOutageRestorationEvidence(tx, input.payload)) throw new Error("outage_restoration_unproven");
      // Inspect existing durable state; malformed/legacy/disabled records are
      // holds too. Never delete, repair, renew or restart an existing launch.
      const [existingSetting] = await tx.select().from(lifecycleMarketingSettings)
        .where(eq(lifecycleMarketingSettings.name, OUTAGE_LAUNCH_SETTING)).limit(1);
      const [existingApproval] = await tx.select().from(lifecycleRunClaims)
        .where(eq(lifecycleRunClaims.runKey, OUTAGE_LAUNCH_APPROVAL_KEY)).limit(1);
      if (existingSetting || existingApproval) throw new Error("outage_existing_launch_held");
      // The unique name plus plain INSERT protects parallel attempts and forbids
      // restarting/renewing even an expired or subsequently disabled campaign.
      await tx.insert(lifecycleMarketingSettings).values({ name: OUTAGE_LAUNCH_SETTING, isEnabled: true,
        // Task binding lives in the immutable approval, not a second row with the
        // native owner's cron UID (which would make existing LIMIT 1 ambiguous).
        launchedAt: startedAt, createdAt: startedAt, updatedAt: startedAt });
      const approval: OutageLaunchApproval = { version: 1, payload: input.payload,
        payloadHash: input.approvedPayloadHash, confirmedGrow: true, confirmedContent: true,
        confirmedAudience: true, confirmedPricing: true, confirmedLaunchNow: true, startedAt, endsAt };
      await tx.insert(lifecycleRunClaims).values({ runKey: OUTAGE_LAUNCH_APPROVAL_KEY,
        status: "completed", startedAt, completedAt: startedAt, resultJson: JSON.stringify(approval) });
    });
    const result = await readPromotion(clock(), db);
    if (result.startedAt !== startedAt || result.endsAt !== endsAt) throw new Error("outage_launch_unconfirmed");
    return result;
  }
  return { status, saveInterest, readPromotion, approveLaunch };
}
export function matchesSubmittedInterest(saved: Record<string, unknown>, submitted: OutageRecoveryInterest): boolean {
  return (Object.keys(submitted) as (keyof OutageRecoveryInterest)[]).every(key => saved[key] === submitted[key]);
}
const service = createOutageRecoveryService();
/** Async SELECT-only pricing reader. No provider calls, lazy writes or daily reset. */
export const readOutagePromotion = (now = Date.now(), db?: OutageDb): Promise<OutagePromotion> => service.readPromotion(now, db);
export async function getActiveOutagePromotion(now = Date.now(), db?: OutageDb): Promise<OutagePromotion | null> {
  const promotion = await readOutagePromotion(now, db);
  return promotion.active ? promotion : null;
}
export const saveOutageRecoveryInterest = service.saveInterest;
export const getOutageRecoveryStatus = service.status;
export const approveOutageRecoveryLaunch = service.approveLaunch;

/** Same bounded, fixed-window, socket-peer infrastructure as checkout ingress.
 * Existing class has hardcoded Grow operation names; isolated buckets reuse its
 * memory/window limits and fail-closed algorithm without charging Grow quotas.
 * Per process only, not a distributed limiter; never trust X-Forwarded-For. */
export class OutageRecoveryRateLimiter {
  private counters = new Map<string, { count: number; expiresAt: number }>();
  constructor(private readonly maxKeys = GROW_PAYMENT_MAX_RATE_KEYS) {}
  get size() { return this.counters.size; }
  consume(req: { socket?: { remoteAddress?: string } }, operation: "status" | "saveInterest", now = Date.now()): boolean {
    if (!Number.isSafeInteger(now)) return false;
    this.counters.forEach((value, key) => { if (value.expiresAt <= now) this.counters.delete(key); });
    let address = req.socket?.remoteAddress || "";
    if (address.startsWith("::ffff:") && isIP(address.slice(7)) === 4) address = address.slice(7);
    const peer = hash(isIP(address) ? address : "unknown-peer");
    const keys = [`outage.${operation}:global`, `outage.${operation}:peer:${peer}`];
    const quotas = operation === "saveInterest" ? [120, 8] : [1800, 90];
    if (this.counters.size + keys.filter(key => !this.counters.has(key)).length > this.maxKeys) return false;
    const allowed = keys.every((key, i) => (this.counters.get(key)?.count || 0) + 1 <= quotas[i]);
    keys.forEach((key, i) => {
      const counter = this.counters.get(key) || { count: 0, expiresAt: now + GROW_PAYMENT_RATE_LIMIT_WINDOW_MS };
      counter.count = Math.min(quotas[i] + 1, counter.count + 1); this.counters.set(key, counter);
    });
    return allowed;
  }
}
