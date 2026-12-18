import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import {
  lifecycleMessageKeys,
  matches,
  singles,
  type Match,
  type Single,
} from "../drizzle/schema";
import { classifyMatchDecision } from "./matchDecision";
import { getProposalDeadline, PROPOSAL_WINDOW_MS } from "../shared/matchLifecycle";
import { matchEmailProfile, matchEmailReason } from "./matchEmailProfile";
import { getClickRecommendationRecipientNarrative } from "./personalMatchmakingRecommendations";
import {
  matchDeliveryEventKey,
  recordMatchDelivery,
  type MatchDeliveryLogInput,
} from "./matchDeliveryLog";
import {
  buildMatchResponseReminderEmail,
  buildMatchResponseReminderSms,
} from "./matchResponseReminderContent";
import {
  getMatchSmsOnlyPreference,
  isSmsOnlyForProposal,
} from "./matchProposalEmail";
import type { getDb } from "./db";

const REMINDER_DELAY_MS = 24 * 60 * 60 * 1000;
const MIN_RESPONSE_TIME_MS = 6 * 60 * 60 * 1000;
const PAGE_SIZE = 50;
const MAX_CANDIDATES = 200;
type AppDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Side = "A" | "B";
type Channel = "email" | "sms";
export type ReminderRecipient = Pick<
  Single,
  "id" | "firstName" | "email" | "phone" | "isActive" | "isSeed"
> & Partial<Pick<Single, "gender" | "age" | "city" | "height" | "occupation" | "dnaType" | "photoUrl" | "education" | "about" | "maritalStatus" | "hasKids" | "numKids" | "wantsKids" | "religiosity" | "smokingStatus" | "hasPets" | "petType" | "interests" | "religiosityOrigin" | "shomerShabbat">> & { emailSuppressed?: boolean };
export type ReminderContext = {
  match: Match;
  singleA?: ReminderRecipient;
  singleB?: ReminderRecipient;
};
export type ReminderScan = {
  afterId: number;
  limit: number;
  now: number;
  smsAllowed: boolean;
  excludeClaimed: boolean;
};

/** Explicit dependencies keep audits and tests away from live DB/provider imports. */
export interface MatchResponseReminderStore {
  listCandidates(scan: ReminderScan): Promise<Match[]>;
  readContext(matchId: number): Promise<ReminderContext | null>;
  hasClaim(key: string): Promise<boolean>;
  claim(key: string, now: number): Promise<boolean>;
  record(input: MatchDeliveryLogInput): Promise<void>;
  recipientNarrative?(match: Match, recipientSingleId: number): Promise<string | null>;
}
export type ReminderEmailInput = {
  to: { email: string; name: string };
  subject: string;
  htmlContent: string;
  textContent: string;
};
export type ReminderSenders = {
  email(
    input: ReminderEmailInput
  ): Promise<{ success: boolean; messageId?: string }>;
  sms(phone: string, message: string): Promise<boolean | { accepted: boolean }>;
};
export type MatchResponseReminderSummary = {
  dryRun: boolean;
  candidates: number;
  matches: number;
  eligibleEmail: number;
  eligibleSms: number;
  quietHoursSms: number;
  emailAccepted: number;
  smsAccepted: number;
  claims: number;
  cancelled: number;
  quietHours: boolean;
  israelHour: number;
  batchLimitReached: boolean;
  reasons: Record<string, number>;
};

const israelHourFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jerusalem",
  hour: "2-digit",
  hourCycle: "h23",
});
export function matchReminderIsraelHour(now: number): number {
  return Number(israelHourFormat.format(new Date(now)));
}
export function isMatchReminderSmsAllowed(now: number): boolean {
  const hour = matchReminderIsraelHour(now);
  return hour >= 9 && hour < 20;
}
export function matchResponseReminderKey(
  matchId: number,
  singleId: number,
  channel: Channel
): string {
  // One logical general follow-up per recipient/channel, not one per run or token.
  return `match-reminder:${matchId}:${singleId}:${channel}`;
}
const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const validTime = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** Reminder-specific cap only: never changes the proposal's enforceable deadline. */
export function matchResponseReminderDeadline(match: Pick<Match, "proposedAt" | "approvalExpiresAt">): number | null {
  if (!validTime(match.proposedAt)) return null;
  const originalDeadline = getProposalDeadline(match);
  return originalDeadline == null ? null : Math.min(originalDeadline, match.proposedAt + PROPOSAL_WINDOW_MS);
}

/** The other side's saved yes is required; default false and open pixels are irrelevant. */
export function matchResponseReminderEligibility(
  context: ReminderContext,
  side: Side,
  now: number
): string | null {
  const { match, singleA, singleB } = context;
  if (
    !validId(match.id) ||
    !validId(match.singleAId) ||
    !validId(match.singleBId) ||
    match.singleAId === match.singleBId
  )
    return "invalid_ids";
  if (match.followUpSentAt != null) return "legacy_followup";
  if (
    match.status !== "proposed" ||
    match.returnedToPoolAt != null ||
    match.matchDetailStatus === "ended" ||
    match.matchedAt != null ||
    match.contactRevealedAt != null
  )
    return "closed";
  if (!validTime(match.proposedAt) || match.proposedAt > now)
    return "not_dispatched";
  const boostSent =
    String(match.autoExplanation || "").startsWith("[BOOST]") &&
    String(match.notes || "").startsWith("[BOOST_SENT]");
  const ownerApproved =
    validTime(match.ownerApprovedAt) && match.ownerApprovedAt <= now;
  if (!ownerApproved && !boostSent) return "not_authorized_dispatch";
  if (now - match.proposedAt < REMINDER_DELAY_MS) return "before_24h";
  const deadline = matchResponseReminderDeadline(match);
  if (deadline == null || now >= deadline) return "expired";
  if (deadline - now < MIN_RESPONSE_TIME_MS) return "insufficient_response_time";
  const recipient = side === "A" ? singleA : singleB;
  const opponent = side === "A" ? singleB : singleA;
  const myId = side === "A" ? match.singleAId : match.singleBId;
  const otherId = side === "A" ? match.singleBId : match.singleAId;
  if (
    !recipient ||
    !opponent ||
    recipient.id !== myId ||
    opponent.id !== otherId
  )
    return "missing_recipient";
  if (recipient.isActive !== true || recipient.isSeed !== false)
    return "inactive_or_seed";
  const ownToken = side === "A" ? match.approvalTokenA : match.approvalTokenB;
  const otherToken = side === "A" ? match.approvalTokenB : match.approvalTokenA;
  if (
    !ownToken ||
    !/^[a-f0-9]{48}$/i.test(ownToken) ||
    ownToken === otherToken ||
    ownToken === match.ownerApprovalToken
  )
    return "invalid_own_token";
  const usedAt = side === "A" ? match.tokenAUsedAt : match.tokenBUsedAt;
  const ownYes = side === "A" ? match.approvedByA : match.approvedByB;
  if (usedAt != null || ownYes === true) return "recipient_answered";
  const opponentUsedAt = side === "A" ? match.tokenBUsedAt : match.tokenAUsedAt;
  const opponentYes = side === "A" ? match.approvedByB : match.approvedByA;
  if (
    !validTime(opponentUsedAt) ||
    opponentUsedAt > now ||
    opponentYes !== true
  )
    return "other_no_saved_yes";
  if (classifyMatchDecision(match, ownToken, now).kind !== "active")
    return "token_not_active";
  // Public profile details use the same explicit allowlist as the original proposal.
  if (!recipient.firstName?.trim() || !opponent.firstName?.trim())
    return "missing_first_name";
  return null;
}

/** No live defaults: callers must deliberately supply a store and, for sends, providers. */
export async function runMatchResponseReminders(input: {
  store: MatchResponseReminderStore;
  senders?: ReminderSenders;
  dryRun?: boolean;
  clock?: () => number;
  maxCandidates?: number;
}): Promise<MatchResponseReminderSummary> {
  const clock = input.clock || Date.now;
  const dryRun = input.dryRun === true;
  if (!dryRun && !input.senders)
    throw new Error("match_reminder_senders_required");
  const hour = matchReminderIsraelHour(clock());
  const result: MatchResponseReminderSummary = {
    dryRun,
    candidates: 0,
    matches: 0,
    eligibleEmail: 0,
    eligibleSms: 0,
    quietHoursSms: 0,
    emailAccepted: 0,
    smsAccepted: 0,
    claims: 0,
    cancelled: 0,
    quietHours: hour < 9 || hour >= 20,
    israelHour: hour,
    batchLimitReached: false,
    reasons: {},
  };
  const reason = (code: string) => {
    result.reasons[code] = (result.reasons[code] || 0) + 1;
  };
  const requested = input.maxCandidates ?? MAX_CANDIDATES;
  const maxCandidates =
    Number.isSafeInteger(requested) && requested > 0
      ? Math.min(requested, MAX_CANDIDATES)
      : MAX_CANDIDATES;
  let afterId = 0;
  while (result.candidates < maxCandidates) {
    const limit = Math.min(PAGE_SIZE, maxCandidates - result.candidates);
    let page: Match[];
    try {
      page = await input.store.listCandidates({
        afterId,
        limit,
        now: clock(),
        smsAllowed: isMatchReminderSmsAllowed(clock()),
        excludeClaimed: !dryRun,
      });
    } catch {
      reason("scan_error");
      break;
    }
    if (!page.length) break;
    for (const candidate of page) {
      if (!validId(candidate.id) || candidate.id <= afterId) {
        reason("invalid_scan_order");
        continue;
      }
      afterId = candidate.id;
      result.candidates++;
      let countedMatch = false;
      for (const side of ["A", "B"] as const) {
        for (const channel of ["email", "sms"] as const) {
          try {
            // Refresh match and both first names before evaluating each channel.
            const context = await input.store.readContext(candidate.id);
            if (!context) {
              reason("missing_match");
              continue;
            }
            const invalid = matchResponseReminderEligibility(
              context,
              side,
              clock()
            );
            if (invalid) {
              reason(invalid);
              continue;
            }
            const recipient =
              side === "A" ? context.singleA! : context.singleB!;
            if (channel === "email" && recipient.emailSuppressed === true) {
              reason("email_suppressed");
              continue;
            }
            if (!countedMatch) {
              result.matches++;
              countedMatch = true;
            }
            const destination =
              channel === "email" ? recipient.email : recipient.phone;
            if (!destination?.trim()) {
              reason(channel === "email" ? "missing_email" : "missing_phone");
              continue;
            }
            const key = matchResponseReminderKey(
              candidate.id,
              recipient.id,
              channel
            );
            if (await input.store.hasClaim(key)) {
              reason("already_claimed");
              continue;
            }
            if (channel === "sms" && !isMatchReminderSmsAllowed(clock())) {
              result.quietHoursSms++;
              reason("sms_quiet_hours");
              continue;
            }
            if (channel === "email") result.eligibleEmail++;
            else result.eligibleSms++;
            if (dryRun) continue; // SELECT-only: no claim, delivery log, or provider call.
            const originalToken =
              side === "A"
                ? context.match.approvalTokenA
                : context.match.approvalTokenB;
            if (!(await input.store.claim(key, clock()))) {
              reason("claim_lost");
              continue;
            }
            result.claims++;
            // Claims are permanent even on cancellation, timeout, error, or unknown transfer.
            const fresh = await input.store.readContext(candidate.id);
            const stale = fresh
              ? matchResponseReminderEligibility(fresh, side, clock())
              : "missing_match";
            const freshRecipient =
              fresh && (side === "A" ? fresh.singleA : fresh.singleB);
            const freshDestination =
              channel === "email"
                ? freshRecipient?.email
                : freshRecipient?.phone;
            const refreshedToken =
              side === "A"
                ? fresh?.match.approvalTokenA
                : fresh?.match.approvalTokenB;
            const proposalChanged =
              fresh?.match.id !== context.match.id ||
              fresh?.match.singleAId !== context.match.singleAId ||
              fresh?.match.singleBId !== context.match.singleBId ||
              fresh?.match.proposedAt !== context.match.proposedAt ||
              refreshedToken !== originalToken;
            const emailSuppressed =
              channel === "email" && freshRecipient?.emailSuppressed === true;
            if (
              stale ||
              emailSuppressed ||
              proposalChanged ||
              freshRecipient?.id !== recipient.id ||
              !freshDestination?.trim() ||
              (channel === "sms" && !isMatchReminderSmsAllowed(clock()))
            ) {
              result.cancelled++;
              reason(
                stale ||
                  (emailSuppressed
                    ? "email_suppressed"
                    : proposalChanged
                      ? "proposal_changed_after_claim"
                      : "channel_changed_after_claim")
              );
              continue;
            }
            const ownToken =
              side === "A"
                ? fresh!.match.approvalTokenA!
                : fresh!.match.approvalTokenB!;
            const opponent = side === "A" ? fresh!.singleB! : fresh!.singleA!;
            const isBoost = String(fresh!.match.autoExplanation || "").startsWith("[BOOST]");
            const contentInput = {
              ...matchEmailProfile(opponent),
              firstName: freshRecipient!.firstName,
              recipientEmail: freshRecipient!.email || "",
              singleId: freshRecipient!.id,
              compatibilityScore: fresh!.match.score ?? Number.NaN,
              hilitsNote: await input.store.recipientNarrative?.(fresh!.match, freshRecipient!.id) ?? matchEmailReason(fresh!.match, isBoost),
              proposalSource: isBoost ? "boost" as const : "manual" as const,
              responseDeadline: matchResponseReminderDeadline(fresh!.match)!,
              responseUrl: `https://hilitcaspi.com/match/respond?token=${encodeURIComponent(ownToken)}`,
            };
            const email =
              channel === "email"
                ? buildMatchResponseReminderEmail(contentInput)
                : null;
            const sms =
              channel === "sms"
                ? buildMatchResponseReminderSms(contentInput)
                : null;
            // Synchronous final clock/state guard immediately before provider invocation.
            const finalInvalid = matchResponseReminderEligibility(
              fresh!,
              side,
              clock()
            );
            const finalEmailSuppressed =
              channel === "email" && freshRecipient!.emailSuppressed === true;
            if (
              finalInvalid ||
              finalEmailSuppressed ||
              (channel === "sms" && !isMatchReminderSmsAllowed(clock()))
            ) {
              result.cancelled++;
              reason(
                finalInvalid ||
                  (finalEmailSuppressed
                    ? "email_suppressed"
                    : "sms_quiet_hours")
              );
              continue;
            }
            let accepted = false;
            let failureReason: string | undefined;
            try {
              if (channel === "email") {
                const sent = await input.senders!.email({
                  to: {
                    email: freshDestination!,
                    name: freshRecipient!.firstName,
                  },
                  subject: email!.subject,
                  htmlContent: email!.htmlBody,
                  textContent: email!.textBody,
                });
                accepted =
                  sent?.success === true && sent.messageId !== "blocked";
                failureReason =
                  sent?.messageId === "blocked"
                    ? "email_blocked"
                    : "provider_not_accepted";
              } else {
                const sent = await input.senders!.sms(freshDestination!, sms!);
                accepted =
                  sent === true ||
                  (typeof sent === "object" && sent?.accepted === true);
                failureReason = "provider_not_accepted";
              }
            } catch {
              failureReason = "provider_error_or_unknown";
            }
            if (accepted) {
              if (channel === "email") result.emailAccepted++;
              else result.smsAccepted++;
            } else reason(failureReason!);
            try {
              await input.store.record({
                eventKey: matchDeliveryEventKey({
                  matchId: candidate.id,
                  singleId: recipient.id,
                  channel,
                  attemptType: "followup",
                  attemptRef: key,
                }),
                matchId: candidate.id,
                singleId: recipient.id,
                side,
                channel,
                attemptType: "followup",
                success: accepted,
                failureReason: accepted ? undefined : failureReason,
                attemptedAt: clock(),
              });
            } catch {
              reason("delivery_log_error");
            }
          } catch {
            reason("channel_error_or_unknown");
          }
        }
      }
    }
    if (page.length < limit) break;
    if (result.candidates >= maxCandidates) result.batchLimitReached = true;
  }
  return result;
}

/** Drizzle adapter; construction does no I/O. Dry-run methods issue SELECTs only. */
export function createMatchResponseReminderStore(
  db: AppDb
): MatchResponseReminderStore {
  return {
    recipientNarrative: (match, recipientSingleId) => getClickRecommendationRecipientNarrative(db, match, recipientSingleId),
    async listCandidates({ afterId, limit, now, smsAllowed, excludeClaimed }) {
      const availableSide = (side: Side) => {
        const ownId = side === "A" ? matches.singleAId : matches.singleBId;
        const ownToken =
          side === "A" ? matches.approvalTokenA : matches.approvalTokenB;
        const otherToken =
          side === "A" ? matches.approvalTokenB : matches.approvalTokenA;
        const ownUsed =
          side === "A" ? matches.tokenAUsedAt : matches.tokenBUsedAt;
        const otherUsed =
          side === "A" ? matches.tokenBUsedAt : matches.tokenAUsedAt;
        const ownYes = side === "A" ? matches.approvedByA : matches.approvedByB;
        const otherYes =
          side === "A" ? matches.approvedByB : matches.approvedByA;
        return sql`(${ownUsed} IS NULL AND (${ownYes} IS NULL OR ${ownYes} = false) AND ${otherUsed} > 0 AND ${otherUsed} <= ${now} AND ${otherYes} = true
          AND ${ownToken} REGEXP '^[a-fA-F0-9]{48}$' AND (${otherToken} IS NULL OR ${ownToken} <> ${otherToken})
          AND (${matches.ownerApprovalToken} IS NULL OR ${ownToken} <> ${matches.ownerApprovalToken})
          AND EXISTS (SELECT 1 FROM singles reminder_recipient WHERE reminder_recipient.id = ${ownId}
            AND reminder_recipient.isActive = true AND reminder_recipient.isSeed = false
            AND ((NULLIF(TRIM(reminder_recipient.email), '') IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM lifecycle_marketing_settings reminder_preference
                WHERE reminder_preference.name = CONCAT(${"match-sms-only:single:"}, ${ownId})
                  AND reminder_preference.is_enabled = true
                  AND reminder_preference.launched_at > 0
                  AND reminder_preference.launched_at <= ${Number.MAX_SAFE_INTEGER}
                  AND ${matches.proposedAt} >= reminder_preference.launched_at)
              AND (${!excludeClaimed} OR NOT EXISTS (SELECT 1 FROM lifecycle_message_keys reminder_key
                WHERE reminder_key.message_key = CONCAT('match-reminder:', ${matches.id}, ':', ${ownId}, ':email'))))
              OR (${smsAllowed || !excludeClaimed} AND NULLIF(TRIM(reminder_recipient.phone), '') IS NOT NULL
              AND (${!excludeClaimed} OR NOT EXISTS (SELECT 1 FROM lifecycle_message_keys reminder_key
                WHERE reminder_key.message_key = CONCAT('match-reminder:', ${matches.id}, ':', ${ownId}, ':sms')))))))`;
      };
      return db
        .select()
        .from(matches)
        .where(
          and(
            gt(matches.id, afterId),
            eq(matches.status, "proposed"),
            isNull(matches.followUpSentAt),
            gt(matches.proposedAt, 0),
            lte(matches.proposedAt, now - REMINDER_DELAY_MS),
            gt(matches.singleAId, 0),
            gt(matches.singleBId, 0),
            sql`${matches.singleAId} <> ${matches.singleBId}`,
            isNull(matches.returnedToPoolAt),
            isNull(matches.matchedAt),
            isNull(matches.contactRevealedAt),
            sql`(${matches.matchDetailStatus} IS NULL OR ${matches.matchDetailStatus} <> 'ended')`,
            sql`LEAST(COALESCE(NULLIF(GREATEST(COALESCE(${matches.approvalExpiresAt}, 0), 0), 0), ${matches.proposedAt} + ${PROPOSAL_WINDOW_MS}), ${matches.proposedAt} + ${PROPOSAL_WINDOW_MS}) >= ${now + MIN_RESPONSE_TIME_MS}`,
            sql`((${matches.ownerApprovedAt} > 0 AND ${matches.ownerApprovedAt} <= ${now})
          OR (LEFT(COALESCE(${matches.autoExplanation}, ''), 7) = '[BOOST]' AND LEFT(COALESCE(${matches.notes}, ''), 12) = '[BOOST_SENT]'))`,
            sql`(${availableSide("A")} OR ${availableSide("B")})`
          )
        )
        .orderBy(asc(matches.id))
        .limit(limit);
    },
    async readContext(matchId) {
      const [match] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      if (!match) return null;
      const fields = {
        id: singles.id,
        firstName: singles.firstName,
        email: singles.email,
        phone: singles.phone,
        isActive: singles.isActive,
        isSeed: singles.isSeed,
        gender: singles.gender,
        age: singles.age,
        city: singles.city,
        height: singles.height,
        occupation: singles.occupation,
        dnaType: singles.dnaType,
        photoUrl: singles.photoUrl,
        education: singles.education,
        about: singles.about,
        maritalStatus: singles.maritalStatus,
        hasKids: singles.hasKids,
        numKids: singles.numKids,
        wantsKids: singles.wantsKids,
        religiosity: singles.religiosity,
        smokingStatus: singles.smokingStatus,
        hasPets: singles.hasPets,
        petType: singles.petType,
        interests: singles.interests,
        religiosityOrigin: singles.religiosityOrigin,
        shomerShabbat: singles.shomerShabbat,
      };
      const [[singleA], [singleB]] = await Promise.all([
        db
          .select(fields)
          .from(singles)
          .where(eq(singles.id, match.singleAId))
          .limit(1),
        db
          .select(fields)
          .from(singles)
          .where(eq(singles.id, match.singleBId))
          .limit(1),
      ]);
      const [preferenceA, preferenceB] = await Promise.all([
        getMatchSmsOnlyPreference(db, match.singleAId),
        getMatchSmsOnlyPreference(db, match.singleBId),
      ]);
      return {
        match,
        singleA: singleA && {
          ...singleA,
          emailSuppressed: isSmsOnlyForProposal(preferenceA, match.proposedAt),
        },
        singleB: singleB && {
          ...singleB,
          emailSuppressed: isSmsOnlyForProposal(preferenceB, match.proposedAt),
        },
      };
    },
    async hasClaim(key) {
      const [row] = await db
        .select({ key: lifecycleMessageKeys.messageKey })
        .from(lifecycleMessageKeys)
        .where(eq(lifecycleMessageKeys.messageKey, key))
        .limit(1);
      return Boolean(row);
    },
    async claim(key, now) {
      const result = await db.execute(
        sql`INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at) VALUES (${key}, ${now})`
      );
      const header = Array.isArray(result) ? result[0] : result;
      return (
        Number((header as { affectedRows?: number })?.affectedRows ?? 0) === 1
      );
    },
    async record(input) {
      await recordMatchDelivery(db, input);
    },
  };
}

/** Parent/ops may provide an already-established DB; this never imports providers. */
export async function dryRunMatchResponseReminders(
  db: AppDb,
  options: { clock?: () => number; maxCandidates?: number } = {}
) {
  return runMatchResponseReminders({
    store: createMatchResponseReminderStore(db),
    dryRun: true,
    ...options,
  });
}

/** Automatic real path: absolutely no live DB/provider access outside production. */
export async function processMatchResponseReminders(): Promise<number> {
  if (process.env.NODE_ENV !== "production") return 0;
  const { getDb } = await import("./db");
  const db = await getDb();
  if (!db) return 0;
  const [{ sendEmail }, { sendSMSDetailed }] = await Promise.all([
    import("./brevo"),
    import("./vibrate"),
  ]);
  const result = await runMatchResponseReminders({
    store: createMatchResponseReminderStore(db),
    senders: { email: sendEmail, sms: sendSMSDetailed },
  });
  // Counts and constant reason codes only; never provider errors or recipient data.
  console.log("[MatchResponseReminder]", JSON.stringify(result));
  return result.emailAccepted;
}
