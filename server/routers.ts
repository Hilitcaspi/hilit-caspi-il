import { redactMatchProposalText } from "./emailTemplates";
import { marketingChannelsRouter } from "./marketingChannelsRouter";
import { editorialAutomationRouter } from "./editorialAutomation";
import { classifyMatchDecision, getMatchResponseView, recordMatchDecision } from "./matchDecision";
import { matchEmailProfile, matchEmailReason } from "./matchEmailProfile";
import { NOVEMBER_COUPON_CODE, NOVEMBER_COUPON_ERROR, isNovemberCouponAllowed } from "../shared/novemberCoupon";
import { rankAdvancedCandidates } from "./advancedMatchRanking";
import { evaluateMatchPreview, previewScoreDimensions } from "./matchScorePreview";
import { loadMatchScoreInputs, presentMatchScore } from "./pendingMatchScore";
import { getCrmMatchIndex, getCrmMatchDetails } from "./crmMatchReadModel";
import { getMatchResponseSummaries } from "./matchResponseMetrics";
import { findBlockingMatchForSingle, visibleMatchSql, matchAvailabilityColumns, possibleBlockingMatchSql } from "./matchAvailabilityQueries";
import { loadPersonalDashboardMatches } from "./personalDashboardMatches";
import { loadPersonalDashboardReviewCandidates } from "./personalDashboardReviewCandidates";
import { saveRegularReviewInterest } from "./regularReviewInterest";
import { getProposalDeadline, getMatchAvailability, isBlockingMatch } from "../shared/matchAvailability";
import { pendingOwnerReviewSql, unclaimedHighBoostReviewSql } from "./boostRegularReview";
import { regularReviewNotes } from "../shared/boostScorePolicy";
import { CHOOSE50_CODE, validateChoose50Coupon } from "./choose50Coupon";
// © 2024–2025 Hilit Caspi. All rights reserved. Proprietary and confidential.
// שיטת ההתאמה, האלגוריתם והתכנים מוגנים בזכויות יוצרים ומהווים סוד מסחרי של הילית כספי.

import { COOKIE_NAME } from "../shared/const";
import { captureAcquisitionIfMissing } from "../shared/acquisitionAttribution";
import { buildCheckoutFunnelFromEventRows } from "../shared/checkoutFunnel";
import { acquisitionInputSchema, recordAcquisitionSafely } from "./acquisitionCapture";
import { checkoutStatusInputSchema, getCheckoutPaymentStatus } from "./checkoutPaymentStatus";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, teamProcedure, router } from "./_core/trpc";
import { getServiceHealth } from "./serviceHealth";
import { z } from "zod";
import { getDb } from "./db";
import { singles, dnaQuizResults, matches, matchDeliveryEvents, feedbackFollowups, leads, crmLeads, emailLog, blogPosts, freeAccessTokens, productAccessTokens, courseProgress, matchmakingAnswers, inviteTokens, analyticsEvents, paymentLeads, completedPayments, plusPilotMembers, plusCheckoutIntents, matchBoostMemberships, matchBoostRequests } from "../drizzle/schema";
import { dashboardRouter } from "./dashboardRouter";
import { plusPilotRouter } from "./plusPilotRouter";
import { BOOST_CANDIDATE_NOTE_MARKER, BOOST_CONSENT_VERSION, buildAnonymousBoostCard, cancelPaidBoostCheckout, matchBoostRouter, preparePaidBoostCheckout, syncBoostRequestAfterMatchDecision } from "./matchBoostRouter";
import { getBoostAdminState, summarizeBoostMembers } from "./boostAdmin";
import { matchBoostPilotRouter } from "./matchBoostPilotRouter";
import { operationsRouter } from "./operationsRouter";
import { calculateCompatibility, findMatches, findMatchesWithText, computeFullScore, computeFullScoreAdmin, computeFullScoreForAdminSend, computeProfileScore, scoreVisualAsync, scoreOpenText, passesHardFilters } from "./compatibility";
import type { ScoreBreakdown as FullScoreBreakdown } from "./compatibility";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import crypto from "crypto";
import { eq, and, ne, sql, desc, lt, gt, isNull, isNotNull, or, asc, inArray, notLike, getTableColumns } from "drizzle-orm";
import { storagePut } from "./storage";
import { TRPCError } from "@trpc/server";
import { notifyOwner } from "./_core/notification";
import { notifyRegistrationCompletionIfWatched } from "./registrationCompletionReminder";
import { startJourney, getJourneyKey } from "./automation";
import { ga4GenerateLead, ga4SignUp, clientIdFromEmail } from "./_core/ga4";
import { EMAIL_SEQUENCES, renderTemplate, JourneyKey, buildMatchProposalEmail as buildMatchProposalEmailTemplate, buildContactRevealEmail as buildContactRevealEmailTemplate, buildMatchRejectionAckEmail, buildOwnerMatchApprovalEmail, buildConsolationEmail, WOMEN_MATCHMAKING_EMAIL_1, MEN_MATCHMAKING_EMAIL_1, DNA_PROFILES, buildMatchFollowUpEmail } from "./emailTemplates";
import { sendEmail, blacklistBrevoContactEmail, isPermanentlyBlockedEmail, resumeTransactionalEmail } from "./brevo";
import { createPlusCheckoutReference } from "./plusCheckoutReference";
import { activatePendingPlusAfterRegistration } from "./plusFulfillment";
import { PLUS_ENROLLMENT_POLICY } from "../shared/plusEnrollmentPolicy";
import { normalizeFreeAccessToken, validateFreeAccessTokenState } from "./freeAccessTokenPolicy";
import { DNA_SESSION_UUID_RE, REGISTRATION_DRAFT_TOKEN_RE, resolveRegistrationDraftOwnership } from "./registrationDraftOwnership";
import { verifyBoostNewsletterUnsubscribeToken } from "./boostNewsletterCampaign";
import {
  applyEmailUnsubscribe,
  parseLegacyLeadUnsubscribeToken,
  verifySignedUnsubscribeToken,
} from "./emailUnsubscribe";
import { applySmsMarketingUnsubscribe, verifySignedSmsUnsubscribeToken } from "./smsMarketingUnsubscribe";
import { sendSMS } from "./vibrate";
import { sendInitialMatchSmsOnce } from "./matchSms";
import { sendMatchProposalEmail } from "./matchProposalEmail";
import { matchDeliveryEventKey, recordMatchDelivery, recordProposalEmailResults } from "./matchDeliveryLog";
import { calculateMatchmakingMetrics } from "./matchmakingMetrics";
import { calculateOutcomeSegments } from "./matchmakingSegments";
import { calculateAgeFromBirthDate, normalizeIsraeliPhone } from "../shared/profileValidation";
import { getReleaseLifecycleUpdate } from "../shared/matchLifecycle";
import { buildFeedbackRequestKey, ensurePositiveFeedbackRequest } from "./feedbackAutomation";
import {
  parseMatchOutcomeNotes,
  setAdminOutcome,
  setFeedbackRequest,
  setLegacyMatchNote,
  setParticipantFeedback,
  PARTICIPANT_OUTCOME_STATUSES,
  PUBLICITY_SCOPES,
} from "./matchOutcome";
import { extractApprovedTestimonialSeeds, hydrateApprovedTestimonials } from "./publicTestimonials";
import { buildOutcomeFeedbackRequestEmail, shouldOfferTestimonialRequest, TESTIMONIAL_REQUEST_COOLDOWN_MS } from "./testimonialRequests";
import { buildApprovedTestimonialCreativeVariants } from "./testimonialCreative";
import { testimonialRouter } from "./testimonialRouter";
import { dailyReportRouter } from "./dailyReportRouter";
import { controlCenterRouter } from "./controlCenterRouter";
import { contentStudioRouter } from "./contentStudioRouter";
import { dashboardAssistantRouter } from "./dashboardAssistantRouter";
import { usageRouter } from "./usageRouter";
import { courseCompassRouter } from "./courseCompassRouter";
import { liveOctoberRouter } from "./liveOctoberRouter";
import { hasRegularMatchingAccess, regularMatchingAccessSql } from "./regularMatchingEligibility";
import { purchaseRecoveryRouter } from "./purchaseRecoveryRouter";
import { previewRegularCandidates } from "./regularMatchingSuggestions";
import { loadBoostMonthlyStats } from "./boostMonthlyStats";
import { getSafeEmailDomain, sanitizePaymentLogDetail } from "./paymentLogPrivacy";
import { createPurchaseTrackingIdentity, getClientIp, normalizeMetaCookie, PAYMENT_ATTRIBUTION_TTL_MS } from "./paymentAttribution";
import { orientParticipantsToStoredMatch } from "./matchParticipantOrientation";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { blocksNewMatch } from "./unmatchedQueue";
import { filterProfilesByName } from "../shared/profileNameSearch";
import { WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary, selectWaitingQueueCategory } from "../shared/waitingQueueCategories";
import {
  buildLastAcceptedDeliveryBySingle,
  buildRecipientMatchHistory,
  getWaitingFrom,
  normalizeQueueEmail,
  UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
} from "../shared/unmatchedQueuePresentation";
import { hashActor, recordSelfServiceEventSafely } from "./usageMetrics";
import { isInvalidMatchPlaceholder } from "./invalidMatchPlaceholder";
import { requestRegistrationResumeLink } from "./registrationResumeLink";
import { isSafeBlogCoverImage, sanitizeBlogContent } from "./blogContent";
import { mergePersonalMatchmakingArticles, personalMatchmakingArticle } from "../shared/personalMatchmakingArticles";
import { hanukkah80Price, isHanukkah80Code, isHanukkah80Product } from "../shared/hanukkah80Offer";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { clickMapRouter } from "./clickMapRouter";
import { clickRecommendationSendInputSchema } from "../shared/personalMatchmakingRecommendations";
import { clickRecommendationNarrativeForRecipient, getClickRecommendationRecipientNarrative, prepareClickRecommendationMatch } from "./personalMatchmakingRecommendations";
import { databaseDemographicsFiltersSchema } from "../shared/databaseDemographics";
import { getDatabaseDemographics } from "./databaseDemographics";

import { assertGrowCheckoutAvailable, issueGrowCheckoutIntent, requireGrowCheckoutIntent } from "./growCheckoutAuthorization";
import { enforceGrowPaymentRateLimit, growPaymentProcedureRateLimit } from "./growPaymentRateLimit";
import { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";
import { GROW_CREDENTIAL_VERSION } from "./growCredentials";
import { outageRecoveryRouter } from "./outageRecoveryRouter";
import { isOutagePersonalPriceCode, requireOutagePriceWindow, validateOutageRecoveryPrice } from "./outageRecoveryPricing";

// ─── Payment log ring buffer (in-memory, last 200 entries) ─────────────────────
const PAYMENT_LOG_BUFFER: string[] = [];
const MAX_LOG_BUFFER = 200;

export function addToPaymentLogBuffer(msg: string): void {
  const entry = `[${new Date().toISOString()}] ${msg}`;
  PAYMENT_LOG_BUFFER.push(entry);
  if (PAYMENT_LOG_BUFFER.length > MAX_LOG_BUFFER) PAYMENT_LOG_BUFFER.shift();
}

export function getPaymentLogBuffer(last = 50): string[] {
  return PAYMENT_LOG_BUFFER.slice(-last);
}

const PERSONAL_AREA_LINK_COOLDOWN_MS = 5 * 60 * 1000;

// ─── DNA type compatibility map ───────────────────────────────────────────────
const COMPATIBLE_TYPES: Record<string, string> = {
  leader:      "anchor",
  anchor:      "leader",
  romantic:    "free_spirit",
  free_spirit: "romantic",
};

// DNA Hebrew labels
const DNA_HEBREW_LABELS: Record<string, string> = {
  leader: "המנהיג המגנטי",
  anchor: "העוגן היציב",
  romantic: "הרומנטיקן העמוק",
  free_spirit: "רוח חופשית",
};

// Journey labels for server-side alerts
const JOURNEY_LABELS_SERVER: Record<string, string> = {
  women_first_step_v2: "מסע DNA - נשים",
  men_first_step_v2: "מסע DNA - גברים",
  free_guide_nurture: "מדריך חינמי",
  sales_call_lead: "שיחת היכרות",
  meta_lead_dna: "Meta ליד DNA",
  women_matchmaking_welcome: "ברוך הבא למאגר - נשים",
  men_matchmaking_welcome: "ברוך הבא למאגר - גברים",
  women_guide: "מדריך - נשים",
  men_guide: "מדריך - גברים",
  women_course: "קורס - נשים",
  men_course: "קורס - גברים",
  women_transformation: "טרנספורמציה - נשים",
  men_transformation: "טרנספורמציה - גברים",
  abandoned_guide: "נטישת עגלה - מדריך",
  abandoned_database: "נטישת עגלה - מאגר",
  abandoned_course: "נטישת עגלה - קורס",
  abandoned_coaching: "נטישת עגלה - ליווי",
  abandoned_session: "נטישת תשלום - פגישה",
};

type SingleRow = typeof singles.$inferSelect;

// These fields are private staff metadata even when the customer owns the token.
// Keep them out of the customer full-profile projections and resulting spreads.
const { isMatchingDifficult: _privateDifficultyFlag, matchingDifficultyNote: _privateDifficultyNote, isPersonalMatchmaking: _privatePersonalMatchmakingFlag, personalMatchmakingStartedAt: _privatePersonalMatchmakingStartedAt, ...customerSingleColumns } = getTableColumns(singles);

/**
 * Auto-link DNA quiz result to a single's profile.
 * Strategy: look up CRM lead by email/phone → get quizSessionId → find dna_quiz_results row.
 * If found and single has no dnaType, update singles.dnaType and link dna_quiz_results.singleId.
 * Returns the resolved dnaType or null if no match found.
 */
async function autoLinkDnaType(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  singleId: number,
  email: string,
  phone?: string,
  existingDnaType?: string | null
): Promise<string | null> {
  // If already has a dnaType, just ensure dna_quiz_results is linked
  if (existingDnaType) {
    // Still try to link the dna_quiz_results row if not already linked
    const [alreadyLinked] = await db.select({ id: dnaQuizResults.id })
      .from(dnaQuizResults).where(eq(dnaQuizResults.singleId, singleId)).limit(1);
    if (!alreadyLinked) {
      // Try to find via CRM lead
      const [crmLead] = await db.select({ quizSessionId: crmLeads.quizSessionId })
        .from(crmLeads)
        .where(
          and(
            or(
              sql`LOWER(${crmLeads.email}) = ${email.toLowerCase()}`,
              phone && phone.length >= 9 ? eq(crmLeads.phone, phone) : sql`0=1`
            ),
            isNotNull(crmLeads.quizSessionId)
          )
        )
        .orderBy(desc(crmLeads.createdAt))
        .limit(1);
      if (crmLead?.quizSessionId) {
        await db.update(dnaQuizResults)
          .set({ singleId, convertedToRegistration: true })
          .where(and(
            eq(dnaQuizResults.sessionId, crmLead.quizSessionId),
            isNull(dnaQuizResults.singleId)
          ));
      }
    }
    return existingDnaType;
  }

  // No dnaType — try to find one via CRM lead → dna_quiz_results
  const crmLeadRows = await db.select({ quizSessionId: crmLeads.quizSessionId, dnaType: crmLeads.dnaType })
    .from(crmLeads)
    .where(
      and(
        or(
          sql`LOWER(${crmLeads.email}) = ${email.toLowerCase()}`,
          phone && phone.length >= 9 ? eq(crmLeads.phone, phone) : sql`0=1`
        ),
        isNotNull(crmLeads.quizSessionId)
      )
    )
    .orderBy(desc(crmLeads.createdAt))
    .limit(1);

  const crmLead = crmLeadRows[0];
  if (!crmLead?.quizSessionId) return null;

  // Look up the actual quiz result
  const [quizResult] = await db.select({ dnaType: dnaQuizResults.dnaType, id: dnaQuizResults.id })
    .from(dnaQuizResults)
    .where(eq(dnaQuizResults.sessionId, crmLead.quizSessionId))
    .limit(1);

  if (!quizResult) return null;

  // Found! Update the single's dnaType and link the quiz result
  await db.update(singles)
    .set({ dnaType: quizResult.dnaType, updatedAt: Date.now() })
    .where(eq(singles.id, singleId));

  await db.update(dnaQuizResults)
    .set({ singleId, convertedToRegistration: true })
    .where(and(
      eq(dnaQuizResults.sessionId, crmLead.quizSessionId),
      isNull(dnaQuizResults.singleId)
    ));

  console.log(`[AutoLinkDNA] Linked dnaType=${quizResult.dnaType} to single id=${singleId} via CRM quizSession=${crmLead.quizSessionId}`);
  return quizResult.dnaType;
}

// ─── Matching algorithm ───────────────────────────────────────────────────────
// Legacy ScoreBreakdown kept for backward compatibility with generateMatchesForSingle
interface ScoreBreakdown {
  dna: number;         // 0 / 20 / 40
  age: number;         // 0 / 10 / 20
  religiosity: number; // 0 / 10 / 20
  kids: number;        // 0 / 5 / 10
  city: number;        // 0 / 10
  total: number;
}

function computeScoreWithBreakdown(user: SingleRow, candidate: SingleRow): ScoreBreakdown {
  let dna = 0, age = 0, religiosity = 0, kids = 0, city = 0;

  // ── DNA ──────────────────────────────────────────────────────────────────
  if (user.dnaType && candidate.dnaType) {
    if (COMPATIBLE_TYPES[user.dnaType] === candidate.dnaType) dna = 40;
    else if (user.dnaType === candidate.dnaType) dna = 20;
  }

  // ── AGE (gender-aware) ────────────────────────────────────────────────────
  // Age scoring with 3-year flexibility buffer.
  // If someone is within 3 years outside the stated preference, we still score it (just lower).
  // This prevents good matches from scoring 0 just because of a 1-2 year gap.
  const AGE_FLEX = 3; // years of flexibility beyond stated range

  const userInCandidateRange =
    candidate.minAgePreference && candidate.maxAgePreference
      ? user.age >= candidate.minAgePreference && user.age <= candidate.maxAgePreference
      : true;
  const candidateInUserRange =
    user.minAgePreference && user.maxAgePreference
      ? candidate.age >= user.minAgePreference && candidate.age <= user.maxAgePreference
      : true;

  // Soft range: within AGE_FLEX years outside stated preference
  const userInCandidateSoftRange =
    candidate.minAgePreference && candidate.maxAgePreference
      ? user.age >= candidate.minAgePreference - AGE_FLEX && user.age <= candidate.maxAgePreference + AGE_FLEX
      : true;
  const candidateInUserSoftRange =
    user.minAgePreference && user.maxAgePreference
      ? candidate.age >= user.minAgePreference - AGE_FLEX && candidate.age <= user.maxAgePreference + AGE_FLEX
      : true;

  const ageDiff = candidate.age - user.age; // positive = candidate is older

  if (userInCandidateRange && candidateInUserRange) {
    // Both fully within range, full score, gender-aware
    if (user.gender === "male" && ageDiff < 0) {
      age = 20; // man seeking younger woman: natural
    } else if (user.gender === "female" && ageDiff > 0) {
      age = 20; // woman accepting older man: standard
    } else if (user.gender === "female" && ageDiff < 0) {
      age = 14; // woman accepting younger man: less common
    } else if (user.gender === "male" && ageDiff > 0) {
      age = 14; // man accepting older woman: less common
    } else {
      age = 20; // same age
    }
  } else if (userInCandidateRange || candidateInUserRange) {
    age = 8; // only one side fits exactly
  } else if (userInCandidateSoftRange && candidateInUserSoftRange) {
    // Both within soft range (up to 3 years outside preference), partial score
    age = 6;
  } else if (userInCandidateSoftRange || candidateInUserSoftRange) {
    // One side within soft range, minimal score
    age = 3;
  } else if (!user.minAgePreference && !candidate.minAgePreference) {
    age = 10; // neither set preferences
  } else {
    age = 0; // truly outside range for both
  }

  // ── RELIGIOSITY (deep, origin-aware) ─────────────────────────────────────
  // Hard block: orthodox ↔ secular never match
  const hardBlock =
    (user.religiosity === "orthodox" && candidate.religiosity === "secular") ||
    (user.religiosity === "secular" && candidate.religiosity === "orthodox");
  if (hardBlock) {
    religiosity = 0;
  } else if (user.religiosity && candidate.religiosity) {
    if (user.religiosity === candidate.religiosity) {
      religiosity = 20;
    } else if (
      (user.religiosity === "traditional" && candidate.religiosity === "secular") ||
      (user.religiosity === "secular" && candidate.religiosity === "traditional")
    ) {
      // Traditional ↔ secular: check if traditional is cultural (not halachic)
      const tradPerson = user.religiosity === "traditional" ? user : candidate;
      religiosity = (tradPerson as any).religiosityOrigin === "cultural" ? 15 : 8;
    } else if (
      (user.religiosity === "traditional" && candidate.religiosity === "religious") ||
      (user.religiosity === "religious" && candidate.religiosity === "traditional")
    ) {
      const tradPerson = user.religiosity === "traditional" ? user : candidate;
      religiosity = (tradPerson as any).religiosityOrigin === "halachic" ? 15 : 8;
    } else if (
      (user.religiosity === "religious" && candidate.religiosity === "orthodox") ||
      (user.religiosity === "orthodox" && candidate.religiosity === "religious")
    ) {
      religiosity = 10;
    } else {
      religiosity = 0;
    }
  }

  // ── KIDS (complex, openToPartnerWithKids-aware) ───────────────────────────
  const candidateHasKids = candidate.hasKids && (candidate.numKids ?? 0) > 0;
  const userHasKids = user.hasKids && (user.numKids ?? 0) > 0;
  const userOpenToKids = (user as any).openToPartnerWithKids as string | null;
  const candidateOpenToKids = (candidate as any).openToPartnerWithKids as string | null;

  if (candidateHasKids) {
    if (userOpenToKids === "no") kids = 0;
    else if (userOpenToKids === "depends_on_age") kids = 4;
    else if (userOpenToKids === "yes" || user.stepParentOpenness === "yes") kids = 10;
    else if (user.stepParentOpenness === "open") kids = 7;
    else kids = 3;
  } else if (userHasKids) {
    if (candidateOpenToKids === "no") kids = 0;
    else if (candidateOpenToKids === "depends_on_age") kids = 4;
    else if (candidateOpenToKids === "yes" || candidate.stepParentOpenness === "yes") kids = 10;
    else if (candidate.stepParentOpenness === "open") kids = 7;
    else kids = 3;
  } else {
    // Neither has kids: score based on future kids preference
    if (user.wantsKids && candidate.wantsKids) {
      if (user.wantsKids === candidate.wantsKids) kids = 10;
      else if (user.wantsKids === "open" || candidate.wantsKids === "open") kids = 5;
      else kids = 0;
    } else {
      kids = 5;
    }
  }

  // ── CITY ─────────────────────────────────────────────────────────────────
  if (user.city && candidate.city && user.city === candidate.city) city = 10;

  // ── PARTNER DESCRIPTION SCAN (bonus up to 5 pts) ─────────────────────────
  let descBonus = 0;
  if (user.partnerDescription && candidate.dnaType) {
    const desc = user.partnerDescription.toLowerCase();
    const dnaKeywords: Record<string, string[]> = {
      leader:      ["מנהיג", "חזק", "בטוח", "דומיננטי", "ביטחון"],
      romantic:    ["רומנטי", "רגיש", "עמוק", "מרגיש", "אוהב"],
      free_spirit: ["חופשי", "הרפתקן", "יצירתי", "ספונטני", "עצמאי"],
      anchor:      ["יציב", "אמין", "בוגר", "אחראי", "ביתי"],
    };
    const kwList = dnaKeywords[candidate.dnaType] || [];
    const matchCount = kwList.filter(kw => desc.includes(kw)).length;
    if (matchCount >= 2) descBonus = 5;
    else if (matchCount === 1) descBonus = 2;
  }

  const total = Math.min(dna + age + religiosity + kids + city + descBonus, 100);
  return { dna, age, religiosity, kids, city, total };
}

function computeScore(user: SingleRow, candidate: SingleRow): number {
  return computeScoreWithBreakdown(user, candidate).total;
}

export async function buildMatchExplanation(
  a: SingleRow, b: SingleRow, breakdown: FullScoreBreakdown | ScoreBreakdown,
  answersA: MatchAnswer[] = [], answersB: MatchAnswer[] = []
): Promise<string> {
  // Build a rich, factual context string for the LLM
  const DNA_LABELS: Record<string, string> = {
    leader: "מנהיג/ה", romantic: "רומנטיקן/קית", free_spirit: "רוח חופשית", anchor: "עוגן/גנת",
  };
  const REL_LABELS: Record<string, string> = {
    secular: "חילוני/ת", traditional: "מסורתי/ת", religious: "דתי/ת", orthodox: "חרדי/ת",
  };
  const WANTS_KIDS_LABELS: Record<string, string> = {
    yes: "רוצה/ה ילדים", no: "לא רוצה/ה ילדים", open: "פתוח/ה לאפשרות",
  };

  // Support both legacy ScoreBreakdown and new FullScoreBreakdown
  const fullBd = breakdown as FullScoreBreakdown;
  const legacyBd = breakdown as ScoreBreakdown;
  const hasFullBreakdown = 'questionnaire' in breakdown;

  // ── Build questionnaire insights (specific matching points from the scientific questionnaire) ──
  const Q_OPTIONS: Record<string, string[]> = {
    q_commitment: ["תחושת ביטחון ויציבות", "תשוקה ורגש עמוק", "שותפות ועשייה משותפת", "חופש וצמיחה אישית", "חברות ואינטימיות רגשית"],
    q_conflict_style: ["מדבר/ת על זה מיד", "צריכ/ה זמן לעצמי/ה ואז מדבר/ת", "פותר/ת בשקט בלי עימות", "מחכה שהצד השני יפתח"],
    q_love_language: ["מילים ומחמאות", "מגע פיזי וחיבוקים", "זמן איכות ביחד", "מתנות ומחוות קטנות", "עזרה מעשית ומעשים"],
    q_attachment: ["זקוק/ה לאישורים וחרד/ה כשמתרחקים", "נוח/ה עם קרבה ובטוח/ה בקשר", "מעדיפ/ה מרחב ומתקשה עם תלות", "לפעמים קרבה ולפעמים מרחק"],
    q_kids_future: ["רוצה ילדים בהחלט", "פתוח/ה לרעיון", "לא בטוח/ה עדיין", "לא רוצה ילדים"],
    q_marriage: ["חשוב לי מאוד להתחתן", "פתוח/ה לנישואין", "מעדיפ/ה זוגיות ללא נישואין", "עדיין לא יודע/ת"],
    q_friday_night: ["ערב שקט בבית", "ארוחת ערב עם חברים קרובים", "יציאה לבר/מסעדה/אירוע", "תלוי במצב הרוח"],
    q_energy: ["זמן לבד ושקט", "עם אנשים וחברים", "שילוב של שניהם"],
    q_ambition: ["קריירה מרכזית ושאפתן/ית", "עבודה חשובה אבל לא על חשבון הזוגיות", "שיווי משקל", "הזוגיות והמשפחה הן העדיפות"],
    q_communication: ["הרבה הודעות לאורך היום", "כמה הודעות ביום", "בעיקר שיחות טלפון/וידאו", "מינימום הודעות, פנים אל פנים"],
    q_money: ["הכל משותף", "חשבון משותף + חשבון אישי", "חשבונות נפרדים", "תלוי בשלב הקשר"],
  };

  // Find matching questionnaire answers between the two (shared values)
  const matchingInsights: string[] = [];
  for (const qId of Object.keys(Q_OPTIONS)) {
    const ansA = answersA.find(a => a.qId === qId);
    const ansB = answersB.find(b => b.qId === qId);
    if (!ansA || !ansB) continue;
    const optLabels = Q_OPTIONS[qId];
    if (!optLabels) continue;
    // For single-answer questions: check if both gave same answer
    if (typeof ansA.myAnswer === 'number' && typeof ansB.myAnswer === 'number') {
      if (ansA.myAnswer === ansB.myAnswer && optLabels[ansA.myAnswer]) {
        const importance = Math.max(ansA.importance ?? 0, ansB.importance ?? 0);
        if (importance >= 1) { // only include if at least one finds it important
          matchingInsights.push(`שניהם: ${optLabels[ansA.myAnswer]} (${qId.replace('q_', '')})`);
        }
      }
    }
    // For rankTop3 questions: check overlap in top choices
    if (Array.isArray(ansA.myAnswer) && Array.isArray(ansB.myAnswer)) {
      const overlap = (ansA.myAnswer as number[]).filter(v => (ansB.myAnswer as number[]).includes(v));
      if (overlap.length >= 2) {
        const sharedLabels = overlap.slice(0, 2).map(i => optLabels[i]).filter(Boolean);
        if (sharedLabels.length > 0) {
          matchingInsights.push(`ערכים משותפים: ${sharedLabels.join(" ו")} (${qId.replace('q_', '')})`);
        }
      }
    }
  }

  const facts = [
    `${a.firstName} (${a.gender === 'female' ? 'אשה' : 'גבר'}, גיל ${a.age}, ${a.city ?? 'לא ידוע'})`,
    `${b.firstName} (${b.gender === 'female' ? 'אשה' : 'גבר'}, גיל ${b.age}, ${b.city ?? 'לא ידוע'})`,
    a.dnaType ? `טיפוס DNA של ${a.firstName}: ${DNA_LABELS[a.dnaType] ?? a.dnaType}` : null,
    b.dnaType ? `טיפוס DNA של ${b.firstName}: ${DNA_LABELS[b.dnaType] ?? b.dnaType}` : null,
    a.religiosity ? `רמת דתיות ${a.firstName}: ${REL_LABELS[a.religiosity] ?? a.religiosity}` : null,
    b.religiosity ? `רמת דתיות ${b.firstName}: ${REL_LABELS[b.religiosity] ?? b.religiosity}` : null,
    a.wantsKids ? `${a.firstName} לגבי ילדים: ${WANTS_KIDS_LABELS[a.wantsKids] ?? a.wantsKids}` : null,
    b.wantsKids ? `${b.firstName} לגבי ילדים: ${WANTS_KIDS_LABELS[b.wantsKids] ?? b.wantsKids}` : null,
    a.about ? `${a.firstName} על עצמ/ה: "${a.about.slice(0, 150)}"` : null,
    b.about ? `${b.firstName} על עצמ/ה: "${b.about.slice(0, 150)}"` : null,
    a.partnerDescription ? `${a.firstName} מחפש/ת: "${a.partnerDescription.slice(0, 120)}"` : null,
    b.partnerDescription ? `${b.firstName} מחפש/ת: "${b.partnerDescription.slice(0, 120)}"` : null,
    matchingInsights.length > 0 ? `\nנקודות תאימות ספציפיות מהשאלון המדעי:\n${matchingInsights.slice(0, 5).join('\n')}` : null,
    hasFullBreakdown && fullBd.questionnaire > 0 ? `ציון שאלון מדעי: ${fullBd.questionnaire}/45` : null,
    hasFullBreakdown && fullBd.dna > 0 ? `ציון התאמת DNA: ${fullBd.dna}/12` : null,
    !hasFullBreakdown && legacyBd.dna > 0 ? `ציון התאמת DNA: ${legacyBd.dna}/40` : null,
  ].filter(Boolean).join("\n");

  try {
    const { invokeLLM } = await import("./_core/llm");
    const response = await invokeLLM({
      messages: [
        {
          role: "system",
          content: `את הילית כספי, שדכנית ויועצת זוגיות מנוסה. אתה כותבת הסבר התאמה אישי ייחודי לכל זיווג.

כללים קריטיים:
- כתובי בעברית טבעית וחמה, לא רשמית
- חובה להזכיר שמות ספציפיים (${a.firstName} ו${b.firstName})
- חובה להתייחס לנתונים הספציפיים שניתנו: DNA, ערכים משותפים מהשאלון, מה כל אחד מחפש
- ציינו את הסיבות המפתיעות והייחודיות לזיווג הזה בדיוק, לא נוסחאות כלליות
- אסור לכתוב משפטים כמו "ראיתי פוטנציאל" או "האלגוריתם מצא" או "ציון התאמה"
- אסור להשתמש במקף ארוך (,) או מינוס
- אורך: 3 משפטים בלבד, כל משפט חייב להכיל עובדה ספציפית על הזיווג הזה
- התחילי במשפט מרגש שמדבר ישירות על הדינמיקה הייחודית בין שניהם`,
        },
        {
          role: "user",
          content: `נתוני הזיווג:\n${facts}\n\nכתבי הסבר אישי ייחודי למה הילית חיברה בין ${a.firstName} ל${b.firstName} בדיוק.`,
        },
      ],
    });
    const text = response?.choices?.[0]?.message?.content;
    if (typeof text === "string" && text.trim().length > 10) return text.trim();
  } catch {
    // fall through to simple fallback
  }

  // Fallback: structured Hebrew explanation
  const parts: string[] = [];
  if (breakdown.dna === 40 && a.dnaType && b.dnaType) {
    const aLabel = DNA_HEBREW_LABELS[a.dnaType] || a.dnaType;
    const bLabel = DNA_HEBREW_LABELS[b.dnaType] || b.dnaType;
    parts.push(`${a.firstName} הוא ${aLabel} ו-${b.firstName} הוא ${bLabel} - שני הטיפוסים האלה משלימים אחד את השני בצורה יוצאת דופן.`);
  } else if (breakdown.dna === 20 && a.dnaType) {
    const aLabel = DNA_HEBREW_LABELS[a.dnaType] || a.dnaType;
    parts.push(`שניהם טיפוס ${aLabel} - שפה משותפת עמוקה.`);
  }
  // Only mention religiosity if non-secular (secular is the default, no need to highlight)
  if (a.religiosity && a.religiosity !== 'secular' && a.religiosity === b.religiosity) {
    const relLabel: Record<string, string> = { traditional: "מסורתיים", religious: "דתיים", orthodox: "חרדיים" };
    if (relLabel[a.religiosity]) {
      parts.push(`שניהם ${relLabel[a.religiosity]} - אורח חיים תואם.`);
    }
  }
  if (!hasFullBreakdown && legacyBd.kids === 10 && a.wantsKids) {
    const kidsLabel: Record<string, string> = { yes: "רוצים ילדים", no: "לא רוצים ילדים", open: "פתוחים לאפשרות" };
    parts.push(`שניהם ${kidsLabel[a.wantsKids] || a.wantsKids}.`);
  }
  if (!hasFullBreakdown && legacyBd.city === 10 && a.city) parts.push(`שניהם מ${a.city}.`);
  if (parts.length === 0) return `ראיתי פוטנציאל אמיתי בין ${a.firstName} ל-${b.firstName} על בסיס מספר פרמטרים.`;
  return `בחרתי לחבר ביניכם כי: ${parts.join(" ")} ציון תאימות כולל: ${breakdown.total}%.`;
}

export function selectFreshCandidatesForRerun<T extends {
  candidate: { id: number };
  breakdown: { total: number };
  candidateAnswers: unknown[];
}>(
  allScored: T[],
  existingCandidateIds: Set<number>,
  limit = 6,
): T[] {
  const freshWithAnswers = allScored.filter(({ candidate, candidateAnswers, breakdown }) =>
    !existingCandidateIds.has(candidate.id) && candidateAnswers.length > 0 && breakdown.total > 0
  );
  const preferred = freshWithAnswers.filter(({ breakdown }) => breakdown.total >= 45).slice(0, limit);
  if (preferred.length > 0) return preferred;
  const fallback = freshWithAnswers.filter(({ breakdown }) => breakdown.total >= 30).slice(0, limit);
  return fallback;
}

export async function generateMatchesForSingle(singleId: number, gender: "female" | "male") {
  const db = await getDb();
  if (!db) return;

  const [mySingle] = await db.select().from(singles).where(eq(singles.id, singleId));
  if (!mySingle || !hasRegularMatchingAccess(mySingle)) return;

  // Respect seekingGender: if not set, default to opposite gender
  const seekingGender = mySingle.seekingGender ?? (gender === "female" ? "male" : "female");

  const candidates = await db
    .select()
    .from(singles)
    .where(and(
      seekingGender === "any"
        ? sql`1=1`
        : eq(singles.gender, seekingGender as "female" | "male"),
      eq(singles.isActive, true),
      eq(singles.isPaid, true),
      regularMatchingAccessSql(),
      ne(singles.id, singleId)
    ));

  // Filter: candidate must also be seeking this person's gender
  const compatibleCandidates = candidates.filter((c: SingleRow) =>
    !c.seekingGender || c.seekingGender === "any" || c.seekingGender === gender
  );

  // Load questionnaire answers for mySingle and all candidates
  const myAnswerRow = await db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleId)).limit(1);
  const myAnswers: MatchAnswer[] = myAnswerRow[0] ? JSON.parse(myAnswerRow[0].answersJson) : [];

  const candidateIds = compatibleCandidates.map((c: SingleRow) => c.id);
  const candidateAnswerRows = candidateIds.length > 0
    ? await db.select().from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, candidateIds))
    : [];
  const answersMap = new Map(candidateAnswerRows.map(r => [r.singleId, JSON.parse(r.answersJson) as MatchAnswer[]]));

  const existingMatches = await db.select().from(matches).where(or(
    eq(matches.singleAId, singleId),
    eq(matches.singleBId, singleId),
    eq(matches.singleId, singleId),
    eq(matches.matchedSingleId, singleId),
  ));
  const existingCandidateIds = new Set<number>();
  for (const existingMatch of existingMatches) {
    if (isInvalidMatchPlaceholder(existingMatch)) continue;
    for (const relatedId of [
      existingMatch.singleAId,
      existingMatch.singleBId,
      existingMatch.singleId,
      existingMatch.matchedSingleId,
    ]) {
      if (relatedId && relatedId !== singleId) existingCandidateIds.add(relatedId);
    }
  }

  // Use computeFullScore (v6.0 algorithm, 0-100 per dimension)
  const allScored = compatibleCandidates
    .map((c: SingleRow) => {
      const candidateAnswers = answersMap.get(c.id) ?? [];
      const breakdown = computeFullScore(mySingle as any, c as any, myAnswers, candidateAnswers);
      return { candidate: c, breakdown, candidateAnswers };
    })
    .sort((a, b) => b.breakdown.total - a.breakdown.total);

  // Exclude every pair already present before slicing, so a rerun really adds up to
  // six fresh options instead of repeatedly selecting top-ranked duplicates.
  const scored = selectFreshCandidatesForRerun(allScored, existingCandidateIds, 6);

  for (const { candidate, breakdown, candidateAnswers } of scored) {
    // Skip if a match already exists (including rejected) — never re-propose a rejected pair
    const [existingMatch] = await db.select().from(matches).where(
      or(
        and(eq(matches.singleAId, singleId), eq(matches.singleBId, candidate.id)),
        and(eq(matches.singleAId, candidate.id), eq(matches.singleBId, singleId))
      )
    ).limit(1);
    if (existingMatch && !isInvalidMatchPlaceholder(existingMatch)) continue;

    const explanation = await buildMatchExplanation(mySingle, candidate, breakdown, myAnswers, candidateAnswers);
    if (existingMatch) {
      // Repair an unsent failed-filter placeholder in place; never re-send a prior proposal.
      await db.update(matches).set({
        score: breakdown.total,
        scoreBreakdown: JSON.stringify(breakdown),
        autoExplanation: explanation,
        updatedAt: Date.now(),
      }).where(eq(matches.id, existingMatch.id));
      continue;
    }
    await db.insert(matches).values({
      singleId: singleId,
      matchedSingleId: candidate.id,
      singleAId: singleId,
      singleBId: candidate.id,
      score: breakdown.total,
      scoreBreakdown: JSON.stringify(breakdown),
      autoExplanation: explanation,
      status: "pending",
      updatedAt: Date.now(),
    });
  }
}

// ─── Match Email Builders ───────────────────────────────────────────────────
// buildMatchProposalEmail is now imported from emailTemplates.ts

// buildContactRevealEmail is now imported from emailTemplates.ts

// ─── App Router ───────────────────────────────────────────────────────────────
export const appRouter = router({
  personalMatchmaking: personalMatchmakingRouter,
  clickMap: clickMapRouter,
  outageRecovery: outageRecoveryRouter,
  system: systemRouter,
  serviceHealth: router({
    check: publicProcedure.query(() => getServiceHealth()),
  }),
  purchaseRecovery: purchaseRecoveryRouter,
  dashboard: dashboardRouter,
  marketingChannels: marketingChannelsRouter,
  editorialAutomation: editorialAutomationRouter,
  plusPilot: plusPilotRouter,
  matchBoost: matchBoostRouter,
  matchBoostPilot: matchBoostPilotRouter,
  operations: operationsRouter,
  testimonial: testimonialRouter,
  dailyReport: dailyReportRouter,
  controlCenter: controlCenterRouter,
  contentStudio: contentStudioRouter,
  dashboardAssistant: dashboardAssistantRouter,
  usage: usageRouter,
  courseCompass: courseCompassRouter,
  liveOctober: liveOctoberRouter,
  publicProof: router({
    approvedTestimonials: publicProcedure.query(async () => {
      const db = await getDb();
      if (!db) return [];

      const candidateMatches = await db.select({
        matchId: matches.id,
        singleAId: matches.singleAId,
        singleBId: matches.singleBId,
        notes: matches.notes,
      })
        .from(matches)
        .where(isNotNull(matches.notes))
        .orderBy(desc(matches.id))
        .limit(1000);

      const seeds = candidateMatches.flatMap(extractApprovedTestimonialSeeds);
      if (seeds.length === 0) return [];

      const personIds = Array.from(new Set(seeds.map(seed => seed.personId)));
      const people = await db.select({
        id: singles.id,
        firstName: singles.firstName,
        lastName: singles.lastName,
        photoUrl: singles.photoUrl,
      })
        .from(singles)
        .where(inArray(singles.id, personIds));

      return hydrateApprovedTestimonials(seeds, new Map(people.map(person => [person.id, person])))
        .sort((a, b) => b.submittedAt - a.submittedAt)
        .slice(0, 6);
    }),
    testimonialCreativeLibrary: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      const candidateMatches = await db.select({
        matchId: matches.id,
        singleAId: matches.singleAId,
        singleBId: matches.singleBId,
        notes: matches.notes,
      })
        .from(matches)
        .where(isNotNull(matches.notes))
        .orderBy(desc(matches.id))
        .limit(1000);
      const seeds = candidateMatches.flatMap(extractApprovedTestimonialSeeds);
      if (seeds.length === 0) return [];

      const personIds = Array.from(new Set(seeds.map(seed => seed.personId)));
      const people = await db.select({ id: singles.id, firstName: singles.firstName, lastName: singles.lastName, photoUrl: singles.photoUrl })
        .from(singles)
        .where(inArray(singles.id, personIds));
      const testimonials = hydrateApprovedTestimonials(seeds, new Map(people.map(person => [person.id, person])))
        .sort((a, b) => b.submittedAt - a.submittedAt);

      return testimonials.map(testimonial => ({
        ...testimonial,
        variants: buildApprovedTestimonialCreativeVariants(testimonial),
      }));
    }),
  }),

  auth: router({
    me: publicProcedure.query(opts => {
      // If team member is authenticated, return a synthetic user-like object
      if (!opts.ctx.user && opts.ctx.teamMember) {
        return {
          id: opts.ctx.teamMember.id,
          openId: `team_${opts.ctx.teamMember.id}`,
          name: opts.ctx.teamMember.name,
          email: opts.ctx.teamMember.email,
          role: 'admin' as const, // Grant admin-level UI access
          lastSignedIn: new Date(),
          loginMethod: 'team',
          isTeamMember: true,
        };
      }
      return opts.ctx.user;
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      // Also clear team token if present
      ctx.res.clearCookie("team_token", { path: "/" });
      return { success: true } as const;
    }),
  }),

  // ── Legacy Leads (landing page guide form) ─────────────────────────────────
  leads: router({
    submit: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        email: z.string().email(),
        phone: z.string().optional(),
        firstTouch: acquisitionInputSchema.optional(),
        utmSource: z.string().optional(),
        utmMedium: z.string().optional(),
        utmCampaign: z.string().optional(),
        utmContent: z.string().optional(),
        utmTerm: z.string().optional(),
        lang: z.enum(["he", "en"]).optional(), // "en" = US market
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        if (input.lang !== "en") await recordAcquisitionSafely(input.email, input.firstTouch);
        await db.insert(leads).values({
          name: input.name,
          email: input.email,
          phone: input.phone,
          source: input.lang === "en" ? "en_guide" : "guide", // varchar field, supports any value
          utmSource: input.utmSource,
          utmMedium: input.utmMedium,
          utmCampaign: input.utmCampaign,
          utmContent: input.utmContent,
          utmTerm: input.utmTerm,
        });
        // notifyOwner removed, lead notifications disabled
        // Insert into CRM leads for journey tracking
        const nowTs = Date.now();
        const nameParts = input.name.trim().split(" ");
        const firstName = nameParts[0];
        const lastName = nameParts.slice(1).join(" ");
        // Check if CRM lead already exists
        const existingCrm = await db.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.email, input.email)).limit(1);
        let crmLeadId: number;
        if (existingCrm.length > 0) {
          crmLeadId = existingCrm[0].id;
        } else {
          const inserted = await db.insert(crmLeads).values({
            name: input.name,
            email: input.email,
            phone: input.phone ?? undefined,
            source: "guide_form",
            status: "new_lead",
            createdAt: nowTs,
            updatedAt: nowTs,
          });
          crmLeadId = (inserted as any)[0].insertId as number;
        }
        // Route to English or Hebrew journey based on lang
        const journeyKey = input.lang === "en" ? "en_free_guide_nurture" : "free_guide_nurture";
        startJourney({
          email: input.email,
          firstName,
          lastName,
          phone: input.phone,
          gender: "female", // gender-neutral content
          journeyKey,
          leadId: crmLeadId,
        }).catch(err => console.error(`[Free Guide ${input.lang ?? "he"}] startJourney failed:`, err));
        return { success: true };
      }),

    // Paid database (₪149) - generates a personal join link and sends it via email
    submitPaidDatabase: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        email: z.string().email(),
        origin: z.string().optional(),
        firstTouch: acquisitionInputSchema.optional(),
        utmSource: z.string().optional(),
        utmMedium: z.string().optional(),
        utmCampaign: z.string().optional(),
        utmContent: z.string().optional(),
        utmTerm: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.insert(leads).values({
          name: input.name,
          email: input.email,
          source: "paid_database",
          utmSource: input.utmSource,
          utmMedium: input.utmMedium,
          utmCampaign: input.utmCampaign,
          utmContent: input.utmContent,
          utmTerm: input.utmTerm,
        }).catch(() => {});
        const origin = input.origin || "https://hilitcaspi.com";
        const now = Date.now();
        // Generate single-use join token (bound to this email, expires in 30 days)
        const joinToken = crypto.randomBytes(32).toString("hex");
        await db.insert(freeAccessTokens).values({
          token: joinToken,
          email: input.email,
          source: "paid_database",
          expiresAt: now + 30 * 24 * 60 * 60 * 1000,
          createdAt: now,
        });
        const joinUrl = `${origin}/join?free_token=${joinToken}`;
        const firstName = input.name.trim().split(" ")[0];
        await notifyOwner({
          title: "רכישת מאגר חדשה! 💛",
          content: `${input.name} (${input.email}) רכש כניסה למאגר הרווקים`,
        });
        sendEmail({
          to: { email: input.email, name: input.name },
          subject: "הקישור האישי שלך למאגר הרווקים",
          htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">ברוכים הבאים למאגר! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הקישור האישי שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחה שהחלטת להצטרף למאגר הרווקים שלי. הקישור הבא הוא אישי ומאפשר שימוש חד-פעמי בלבד.</p><div style="text-align:center;margin:32px 0;"><a href="${joinUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">מילוי השאלון המדעי</a></div><div style="background:#f0eadc;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:14px;color:#191265;font-weight:bold;margin:0 0 8px;">לפני שמתחילים:</p><ul style="font-size:14px;color:#555;margin:0;padding-right:20px;line-height:2;"><li>מומלץ למלא אותו במקום שקט ולהקדיש את הזמן</li><li>הכינו תמונה עדכונית ואמיתית</li><li>הקישור תקף ל-30 יום ולשימוש חד-פעמי בלבד</li></ul></div><p style="font-size:13px;color:#888;margin:24px 0 0;">לא ניתן להעביר את הקישור לאחרים. אם יש בעיה, כתבו לי בוואטסאפ.</p><div style="text-align:center;margin:24px 0;"><a href="https://wa.me/972552442334" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">וואטסאפ עם הילית</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת כניסה למאגר הרווקים של הילית כספי.<br><a href="https://hilitcaspi.com/unsubscribe?email=${encodeURIComponent(input.email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
        }).catch(err => console.error("[Paid Database] Email send failed:", err));
        return { success: true };
      }),

    // Paid guide (₪149) - generates a single-use free access token for matchmaking database
    submitPaidGuide: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        email: z.string().email(),
        origin: z.string().optional(),
        firstTouch: acquisitionInputSchema.optional(),
        utmSource: z.string().optional(),
        utmMedium: z.string().optional(),
        utmCampaign: z.string().optional(),
        utmContent: z.string().optional(),
        utmTerm: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await recordAcquisitionSafely(input.email, input.firstTouch);
        // Save as lead
        await db.insert(leads).values({
          name: input.name,
          email: input.email,
          source: "paid_guide",
          utmSource: input.utmSource,
          utmMedium: input.utmMedium,
          utmCampaign: input.utmCampaign,
          utmContent: input.utmContent,
          utmTerm: input.utmTerm,
        }).catch(() => {}); // ignore duplicate
        const origin = input.origin || "https://hilitcaspi.manus.space";
        const now = Date.now();

        // Generate product access token for the interactive guide (/guide/view)
        const guideToken = crypto.randomBytes(32).toString("hex");
        await db.insert(productAccessTokens).values({
          token: guideToken,
          email: input.email,
          name: input.name,
          product: "guide_149",
          expiresAt: now + 365 * 24 * 60 * 60 * 1000,
          accessCount: 0,
          createdAt: now,
        });
        const PAID_GUIDE_URL = `${origin}/guide/view?token=${guideToken}`;

        const firstName = input.name.trim().split(" ")[0];
        await notifyOwner({
          title: "רכישת מדריך חדשה! 💛",
          content: `${input.name} (${input.email}) רכשה את המדריך ב-149 שח`,
        });
        sendEmail({
          to: { email: input.email, name: input.name },
          subject: "המדריך שלך מחכה 💛",
          htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">תודה על הרכישה! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">המדריך שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחתי מאוד שרכשתם את המדריך "לבחור נכון"! בתוכו תמצאו כלים מעשיים ותרגילים שיעזרו לכם לבחור נכון בדרך לזוגיות.</p><div style="text-align:center;margin:24px 0;"><a href="${PAID_GUIDE_URL}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">פתיחת המדריך</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת את המדריך של הילית כספי.<br><a href="https://hilitcaspi.manus.space/unsubscribe?email=${encodeURIComponent(input.email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
        }).catch(err => console.error("[Paid Guide] Email send failed:", err));
        return { success: true, guideToken };
      }),
    // Send guide link to email (called from ThankYouDigital when user wants link for later access)
    sendGuideEmailLink: publicProcedure
      .input(z.object({
        email: z.string().email(),
        token: z.string().min(10),
        origin: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        // Validate token exists in productAccessTokens
        const [row] = await db.select().from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token)).limit(1);
        if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: "טוקן לא תקין" });
        const origin = input.origin || "https://hilitcaspi.com";
        const guideUrl = `${origin}/guide/view?token=${input.token}`;
        const name = row.name || "";
        const firstName = name.trim().split(" ")[0] || "שלום";
        await sendEmail({
          to: { email: input.email, name: name || input.email },
          subject: 'הקישור למדריך "לבחור נכון" 💛',
          htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">המדריך שלך מחכה 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הנה הקישור לגישה מכל מכשיר</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">הנה הקישור האישי שלך למדריך "לבחור נכון". שמרי אותו כי הוא מאפשר גישה מכל מכשיר בכל עת.</p><div style="text-align:center;margin:24px 0;"><a href="${guideUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">פתיחת המדריך</a></div><p style="font-size:14px;color:#888;margin:16px 0 0;">המדריך מיועד לעבודה לאורך מספר ימים. קחי את הזמן עם כל תרגיל.</p><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת את המדריך של הילית כספי.<br><a href="${origin}/unsubscribe?email=${encodeURIComponent(input.email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
        });
        return { success: true };
      }),
    // Course purchase (₪249) - generates access token for /course/view and sends guide bonus
    submitCourse: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        email: z.string().email(),
        origin: z.string().optional(),
        utmSource: z.string().optional(),
        utmMedium: z.string().optional(),
        utmCampaign: z.string().optional(),
        utmContent: z.string().optional(),
        utmTerm: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        // Save as lead
        await db.insert(leads).values({
          name: input.name,
          email: input.email,
          source: "paid_course",
          utmSource: input.utmSource,
          utmMedium: input.utmMedium,
          utmCampaign: input.utmCampaign,
          utmContent: input.utmContent,
          utmTerm: input.utmTerm,
        }).catch(() => {}); // ignore duplicate
        const origin = input.origin || "https://hilitcaspi.com";
        const now = Date.now();
        // Generate product access token for the course (/course/view)
        const courseToken = crypto.randomBytes(32).toString("hex");
        await db.insert(productAccessTokens).values({
          token: courseToken,
          email: input.email,
          name: input.name,
          product: "course_249",
          expiresAt: now + 365 * 24 * 60 * 60 * 1000,
          accessCount: 0,
          createdAt: now,
        });
        // Generate bonus guide token (/guide/view) - free for course buyers
        const guideToken = crypto.randomBytes(32).toString("hex");
        await db.insert(productAccessTokens).values({
          token: guideToken,
          email: input.email,
          name: input.name,
          product: "guide_149",
          expiresAt: now + 365 * 24 * 60 * 60 * 1000,
          accessCount: 0,
          createdAt: now,
        });
        const COURSE_URL = `${origin}/course/view?token=${courseToken}`;
        const GUIDE_URL = `${origin}/guide/view?token=${guideToken}`;
        const firstName = input.name.trim().split(" ")[0];
        await notifyOwner({
          title: "רכישת קורס חדשה! 🎓",
          content: `${input.name} (${input.email}) רכש/ה את הקורס ב-249 שח`,
        });
        sendEmail({
          to: { email: input.email, name: input.name },
          subject: "הקורס שלך מחכה! 🎓",
          htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">תודה על הרכישה! 🎓</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">הקורס שלך מחכה</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">שמחתי מאוד שהצטרפתם לקורס "המסע"! 5 מודולים מעשיים שיוביל אתכם מהמקום שבו אתם תקועים אל האהבה שאתם מחפשים.</p><div style="text-align:center;margin:32px 0;"><a href="${COURSE_URL}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">כניסה לקורס</a></div><div style="background:#ffe27c;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:15px;color:#191265;font-weight:bold;margin:0 0 8px;">🎁 הבונוס שלך - המדריך הדיגיטלי</p><p style="font-size:14px;color:#191265;margin:0 0 16px;">כמי שרכש/ה את הקורס, מגיע לך גם המדריך "לבחור נכון" - ללא תשלום נוסף.</p><div style="text-align:center;"><a href="${GUIDE_URL}" style="display:inline-block;background:#191265;color:#ffe27c;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">פתיחת המדריך החינמי</a></div></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי רכשת את הקורס של הילית כספי.<br><a href="${origin}/unsubscribe?email=${encodeURIComponent(input.email)}" style="color:rgba(255,255,255,0.5);">הסרה מרשימת התפוצה</a></p></div></div></body></html>`,
        }).catch(err => console.error("[Course] Email send failed:", err));
        return { success: true, courseUrl: COURSE_URL, guideUrl: GUIDE_URL };
      }),
  }),

  // ── Free Access Token validation ───────────────────────────────────────────
  freeToken: router({
    // Validate a free access token (called from /join page before showing free entry)
    // Returns the bound email so the frontend can auto-fill it: no need for user to type it
    validate: publicProcedure
      .input(z.object({ token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return { valid: false, reason: "server_error", email: null };
        const normalizedToken = normalizeFreeAccessToken(input.token);
        const [accessRow] = await db.select().from(freeAccessTokens)
          .where(sql`LOWER(TRIM(${freeAccessTokens.token})) = ${normalizedToken}`).limit(1);
        const [inviteRow] = accessRow ? [] : await db.select().from(inviteTokens)
          .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedToken}`).limit(1);
        if (accessRow?.source === "plus_subscription") {
          return { valid: false, reason: "not_found", email: null };
        }
        const validation = validateFreeAccessTokenState(accessRow ? {
          usedAt: accessRow.usedAt,
          expiresAt: accessRow.expiresAt,
          boundEmail: accessRow.email,
        } : inviteRow ? {
          usedAt: inviteRow.usedAt,
          expiresAt: inviteRow.expiresAt,
          boundEmail: inviteRow.boundEmail,
        } : null);
        if (!validation.valid) return { valid: false, reason: validation.reason, email: null };
        return { valid: true, email: accessRow?.email || inviteRow?.boundEmail || null };
      }),
    // Redeem a free access token (called when /join form is submitted with token)
    redeem: publicProcedure
      .input(z.object({ token: z.string(), email: z.string().email() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const normalizedToken = normalizeFreeAccessToken(input.token);
        const [accessRow] = await db.select().from(freeAccessTokens)
          .where(sql`LOWER(TRIM(${freeAccessTokens.token})) = ${normalizedToken}`).limit(1);
        const [inviteRow] = accessRow ? [] : await db.select().from(inviteTokens)
          .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedToken}`).limit(1);
        if (accessRow?.source === "plus_subscription") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "קישור זה אינו תקף להצטרפות למאגר. יש להשלים הרשמה רגילה למאגר" });
        }
        const validation = validateFreeAccessTokenState(accessRow ? {
          usedAt: accessRow.usedAt,
          expiresAt: accessRow.expiresAt,
          boundEmail: accessRow.email,
        } : inviteRow ? {
          usedAt: inviteRow.usedAt,
          expiresAt: inviteRow.expiresAt,
          boundEmail: inviteRow.boundEmail,
        } : null, input.email);
        if (!validation.valid) {
          const messages = {
            not_found: "קוד לא תקין",
            already_used: "קוד זה כבר נוצל",
            expired: "הקוד פג תוקף",
            email_mismatch: "הקוד שייך לכתובת מייל אחרת",
          } as const;
          throw new TRPCError({ code: "BAD_REQUEST", message: messages[validation.reason] });
        }
        const usedAt = Date.now();
        const usedByEmail = input.email.trim().toLowerCase();
        if (accessRow) {
          await db.update(freeAccessTokens).set({ usedAt, usedByEmail })
            .where(eq(freeAccessTokens.id, accessRow.id));
        } else if (inviteRow) {
          await db.update(inviteTokens).set({ usedAt, usedByEmail })
            .where(eq(inviteTokens.id, inviteRow.id));
        }
        return { success: true };
      }),
  }),

  // ── CRM ────────────────────────────────────────────────────────────────────
  crm: router({
    // Create a new CRM lead (called when user leaves contact details in DNA quiz)
    createLead: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        email: z.string().email(),
        phone: z.string().optional(),
        gender: z.enum(["female", "male"]).optional(),
        dnaType: z.enum(["leader", "romantic", "free_spirit", "anchor"]).optional(),
        quizSessionId: z.string().optional(),
        source: z.enum(["dna_quiz", "guide_form", "direct", "referral", "instagram", "podcast", "meta_lead_guide", "meta_lead_dna", "meta_lead_call", "press_article"]).optional(),
        emailMarketingConsent: z.literal(true).optional(),
        firstTouch: acquisitionInputSchema.optional(),
        utmSource: z.string().max(100).optional(),
        utmMedium: z.string().max(100).optional(),
        utmCampaign: z.string().max(200).optional(),
        utmContent: z.string().max(200).optional(),
        utmTerm: z.string().max(200).optional(),
        metaCampaignId: z.string().max(100).optional(),
        metaAdSetId: z.string().max(100).optional(),
        metaAdId: z.string().max(100).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const nowTs = Date.now();

        // Check if lead already exists for this email (upsert pattern)
        const [existingLead] = await db
          .select({ id: crmLeads.id, status: crmLeads.status, utmSource: crmLeads.utmSource, utmMedium: crmLeads.utmMedium, utmCampaign: crmLeads.utmCampaign, utmContent: crmLeads.utmContent, utmTerm: crmLeads.utmTerm, metaCampaignId: crmLeads.metaCampaignId, metaAdSetId: crmLeads.metaAdSetId, metaAdId: crmLeads.metaAdId })
          .from(crmLeads)
          .where(eq(crmLeads.email, input.email))
          .limit(1);

        let leadId: number;
        let isNew = false;

        if (existingLead) {
          // Update existing lead with latest info
          leadId = existingLead.id;
          await db.update(crmLeads).set({
            name: input.name,
            phone: input.phone ?? undefined,
            gender: input.gender ?? undefined,
            dnaType: input.dnaType ?? undefined,
            quizSessionId: input.quizSessionId ?? undefined,
            ...captureAcquisitionIfMissing(existingLead, input),
            updatedAt: nowTs,
          }).where(eq(crmLeads.id, leadId));
        } else {
          // Create new lead
          isNew = true;
          const inserted = await db.insert(crmLeads).values({
            name: input.name,
            email: input.email,
            phone: input.phone ?? undefined,
            gender: input.gender ?? undefined,
            dnaType: input.dnaType ?? undefined,
            quizSessionId: input.quizSessionId ?? undefined,
            source: input.source ?? "dna_quiz",
            utmSource: input.utmSource,
            utmMedium: input.utmMedium,
            utmCampaign: input.utmCampaign,
            utmContent: input.utmContent,
            utmTerm: input.utmTerm,
            metaCampaignId: input.metaCampaignId,
            metaAdSetId: input.metaAdSetId,
            metaAdId: input.metaAdId,
            status: "new_lead",
            createdAt: nowTs,
            updatedAt: nowTs,
          });
          leadId = (inserted as any)[0].insertId as number;
        }

        if (input.source === "dna_quiz" && input.emailMarketingConsent === true) {
          const { recordDnaEmailConsent } = await import("./dnaEmailConsent");
          await recordDnaEmailConsent({ email: input.email, confirmed: true }, db, nowTs);
        }
        await recordAcquisitionSafely(input.email, input.firstTouch);

        // notifyOwner removed, DNA lead notifications disabled

        // Start email automation journey (idempotency guard inside startJourney prevents duplicate sends)
        if (input.email && input.gender) {
          const nameParts = input.name.trim().split(" ");
          const firstName = nameParts[0];
          const lastName = nameParts.slice(1).join(" ");
          const journeyKey = getJourneyKey(input.gender, "first_step_v2");
          // Fire and forget - don't block the response
          startJourney({
            email: input.email,
            firstName,
            lastName,
            phone: input.phone,
            gender: input.gender,
            dnaType: input.dnaType,
            journeyKey,
            leadId,
          }).catch(err => console.error("[Automation] startJourney failed:", err));
        }

        // Fire GA4 generate_lead event server-side
        if (isNew) {
          ga4GenerateLead(clientIdFromEmail(input.email), input.source ?? "dna_quiz").catch(() => {});
        }

        return { leadId, success: true };
      }),

    // Get all CRM leads (admin only)
    getAll: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      return db.select().from(crmLeads).orderBy(desc(crmLeads.createdAt));
    }),

    unsubscribeMarketingEmail: teamProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [lead] = await db.select({ email: crmLeads.email })
          .from(crmLeads).where(eq(crmLeads.id, input.id)).limit(1);
        if (!lead) throw new TRPCError({ code: "NOT_FOUND", message: "הליד לא נמצא" });
        const removed = await applyEmailUnsubscribe({ email: lead.email, source: "admin_crm" });
        if (!removed) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "ההסרה לא נשמרה" });
        const brevoStatus = await blacklistBrevoContactEmail(lead.email);
        return { success: true, brevoSynced: brevoStatus !== "failed" };
      }),

    // Get leads that need follow-up (48h+ with no purchase, not yet flagged)
    getNeedingFollowup: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      const cutoff = Date.now() - 48 * 60 * 60 * 1000;
      return db
        .select()
        .from(crmLeads)
        .where(
          and(
            eq(crmLeads.status, "new_lead"),
            lt(crmLeads.createdAt, cutoff),
            isNull(crmLeads.followupFlaggedAt)
          )
        )
        .orderBy(crmLeads.createdAt);
    }),

    // Update lead status
    updateStatus: teamProcedure
      .input(z.object({
        id: z.number(),
        status: z.enum([
          "new_lead",
          "needs_followup",
          "call_scheduled",
          "call_done",
          "client_database",
          "client_guide",
          "client_course",
          "client_coaching",
          "not_relevant",
        ]),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(crmLeads).set({ status: input.status, updatedAt: Date.now() }).where(eq(crmLeads.id, input.id));

        // Trigger automation journey on status transitions
        const [lead] = await db.select().from(crmLeads).where(eq(crmLeads.id, input.id)).limit(1);
        if (lead && lead.email && lead.gender) {
          const nameParts = (lead.name ?? "").trim().split(" ");
          const firstName = nameParts[0];
          const lastName = nameParts.slice(1).join(" ");
          let journeyType: "first_step" | "guide" | "matchmaking" | "matchmaking_welcome" | "transformation" | "course" | null = null;

          if (input.status === "client_guide") journeyType = "guide";
          else if (input.status === "client_database") journeyType = "matchmaking_welcome";
          else if (input.status === "client_course") journeyType = "course";
          else if (input.status === "call_done") journeyType = "transformation";

          if (journeyType) {
            const journeyKey = getJourneyKey(lead.gender, journeyType);
            startJourney({
              email: lead.email,
              firstName,
              lastName,
              phone: lead.phone ?? undefined,
              gender: lead.gender,
              dnaType: lead.dnaType ?? undefined,
              journeyKey,
              leadId: lead.id,
            }).catch(err => console.error("[Automation] Journey trigger failed:", err));
          }
        }

        return { success: true };
      }),

    // Update lead notes
    updateNotes: teamProcedure
      .input(z.object({ id: z.number(), notes: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(crmLeads).set({ notes: input.notes }).where(eq(crmLeads.id, input.id));
        return { success: true };
      }),

    // Update lead contact fields (inline editing from CRM card)
    updateLead: teamProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(1).optional(),
        email: z.string().email().optional(),
        phone: z.string().optional(),
        gender: z.enum(["female", "male"]).optional().nullable(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { id, ...fields } = input;
        const updateData: Record<string, unknown> = { updatedAt: Date.now() };
        if (fields.name !== undefined) updateData.name = fields.name;
        if (fields.email !== undefined) updateData.email = fields.email;
        if (fields.phone !== undefined) updateData.phone = fields.phone;
        if (fields.gender !== undefined) updateData.gender = fields.gender;
        if (fields.notes !== undefined) updateData.notes = fields.notes;
        await db.update(crmLeads).set(updateData as any).where(eq(crmLeads.id, id));
        return { success: true };
      }),

    // Schedule a meeting
    scheduleMeeting: teamProcedure
      .input(z.object({
        id: z.number(),
        meetingAt: z.date(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(crmLeads).set({
          meetingAt: input.meetingAt,
          status: "call_scheduled",
          meetingReminder1Sent: false,
          meetingReminder2Sent: false,
        }).where(eq(crmLeads.id, input.id));
        return { success: true };
      }),

    // Get upcoming meetings (next 7 days)
    getUpcomingMeetings: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      const now = new Date();
      const weekAhead = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      return db
        .select()
        .from(crmLeads)
        .where(
          and(
            eq(crmLeads.status, "call_scheduled"),
            sql`${crmLeads.meetingAt} >= ${now}`,
            sql`${crmLeads.meetingAt} <= ${weekAhead}`
          )
        )
        .orderBy(crmLeads.meetingAt);
    }),

    // Flag leads for follow-up (run periodically or manually)
    flagForFollowup: teamProcedure.mutation(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const cutoff = Date.now() - 48 * 60 * 60 * 1000;
      const staleLeads = await db
        .select()
        .from(crmLeads)
        .where(
          and(
            eq(crmLeads.status, "new_lead"),
            lt(crmLeads.createdAt, cutoff),
            isNull(crmLeads.followupFlaggedAt)
          )
        );

      for (const lead of staleLeads) {
        await db.update(crmLeads)
          .set({ status: "needs_followup", followupFlaggedAt: new Date() })
          .where(eq(crmLeads.id, lead.id));

        // notifyOwner removed, follow-up notifications disabled
      }

      return { flagged: staleLeads.length };
    }),

    // Get CRM stats
    getStats: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return {};

      const statuses = [
        "new_lead", "needs_followup", "call_scheduled", "call_done",
        "client_database", "client_guide", "client_course", "client_coaching", "not_relevant"
      ] as const;

      const counts: Record<string, number> = {};
      for (const status of statuses) {
        const [row] = await db
          .select({ count: sql<number>`count(*)` })
          .from(crmLeads)
          .where(eq(crmLeads.status, status));
        counts[status] = Number(row?.count ?? 0);
      }

      // WhatsApp group click stats by source
      const waRows = await db.execute(
        sql`SELECT source, COUNT(*) as cnt FROM wa_clicks GROUP BY source`
      ) as any;
      const waStats: Record<string, number> = {};
      const waRowsArr = Array.isArray(waRows[0]) ? waRows[0] : waRows;
      for (const r of waRowsArr) {
        if (r && r.source) waStats[r.source] = Number(r.cnt ?? 0);
      }

      // Purchase stats by product and UTM source
      // Database product: read from singles table (UTM saved at registration time)
      // Other products (guide, course, coaching, session, live): read from crm_leads
      const purchaseRowsDb = await db.execute(
        sql`SELECT 'database' as product, utm_source, utm_campaign, COUNT(*) as cnt FROM singles WHERE is_paid = 1 GROUP BY utm_source, utm_campaign ORDER BY cnt DESC`
      ) as any;
      const purchaseRowsCrm = await db.execute(
        sql`SELECT product, utm_source, utm_campaign, COUNT(*) as cnt FROM crm_leads WHERE product IS NOT NULL AND product != 'database' GROUP BY product, utm_source, utm_campaign ORDER BY product, cnt DESC`
      ) as any;
      const purchaseRowsArr = [
        ...(Array.isArray(purchaseRowsDb[0]) ? purchaseRowsDb[0] : purchaseRowsDb),
        ...(Array.isArray(purchaseRowsCrm[0]) ? purchaseRowsCrm[0] : purchaseRowsCrm),
      ];
      const purchaseStats: Array<{ product: string; utmSource: string | null; utmCampaign: string | null; count: number }> = [];
      for (const r of purchaseRowsArr) {
        if (r && r.product) {
          purchaseStats.push({
            product: r.product,
            utmSource: r.utm_source || null,
            utmCampaign: r.utm_campaign || null,
            count: Number(r.cnt ?? 0),
          });
        }
      }

      // Calendly click stats by source and page
      const calendlyRows = await db.execute(
        sql`SELECT utm_source, utm_campaign, page, COUNT(*) as cnt FROM analytics_events WHERE event_type = 'calendly_click' GROUP BY utm_source, utm_campaign, page ORDER BY cnt DESC`
      ) as any;
      const calendlyRowsArr = Array.isArray(calendlyRows[0]) ? calendlyRows[0] : calendlyRows;
      const calendlyStats: Array<{ utmSource: string | null; utmCampaign: string | null; page: string | null; count: number }> = [];
      for (const r of calendlyRowsArr) {
        calendlyStats.push({
          utmSource: r.utm_source || null,
          utmCampaign: r.utm_campaign || null,
          page: r.page || null,
          count: Number(r.cnt ?? 0),
        });
      }

      return { ...counts, waStats, purchaseStats, calendlyStats };
    }),

    // Get full journey for a single lead (emails sent, DNA quiz, singles profile)
    getLeadJourney: teamProcedure
      .input(z.object({ leadId: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // Get the lead
        const [lead] = await db.select().from(crmLeads).where(eq(crmLeads.id, input.leadId)).limit(1);
        if (!lead) throw new TRPCError({ code: "NOT_FOUND" });

        // Get emails sent to this lead
        const emails = await db
          .select()
          .from(emailLog)
          .where(eq(emailLog.recipientEmail, lead.email))
          .orderBy(desc(emailLog.createdAt));

        // Get singles profile (if they joined the database) - needed for DNA lookup fallback
        const [singleProfile] = await db.select().from(singles)
          .where(eq(singles.email, lead.email)).limit(1);

        // Get DNA quiz result: first by quizSessionId, then by singleId (for singles who registered directly)
        let dnaResult = null;
        if (lead.quizSessionId) {
          const [quiz] = await db.select().from(dnaQuizResults)
            .where(eq(dnaQuizResults.sessionId, lead.quizSessionId)).limit(1);
          dnaResult = quiz ?? null;
        }
        // Fallback: look up by singleId if profile exists and no quiz found yet
        if (!dnaResult && singleProfile) {
          const [quiz] = await db.select().from(dnaQuizResults)
            .where(eq(dnaQuizResults.singleId, singleProfile.id)).limit(1);
          dnaResult = quiz ?? null;
        }

         // Get free access tokens
        const tokens = await db.select().from(freeAccessTokens)
          .where(eq(freeAccessTokens.email, lead.email));
        // Get scientific questionnaire answers (matchmakingAnswers) if they registered
        let scientificAnswers = null;
        if (singleProfile) {
          const [answers] = await db.select().from(matchmakingAnswers)
            .where(eq(matchmakingAnswers.singleId, singleProfile.id)).limit(1);
          scientificAnswers = answers ?? null;
        }

        // Get purchased products
        const purchasedProducts = await db.select().from(productAccessTokens)
          .where(eq(productAccessTokens.email, lead.email))
          .orderBy(desc(productAccessTokens.createdAt));

        // Derive journeys from email history
        const nowMs = Date.now();
        type JourneyEntry = { journeyKey: string; startedAt: number; nextEmailAt: number | null; emailsSent: number; totalEmails: number; lastEmailSubject: string; };
        const journeyMap: Record<string, JourneyEntry> = {};
        for (const e of emails) {
          const key = e.journeyKey;
          if (!journeyMap[key]) {
            journeyMap[key] = { journeyKey: key, startedAt: e.createdAt ?? nowMs, nextEmailAt: null, emailsSent: 0, totalEmails: 0, lastEmailSubject: '' };
          }
          const entry = journeyMap[key];
          entry.totalEmails++;
          if (e.status === 'sent') { entry.emailsSent++; entry.lastEmailSubject = e.subject; }
          if (e.status === 'pending' && e.scheduledAt && e.scheduledAt > nowMs) {
            if (entry.nextEmailAt === null || e.scheduledAt < entry.nextEmailAt) entry.nextEmailAt = e.scheduledAt;
          }
        }
        const activeJourneys = Object.values(journeyMap).sort((a, b) => b.startedAt - a.startedAt);

        return {
          lead,
          emails,
          dnaResult: dnaResult ?? null,
          singleProfile: singleProfile ?? null,
          freeTokens: tokens,
          scientificAnswers,
          purchasedProducts,
          activeJourneys,
        };
      }),
  }),

  // ── DNA Quizz ───────────────────────────────────────────────────────────────
  dnaQuiz: router({
    submit: publicProcedure
      .input(
        z.object({
          sessionId: z.string(),
          gender: z.enum(["female", "male"]).optional(),
          answers: z.array(z.number().min(1).max(5)).length(20),
          // tiebreaker: the DNA type key chosen by the user when scores are tied
          tiebreaker: z.enum(["leader", "romantic", "free_spirit", "anchor"]).optional(),
          // UTM tracking fields
          utmSource: z.string().max(100).optional(),
          utmMedium: z.string().max(100).optional(),
          utmCampaign: z.string().max(200).optional(),
          utmContent: z.string().max(200).optional(),
          utmTerm: z.string().max(200).optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const groupScores = {
          leader:      input.answers.slice(0, 5).reduce((s, v) => s + v, 0),
          romantic:    input.answers.slice(5, 10).reduce((s, v) => s + v, 0),
          free_spirit: input.answers.slice(10, 15).reduce((s, v) => s + v, 0),
          anchor:      input.answers.slice(15, 20).reduce((s, v) => s + v, 0),
        };

        type DnaKey = "leader" | "romantic" | "free_spirit" | "anchor";
        const maxScore = Math.max(...Object.values(groupScores));
        // Only exact ties trigger tiebreaker (same score)
        const topTypes = (Object.keys(groupScores) as DnaKey[]).filter(
          (k) => groupScores[k] === maxScore
        );

        // If the user answered the tiebreaker and it's among the top types, use it
        let dnaType: DnaKey;
        if (input.tiebreaker && topTypes.includes(input.tiebreaker)) {
          dnaType = input.tiebreaker;
        } else {
          // Fallback: pick the highest scorer; break ties by fixed order
          const tiebreakOrder = ["leader", "anchor", "romantic", "free_spirit"] as const;
          dnaType = tiebreakOrder.reduce((best, type) =>
            groupScores[type as DnaKey] > groupScores[best as DnaKey] ? type : best
          ) as DnaKey;
        }

        await db.insert(dnaQuizResults).values({
          sessionId: input.sessionId,
          gender: input.gender,
          dnaType,
          scores: JSON.stringify(groupScores),
          answers: JSON.stringify(input.answers),
          utmSource: input.utmSource ?? null,
          utmMedium: input.utmMedium ?? null,
          utmCampaign: input.utmCampaign ?? null,
          utmContent: input.utmContent ?? null,
          utmTerm: input.utmTerm ?? null,
        });

        // notifyOwner removed, DNA quiz completion notifications disabled
        const [lead] = await db.select().from(crmLeads)
          .where(eq(crmLeads.quizSessionId, input.sessionId))
          .limit(1);
        const feedback = lead?.email ? await ensurePositiveFeedbackRequest({
          requestKey: buildFeedbackRequestKey({ touchpoint: "dna_result", subjectId: input.sessionId, contactId: lead.id }),
          touchpoint: "dna_result",
          deliveryChannel: "onsite",
          proofType: "product",
          sourceType: "dna",
          contactName: lead.name,
          contactEmail: lead.email,
          contactPhone: lead.phone,
          crmLeadId: lead.id,
          sourceSnapshot: { dnaType },
        }) : null;

        return { dnaType, scores: groupScores, feedbackUrl: feedback?.feedbackUrl ?? null };
      }),

    markConverted: publicProcedure
      .input(z.object({ sessionId: z.string(), singleId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { success: false };
        await db
          .update(dnaQuizResults)
          .set({ convertedToRegistration: true, singleId: input.singleId })
          .where(eq(dnaQuizResults.sessionId, input.sessionId));

        // Reverse linkage: if the single has no dnaType, fill it from the quiz result
        const [quizRow] = await db.select({ dnaType: dnaQuizResults.dnaType })
          .from(dnaQuizResults)
          .where(eq(dnaQuizResults.sessionId, input.sessionId))
          .limit(1);
        if (quizRow?.dnaType) {
          const [single] = await db.select({ dnaType: singles.dnaType })
            .from(singles)
            .where(eq(singles.id, input.singleId))
            .limit(1);
          if (single && !single.dnaType) {
            await db.update(singles)
              .set({ dnaType: quizRow.dnaType, updatedAt: Date.now() })
              .where(eq(singles.id, input.singleId));
            console.log(`[markConverted] Reverse-linked dnaType=${quizRow.dnaType} to single id=${input.singleId}`);
          }
        }

        return { success: true };
      }),
  }),

  // ── Singles / Profiles ─────────────────────────────────────────────────────
  singles: router({
    register: publicProcedure
      .input(
        z.object({
          firstName: z.string().min(1),
          lastName: z.string().optional(),
          gender: z.enum(["female", "male"]),
          seekingGender: z.enum(["female", "male", "any"]).optional(),
          age: z.number().min(18).max(80),
          birthDate: z.string().optional(),
          city: z.string().min(1),
          phone: z.string().transform((value, ctx) => {
            const normalized = normalizeIsraeliPhone(value);
            if (!normalized) {
              ctx.addIssue({ code: z.ZodIssueCode.custom, message: "יש להזין מספר טלפון ישראלי תקין" });
              return z.NEVER;
            }
            return normalized;
          }),
          email: z.string().email(),
          height: z.number().min(100).max(250).optional(),
          education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).optional(),
          religiosity: z.enum(["secular", "traditional", "religious", "orthodox", "datlash"]).optional(),
          religiosityOrigin: z.enum(["cultural", "halachic"]).optional(),
          shomerShabbat: z.boolean().optional(),
          occupation: z.string().optional(),
          about: z.string().optional(),
          interests: z.string().optional(),
          maritalStatus: z.enum(["single", "divorced", "widowed"]).optional(),
          hasKids: z.boolean().optional(),
          numKids: z.number().optional(),
          wantsKids: z.enum(["yes", "no", "open"]).optional(),
          dnaType: z.enum(["leader", "romantic", "free_spirit", "anchor"]).optional(),
          dnaSessionId: z.string().optional(),
          minAgePreference: z.number().optional(),
          maxAgePreference: z.number().optional(),
          minHeightPreference: z.number().optional(),
          maxHeightPreference: z.number().optional(),
          religiosityPreference: z.string().optional(),
          acceptsKids: z.enum(["yes", "no", "open"]).optional(),
          openToPartnerWithKids: z.enum(["yes", "no", "depends_on_age"]).optional(),
          locationPreference: z.enum(["close", "anywhere"]).optional(),
          partnerDescription: z.string().optional(),
          photoBase64: z.string().optional(),
          photoMime: z.string().optional(),
          crmLeadId: z.number().optional(),
          source: z.enum(["dna_quiz", "guide_form", "direct", "referral", "instagram", "podcast", "meta_lead_guide", "meta_lead_dna", "meta_lead_call", "press_article"]).optional(),
          firstTouch: acquisitionInputSchema.optional(),
          utmSource: z.string().optional(),
          utmMedium: z.string().optional(),
          utmCampaign: z.string().optional(),
          utmContent: z.string().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        let photoUrl: string | undefined;
        if (input.photoBase64 && input.photoMime) {
          const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, "");
          const buffer = Buffer.from(base64Data, "base64");
          const ext = input.photoMime.split("/")[1] || "jpg";
          const key = `singles/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
          const result = await storagePut(key, buffer, input.photoMime);
          photoUrl = result.url;
        }

        await recordAcquisitionSafely(input.email, input.firstTouch);
        const inserted = await db.insert(singles).values({
          firstName: input.firstName,
          lastName: input.lastName,
          gender: input.gender,
          seekingGender: input.seekingGender ?? (input.gender === "female" ? "male" : "female"),
          age: input.birthDate ? Math.floor((Date.now() - new Date(input.birthDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000)) : (input.age ?? 0),
          birthDate: input.birthDate || null,
          city: input.city,
          phone: input.phone,
          email: input.email,
          height: input.height,
          education: input.education,
          religiosity: input.religiosity,
          religiosityOrigin: input.religiosityOrigin,
          shomerShabbat: input.shomerShabbat,
          occupation: input.occupation,
          about: input.about,
          interests: input.interests,
          maritalStatus: input.maritalStatus,
          hasKids: input.hasKids ?? false,
          numKids: input.numKids ?? 0,
          wantsKids: input.wantsKids,
          dnaType: input.dnaType,
          minAgePreference: input.minAgePreference,
          maxAgePreference: input.maxAgePreference,
          minHeightPreference: input.minHeightPreference,
          maxHeightPreference: input.maxHeightPreference,
          religiosityPreference: input.religiosityPreference,
          acceptsKids: input.acceptsKids === "yes" ? true : input.acceptsKids === "no" ? false : null,
          openToPartnerWithKids: input.openToPartnerWithKids,
          locationPreference: input.locationPreference,
          partnerDescription: input.partnerDescription,
          photoUrl,
          registrationSource: input.source ?? null,
          utmSource: input.utmSource ?? null,
          utmMedium: input.utmMedium ?? null,
          utmCampaign: input.utmCampaign ?? null,
          utmContent: input.utmContent ?? null,
          isActive: true,
          isSeed: false,
          isPaid: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });

        const newSingleId = (inserted as any)[0].insertId as number;

        // Mark DNA quiz session as converted
        if (input.dnaSessionId) {
          await db
            .update(dnaQuizResults)
            .set({ convertedToRegistration: true, singleId: newSingleId })
            .where(eq(dnaQuizResults.sessionId, input.dnaSessionId));
        }

        // Auto-link DNA type if not provided (user may have taken quiz separately)
        if (!input.dnaType && !input.dnaSessionId) {
          const linkedDna = await autoLinkDnaType(db, newSingleId, input.email, input.phone);
          if (linkedDna) {
            // Update the dnaType in the notification below
            (input as any).dnaType = linkedDna;
          }
        }

        // Update CRM lead status to client_database
        // Try by explicit crmLeadId first, then by dnaSessionId, then by email
        let resolvedCrmLeadId = input.crmLeadId;
        if (!resolvedCrmLeadId && input.dnaSessionId) {
          const [leadBySession] = await db.select({ id: crmLeads.id })
            .from(crmLeads)
            .where(eq(crmLeads.quizSessionId, input.dnaSessionId))
            .limit(1);
          if (leadBySession) resolvedCrmLeadId = leadBySession.id;
        }
        if (!resolvedCrmLeadId) {
          const [leadByEmail] = await db.select({ id: crmLeads.id })
            .from(crmLeads)
            .where(eq(crmLeads.email, input.email))
            .orderBy(desc(crmLeads.createdAt))
            .limit(1);
          if (leadByEmail) resolvedCrmLeadId = leadByEmail.id;
        }
        if (resolvedCrmLeadId) {
          await db.update(crmLeads)
            .set({ status: "client_database", singleId: newSingleId, product: "database", updatedAt: Date.now() })
            .where(eq(crmLeads.id, resolvedCrmLeadId));
        } else {
          // No existing CRM lead - create one automatically
          const ins2 = await db.insert(crmLeads).values({
            name: `${input.firstName} ${input.lastName || ""}`.trim(),
            email: input.email,
            phone: input.phone,
            gender: input.gender,
            dnaType: input.dnaType,
            quizSessionId: input.dnaSessionId,
            source: "direct",
            status: "client_database",
            singleId: newSingleId,
            product: "database",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          resolvedCrmLeadId = (ins2 as any)[0].insertId as number;
        }

        await generateMatchesForSingle(newSingleId, input.gender);

        await notifyOwner({
          title: "פרופיל חדש נרשם! 💎",
          content: `${input.firstName} ${input.lastName || ""} (${input.gender === "female" ? "אישה" : "גבר"}, ${input.age > 0 ? input.age : '?'}, ${input.city}) הצטרפ${input.gender === "female" ? "ה" : ""} למאגר. DNA: ${input.dnaType || "לא מולא"}`,
        });

        // Start the matchmaking_welcome journey (handles welcome email + follow-up sequence)
        // Using startJourney instead of a direct send to prevent duplicates when CRM status also triggers it
        const journeyKey = getJourneyKey(input.gender, "matchmaking_welcome");
        startJourney({
          email: input.email,
          firstName: input.firstName,
          lastName: input.lastName ?? "",
          phone: input.phone ?? undefined,
          gender: input.gender,
          dnaType: input.dnaType ?? undefined,
          journeyKey,
          leadId: resolvedCrmLeadId ?? undefined,
        }).catch(err => console.error("[Register] Welcome journey failed:", err));

        return { singleId: newSingleId, success: true };
      }),

    getMatches: publicProcedure
      .input(z.object({ singleId: z.number(), token: z.string().min(10) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return [];

        // [SECURITY] Verify ownership: the caller must present the single's own
        // questionnaireToken that matches the requested singleId. This prevents
        // IDOR enumeration by simply changing the numeric id in the URL.
        const [owner] = await db.select({ id: singles.id, token: singles.questionnaireToken })
          .from(singles)
          .where(eq(singles.id, input.singleId))
          .limit(1);
        if (!owner || !owner.token || owner.token !== input.token) {
          return [];
        }

        const myMatches = await db
          .select()
          .from(matches)
          .where(
            or(
              eq(matches.singleAId, input.singleId),
              eq(matches.singleBId, input.singleId)
            )
          )
          .orderBy(sql`${matches.score} DESC`)
          .limit(3);

        const matchedProfiles = await Promise.all(
          myMatches.map(async (m) => {
            const otherId = m.singleAId === input.singleId ? m.singleBId : m.singleAId;
            const [profile] = await db.select(customerSingleColumns).from(singles).where(eq(singles.id, otherId));
            if (!profile) return null;
            return {
              ...profile,
              matchStatus: m.status,
              matchScore: m.score ?? null,
              matchAutoExplanation: m.autoExplanation ?? null,
            };
          })
        );

        return matchedProfiles.filter(Boolean);
      }),

    // [SECURITY] singles.getById was removed. It was a public endpoint returning a
    // full profile (incl. phone/email/questionnaireToken) by sequential numeric id,
    // enabling IDOR enumeration of the whole database. It was unused by the client.
    // If an admin-only lookup is needed in the future, reintroduce it guarded by a
    // role check (teamProcedure + ctx.user.role === "admin").

    /**
     * Persist a basic profile. Paid Grow registrations first save an inactive draft;
     * payment activation and the questionnaire email remain owned by the Grow webhook.
     * The questionnaire is completed separately via /join/questionnaire?token=xxx
     */
    registerBasicProfile: publicProcedure
      .input(
        z.object({
          firstName: z.string().min(1),
          lastName: z.string().nullish(),
          gender: z.union([z.enum(["female", "male"]), z.literal("{{gender}}")]),
          seekingGender: z.enum(["female", "male", "any"]).nullish(),
          age: z.number().min(18).max(80),
          birthDate: z.string().optional(),
          city: z.string().min(1),
          phone: z.string().transform((value, ctx) => {
            const normalized = normalizeIsraeliPhone(value);
            if (!normalized) {
              ctx.addIssue({ code: z.ZodIssueCode.custom, message: "יש להזין מספר טלפון ישראלי תקין" });
              return z.NEVER;
            }
            return normalized;
          }),
          email: z.string().email(),
          height: z.number().min(100).max(250).nullish(),
          education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).nullish(),
          religiosity: z.enum(["secular", "traditional", "religious", "orthodox", "datlash"]).nullish(),
          religiosityOrigin: z.enum(["cultural", "halachic"]).nullish(),
          shomerShabbat: z.boolean().nullish(),
          occupation: z.string().nullish(),
          about: z.string().nullish(),
          interests: z.string().nullish(),
          maritalStatus: z.enum(["single", "divorced", "widowed"]).nullish(),
          hasKids: z.boolean().nullish(),
          numKids: z.number().nullish(),
          wantsKids: z.enum(["yes", "no", "open"]).nullish(),
          dnaType: z.enum(["leader", "romantic", "free_spirit", "anchor"]).nullish(),
          dnaSessionId: z.string().nullish(),
          minAgePreference: z.number().nullish(),
          maxAgePreference: z.number().nullish(),
          minHeightPreference: z.number().nullish(),
          maxHeightPreference: z.number().nullish(),
          religiosityPreference: z.string().nullish(),
          acceptsKids: z.enum(["yes", "no", "open"]).nullish(),
          openToPartnerWithKids: z.enum(["yes", "no", "depends_on_age"]).nullish(),
          locationPreference: z.enum(["close", "anywhere"]).nullish(),
          partnerDescription: z.string().nullish(),
          photoBase64: z.string().nullish(),
          photoMime: z.string().nullish(),
          origin: z.string().nullish(),
          freeToken: z.string().nullish(),
          draftToken: z.string().regex(REGISTRATION_DRAFT_TOKEN_RE).optional(),
          firstTouch: acquisitionInputSchema.optional(),
          utmSource: z.string().nullish(),
          utmMedium: z.string().nullish(),
          utmCampaign: z.string().nullish(),
          utmContent: z.string().nullish(),
          // US Market fields
          market: z.enum(["il", "us"]).nullish(),
          country: z.string().nullish(),
          usState: z.string().nullish(),
          zoomOk: z.boolean().nullish(),
          registrationSource: z.string().nullish(),
          // Consent fields
          consentMatchmaking: z.boolean().nullish(),
          consentDataSharing: z.boolean().nullish(),
          consentEmailMarketing: z.boolean().nullish(),
          deferUntilPayment: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({
          code: input.market === "us" ? "INTERNAL_SERVER_ERROR" : "SERVICE_UNAVAILABLE",
          message: input.market === "us" ? undefined : "כרגע לא ניתן לשמור את ההרשמה או לעבור לתשלום בגלל תקלה זמנית. נא לנסות שוב מאוחר יותר.",
        });

        // Normalize email and phone to match Grow webhook storage format
        const normalizedEmail = input.email.trim().toLowerCase();
        const normalizedPhone = input.phone.trim().replace(/[\s\-]/g, "");
        const normalizedRegistrationFreeToken = input.freeToken
          ? normalizeFreeAccessToken(input.freeToken)
          : null;
        let hasValidFreeToken = false;
        let hasVerifiedEmailBoundFreeToken = false;
        if (normalizedRegistrationFreeToken) {
          const [inviteRow] = await db.select().from(inviteTokens)
            .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedRegistrationFreeToken}`).limit(1);
          if (inviteRow) {
            const validation = validateFreeAccessTokenState({
              usedAt: inviteRow.usedAt,
              usedByEmail: inviteRow.usedByEmail,
              expiresAt: inviteRow.expiresAt,
              boundEmail: inviteRow.boundEmail,
            }, normalizedEmail, Date.now(), true);
            if (!validation.valid) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "קוד הגישה החינמי אינו תקף" });
            }
            hasValidFreeToken = true;
            hasVerifiedEmailBoundFreeToken = Boolean(inviteRow.boundEmail?.trim());
          } else {
            const [accessRow] = await db.select().from(freeAccessTokens)
              .where(sql`LOWER(TRIM(${freeAccessTokens.token})) = ${normalizedRegistrationFreeToken}`).limit(1);
            if (accessRow?.source === "plus_subscription") {
              throw new TRPCError({ code: "BAD_REQUEST", message: "קישור זה אינו תקף להצטרפות למאגר. יש להשלים הרשמה רגילה למאגר" });
            }
            const validation = validateFreeAccessTokenState(accessRow ? {
              usedAt: accessRow.usedAt,
              usedByEmail: accessRow.usedByEmail,
              expiresAt: accessRow.expiresAt,
              boundEmail: accessRow.email,
            } : null, normalizedEmail, Date.now(), true);
            if (!validation.valid) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "קוד הגישה החינמי אינו תקף" });
            }
            hasValidFreeToken = true;
            hasVerifiedEmailBoundFreeToken = Boolean(accessRow?.email?.trim());
          }
        }
        let resolvedGender: "female" | "male";
        if (input.gender === "{{gender}}") {
          const [leadGender] = await db.select({ gender: crmLeads.gender })
            .from(crmLeads)
            .where(sql`LOWER(TRIM(${crmLeads.email})) = ${normalizedEmail}`)
            .orderBy(desc(crmLeads.createdAt))
            .limit(1);
          if (!leadGender?.gender) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "יש לבחור מגדר לפני המעבר לתשלום" });
          }
          resolvedGender = leadGender.gender;
        } else {
          resolvedGender = input.gender;
        }
        const resolvedSeekingGender = input.gender === "{{gender}}"
          ? (resolvedGender === "female" ? "male" : "female")
          : (input.seekingGender ?? (resolvedGender === "female" ? "male" : "female"));

        const existingProfileColumns = {
          id: singles.id,
          age: singles.age,
          city: singles.city,
          email: singles.email,
          isPaid: singles.isPaid,
          isActive: singles.isActive,
          questionnaireToken: singles.questionnaireToken,
          questionnaireCompletedAt: singles.questionnaireCompletedAt,
          firstName: singles.firstName,
          birthDate: singles.birthDate,
          hasKids: singles.hasKids,
          numKids: singles.numKids,
          acceptsKids: singles.acceptsKids,
          seekingGender: singles.seekingGender,
          photoUrl: singles.photoUrl,
        };
        // A draft token identifies one intended record. Still load matching contact
        // records to reject a supplied token that collides with someone else's email
        // or phone instead of accidentally updating the wrong profile.
        const [profileByDraftToken] = input.draftToken
          ? await db.select(existingProfileColumns).from(singles)
            .where(eq(singles.questionnaireToken, input.draftToken)).limit(1)
          : [];
        const identityProfiles = await db.select(existingProfileColumns).from(singles).where(
          or(
            sql`LOWER(${singles.email}) = ${normalizedEmail}`,
            normalizedPhone.length >= 9 ? eq(singles.phone, normalizedPhone) : sql`0=1`
          )
        ).limit(2);
        const existingProfile = profileByDraftToken ?? identityProfiles[0] ?? null;
        const hasIdentityCollision = Boolean(
          profileByDraftToken
          && identityProfiles.some(profile => profile.id !== profileByDraftToken.id),
        ) || (!profileByDraftToken && identityProfiles.length > 1);

        if (existingProfile) {
          const [verifiedDnaSession] = input.dnaSessionId && DNA_SESSION_UUID_RE.test(input.dnaSessionId)
            ? await db.select({ sessionId: dnaQuizResults.sessionId, singleId: dnaQuizResults.singleId })
              .from(dnaQuizResults).where(eq(dnaQuizResults.sessionId, input.dnaSessionId)).limit(1)
            : [];
          const ownership = resolveRegistrationDraftOwnership({
            existingProfile,
            normalizedEmail,
            draftToken: input.draftToken,
            hasVerifiedFreeToken: hasVerifiedEmailBoundFreeToken,
            dnaSessionId: input.dnaSessionId,
            verifiedDnaSession,
          });
          // Email and phone locate a record for collision prevention only. They are
          // never sufficient to reveal its questionnaire token or alter it.
          if (hasIdentityCollision || !ownership.authorized) {
            throw new TRPCError({ code: "FORBIDDEN", message: "resume-required" });
          }

          if (input.market !== "us") await recordAcquisitionSafely(input.email, input.firstTouch);
          // Check if this is a skeleton record created by Grow webhook (age=0, city empty)
          const isSkeleton = existingProfile.age === 0 && (!existingProfile.city || existingProfile.city === "");
          const activatesWithFreeToken = hasValidFreeToken && !existingProfile.isPaid;
          const isUnpaidDraft = !existingProfile.isPaid && (input.deferUntilPayment === true || activatesWithFreeToken);

          if (input.deferUntilPayment && existingProfile.isPaid) {
            return {
              singleId: existingProfile.id,
              questionnaireToken: existingProfile.questionnaireToken || "",
              success: true,
              alreadyExists: true,
            };
          }

          if (isSkeleton || isUnpaidDraft) {
            // Update the skeleton record with the full profile data from the form
            console.log("[RegisterBasic] Updating Grow skeleton record id:", existingProfile.id, "for:", normalizedEmail);
            let photoUrl: string | undefined;
            const hasUploadablePhoto = Boolean(
              input.photoBase64
              && input.photoMime?.startsWith("image/")
              && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(input.photoBase64),
            );
            if (hasUploadablePhoto && input.photoBase64 && input.photoMime) {
              try {
                const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, "");
                const buffer = Buffer.from(base64Data, "base64");
                const ext = input.photoMime.split("/")[1] || "jpg";
                const key = `singles/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
                const result = await storagePut(key, buffer, input.photoMime);
                photoUrl = result.url;
              } catch (photoErr) {
                console.error("[RegisterBasic] Photo upload failed (non-blocking):", photoErr);
              }
            }
            const now = Date.now();
            await db.update(singles).set({
              firstName: input.firstName,
              lastName: input.lastName,
              gender: resolvedGender,
              seekingGender: input.seekingGender === undefined ? existingProfile.seekingGender : input.seekingGender,
              age: input.birthDate ? Math.floor((Date.now() - new Date(input.birthDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000)) : (input.age ?? 0),
              birthDate: input.birthDate === undefined ? existingProfile.birthDate : input.birthDate || null,
              city: input.city,
              phone: normalizedPhone || input.phone,
              email: normalizedEmail,
              height: input.height,
              education: input.education,
              religiosity: input.religiosity,
              religiosityOrigin: input.religiosityOrigin,
              shomerShabbat: input.shomerShabbat,
              occupation: input.occupation,
              about: input.about,
              interests: input.interests,
              maritalStatus: input.maritalStatus,
              hasKids: input.hasKids === undefined ? existingProfile.hasKids : input.hasKids,
              numKids: input.numKids === undefined ? existingProfile.numKids : input.numKids,
              wantsKids: input.wantsKids,
              dnaType: input.dnaType,
              minAgePreference: input.minAgePreference,
              maxAgePreference: input.maxAgePreference,
              minHeightPreference: input.minHeightPreference,
              maxHeightPreference: input.maxHeightPreference,
              religiosityPreference: input.religiosityPreference,
              acceptsKids: input.acceptsKids === undefined
                ? existingProfile.acceptsKids
                : input.acceptsKids === "yes" ? true : input.acceptsKids === "no" ? false : null,
              openToPartnerWithKids: input.openToPartnerWithKids,
              locationPreference: input.locationPreference,
              partnerDescription: input.partnerDescription,
              ...(photoUrl ? { photoUrl } : {}),
              // Preserve explicit service choices from the registration form when
              // upgrading a pre-payment draft or a Grow skeleton profile.
              ...(input.consentMatchmaking !== undefined && input.consentMatchmaking !== null ? { consentMatchmaking: input.consentMatchmaking } : {}),
              ...(input.consentDataSharing !== undefined && input.consentDataSharing !== null ? { consentDataSharing: input.consentDataSharing } : {}),
              ...(input.consentEmailMarketing !== undefined && input.consentEmailMarketing !== null ? { consentEmailMarketing: input.consentEmailMarketing } : {}),
              isActive: hasValidFreeToken ? true : (existingProfile.isPaid || existingProfile.isActive),
              isPaid: hasValidFreeToken ? true : existingProfile.isPaid,
              updatedAt: now,
              // Save UTM from the registration form (sessionStorage → frontend → here)
              ...(input.utmSource ? { utmSource: input.utmSource } : {}),
              ...(input.utmMedium ? { utmMedium: input.utmMedium } : {}),
              ...(input.utmCampaign ? { utmCampaign: input.utmCampaign } : {}),
              ...(input.utmContent ? { utmContent: input.utmContent } : {}),
            }).where(eq(singles.id, existingProfile.id));
            if (!input.deferUntilPayment) {
              // Draft saves before Grow must never send onboarding mail to an unpaid profile.
              const origin = input.origin || "https://hilitcaspi.com";
              const questionnaireUrl = `${origin}/join/questionnaire?token=${existingProfile.questionnaireToken}`;
              sendEmail({
                to: { email: normalizedEmail, name: input.firstName },
                subject: "השלמת הרישום למאגר הרווקים של הילית",
                htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">שלב אחד נוסף! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">השאלון המדעי מחכה לך</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${input.firstName},</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">התשלום עבר בהצלחה ופרטיך נשמרו. כדי להיכנס למאגר ולקבל התאמות, יש להשלים את השאלון המדעי.</p><div style="text-align:center;margin:32px 0;"><a href="${questionnaireUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">למילוי השאלון המדעי</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div></div></body></html>`,
              }).catch(err => console.error("[RegisterBasic] Skeleton update email failed:", err));
            }
            // notifyOwner removed — profile updated from Grow no longer sends email/push
            // Link DNA quiz session to this single (non-blocking)
            if (input.dnaSessionId) {
              db.update(dnaQuizResults)
                .set(input.deferUntilPayment
                  ? { singleId: existingProfile.id }
                  : { convertedToRegistration: true, singleId: existingProfile.id })
                .where(eq(dnaQuizResults.sessionId, input.dnaSessionId))
                .catch(err => console.error("[RegisterBasic] dnaQuizResults skeleton update failed:", err));
            }
            // Auto-link DNA type for skeleton records when dnaType/dnaSessionId are missing
            if (!input.deferUntilPayment && !input.dnaType && !input.dnaSessionId) {
              autoLinkDnaType(db, existingProfile.id, normalizedEmail, normalizedPhone)
                .then(linkedDna => {
                  if (linkedDna) console.log(`[RegisterBasic/Skeleton] Auto-linked dnaType=${linkedDna} for single id=${existingProfile.id}`);
                })
                .catch(err => console.error("[RegisterBasic/Skeleton] autoLinkDnaType failed:", err));
            }
            if (activatesWithFreeToken) {
              const [leadByEmail] = await db.select({ id: crmLeads.id })
                .from(crmLeads)
                .where(sql`LOWER(TRIM(${crmLeads.email})) = ${normalizedEmail}`)
                .orderBy(desc(crmLeads.createdAt))
                .limit(1);
              if (leadByEmail) {
                await db.update(crmLeads)
                  .set({ status: "client_database", singleId: existingProfile.id, product: "database", updatedAt: now })
                  .where(eq(crmLeads.id, leadByEmail.id));
              } else {
                await db.insert(crmLeads).values({
                  name: `${input.firstName} ${input.lastName || ""}`.trim(),
                  email: normalizedEmail,
                  phone: normalizedPhone || input.phone,
                  gender: resolvedGender,
                  dnaType: input.dnaType,
                  quizSessionId: input.dnaSessionId,
                  source: "direct",
                  status: "client_database",
                  singleId: existingProfile.id,
                  product: "database",
                  createdAt: now,
                  updatedAt: now,
                });
              }
              notifyOwner({
                title: "פרופיל חדש נרשם! (גישה חינמית) 💎",
                content: `${input.firstName} ${input.lastName || ""} נרשם למאגר עם גישה חינמית.`,
              }).catch(err => console.error("[RegisterBasic] notifyOwner failed:", err));
              ga4SignUp(clientIdFromEmail(input.email), "free_token").catch(() => {});
            }
            if (!input.deferUntilPayment) {
              await activatePendingPlusAfterRegistration({
                id: existingProfile.id,
                email: normalizedEmail,
                firstName: input.firstName,
                lastName: input.lastName || null,
                questionnaireToken: existingProfile.questionnaireToken || null,
                isPaid: activatesWithFreeToken ? true : existingProfile.isPaid,
                isActive: hasValidFreeToken ? true : (existingProfile.isPaid || existingProfile.isActive),
              });
            }
            return { singleId: existingProfile.id, questionnaireToken: existingProfile.questionnaireToken || "", success: true, alreadyExists: false };
          }

          // Already fully registered - resend questionnaire email if not yet completed
          if (!input.deferUntilPayment && !existingProfile.questionnaireCompletedAt && existingProfile.questionnaireToken) {
            const origin = input.origin || "https://hilitcaspi.com";
            const questionnaireUrl = `${origin}/join/questionnaire?token=${existingProfile.questionnaireToken}`;
            sendEmail({
              to: { email: normalizedEmail, name: existingProfile.firstName },
              subject: "קישור לשאלון המדעי - הילית כספי",
              htmlContent: `<div dir="rtl" style="font-family:Arial,sans-serif;padding:24px;color:#191265"><h2>שלום ${existingProfile.firstName},</h2><p>כבר נרשמת למאגר. הנה הקישור לשאלון המדעי:</p><p style="margin:24px 0"><a href="${questionnaireUrl}" style="background:#ffe27c;color:#191265;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">למילוי השאלון</a></p><p style="color:#888;font-size:12px">אם לא ביקשת זאת, התעלם/י מהודעה זו.</p></div>`,
            }).catch(err => console.error("[RegisterBasic] Resend email failed:", err));
          }
          if (!input.deferUntilPayment && existingProfile.isPaid && existingProfile.isActive) {
            await activatePendingPlusAfterRegistration({
              id: existingProfile.id,
              email: normalizedEmail,
              firstName: existingProfile.firstName,
              lastName: input.lastName || null,
              questionnaireToken: existingProfile.questionnaireToken || null,
              isPaid: existingProfile.isPaid,
              isActive: existingProfile.isActive,
            });
          }
          return { singleId: existingProfile.id, questionnaireToken: existingProfile.questionnaireToken || "", success: true, alreadyExists: true };
        }

        if (input.market !== "us") await recordAcquisitionSafely(input.email, input.firstTouch);
        let photoUrl: string | undefined;
        const hasUploadablePhoto = Boolean(
          input.photoBase64
          && input.photoMime?.startsWith("image/")
          && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(input.photoBase64),
        );
        if (hasUploadablePhoto && input.photoBase64 && input.photoMime) {
          try {
            const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, "");
            const buffer = Buffer.from(base64Data, "base64");
            const ext = input.photoMime.split("/")[1] || "jpg";
            const key = `singles/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
            const result = await storagePut(key, buffer, input.photoMime);
            photoUrl = result.url;
            console.log("[RegisterBasic] Photo uploaded:", photoUrl);
          } catch (photoErr) {
            console.error("[RegisterBasic] Photo upload failed (non-blocking):", photoErr);
            // Photo upload failure is non-blocking - proceed without photo
          }
        }

        // Generate unique questionnaire token
        const questionnaireToken = crypto.randomBytes(32).toString("hex");
        const now = Date.now();

        console.log("[RegisterBasic] Inserting into singles for:", input.email);
        const inserted = await db.insert(singles).values({
          firstName: input.firstName,
          lastName: input.lastName,
          gender: resolvedGender,
          seekingGender: resolvedSeekingGender,
          age: input.birthDate ? Math.floor((Date.now() - new Date(input.birthDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000)) : (input.age ?? 0),
          birthDate: input.birthDate || null,
          city: input.city,
          phone: normalizedPhone || input.phone,
          email: normalizedEmail,
          height: input.height,
          education: input.education,
          religiosity: input.religiosity,
          religiosityOrigin: input.religiosityOrigin,
          shomerShabbat: input.shomerShabbat,
          occupation: input.occupation,
          about: input.about,
          interests: input.interests,
          maritalStatus: input.maritalStatus,
          hasKids: input.hasKids ?? false,
          numKids: input.numKids ?? 0,
          wantsKids: input.wantsKids,
          dnaType: input.dnaType,
          minAgePreference: input.minAgePreference,
          maxAgePreference: input.maxAgePreference,
          minHeightPreference: input.minHeightPreference,
          maxHeightPreference: input.maxHeightPreference,
          religiosityPreference: input.religiosityPreference,
          // acceptsKids in DB is boolean (tinyint), not enum - convert accordingly
          acceptsKids: input.acceptsKids === "yes" ? true : input.acceptsKids === "no" ? false : null,
          openToPartnerWithKids: input.openToPartnerWithKids,
          locationPreference: input.locationPreference,
          partnerDescription: input.partnerDescription,
          photoUrl,
          questionnaireToken,
          registrationSource: input.registrationSource ?? "dna_quiz",
          utmSource: input.utmSource ?? null,
          utmMedium: input.utmMedium ?? null,
          utmCampaign: input.utmCampaign ?? null,
          utmContent: input.utmContent ?? null,
          // US Market fields
          market: input.market ?? "il",
          country: input.country ?? "IL",
          usState: input.usState ?? null,
          zoomOk: input.zoomOk ?? false,
          // Consent fields
          consentMatchmaking: input.consentMatchmaking ?? false,
          consentDataSharing: input.consentDataSharing ?? false,
          consentEmailMarketing: input.consentEmailMarketing ?? false,
          isActive: hasValidFreeToken, // active immediately only after a valid free token; otherwise wait for payment
          isSeed: false,
          isPaid: hasValidFreeToken, // validated free token = paid; DNA form = wait for Grow webhook
          createdAt: now,
          updatedAt: now,
        });

        const newSingleId = (inserted as any)[0].insertId as number;
        console.log("[RegisterBasic] Inserted single id:", newSingleId, "for:", input.email);

        // Mark DNA quiz session as converted (non-blocking)
        if (input.dnaSessionId) {
          db.update(dnaQuizResults)
            .set(input.deferUntilPayment
              ? { singleId: newSingleId }
              : { convertedToRegistration: true, singleId: newSingleId })
            .where(eq(dnaQuizResults.sessionId, input.dnaSessionId))
            .catch(err => console.error("[RegisterBasic] dnaQuizResults update failed:", err));
        }

        // Auto-link DNA type if not provided (user may have taken quiz separately)
        if (!input.deferUntilPayment && !input.dnaType && !input.dnaSessionId) {
          autoLinkDnaType(db, newSingleId, normalizedEmail, normalizedPhone)
            .then(linkedDna => {
              if (linkedDna) console.log(`[RegisterBasic] Auto-linked dnaType=${linkedDna} for single id=${newSingleId}`);
            })
            .catch(err => console.error("[RegisterBasic] autoLinkDnaType failed:", err));
        }

        // Link pre-payment drafts to an existing CRM/DNA lead without promoting
        // them to client_database before Grow confirms payment.
        db.select({ id: crmLeads.id })
          .from(crmLeads)
          .where(sql`LOWER(TRIM(${crmLeads.email})) = ${normalizedEmail}`)
          .orderBy(desc(crmLeads.createdAt))
          .limit(1)
          .then(async ([leadByEmail]) => {
            if (leadByEmail && input.deferUntilPayment) {
              await db.update(crmLeads)
                .set({ singleId: newSingleId, gender: resolvedGender, dnaType: input.dnaType, quizSessionId: input.dnaSessionId, updatedAt: now })
                .where(eq(crmLeads.id, leadByEmail.id));
            } else if (leadByEmail) {
              await db.update(crmLeads)
                .set({ status: "client_database", singleId: newSingleId, product: "database", updatedAt: now })
                .where(eq(crmLeads.id, leadByEmail.id));
            } else if (!input.deferUntilPayment) {
              await db.insert(crmLeads).values({
                name: `${input.firstName} ${input.lastName || ""}`.trim(),
                email: normalizedEmail,
                phone: normalizedPhone || input.phone,
                gender: resolvedGender,
                dnaType: input.dnaType,
                quizSessionId: input.dnaSessionId,
                source: "direct",
                status: "client_database",
                singleId: newSingleId,
                product: "database",
                createdAt: now,
                updatedAt: now,
              });
            }
          })
          .catch(err => console.error("[RegisterBasic] CRM lead update failed:", err));

        // Notify owner only if this is a free-token registration (paid registrations are notified by Grow webhook)
        if (hasValidFreeToken) {
          notifyOwner({
            title: "פרופיל חדש נרשם! (גישה חינמית) 💎",
            content: `${input.firstName} ${input.lastName || ""} (${input.gender === "female" ? "אישה" : "גבר"}, ${input.age > 0 ? input.age : '?'}, ${input.city}) נרשמ${input.gender === "female" ? "ה" : ""} למאגר עם גישה חינמית. DNA: ${input.dnaType || "לא מולא"}. ממתינ${input.gender === "female" ? "ה" : ""} להשלמת שאלון מדעי.`,
          }).catch(err => console.error("[RegisterBasic] notifyOwner failed:", err));
        }

        if (!input.deferUntilPayment) {
        // Send email with questionnaire link
        const origin = input.origin || "https://hilitcaspi.com";
        const questionnaireUrl = `${origin}/join/questionnaire?token=${questionnaireToken}`;
        const isF = input.gender === "female";
        const isUS = input.market === "us";
        const dnaLabel = input.dnaType ? (isF ?
          { leader: "המנהיגה המגנטת", romantic: "הרומנטית העמוקה", free_spirit: "רוח חופשית", anchor: "העוגן היציבה" }[input.dnaType] :
          { leader: "המנהיג המגנטי", romantic: "הרומנטיקן העמוק", free_spirit: "רוח חופשית", anchor: "העוגן היציב" }[input.dnaType]
        ) : null;
        const dnaLabelEn = input.dnaType ? {
          leader: "The Magnetic Leader",
          romantic: "The Deep Romantic",
          free_spirit: "The Free Spirit",
          anchor: "The Stable Anchor",
        }[input.dnaType] : null;

        if (isUS) {
          // English email for US market registrants
          const unsubLink = `${origin}/unsubscribe?email=${encodeURIComponent(input.email)}`;
          sendEmail({
            to: { email: input.email, name: input.firstName },
            subject: `${input.firstName}, one more step to complete your profile`,
            htmlContent: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><img src="https://d2xsxph8kpxj0f.cloudfront.net/310519663464075430/ByosHxKceEZVvPCNnZPjYz/hilit-profile_6821862b.jpg" alt="Hilit Caspi" style="width:60px;height:60px;border-radius:50%;object-fit:cover;border:3px solid #ffe27c;" /><h1 style="color:#ffe27c;font-size:22px;margin:12px 0 4px;">Match by Hilit</h1><p style="color:rgba(255,255,255,0.7);font-size:13px;margin:0;">Relationship Expert &amp; Matchmaker</p></div><div style="padding:40px;color:#191265;line-height:1.8;font-size:16px;"><h2 style="color:#191265;font-size:22px;margin-bottom:16px;">Hi ${input.firstName}, you are almost in!</h2>${dnaLabelEn ? `<div style="background:#f0eadc;border-radius:12px;padding:16px 20px;margin:0 0 20px;text-align:center;"><p style="font-size:13px;color:#727272;margin:0 0 4px;">Your Relationship Personality Type</p><p style="font-size:18px;font-weight:bold;color:#191265;margin:0;">${dnaLabelEn}</p></div>` : ""}<p style="margin:0 0 16px;">Your registration is confirmed. To activate your profile and start receiving match proposals, please complete the scientific questionnaire.</p><p style="margin:0 0 16px;">This questionnaire (about 15 minutes) helps me understand exactly who you are and what you truly need in a partner. The more honest you are, the better your matches will be.</p><div style="text-align:center;margin:32px 0;"><a href="${questionnaireUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">Complete My Questionnaire</a></div><div style="background:#f0eadc;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:14px;color:#191265;font-weight:bold;margin:0 0 8px;">Before you start:</p><ul style="font-size:14px;color:#555;margin:0;padding-left:20px;line-height:2;"><li>Find a quiet moment and take your time</li><li>This link is personal and single-use only</li><li>After completing it, your profile becomes active</li></ul></div><p style="font-size:13px;color:#888;margin:24px 0 0;">This link cannot be shared. If you have any issues, reach out via WhatsApp.</p><div style="text-align:center;margin:24px 0;"><a href="https://wa.me/972552442334?text=Hi%20Hilit%2C%20I%20need%20help%20with%20my%20questionnaire" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">WhatsApp Hilit</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">With love,<br>Hilit Caspi<br><span style="font-size:13px;font-weight:normal;color:#727272;">Relationship Expert &amp; Matchmaker</span></p></div><div style="background:#191265;padding:24px 40px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:4px 0;">Match by Hilit | Relationship Expert &amp; Matchmaker</p><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:4px 0;">You received this email because you registered at matchbyhilit.com.</p><p style="font-size:11px;margin-top:8px;"><a href="${unsubLink}" style="color:rgba(255,255,255,0.4);">Unsubscribe</a></p></div></div></body></html>`,
          }).catch(err => console.error("[RegisterBasic] EN Email send failed:", err));
        } else {
          // Hebrew email for Israeli market
          sendEmail({
            to: { email: input.email, name: input.firstName },
            subject: "השלמת הרישום למאגר הרווקים של הילית",
            htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">שלב אחד נוסף! 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">השאלון המדעי מחכה לך</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${input.firstName},</p>${dnaLabel ? `<div style="background:#f0eadc;border-radius:12px;padding:16px 20px;margin:0 0 20px;text-align:center;"><p style="font-size:13px;color:#727272;margin:0 0 4px;">הפרופיל הזוגי שלך</p><p style="font-size:18px;font-weight:bold;color:#191265;margin:0;">${dnaLabel}</p></div>` : ""}<p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">התשלום עבר בהצלחה ופרטיך נשמרו. כדי להיכנס למאגר ולקבל התאמות, יש להשלים את השאלון המדעי.</p><p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 24px;">השאלון כולל 15 שאלות שמאפשרות לי לבצע התאמות מדויקות יותר. מומלץ למלא אותו במקום שקט ולקחת את הזמן.</p><div style="text-align:center;margin:32px 0;"><a href="${questionnaireUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">למילוי השאלון המדעי</a></div><div style="background:#f0eadc;border-radius:12px;padding:20px 24px;margin:24px 0;"><p style="font-size:14px;color:#191265;font-weight:bold;margin:0 0 8px;">לפני שמתחילים:</p><ul style="font-size:14px;color:#555;margin:0;padding-right:20px;line-height:2;"><li>מומלץ למלא במקום שקט</li><li>הקישור אישי ולשימוש חד-פעמי בלבד</li><li>לאחר המילוי תקבל/י אישור כניסה למאגר</li></ul></div><p style="font-size:13px;color:#888;margin:24px 0 0;">לא ניתן להעביר את הקישור לאחרים. אם יש בעיה, כתוב/י לי בוואטסאפ.</p><div style="text-align:center;margin:24px 0;"><a href="https://wa.me/972552442334" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">וואטסאפ עם הילית</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי נרשמת למאגר הרווקים של הילית כספי.</p></div></div></body></html>`,
          }).catch(err => console.error("[RegisterBasic] Email send failed:", err));
        }

        // Fire GA4 sign_up event server-side
        ga4SignUp(clientIdFromEmail(input.email), hasValidFreeToken ? "free_token" : "database").catch(() => {});
        }

        if (!input.deferUntilPayment) {
          await activatePendingPlusAfterRegistration({
            id: newSingleId,
            email: normalizedEmail,
            firstName: input.firstName,
            lastName: input.lastName || null,
            questionnaireToken,
            isPaid: hasValidFreeToken,
            isActive: hasValidFreeToken,
          });
        }
        return { singleId: newSingleId, questionnaireToken, success: true };
      }),

    /**
     * Resume an unpaid registration draft by its unguessable questionnaire token.
     * Paid profiles keep using the personal-area/questionnaire flows.
     */
    getRegistrationDraftByToken: publicProcedure
      .input(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [profile] = await db.select({
          id: singles.id,
          firstName: singles.firstName,
          lastName: singles.lastName,
          gender: singles.gender,
          seekingGender: singles.seekingGender,
          age: singles.age,
          birthDate: singles.birthDate,
          city: singles.city,
          phone: singles.phone,
          email: singles.email,
          height: singles.height,
          education: singles.education,
          religiosity: singles.religiosity,
          religiosityOrigin: singles.religiosityOrigin,
          shomerShabbat: singles.shomerShabbat,
          occupation: singles.occupation,
          about: singles.about,
          interests: singles.interests,
          maritalStatus: singles.maritalStatus,
          hasKids: singles.hasKids,
          numKids: singles.numKids,
          wantsKids: singles.wantsKids,
          dnaType: singles.dnaType,
          minAgePreference: singles.minAgePreference,
          maxAgePreference: singles.maxAgePreference,
          minHeightPreference: singles.minHeightPreference,
          maxHeightPreference: singles.maxHeightPreference,
          religiosityPreference: singles.religiosityPreference,
          acceptsKids: singles.acceptsKids,
          openToPartnerWithKids: singles.openToPartnerWithKids,
          locationPreference: singles.locationPreference,
          partnerDescription: singles.partnerDescription,
          photoUrl: singles.photoUrl,
          questionnaireToken: singles.questionnaireToken,
          consentMatchmaking: singles.consentMatchmaking,
          consentDataSharing: singles.consentDataSharing,
          consentEmailMarketing: singles.consentEmailMarketing,
          utmSource: singles.utmSource,
          utmMedium: singles.utmMedium,
          utmCampaign: singles.utmCampaign,
          utmContent: singles.utmContent,
          isPaid: singles.isPaid,
        }).from(singles)
          .where(eq(singles.questionnaireToken, input.token))
          .limit(1);
        if (!profile) return null;
        if (profile.isPaid) {
          return {
            status: "already_registered" as const,
            singleId: profile.id,
            questionnaireToken: profile.questionnaireToken || "",
          };
        }
        const { isPaid: _isPaid, ...draft } = profile;
        return { status: "ready" as const, draft };
      }),

    /**
     * Personal recovery for a DNA lead who lost the join form before the draft
     * reached the server. A random v4 session is a bearer secret: never look up
     * this record by a guessable email or expose incomplete profiles publicly.
     */
    getRegistrationRecoveryBySession: publicProcedure
      .input(z.object({ sessionId: z.string().uuid() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [lead] = await db.select({
          email: crmLeads.email,
          phone: crmLeads.phone,
          name: crmLeads.name,
          gender: crmLeads.gender,
          dnaType: crmLeads.dnaType,
          createdAt: crmLeads.createdAt,
          paymentRef: crmLeads.paymentRef,
          product: crmLeads.product,
        }).from(crmLeads)
          .where(eq(crmLeads.quizSessionId, input.sessionId))
          .orderBy(desc(crmLeads.createdAt))
          .limit(1);
        if (!lead || !lead.email || !lead.phone || !lead.gender || !lead.dnaType
          || lead.createdAt < Date.now() - 30 * 24 * 60 * 60 * 1000) return null;
        const [quiz] = await db.select({ dnaType: dnaQuizResults.dnaType, sessionId: dnaQuizResults.sessionId, singleId: dnaQuizResults.singleId })
          .from(dnaQuizResults).where(eq(dnaQuizResults.sessionId, input.sessionId)).limit(1);
        if (!quiz || quiz.dnaType !== lead.dnaType) return null;

        const email = lead.email.trim().toLowerCase();
        const [payment] = await db.select({ id: completedPayments.id })
          .from(completedPayments)
          .where(and(sql`LOWER(TRIM(${completedPayments.email})) = ${email}`, eq(completedPayments.product, "database")))
          .limit(1);
        const [confirmedAttempt] = await db.select({ id: paymentLeads.id })
          .from(paymentLeads)
          .where(and(sql`LOWER(TRIM(${paymentLeads.email})) = ${email}`,
            eq(paymentLeads.product, "database"), isNotNull(paymentLeads.confirmedAt)))
          .limit(1);
        const [profile] = await db.select({
          id: singles.id, email: singles.email,
          isPaid: singles.isPaid, questionnaireToken: singles.questionnaireToken,
          age: singles.age, city: singles.city,
        }).from(singles).where(sql`LOWER(TRIM(${singles.email})) = ${email}`).limit(1);
        if (payment || confirmedAttempt || (lead.paymentRef && lead.product === "database") || profile?.isPaid) {
          return { status: "already_paid" as const };
        }
        if (profile) {
          const ownership = resolveRegistrationDraftOwnership({
            existingProfile: profile, normalizedEmail: email,
            hasVerifiedFreeToken: false, dnaSessionId: input.sessionId, verifiedDnaSession: quiz,
          });
          if (!ownership.authorized) return { status: "needs_support" as const };
          // A skeleton or a profile without a resume token must not be charged.
          if (!profile.age || !profile.city || !/^[a-f0-9]{64}$/i.test(profile.questionnaireToken || "")) {
            return { status: "needs_support" as const };
          }
          return { status: "resume" as const, token: profile.questionnaireToken! };
        }

        // Only the lead/DNA are on the server. Full join answers may still be
        // in pending_profile_payload on the *same browser*, not in this response.
        return {
          status: "recover_local" as const,
          lead: {
            email, phone: lead.phone, name: lead.name,
            gender: lead.gender, dnaType: lead.dnaType,
          },
        };
      }),

    /**
     * Get a single profile by questionnaire token (for the questionnaire page).
     */
    getByQuestionnaireToken: publicProcedure
     .input(z.object({ token: z.string() }))
     .query(async ({ input }) => {
       const db = await getDb();
       if (!db) return null;
       const [profile] = await db.select(customerSingleColumns).from(singles)
         .where(eq(singles.questionnaireToken, input.token))
         .limit(1);
       if (!profile) return null;
       // Security: only allow access to questionnaire if payment has been confirmed OR if registered via free token
       // Free token users are created with isPaid=true (set in registerBasicProfile when freeToken is provided)
       if (!profile.isPaid) {
         console.warn(`[Security] Blocked unpaid questionnaire access for single id=${profile.id} email=${profile.email}`);
         return null;
        }
        // Auto-link DNA type from CRM leads if not already set
        if (!profile.dnaType) {
          const linkedDna = await autoLinkDnaType(db, profile.id, profile.email!, profile.phone || undefined, profile.dnaType || undefined);
          if (linkedDna) {
            return { ...profile, dnaType: linkedDna };
          }
        }
        return profile;
      }),

    /**
     * Get missing fields for a single by token (for the /join/complete page).
     * Returns the user's first name and a list of missing field names.
     */
    getMissingFields: publicProcedure
      .input(z.object({ token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [profile] = await db.select().from(singles)
          .where(eq(singles.questionnaireToken, input.token))
          .limit(1);
        if (!profile) return null;
        if (!profile.isPaid) return null;

        const missingFields: string[] = [];
        if (!profile.age || profile.age === 0) missingFields.push("age");
        if (!profile.height) missingFields.push("height");
        if (!profile.city || profile.city === "") missingFields.push("city");
        if (!profile.occupation || profile.occupation === "") missingFields.push("occupation");
        if (!profile.photoUrl || profile.photoUrl === "") missingFields.push("photoUrl");
        if (!profile.lastName || profile.lastName === "") missingFields.push("lastName");

        return { firstName: profile.firstName, missingFields };
      }),

    /**
     * Update only the missing fields for a single (from /join/complete page).
     * Only updates fields that are currently empty/null.
     */
    updateMissingFields: publicProcedure
      .input(z.object({
        token: z.string(),
        age: z.number().min(18).max(80).optional(),
        height: z.number().min(100).max(250).optional(),
        city: z.string().max(100).optional(),
        occupation: z.string().max(150).optional(),
        lastName: z.string().max(100).optional(),
        photoBase64: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [profile] = await db.select().from(singles)
          .where(eq(singles.questionnaireToken, input.token))
          .limit(1);
        if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "קישור לא תקין" });
        if (!profile.isPaid) throw new TRPCError({ code: "FORBIDDEN", message: "גישה נדחתה" });

        const patchData: Record<string, any> = { updatedAt: Date.now() };

        // Only update fields that are currently missing
        if (input.age && (!profile.age || profile.age === 0)) {
          patchData.age = input.age;
        }
        if (input.height && !profile.height) {
          patchData.height = input.height;
        }
        if (input.city && (!profile.city || profile.city === "")) {
          patchData.city = input.city;
        }
        if (input.occupation && (!profile.occupation || profile.occupation === "")) {
          patchData.occupation = input.occupation;
        }
        if (input.lastName && (!profile.lastName || profile.lastName === "")) {
          patchData.lastName = input.lastName;
        }
        if (input.photoBase64 && (!profile.photoUrl || profile.photoUrl === "")) {
          try {
            const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, "");
            const buffer = Buffer.from(base64Data, "base64");
            const ext = input.photoBase64.startsWith("data:image/png") ? "png" : "jpg";
            const key = `singles-photos/single-${profile.id}-${Date.now()}.${ext}`;
            const result = await storagePut(key, buffer, ext === "png" ? "image/png" : "image/jpeg");
            patchData.photoUrl = result.url;
          } catch (photoErr) {
            console.error("[updateMissingFields] Photo upload failed:", photoErr);
          }
        }

        if (Object.keys(patchData).length > 1) {
          await db.update(singles).set(patchData).where(eq(singles.id, profile.id));
          if (profile.email && profile.questionnaireToken) {
            try {
              const { linkPersonalMatchmakingAfterQuestionnaire } = await import("./personalMatchmakingService");
              await linkPersonalMatchmakingAfterQuestionnaire({ email: profile.email, personalToken: profile.questionnaireToken });
            } catch {
              console.error("[updateMissingFields] Personal purchase linkage deferred to CRM reconciliation");
            }
          }
          await notifyRegistrationCompletionIfWatched(profile.id)
            .catch(() => console.error("[updateMissingFields] Owner registration reminder failed"));
        }

        return { success: true, updatedFields: Object.keys(patchData).filter(k => k !== "updatedAt") };
      }),

    /**
     * Complete the scientific questionnaire and activate the single in the database.
     * Called after the 15-question quiz is completed via the email link.
     */
    completeQuestionnaire: publicProcedure
      .input(z.object({
        token: z.string(),
       answers: z.array(z.object({
         qId: z.string(),
         myAnswer: z.union([z.number(), z.array(z.number())]),
         importance: z.union([z.literal(0), z.literal(1), z.literal(2)]),
       })),
       // Optional fields for skeleton records (Grow payments without profile form)
        age: z.number().finite().optional(),
        gender: z.enum(["female", "male"]).optional(),
        city: z.string().optional(),
        birthDate: z.string().optional(),
        height: z.number().min(0).max(250).optional(),
        religiosity: z.enum(["secular", "traditional", "religious", "orthodox", "datlash"]).optional(),
        education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).optional(),
        occupation: z.string().max(150).optional(),
        about: z.string().optional(),
        maritalStatus: z.enum(["single", "divorced", "widowed"]).optional(),
        photoBase64: z.string().optional(),
        // Additional fields for bundle flow
        phone: z.string().max(20).optional(),
        lastName: z.string().max(100).optional(),
        seekingGender: z.enum(["female", "male", "any"]).optional(),
        shomerShabbat: z.boolean().optional(),
        religiosityOrigin: z.enum(["cultural", "halachic"]).optional(),
        hasKids: z.boolean().optional(),
        numKids: z.number().min(0).max(15).optional(),
        wantsKids: z.enum(["yes", "no", "open"]).optional(),
        minAgePreference: z.number().finite().optional(),
        maxAgePreference: z.number().finite().optional(),
        minHeightPreference: z.number().finite().optional(),
        maxHeightPreference: z.number().finite().optional(),
        religiosityPreference: z.string().optional(),
        acceptsKids: z.enum(["yes", "no", "open"]).optional(),
        openToPartnerWithKids: z.enum(["yes", "no", "depends_on_age"]).optional(),
        locationPreference: z.enum(["close", "anywhere"]).optional(),
        partnerDescription: z.string().optional(),
        interests: z.string().optional(),
        dnaType: z.string().optional(),
        dnaSessionId: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // Find the single by token
        const [profile] = await db.select().from(singles)
          .where(eq(singles.questionnaireToken, input.token))
          .limit(1);
        if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "קישור לא תקין" });
        // Security: block questionnaire completion if payment not confirmed
        // Note: free token users are created with isPaid=true so they pass this check
        if (!profile.isPaid) {
          console.warn(`[Security] Blocked unpaid completeQuestionnaire for single id=${profile.id} email=${profile.email}`);
          throw new TRPCError({ code: "FORBIDDEN", message: "התשלום טרם אושר. אנא צרו קשר עם הילית." });
        }
        if (profile.questionnaireCompletedAt) {
          if (profile.email) {
            const { linkPersonalMatchmakingAfterQuestionnaire } = await import("./personalMatchmakingService");
            await linkPersonalMatchmakingAfterQuestionnaire({ email: profile.email, personalToken: input.token })
              .catch(() => console.error("[completeQuestionnaire] Personal purchase linkage deferred to CRM reconciliation"));
          }
          // Retry only an explicitly armed pending owner watch, never customer delivery.
          await notifyRegistrationCompletionIfWatched(profile.id)
            .catch(() => console.error("[completeQuestionnaire] Owner registration reminder failed"));
          return { singleId: profile.id, success: true, alreadyCompleted: true };
        }

        const ageFromBirthDate = input.birthDate ? calculateAgeFromBirthDate(input.birthDate) : null;
        if (input.birthDate && ageFromBirthDate === null) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "תאריך הלידה אינו תקין או שהגיל נמוך מ־18" });
        }
        const resolvedAge = ageFromBirthDate ?? input.age;
        const now = Date.now();
        // Always update personal details if provided (all users, not just skeleton records)
        {
          const patchData: Record<string, any> = { updatedAt: now };
          // Always update basic identity fields if provided
          if (resolvedAge && resolvedAge >= 18 && resolvedAge <= 120) patchData.age = resolvedAge;
          if (input.gender) patchData.gender = input.gender;
          if (input.city) patchData.city = input.city;
          if (input.birthDate) patchData.birthDate = input.birthDate;
          // Always save personal details from the details step (fixes bug where Grow-paid users lost their data)
          if (input.height && input.height >= 100 && input.height <= 250) patchData.height = input.height;
          if (input.religiosity) patchData.religiosity = input.religiosity;
          if (input.education) patchData.education = input.education;
          if (input.occupation) patchData.occupation = input.occupation;
          if (input.about) patchData.about = input.about;
          if (input.maritalStatus) patchData.maritalStatus = input.maritalStatus;
          // Additional fields from bundle flow
          if (input.phone) patchData.phone = input.phone;
          if (input.lastName) patchData.lastName = input.lastName;
          if (input.seekingGender) patchData.seekingGender = input.seekingGender;
          if (input.shomerShabbat !== undefined) patchData.shomerShabbat = input.shomerShabbat;
          if (input.religiosityOrigin) patchData.religiosityOrigin = input.religiosityOrigin;
          if (input.hasKids !== undefined) patchData.hasKids = input.hasKids;
          if (input.numKids !== undefined) patchData.numKids = input.numKids;
          if (input.wantsKids) patchData.wantsKids = input.wantsKids;
          if (input.minAgePreference && input.minAgePreference >= 18 && input.minAgePreference <= 120) patchData.minAgePreference = input.minAgePreference;
          if (input.maxAgePreference && input.maxAgePreference >= 18 && input.maxAgePreference <= 120) patchData.maxAgePreference = input.maxAgePreference;
          if (input.minHeightPreference && input.minHeightPreference >= 100 && input.minHeightPreference <= 250) patchData.minHeightPreference = input.minHeightPreference;
          if (input.maxHeightPreference && input.maxHeightPreference >= 100 && input.maxHeightPreference <= 250) patchData.maxHeightPreference = input.maxHeightPreference;
          if (input.religiosityPreference) patchData.religiosityPreference = input.religiosityPreference;
          if (input.acceptsKids) patchData.acceptsKids = input.acceptsKids === "yes" ? true : input.acceptsKids === "no" ? false : null;
          if (input.openToPartnerWithKids) patchData.openToPartnerWithKids = input.openToPartnerWithKids;
          if (input.locationPreference) patchData.locationPreference = input.locationPreference;
          if (input.partnerDescription) patchData.partnerDescription = input.partnerDescription;
          if (input.interests) patchData.interests = input.interests;
          if (input.dnaType) patchData.dnaType = input.dnaType;
          // Handle photo upload (for all users)
          if (input.photoBase64) {
            try {
              const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, "");
              const buffer = Buffer.from(base64Data, "base64");
              const ext = input.photoBase64.startsWith("data:image/png") ? "png" : "jpg";
              const key = `singles-photos/single-${profile.id}-${Date.now()}.${ext}`;
              const result = await storagePut(key, buffer, ext === "png" ? "image/png" : "image/jpeg");
              patchData.photoUrl = result.url;
              console.log("[completeQuestionnaire] Photo uploaded:", result.url);
            } catch (photoErr) {
              console.error("[completeQuestionnaire] Photo upload failed:", photoErr);
            }
          }
          // Only write to DB if there's something to update beyond updatedAt
          if (Object.keys(patchData).length > 1) {
            await db.update(singles).set(patchData).where(eq(singles.id, profile.id));
          }
        }

        // Save answers
        await db.delete(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, profile.id));
        await db.insert(matchmakingAnswers).values({
          singleId: profile.id,
          answersJson: JSON.stringify(input.answers),
          completedAt: now,
          updatedAt: now,
        });

        // Extract smoking data from the two dedicated smoking questions
        const smokingStatusAnswer = input.answers.find(a => a.qId === "q_smoking_status");
        const smokingPrefAnswer   = input.answers.find(a => a.qId === "q_smoking_pref");
        // q_smoking_status options: 0=לא מעשן/ת, 1=לעיתים, 2=מעשן/ת
        const SMOKING_STATUS_MAP: Record<number, "no" | "occasionally" | "yes"> = {
          0: "no",
          1: "occasionally",
          2: "yes",
        };
        const smokingStatus = smokingStatusAnswer && typeof smokingStatusAnswer.myAnswer === "number"
          ? SMOKING_STATUS_MAP[smokingStatusAnswer.myAnswer] ?? null
          : null;
        // q_smoking_pref options: 0=לא מפריע לי, 1=מעדיפ/ה שלא אבל לא קו אדום, 2=חיוני לי שלא (קו אדום)
        const SMOKING_PREF_MAP: Record<number, "doesnt_matter" | "occasionally_ok" | "no_smokers"> = {
          0: "doesnt_matter",
          1: "occasionally_ok",
          2: "no_smokers",
        };
        const smokingPreference = smokingPrefAnswer && typeof smokingPrefAnswer.myAnswer === "number"
          ? SMOKING_PREF_MAP[smokingPrefAnswer.myAnswer] ?? null
          : null;
        // Activate the single
        await db.update(singles)
          .set({
            isActive: true,
            questionnaireCompletedAt: now,
            updatedAt: now,
            ...(smokingStatus ? { smokingStatus } : {}),
            ...(smokingPreference ? { smokingPreference } : {}),
          })
          .where(eq(singles.id, profile.id));

        const { ensureDatabaseNowMatchTask } = await import("./databaseNowFulfillment");
        await ensureDatabaseNowMatchTask({
          singleId: profile.id,
          email: profile.email!,
          eligibleAt: now,
        }).catch(error => console.error("[completeQuestionnaire] Failed to create NOW SLA task:", error));

        // Merge input values with profile, input may have patched age/gender/city for skeleton records (Grow payments)
        const finalAge = (input.age && input.age > 0) ? input.age : profile.age;
        const finalGender = input.gender || profile.gender;
        const finalCity = input.city || profile.city;

        // Auto-link DNA type if still missing at questionnaire completion time
        if (!profile.dnaType) {
          await autoLinkDnaType(db, profile.id, profile.email!, profile.phone ?? undefined)
            .catch(err => console.error("[completeQuestionnaire] autoLinkDnaType failed:", err));
        }

        // Link only after legitimate completion and persisted photo/DNA updates.
        // The service rechecks exact token ownership and profile eligibility;
        // this does not send mail, create matches, or start the meeting clock.
        if (profile.email) {
          const { linkPersonalMatchmakingAfterQuestionnaire } = await import("./personalMatchmakingService");
          await linkPersonalMatchmakingAfterQuestionnaire({ email: profile.email, personalToken: input.token })
            .catch(() => console.error("[completeQuestionnaire] Personal purchase linkage deferred to CRM reconciliation"));
        }

        // Re-read persisted profile/photo/questionnaire/preferences after DNA linking.
        // Only an owner-created, CRM-scoped watch can cause this owner-only reminder.
        await notifyRegistrationCompletionIfWatched(profile.id)
          .catch(() => console.error("[completeQuestionnaire] Owner registration reminder failed"));

        // Generate matches and notify owner in background (fire-and-forget)
        // This avoids LLM timeout blocking the user's response
        setImmediate(async () => {
          try {
            await generateMatchesForSingle(profile.id, finalGender);
            // notifyOwner removed — questionnaire completion no longer sends email/push
          } catch (bgErr) {
            console.error("[completeQuestionnaire] Background match generation failed:", bgErr);
          }
        });
        const feedback = profile.email ? await ensurePositiveFeedbackRequest({
          requestKey: buildFeedbackRequestKey({ touchpoint: "database_complete", subjectId: profile.id, contactId: profile.id }),
          touchpoint: "database_complete",
          deliveryChannel: "onsite",
          proofType: "database",
          sourceType: "database",
          contactName: `${profile.firstName} ${profile.lastName || ""}`.trim(),
          contactEmail: profile.email,
          contactPhone: profile.phone,
          singleId: profile.id,
          sourceSnapshot: { questionnaireCompletedAt: now },
        }) : null;

        return { singleId: profile.id, success: true, alreadyCompleted: false, feedbackUrl: feedback?.feedbackUrl ?? null };
      }),

    /**
     * Get user dashboard data by email + questionnaire token.
     * Returns profile, matches, and DNA results.
     */
    getDashboard: publicProcedure
      .input(z.object({ email: z.string().email(), token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [profile] = await db.select().from(singles)
          .where(sql`LOWER(${singles.email}) = ${input.email.trim().toLowerCase()}`)
          .limit(1);
        if (!profile) return null;
        // Token is mandatory - verify it matches
        if (!input.token || profile.questionnaireToken !== input.token) return null;
        const reviewNow = Date.now();
        // Get matches
        const dashboardRows = await db.select().from(matches)
          .where(and(
            or(
              eq(matches.singleAId, profile.id),
              eq(matches.singleBId, profile.id)
            ),
            visibleMatchSql(BOOST_CANDIDATE_NOTE_MARKER),
          ))
          .orderBy(desc(matches.proposedAt), desc(matches.createdAt), desc(matches.id));
        // History remains complete, but never-sent drafts belong only to the anonymous review view.
        const myMatches = dashboardRows.filter(wasMatchProposalSent);
        const enrichedMatches = await loadPersonalDashboardMatches(db, profile.id, myMatches);
        const review = await loadPersonalDashboardReviewCandidates(db, profile, dashboardRows, reviewNow);
        const [dnaResult] = await db.select().from(dnaQuizResults)
          .where(eq(dnaQuizResults.singleId, profile.id))
          .orderBy(desc(dnaQuizResults.createdAt))
          .limit(1);
        const [plusMembership] = await db.select({
          status: plusPilotMembers.status,
          billingStatus: plusPilotMembers.billingStatus,
        }).from(plusPilotMembers).where(eq(plusPilotMembers.singleId, profile.id)).limit(1);
        return {
          profile: {
            id: profile.id,
            firstName: profile.firstName,
            lastName: profile.lastName,
            phone: profile.phone,
            gender: profile.gender,
            seekingGender: profile.seekingGender,
            age: profile.age,
            birthDate: profile.birthDate,
            height: profile.height,
            city: profile.city,
            occupation: profile.occupation,
            education: profile.education,
            religiosity: profile.religiosity,
            shomerShabbat: profile.shomerShabbat,
            maritalStatus: profile.maritalStatus,
            hasKids: profile.hasKids,
            numKids: profile.numKids,
            wantsKids: profile.wantsKids,
            acceptsKids: profile.acceptsKids,
            hasPets: profile.hasPets,
            petType: profile.petType,
            acceptsPets: profile.acceptsPets,
            locationPreference: profile.locationPreference,
            smokingStatus: profile.smokingStatus,
            smokingPreference: profile.smokingPreference,
            minAgePreference: profile.minAgePreference,
            maxAgePreference: profile.maxAgePreference,
            minHeightPreference: profile.minHeightPreference,
            maxHeightPreference: profile.maxHeightPreference,
            relationshipPace: profile.relationshipPace,
            stepParentOpenness: profile.stepParentOpenness,
            partnerDescription: profile.partnerDescription,
            about: profile.about,
            interests: profile.interests,
            photoUrl: profile.photoUrl,
            dnaType: profile.dnaType,
            isActive: profile.isActive,
            isPaid: profile.isPaid,
            consentMatchmaking: profile.consentMatchmaking,
            consentDataSharing: profile.consentDataSharing,
            questionnaireCompletedAt: profile.questionnaireCompletedAt,
            createdAt: profile.createdAt,
            email: profile.email,
            plusApproved: plusMembership?.status === "active" && plusMembership?.billingStatus === "active",
          },
          matches: enrichedMatches,
          reviewCandidates: review.reviewCandidates,
          reviewState: review.reviewState,
          dnaResult: dnaResult ? { dnaType: dnaResult.dnaType, scores: dnaResult.scores, createdAt: dnaResult.createdAt } : null,
          hasCompletedQuestionnaire: !!profile.questionnaireCompletedAt,
          questionnaireToken: profile.questionnaireToken,
        };
      }),

    /** Record interest in a currently visible anonymous initial possibility, never send or approve. */
    markReviewInterest: publicProcedure
      .input(z.object({ email: z.string().email(), token: z.string().min(16).max(128), matchId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const stale = () => new TRPCError({ code: "CONFLICT", message: "STALE" });
        const db = await getDb();
        if (!db) throw stale();
        // Exactly the dashboard's email + questionnaire-token proof, never email alone.
        const [profile] = await db.select().from(singles)
          .where(sql`LOWER(${singles.email}) = ${input.email.trim().toLowerCase()}`)
          .limit(1);
        if (!profile || !input.token || profile.questionnaireToken !== input.token) throw stale();
        const reviewNow = Date.now();
        const myMatches = await db.select().from(matches).where(or(
          eq(matches.singleAId, profile.id), eq(matches.singleBId, profile.id),
        ));
        // Recompute the selected two with fresh profiles, answers, and all current blockers.
        const review = await loadPersonalDashboardReviewCandidates(db, profile, myMatches, reviewNow);
        if (!review.reviewCandidates.some(candidate => candidate.matchId === input.matchId)) throw stale();
        const saved = await saveRegularReviewInterest(db, input.matchId, profile.id);
        return { success: true as const, interested: true as const, interestAt: saved.createdAt,
          alreadyInterested: saved.alreadyInterested };
      }),

    /** Restore essential email only after the member requests it in the authenticated personal area. */
    resumeEssentialEmails: publicProcedure
      .input(z.object({
        email: z.string().trim().email().max(320),
        token: z.string().min(16).max(128),
        explicitConsent: z.literal(true),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לעדכן כרגע" });
        const normalizedEmail = input.email.trim().toLowerCase();
        const [member] = await db.select({ email: singles.email }).from(singles).where(and(
          sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`,
          eq(singles.questionnaireToken, input.token),
          eq(singles.isPaid, true),
          eq(singles.isActive, true),
        )).limit(1);
        if (!member?.email || isPermanentlyBlockedEmail(member.email)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "לא ניתן לעדכן את ההעדפה מהקישור הזה" });
        }

        // Record a first-party consent before requesting a change at the provider.
        // Never update consentEmailMarketing or crmLeads.emailUnsubscribed here.
        await db.insert(analyticsEvents).values({
          eventType: "button_click", email: normalizedEmail,
          page: "/my-profile/essential-email-opt-in",
          metadata: JSON.stringify({ version: 1, scope: "access_and_matches", action: "explicit_request" }),
          createdAt: Date.now(),
        });
        const result = await resumeTransactionalEmail(member.email);
        if (result === "failed") {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא הצלחנו לעדכן כרגע. אפשר לנסות שוב מאוחר יותר." });
        }
        return { success: true as const };
      }),

    /** Request a stored-draft continuation link without returning account data. */
    sendRegistrationResumeLink: publicProcedure
      .input(z.object({ email: z.string().trim().email().max(320) }))
      .mutation(({ input }) => requestRegistrationResumeLink(input)),

    /**
     * Send a magic link to the user's email for dashboard access.
     */
    sendDashboardLink: publicProcedure
      .input(z.object({ email: z.string().trim().email().max(320), origin: z.string().optional() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לשלוח קישור כרגע" });
        const normalizedEmail = input.email.trim().toLowerCase();
        const [profile] = await db.select().from(singles)
          .where(sql`LOWER(${singles.email}) = ${normalizedEmail}`)
          .limit(1);
        const genericResult = { success: true } as const;
        if (!profile?.isActive || !profile.isPaid) return genericResult;

        const now = Date.now();
        const [recentRequest] = await db.select({ id: analyticsEvents.id }).from(analyticsEvents).where(and(
          eq(analyticsEvents.eventType, "button_click"),
          eq(analyticsEvents.email, normalizedEmail),
          eq(analyticsEvents.page, "/my-profile/login-link"),
          gt(analyticsEvents.createdAt, now - PERSONAL_AREA_LINK_COOLDOWN_MS),
        )).orderBy(desc(analyticsEvents.createdAt)).limit(1);
        if (recentRequest) return genericResult;

        let dashboardToken = profile.questionnaireToken?.trim();
        if (!dashboardToken) {
          dashboardToken = crypto.randomBytes(32).toString("hex");
          await db.update(singles).set({ questionnaireToken: dashboardToken, updatedAt: now }).where(eq(singles.id, profile.id));
        }
        const dashboardUrl = `https://hilitcaspi.com/my-profile?email=${encodeURIComponent(profile.email || normalizedEmail)}&token=${encodeURIComponent(dashboardToken)}`;
        const sendResult = await sendEmail({
          to: { email: profile.email || normalizedEmail, name: profile.firstName },
          subject: 'הקישור שלך לאזור האישי',
          htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:24px;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 12px 34px rgba(25,18,101,.12);"><div style="background:linear-gradient(135deg,#191265,#4d1b76);padding:34px;text-align:center;"><p style="color:#ffe27c;font-size:13px;font-weight:bold;margin:0 0 8px;">הילית כספי</p><h1 style="color:#fff;font-size:25px;margin:0;">האזור האישי שלך</h1></div><div style="padding:34px;"><p style="font-size:17px;color:#191265;font-weight:bold;">שלום ${profile.firstName},</p><p style="font-size:15px;color:#555;line-height:1.8;">כאן אפשר לצפות בהתאמות, לנהל Boost, לעדכן את הפרופיל ולראות את תוצאות השאלונים.</p><div style="text-align:center;margin:30px 0;"><a href="${dashboardUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:17px;font-weight:bold;padding:15px 38px;border-radius:14px;text-decoration:none;">כניסה לאזור האישי</a></div><p style="font-size:13px;color:#777;line-height:1.7;text-align:center;">הקישור אישי. לשמירה על הפרטיות אין להעביר אותו לאחרים.</p><p style="font-size:15px;color:#191265;font-weight:bold;margin-top:24px;">הילית כספי</p></div></div></body></html>`,
          textContent: `שלום ${profile.firstName},\n\nהכניסה לאזור האישי שלך:\n${dashboardUrl}\n\nהקישור אישי. לשמירה על הפרטיות אין להעביר אותו לאחרים.\n\nהילית כספי`,
        });
        if (sendResult.success && sendResult.messageId !== "blocked") {
          await db.insert(analyticsEvents).values({
            eventType: "button_click",
            email: normalizedEmail,
            page: "/my-profile/login-link",
            metadata: JSON.stringify({ source: "personal_area_login" }),
            createdAt: now,
          });
        }
        return genericResult;
      }),
    /**
     * Get questionnaire link by email - used on thank-you page so user can go directly to questionnaire
     */
    getQuestionnaireLink: publicProcedure
      .input(z.object({ email: z.string().email(), origin: z.string(), trackingToken: z.string().regex(/^[a-f0-9]{64}$/) }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { success: false, url: null };
        const normalizedEmail = input.email.trim().toLowerCase();
        const [verifiedPurchase] = await db.select({ id: paymentLeads.id }).from(paymentLeads)
          .where(and(eq(paymentLeads.email, normalizedEmail), eq(paymentLeads.product, "database"),
            eq(paymentLeads.trackingToken, input.trackingToken), sql`${paymentLeads.confirmedAt} IS NOT NULL`)).limit(1);
        if (!verifiedPurchase) return { success: false, url: null, notFound: true };
        const [profile] = await db.select({
          id: singles.id,
          firstName: singles.firstName,
          questionnaireToken: singles.questionnaireToken,
          questionnaireCompletedAt: singles.questionnaireCompletedAt,
          isPaid: singles.isPaid,
        }).from(singles)
          .where(sql`LOWER(${singles.email}) = ${normalizedEmail}`)
          .limit(1);
        if (!profile || !profile.isPaid) return { success: false, url: null, notFound: true };
        if (profile.questionnaireCompletedAt) return { success: true, url: null, alreadyCompleted: true };
        if (!profile.questionnaireToken) return { success: false, url: null };
        const safeOrigin = /^https:\/\/(www\.)?hilitcaspi\.com$/i.test(input.origin) ? input.origin : "https://hilitcaspi.com";
        const url = `${safeOrigin}/join/questionnaire?token=${profile.questionnaireToken}`;
        return { success: true, url };
      }),
  }),
  // ── Adminn ──────────────────────────────────────────────────────────────────
  admin: router({
    getBoostMonthlyStats: teamProcedure.input(z.object({}).optional()).query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      return loadBoostMonthlyStats();
    }),
    rankAdvancedCandidates: teamProcedure
      .input(z.object({ targetId: z.number().int().positive(), candidateIds: z.array(z.number().int().positive()).max(2000) }))
      .mutation(async ({ input }) => rankAdvancedCandidates(input.targetId, input.candidateIds)),
    checkCompatibility: teamProcedure
      .input(z.object({ idA: z.number(), idB: z.number(), includeNarrative: z.boolean().optional().default(true) }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const pairIds = [input.idA, input.idB];
        const [pairProfiles, pairAnswers] = await Promise.all([
          db.select().from(singles).where(inArray(singles.id, pairIds)),
          db.select({ singleId: matchmakingAnswers.singleId, answersJson: matchmakingAnswers.answersJson })
            .from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, pairIds)),
        ]);
        const singleA = pairProfiles.find(person => person.id === input.idA);
        const singleB = pairProfiles.find(person => person.id === input.idB);
        if (!singleA || !singleB) throw new TRPCError({ code: "NOT_FOUND", message: "אחד מהאנשים לא נמצא" });
        // Preserve the prior limit(1) first-row semantics for legacy duplicate answers.
        const answersA = pairAnswers.filter(row => row.singleId === singleA.id).slice(0, 1);
        const answersB = pairAnswers.filter(row => row.singleId === singleB.id).slice(0, 1);
        const parsedA: MatchAnswer[] = answersA[0]?.answersJson ? (typeof answersA[0].answersJson === 'string' ? JSON.parse(answersA[0].answersJson) : answersA[0].answersJson as MatchAnswer[]) : [];
        const parsedB: MatchAnswer[] = answersB[0]?.answersJson ? (typeof answersB[0].answersJson === 'string' ? JSON.parse(answersB[0].answersJson) : answersB[0].answersJson as MatchAnswer[]) : [];
        const preview = evaluateMatchPreview(singleA as any, singleB as any, parsedA, parsedB);
        const { breakdown, warnings, hasHardBlock, hardBlockReason, canOverrideCriteria } = preview;
        // Fast comparison reads never invoke narrative generation or a provider.
        const narrative = input.includeNarrative
          ? await buildMatchExplanation(singleA as any, singleB as any, breakdown, parsedA, parsedB)
          : "";
        return {
          score: preview.score,
          warnings, hasHardBlock, hardBlockReason, canOverrideCriteria,
          breakdown: previewScoreDimensions(preview),
          narrative,
          personA: { id: singleA.id, firstName: singleA.firstName, lastName: singleA.lastName, age: singleA.age, city: singleA.city, gender: singleA.gender, photoUrl: singleA.photoUrl, isCoachingClient: singleA.isCoachingClient, isNotBasic: singleA.isNotBasic, isPersonalMatchmaking: singleA.isPersonalMatchmaking, isMatchingDifficult: singleA.isMatchingDifficult, matchingDifficultyNote: singleA.matchingDifficultyNote },
          personB: { id: singleB.id, firstName: singleB.firstName, lastName: singleB.lastName, age: singleB.age, city: singleB.city, gender: singleB.gender, photoUrl: singleB.photoUrl, isCoachingClient: singleB.isCoachingClient, isNotBasic: singleB.isNotBasic, isPersonalMatchmaking: singleB.isPersonalMatchmaking, isMatchingDifficult: singleB.isMatchingDifficult, matchingDifficultyNote: singleB.matchingDifficultyNote },
        };
      }),

    /**
     * Create a match record directly from the compatibility check tab and send proposal emails.
     * Used when Hilit wants to send a match without running the full algorithm first.
     */
    createAndSendMatch: teamProcedure
      .input(z.object({
        idA: z.number(),
        idB: z.number(),
        hilitsNote: z.string().optional(),
        allowCriteriaOverride: z.boolean().optional().default(false),
        clickRecommendation: clickRecommendationSendInputSchema.optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const preparedClick = input.clickRecommendation
          ? await prepareClickRecommendationMatch(db, input.clickRecommendation, input.idA, input.idB)
          : null;
        let [singleA] = await db.select().from(singles).where(eq(singles.id, input.idA)).limit(1);
        let [singleB] = await db.select().from(singles).where(eq(singles.id, input.idB)).limit(1);
        if (!singleA || !singleB) throw new TRPCError({ code: "NOT_FOUND", message: "אחד מהאנשים לא נמצא" });

        // Use the same lifecycle rule as the CRM and advanced search.
        const availabilityNow = Date.now();
        const [activeMatchA, activeMatchB] = await Promise.all([
          findBlockingMatchForSingle(db, input.idA, availabilityNow),
          findBlockingMatchForSingle(db, input.idB, availabilityNow),
        ]);
        const activeWarnings: string[] = [];
        if (activeMatchA) activeWarnings.push(`${singleA.firstName} כבר בהתאמה פעילה`);
        if (activeMatchB) activeWarnings.push(`${singleB.firstName} כבר בהתאמה פעילה`);
        if (activeWarnings.length > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `שים לב: ${activeWarnings.join(" ו-")}. יש לבדוק את ההתאמה החוסמת בפרופיל לפני שליחה נוספת. סיום התאמה נעשה ידנית בלבד.`
          });
        }

        // Check if a match record already exists between them
        const existingMatch = await db.select().from(matches).where(
          or(
            and(eq(matches.singleAId, input.idA), eq(matches.singleBId, input.idB)),
            and(eq(matches.singleAId, input.idB), eq(matches.singleBId, input.idA))
          )
        ).limit(1);

        if (existingMatch.length > 0) {
          const oriented = orientParticipantsToStoredMatch(singleA, singleB, existingMatch[0]);
          singleA = oriented.singleA;
          singleB = oriented.singleB;
          if (wasMatchProposalSent(existingMatch[0])) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "ההתאמה הזו כבר נשלחה בעבר. כדי למנוע שליחה כפולה, לא נשלחה הודעה חדשה.",
            });
          }
        }

        // Compute score
        const answersA = await db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleA.id)).limit(1);
        const answersB = await db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleB.id)).limit(1);
        const parsedA: MatchAnswer[] = answersA[0]?.answersJson ? (typeof answersA[0].answersJson === 'string' ? JSON.parse(answersA[0].answersJson) : answersA[0].answersJson as MatchAnswer[]) : [];
        const parsedB: MatchAnswer[] = answersB[0]?.answersJson ? (typeof answersB[0].answersJson === 'string' ? JSON.parse(answersB[0].answersJson) : answersB[0].answersJson as MatchAnswer[]) : [];
        const { breakdown, criteriaOverrideApplied, warnings } = computeFullScoreForAdminSend(
          singleA as any,
          singleB as any,
          parsedA,
          parsedB,
          input.allowCriteriaOverride,
        );
        if (breakdown.total === 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: breakdown.details.find(detail => detail.startsWith("פסילה מוחלטת:")) || "ההתאמה סותרת קו אדום ולא תישלח.",
          });
        }
        const score = breakdown.total;

        let matchId: number;
        if (existingMatch.length > 0) {
          matchId = existingMatch[0].id;
          // Reset to pending so approveMatch logic can run
          await db.update(matches).set({
            status: "pending",
            score,
            notes: criteriaOverrideApplied
              ? `[CRITERIA_OVERRIDE] ${warnings.join(" | ") || "Admin-approved one-off match"}`
              : existingMatch[0].notes,
            updatedAt: Date.now(),
          }).where(eq(matches.id, matchId));
        } else {
          const [inserted] = await db.insert(matches).values({
            singleId: input.idA,
            matchedSingleId: input.idB,
            singleAId: input.idA,
            singleBId: input.idB,
            score,
            status: "pending",
            notes: criteriaOverrideApplied
              ? `[CRITERIA_OVERRIDE] ${warnings.join(" | ") || "Admin-approved one-off match"}`
              : null,
            updatedAt: Date.now(),
          }).$returningId();
          matchId = inserted.id;
        }

        // Now run the same approval logic
        const tokenA = crypto.randomBytes(24).toString("hex");
        const tokenB = crypto.randomBytes(24).toString("hex");
        const expiresAt = Date.now() + 48 * 60 * 60 * 1000;
        const now = Date.now();

        await db.update(matches).set({
          status: "proposed",
          approvalTokenA: tokenA,
          approvalTokenB: tokenB,
          approvalExpiresAt: expiresAt,
          proposedAt: now,
          ownerApprovedAt: now,
          updatedAt: now,
        }).where(eq(matches.id, matchId));

        const dnaLabels = DNA_HEBREW_LABELS;
        const dnaA = singleA.dnaType ? (singleA.gender === "female" ? DNA_PROFILES[singleA.dnaType]?.label_f : singleA.gender === "male" ? DNA_PROFILES[singleA.dnaType]?.label_m : undefined) || dnaLabels[singleA.dnaType] || singleA.dnaType : null;
        const dnaB = singleB.dnaType ? (singleB.gender === "female" ? DNA_PROFILES[singleB.dnaType]?.label_f : singleB.gender === "male" ? DNA_PROFILES[singleB.dnaType]?.label_m : undefined) || dnaLabels[singleB.dnaType] || singleB.dnaType : null;
        const defaultNote = input.hilitsNote ||
          `ההצעה נבחרה על בסיס ${score >= 80 ? "התאמה גבוהה בנתוני הפרופיל" : score >= 60 ? "התאמה בנתוני הפרופיל" : "פוטנציאל להיכרות"} בכמה רמות${dnaA && dnaB ? `. הפרופיל של ${singleA.firstName}: ${dnaA}, והפרופיל של ${singleB.firstName}: ${dnaB}, ושאלוני ההתאמה מצביעים על נקודות שכדאי לבדוק בהיכרות` : ""}. ${singleA.city === singleB.city ? `שניכם מ${singleA.city}, מה שמקל על מפגש ראשון. ` : ""}ההיכרות תאפשר לבדוק אם יש גם חיבור אישי.`;

        const baseUrl = "https://hilitcaspi.com";
        const emailA = buildMatchProposalEmailTemplate({
          firstName: singleA.firstName,
          recipientGender: (singleA.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleB),
          compatibilityScore: score,
          hilitsNote: preparedClick ? clickRecommendationNarrativeForRecipient(preparedClick.recommendation, singleA.id) : defaultNote,
          noteSource: input.hilitsNote?.trim() ? "hilit" : "ai",
          yesUrl: `${baseUrl}/match/respond?token=${tokenA}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenA}&response=no`,
          recipientEmail: singleA.email!,
          singleId: singleA.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenA}&side=a`,
        });
        const emailB = buildMatchProposalEmailTemplate({
          firstName: singleB.firstName,
          recipientGender: (singleB.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleA),
          compatibilityScore: score,
          hilitsNote: preparedClick ? clickRecommendationNarrativeForRecipient(preparedClick.recommendation, singleB.id) : defaultNote,
          noteSource: input.hilitsNote?.trim() ? "hilit" : "ai",
          yesUrl: `${baseUrl}/match/respond?token=${tokenB}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenB}&response=no`,
          recipientEmail: singleB.email!,
          singleId: singleB.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenB}&side=b`,
        });

        const [emailResultA, emailResultB] = await Promise.all([
          sendMatchProposalEmail(db, singleA.id, now, { to: { email: singleA.email!, name: singleA.firstName }, subject: emailA.subject, htmlContent: emailA.htmlBody, textContent: emailA.textBody }),
          sendMatchProposalEmail(db, singleB.id, now, { to: { email: singleB.email!, name: singleB.firstName }, subject: emailB.subject, htmlContent: emailB.htmlBody, textContent: emailB.textBody }),
        ]);
        await recordProposalEmailResults(db, {
          matchId,
          recipientA: { singleId: singleA.id, result: emailResultA },
          recipientB: { singleId: singleB.id, result: emailResultB },
        });
        const smsResult = await sendInitialMatchSmsOnce(db, {
          matchId,
          score,
          recipientA: { singleId: singleA.id, phone: singleA.phone, firstName: singleA.firstName, matchFirstName: singleB.firstName, isActive: singleA.isActive, isSeed: singleA.isSeed },
          recipientB: { singleId: singleB.id, phone: singleB.phone, firstName: singleB.firstName, matchFirstName: singleA.firstName, isActive: singleB.isActive, isSeed: singleB.isSeed },
          proposalEmailResults: { A: emailResultA, B: emailResultB },
        });

        await recordSelfServiceEventSafely(db, {
          eventKey: `match:${matchId}:proposal-sent`,
          actionKey: "match.send",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: now,
          metadata: {
            mode: criteriaOverrideApplied ? "criteria_override" : "standard",
            warnings: criteriaOverrideApplied ? warnings : [],
          },
        });

        return {
          success: true,
          matchId,
          score,
          delivery: {
            emailA: emailResultA.success,
            emailB: emailResultB.success,
            smsA: smsResult.sentA,
            smsB: smsResult.sentB,
          },
        };
      }),

    getAllSingles: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      // Exclude seed/demo data - only show real registrations
      const [singleRows, plusRows, boostRows] = await Promise.all([
        db.select().from(singles)
        .where(eq(singles.isSeed, false))
          .orderBy(desc(singles.createdAt)),
        db.select({
          singleId: plusPilotMembers.singleId,
          status: plusPilotMembers.status,
          billingStatus: plusPilotMembers.billingStatus,
          premiumSupportEnabled: plusPilotMembers.premiumSupportEnabled,
        }).from(plusPilotMembers),
        db.select({
          singleId: matchBoostMemberships.singleId,
          status: matchBoostMemberships.status,
          consentedAt: matchBoostMemberships.consentedAt,
          consentVersion: matchBoostMemberships.consentVersion,
        }).from(matchBoostMemberships),
      ]);
      const plusBySingle = new Map(plusRows.map(row => [row.singleId, row]));
      const boostBySingle = new Map(boostRows.map(row => [row.singleId, row]));
      return singleRows.map(single => ({
        ...single,
        plusStatus: plusBySingle.get(single.id)?.status ?? null,
        plusBillingStatus: plusBySingle.get(single.id)?.billingStatus ?? null,
        plusPremiumSupport: plusBySingle.get(single.id)?.premiumSupportEnabled ?? false,
        boostStatus: boostBySingle.get(single.id)?.status ?? null,
        boostConsentedAt: boostBySingle.get(single.id)?.consentedAt ?? null,
        boostConsentVersion: boostBySingle.get(single.id)?.consentVersion ?? null,
      }));
    }),

    getAllLeads: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      return db.select().from(leads).orderBy(desc(leads.createdAt));
    }),

    getAllQuizResults: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      return db.select().from(dnaQuizResults).orderBy(desc(dnaQuizResults.createdAt));
    }),

    toggleActive: teamProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(singles).set({ isActive: input.isActive }).where(eq(singles.id, input.id));
        return { success: true };
      }),

    getStats: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return { totalSingles: 0, totalLeads: 0, totalQuizResults: 0, paidRegistrations: 0 };

      const [singlesCount] = await db.select({ count: sql<number>`count(*)` }).from(singles);
      const [leadsCount] = await db.select({ count: sql<number>`count(*)` }).from(leads);
      const [quizCount] = await db.select({ count: sql<number>`count(*)` }).from(dnaQuizResults);
      const [paidCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(singles)
        .where(and(eq(singles.isPaid, true), eq(singles.isSeed, false)));

      return {
        totalSingles: Number(singlesCount?.count ?? 0),
        totalLeads: Number(leadsCount?.count ?? 0),
        totalQuizResults: Number(quizCount?.count ?? 0),
        paidRegistrations: Number(paidCount?.count ?? 0),
      };
    }),
    /**
     * Resend questionnaire email to all singles who haven't completed it yet.
     * Used to fix the bug where some users registered but never received the questionnaire email.
     */
    resendPendingQuestionnaireEmails: teamProcedure
      .input(z.object({ origin: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        // Find all singles who have a questionnaireToken but haven't completed the questionnaire
        const pending = await db.select({
          id: singles.id,
          firstName: singles.firstName,
          email: singles.email,
          gender: singles.gender,
          dnaType: singles.dnaType,
          questionnaireToken: singles.questionnaireToken,
        }).from(singles)
          .where(and(
            eq(singles.isSeed, false),
            isNull(singles.questionnaireCompletedAt),
            isNotNull(singles.questionnaireToken),
            isNotNull(singles.email),
          ));
        let sent = 0;
        let failed = 0;
        const origin = input.origin || "https://hilitcaspi.com";
        for (const s of pending) {
          if (!s.email || !s.questionnaireToken) continue;
          const isF = s.gender === "female";
          const dnaLabel = s.dnaType ? (isF ?
            { leader: "המנהיגה המגנטת", romantic: "הרומנטית העמוקה", free_spirit: "רוח חופשית", anchor: "העוגן היציבה" }[s.dnaType as string] :
            { leader: "המנהיג המגנטי", romantic: "הרומנטיקן העמוק", free_spirit: "רוח חופשית", anchor: "העוגן היציב" }[s.dnaType as string]
          ) : null;
          const questionnaireUrl = `${origin}/join/questionnaire?token=${s.questionnaireToken}`;
          try {
            await sendEmail({
              to: { email: s.email, name: s.firstName || "" },
              subject: "תזכורת: השלמת הרישום למאגר הרווקים של הילית",
              htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl;"><div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;"><div style="background:#191265;padding:40px 32px;text-align:center;"><h1 style="color:#ffe27c;font-size:26px;margin:0 0 8px;">תזכורת: שאלון מדעי ממתין 💛</h1><p style="color:rgba(255,255,255,0.8);font-size:15px;margin:0;">כמעט סיימת!</p></div><div style="padding:40px 32px;"><p style="font-size:18px;color:#191265;margin:0 0 16px;">שלום ${s.firstName || ""},</p>${dnaLabel ? `<div style="background:#f0eadc;border-radius:12px;padding:16px 20px;margin:0 0 20px;text-align:center;"><p style="font-size:13px;color:#727272;margin:0 0 4px;">הפרופיל הזוגי שלך</p><p style="font-size:18px;font-weight:bold;color:#191265;margin:0;">${dnaLabel}</p></div>` : ""}<p style="font-size:15px;color:#555;line-height:1.7;margin:0 0 16px;">שלחתי לך מייל עם קישור לשאלון המדעי, אבל נראה שהוא לא הגיע. הנה הקישור שוב:</p><div style="text-align:center;margin:32px 0;"><a href="${questionnaireUrl}" style="display:inline-block;background:#ffe27c;color:#191265;font-size:18px;font-weight:bold;padding:16px 40px;border-radius:12px;text-decoration:none;">למילוי השאלון המדעי</a></div><p style="font-size:13px;color:#888;margin:24px 0 0;">הקישור אישי ולשימוש חד-פעמי בלבד. אם יש בעיה, כתוב/י לי בוואטסאפ.</p><div style="text-align:center;margin:24px 0;"><a href="https://wa.me/972552442334" style="display:inline-block;background:#25D366;color:white;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:10px;text-decoration:none;">וואטסאפ עם הילית</a></div><p style="font-size:15px;color:#191265;font-weight:bold;margin:24px 0 8px;">באהבה,<br>הילית כספי</p></div><div style="background:#191265;padding:20px 32px;text-align:center;"><p style="color:rgba(255,255,255,0.5);font-size:12px;margin:0;">קיבלת מייל זה כי נרשמת למאגר הרווקים של הילית כספי.</p></div></div></body></html>`,
            });
            sent++;
          } catch (err) {
            console.error(`[ResendQuestionnaire] Failed to send to ${s.email}:`, err);
            failed++;
          }
        }
        return { sent, failed, total: pending.length };
      }),

    /**
     * Get all singles with missing age or city (for admin data-fix UI).
     */
    getMissingData: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const rows = await db.select({
        id: singles.id,
        firstName: singles.firstName,
        lastName: singles.lastName,
        email: singles.email,
        phone: singles.phone,
        gender: singles.gender,
        age: singles.age,
        city: singles.city,
        height: singles.height,
        religiosity: singles.religiosity,
        education: singles.education,
        occupation: singles.occupation,
        about: singles.about,
        photoUrl: singles.photoUrl,
        maritalStatus: singles.maritalStatus,
        isActive: singles.isActive,
        isPaid: singles.isPaid,
        isCoachingClient: singles.isCoachingClient,
        isNotBasic: singles.isNotBasic,
        isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
        questionnaireCompletedAt: singles.questionnaireCompletedAt,
        questionnaireToken: singles.questionnaireToken,
        createdAt: singles.createdAt,
      })
        .from(singles)
        .where(
          and(
            eq(singles.isSeed, false),
            eq(singles.isActive, true),
            or(
              eq(singles.age, 0),
              isNull(singles.city),
              eq(singles.city, ""),
              isNull(singles.height),
              isNull(singles.religiosity),
              isNull(singles.education),
              isNull(singles.occupation),
              eq(singles.occupation, ""),
              isNull(singles.about),
              eq(singles.about, ""),
              isNull(singles.photoUrl),
              eq(singles.photoUrl, ""),
              isNull(singles.questionnaireCompletedAt),
            )
          )
        )
        .orderBy(desc(singles.questionnaireCompletedAt));
      // Annotate each row with which fields are missing
      return rows.map(r => ({
        ...r,
        missingFields: [
          (!r.age || r.age === 0) ? "גיל" : null,
          (!r.city || r.city === "") ? "עיר" : null,
          (!r.height) ? "גובה" : null,
          (!r.religiosity) ? "זהות דתית" : null,
          (!r.education) ? "השכלה" : null,
          (!r.occupation || r.occupation === "") ? "עיסוק" : null,
          (!r.about || r.about === "" || r.about === "על עצמי") ? "על עצמי" : null,
          (!r.photoUrl) ? "תמונה" : null,
          (!r.questionnaireCompletedAt) ? "שאלון מדעי" : null,
        ].filter(Boolean) as string[],
      }));
    }),

    /**
     * Patch age and/or city for a single (admin data-fix).
     */
    patchMissingData: teamProcedure
      .input(z.object({
        id: z.number(),
        age: z.number().min(18).max(120).optional(),
        city: z.string().min(1).max(100).optional(),
        gender: z.enum(["male", "female"]).optional(),
        height: z.number().min(100).max(250).optional(),
        religiosity: z.enum(["secular", "traditional", "religious", "orthodox", "datlash"]).optional(),
        education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).optional(),
        occupation: z.string().max(200).optional(),
        about: z.string().max(2000).optional(),
        maritalStatus: z.enum(["single", "divorced", "widowed"]).optional(),
        wantsKids: z.enum(["yes", "no", "open"]).optional(),
        hasKids: z.boolean().optional(),
        numKids: z.number().optional(),
        phone: z.string().max(20).optional(),
        smokingStatus: z.enum(["no", "occasionally", "yes"]).optional(),
        partnerDescription: z.string().max(2000).optional(),
        minAgePreference: z.number().optional(),
        maxAgePreference: z.number().optional(),
        minHeightPreference: z.number().min(100).max(250).optional(),
        maxHeightPreference: z.number().min(100).max(250).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { id, ...fields } = input;
        const patch: Record<string, any> = { updatedAt: Date.now() };
        for (const [key, val] of Object.entries(fields)) {
          if (val !== undefined) patch[key] = val;
        }
        await db.update(singles).set(patch).where(eq(singles.id, id));
        return { success: true };
      }),
  }),
  // ─── Email Preview & Test ───────────────────────────────────────────────────
  emails: router({
    getAll: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const journeyLabels: Record<JourneyKey, { label: string; gender: string; timing: string[] }> = {
        women_first_step: { label: "הצעד הראשון - נשים", gender: "נשים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        men_first_step:   { label: "הצעד הראשון - גברים", gender: "גברים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        women_guide:      { label: "מדריך לבחור נכון - נשים", gender: "נשים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        men_guide:        { label: "מדריך לבחור נכון - גברים", gender: "גברים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        women_matchmaking:{ label: "המאגר הבלעדי - נשים", gender: "נשים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        men_matchmaking:  { label: "המאגר הבלעדי - גברים", gender: "גברים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        women_transformation: { label: "מסע הטרנספורמציה - נשים", gender: "נשים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        men_transformation:   { label: "מסע הטרנספורמציה - גברים", gender: "גברים", timing: ["מיד", "אחרי 24 שעות", "אחרי 72 שעות"] },
        // Abandoned cart sequences
        abandoned_guide:      { label: "נטישת עגלה - מדריך", gender: "כלל", timing: ["אחרי 1 שעה", "אחרי 24 שעות", "אחרי 48 שעות"] },
        abandoned_database:   { label: "נטישת עגלה - מאגר", gender: "כלל", timing: ["אחרי 1 שעה", "אחרי 24 שעות", "אחרי 48 שעות"] },
        abandoned_course:     { label: "נטישת עגלה - קורס", gender: "כלל", timing: ["אחרי 1 שעה", "אחרי 24 שעות", "אחרי 48 שעות"] },
        abandoned_coaching:   { label: "נטישת עגלה - ליווי", gender: "כלל", timing: ["אחרי 1 שעה", "אחרי 24 שעות", "אחרי 48 שעות"] },
        abandoned_session:    { label: "נטישת תשלום - פגישה", gender: "כלל", timing: ["אחרי 75 דקות", "אחרי 24 שעות", "אחרי 48 שעות"] },
        // Course purchase sequences
        women_course:         { label: "קורס - נשים", gender: "נשים", timing: ["מיד", "אחרי 72 שעות", "אחרי 7 ימים"] },
        men_course:           { label: "קורס - גברים", gender: "גברים", timing: ["מיד", "אחרי 72 שעות", "אחרי 7 ימים"] },
        // Meta / free guide journeys
        free_guide_nurture:   { label: "מדריך חינמי - חימום", gender: "כלל", timing: ["מיד", "אחרי 3 ימים", "אחרי 7 ימים"] },
        sales_call_lead:      { label: "שיחת היכרות - ליד", gender: "כלל", timing: ["מיד", "אחרי 2 ימים", "אחרי 5 ימים"] },
        meta_lead_dna:        { label: "Meta ליד - שאלון DNA", gender: "כלל", timing: ["מיד", "אחרי 3 ימים", "אחרי 7 ימים"] },
        women_first_step_v2:  { label: "מסע מאגר V2 - נשים", gender: "נשים", timing: ["מיד", "יום 1", "יום 4", "יום 7", "יום 10", "יום 14"] },
        men_first_step_v2:    { label: "מסע מאגר V2 - גברים", gender: "גברים", timing: ["מיד", "יום 1", "יום 4", "יום 7", "יום 10", "יום 14"] },
        // Matchmaking welcome sequences
        women_matchmaking_welcome: { label: "ברוך הבא למאגר - נשים", gender: "נשים", timing: ["מיד", "יום 3", "יום 7", "יום 14"] },
        men_matchmaking_welcome:   { label: "ברוך הבא למאגר - גברים", gender: "גברים", timing: ["מיד", "יום 3", "יום 7", "יום 14"] },
        // English US market
        en_free_guide_nurture:     { label: "EN - Free Guide Nurture (US)", gender: "EN", timing: ["Immediate", "Day 3", "Day 7"] },
      };
      return Object.entries(EMAIL_SEQUENCES).map(([key, emails]) => {
        const meta = journeyLabels[key as JourneyKey];
        return {
          key,
          label: meta.label,
          gender: meta.gender,
          emails: emails.map((email, i) => ({
            index: i,
            subject: email.subject,
            htmlBody: renderTemplate(email, { firstName: "[שם]" }).htmlBody,
            textBody: renderTemplate(email, { firstName: "[שם]" }).textBody,
            timing: meta.timing[i],
          })),
        };
      });
    }),

    sendTest: teamProcedure
      .input(z.object({
        journeyKey: z.string(),
        emailIndex: z.number().min(0).max(5),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const sequence = EMAIL_SEQUENCES[input.journeyKey as JourneyKey];
        if (!sequence) throw new TRPCError({ code: "NOT_FOUND", message: "Journey not found" });
        const template = sequence[input.emailIndex];
        const rendered = renderTemplate(template, { firstName: "הילית" });
        await sendEmail({
          to: { email: "hilitcaspi@gmail.com", name: "הילית כספי" },
          subject: `[בדיקה] ${rendered.subject}`,
          htmlContent: rendered.htmlBody,
          textContent: rendered.textBody,
        });
        return { success: true };
      }),

    sendTestWhatsApp: teamProcedure
      .input(z.object({ phone: z.string().optional() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const phone = input.phone || "0552442334";
        const ok = await sendSMS(phone, "בדיקת מערכת SMS מהילית כספי - הכל עובד!");
        return { success: ok, phone };
      }),

    sendTestFollowUp: teamProcedure
      .mutation(async ({ ctx }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const emailTemplate = buildMatchFollowUpEmail({
          firstName: "הילית",
          matchFirstName: "דניאל",
          matchAge: 38,
          matchCity: "תל אביב",
          yesUrl: "https://hilitcaspi.com/match/respond?token=test&response=yes",
          noUrl: "https://hilitcaspi.com/match/respond?token=test&response=no",
          feedbackUrl: "https://hilitcaspi.com/match/respond?token=test&response=no",
          recipientEmail: "hilitcaspi@gmail.com",
          singleId: 0,
        });
        await sendEmail({
          to: { email: "hilitcaspi@gmail.com", name: "הילית כספי" },
          subject: `[בדיקה] ${emailTemplate.subject}`,
          htmlContent: emailTemplate.htmlBody,
          textContent: emailTemplate.textBody,
        });
        return { success: true };
      }),
  }),

  // ── Unsubscribe ────────────────────────────────────────────────────────────
  unsubscribe: router({
    /**
     * Unsubscribe a lead from all email communications.
     * Token = base64(leadId:email)
     */
    process: publicProcedure
      .input(z.object({ token: z.string().optional(), email: z.string().email().optional() }).refine(
        value => Boolean(value.token || value.email),
        { message: "חסר קישור הסרה" },
      ))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // SMS removal is phone-specific and must not cancel transactional email.
        if (input.token?.startsWith("sms_unsubscribe_v1_")) {
          const smsToken = verifySignedSmsUnsubscribeToken(input.token);
          if (!smsToken) throw new TRPCError({ code: "BAD_REQUEST", message: "קישור הסרה לא תקין" });
          const success = await applySmsMarketingUnsubscribe(smsToken);
          if (!success) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן להשלים הסרה כרגע" });
          return { success: true };
        }

        const boostNewsletterToken = input.token ? verifyBoostNewsletterUnsubscribeToken(input.token) : null;
        if (boostNewsletterToken) {
          const success = await applyEmailUnsubscribe({
            singleId: boostNewsletterToken.singleId,
            email: boostNewsletterToken.email,
            source: "boost_token",
          });
          if (!success) throw new TRPCError({ code: "BAD_REQUEST", message: "טוקן לא תקין" });
          return { success: true };
        }

        const signedToken = input.token ? verifySignedUnsubscribeToken(input.token) : null;
        if (signedToken) {
          await applyEmailUnsubscribe({ ...signedToken, source: "signed_token" });
          return { success: true };
        }

        const legacyToken = input.token ? parseLegacyLeadUnsubscribeToken(input.token) : null;
        if (legacyToken?.leadId) {
          const [lead] = await db.select({ id: crmLeads.id })
            .from(crmLeads)
            .where(and(
              eq(crmLeads.id, legacyToken.leadId),
              sql`LOWER(TRIM(${crmLeads.email})) = ${legacyToken.email}`,
            ))
            .limit(1);
          if (!lead) throw new TRPCError({ code: "BAD_REQUEST", message: "טוקן לא תקין" });
          await applyEmailUnsubscribe({ ...legacyToken, source: "legacy_token" });
          return { success: true };
        }

        if (input.email) {
          const normalizedEmail = input.email.trim().toLowerCase();
          const [knownLead] = await db.select({ id: crmLeads.id }).from(crmLeads)
            .where(sql`LOWER(TRIM(${crmLeads.email})) = ${normalizedEmail}`).limit(1);
          const [knownSingle] = await db.select({ id: singles.id }).from(singles)
            .where(sql`LOWER(TRIM(${singles.email})) = ${normalizedEmail}`).limit(1);
          if (!knownLead && !knownSingle) {
            return { success: true };
          }
          await applyEmailUnsubscribe({ email: normalizedEmail, source: "legacy_email" });
          return { success: true };
        }

        throw new TRPCError({ code: "BAD_REQUEST", message: "טוקן לא תקין" });
      }),
  }),
  // ── Product Access (guide + course interactive pages) ──────────────────────
  access: router({
    /**
     * Validate a product access token.
     * Returns product type and user name if valid.
     * Locks token to the first device fingerprint that accesses it.
     */
    validate: publicProcedure
      .input(z.object({
        token: z.string(),
        deviceFingerprint: z.string().optional(),
      }))
      .query(async ({ input, ctx }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [row] = await db.select()
          .from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token))
          .limit(1);

        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "קישור גישה לא נמצא" });
        if (row.expiresAt < Date.now()) throw new TRPCError({ code: "FORBIDDEN", message: "קישור הגישה פג תוקף" });

        // Track access stats (device fingerprint stored for info only, not for blocking)
        const fingerprint = input.deviceFingerprint || null;
        await db.update(productAccessTokens)
          .set({
            // Only set fingerprint on first access (informational only)
            ...((!row.deviceFingerprint && fingerprint) ? { deviceFingerprint: fingerprint } : {}),
            lastAccessAt: Date.now(),
            accessCount: (row.accessCount ?? 0) + 1,
          })
          .where(eq(productAccessTokens.token, input.token));

        return {
          valid: true,
          product: row.product,
          name: row.name ?? "",
          email: row.email,
        };
      }),

    /**
     * Admin: reset device fingerprint so a token can be used on a new device.
     */
    resetDevice: teamProcedure
      .input(z.object({ token: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(productAccessTokens)
          .set({ deviceFingerprint: null })
          .where(eq(productAccessTokens.token, input.token));
        return { success: true };
      }),

    /**
     * Get course/guide progress for a token.
     */
    getProgress: publicProcedure
      .input(z.object({ token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // Validate token first
        const [accessRow] = await db.select()
          .from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token))
          .limit(1);
        if (!accessRow) throw new TRPCError({ code: "NOT_FOUND" });

        const [progress] = await db.select()
          .from(courseProgress)
          .where(eq(courseProgress.token, input.token))
          .limit(1);

        if (!progress) {
          return {
            completedChapters: [] as number[],
            exerciseAnswers: {} as Record<string, string>,
            lastChapterId: 1,
            userName: null as string | null,
            userGender: null as string | null,
            userBirthdate: null as string | null,
            analysisResult: null as string | null,
          };
        }

        return {
          completedChapters: JSON.parse(progress.completedChapters || "[]") as number[],
          exerciseAnswers: JSON.parse(progress.exerciseAnswers || "{}") as Record<string, string>,
          lastChapterId: progress.lastChapterId,
          userName: progress.userName ?? null,
          userGender: progress.userGender ?? null,
          userBirthdate: progress.userBirthdate ?? null,
          analysisResult: progress.analysisResult ?? null,
        };
      }),

    /**
     * Save progress for a course/guide chapter.
     */
    saveProgress: publicProcedure
      .input(z.object({
        token: z.string(),
        chapterId: z.number(),
        completed: z.boolean(),
        exerciseAnswers: z.record(z.string(), z.string()).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        // Validate token
        const [accessRow] = await db.select()
          .from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token))
          .limit(1);
        if (!accessRow) throw new TRPCError({ code: "NOT_FOUND" });

        const now = Date.now();
        const [existing] = await db.select()
          .from(courseProgress)
          .where(eq(courseProgress.token, input.token))
          .limit(1);
        let nextCompletedChapters: number[];

        if (!existing) {
          // Create new progress record
          const completedChapters = input.completed ? [input.chapterId] : [];
          nextCompletedChapters = completedChapters;
          await db.insert(courseProgress).values({
            token: input.token,
            product: accessRow.product,
            completedChapters: JSON.stringify(completedChapters),
            exerciseAnswers: JSON.stringify(input.exerciseAnswers ?? {}),
            lastChapterId: input.chapterId,
            createdAt: now,
            updatedAt: now,
          });
        } else {
          // Update existing progress
          const completed = JSON.parse(existing.completedChapters || "[]") as number[];
          if (input.completed && !completed.includes(input.chapterId)) {
            completed.push(input.chapterId);
          } else if (!input.completed) {
            const idx = completed.indexOf(input.chapterId);
            if (idx > -1) completed.splice(idx, 1);
          }
          nextCompletedChapters = completed;
          const mergedAnswers = {
            ...JSON.parse(existing.exerciseAnswers || "{}"),
            ...(input.exerciseAnswers ?? {}),
          };
          await db.update(courseProgress)
            .set({
              completedChapters: JSON.stringify(completed),
              exerciseAnswers: JSON.stringify(mergedAnswers),
              lastChapterId: input.chapterId,
              updatedAt: now,
            })
            .where(eq(courseProgress.token, input.token));
        }

        const requiredChapters = accessRow.product === "guide_149" ? 6 : 5;
        const fullyCompleted = Array.from({ length: requiredChapters }, (_, index) => index + 1)
          .every(chapterId => nextCompletedChapters.includes(chapterId));
        const sourceType = accessRow.product === "guide_149" ? "guide" : "course";
        const touchpoint = accessRow.product === "guide_149" ? "guide_complete" : "course_complete";
        const feedback = fullyCompleted ? await ensurePositiveFeedbackRequest({
          requestKey: buildFeedbackRequestKey({ touchpoint, subjectId: input.token, contactId: accessRow.email }),
          touchpoint,
          deliveryChannel: "onsite",
          proofType: "product",
          sourceType,
          contactName: accessRow.name || "שלום",
          contactEmail: accessRow.email,
          sourceSnapshot: { product: accessRow.product, completedChapters: requiredChapters },
        }) : null;

        return { success: true, feedbackUrl: feedback?.feedbackUrl ?? null };
      }),

    /**
     * Admin: generate a product access token for a buyer.
     */
    generate: teamProcedure
      .input(z.object({
        email: z.string().email(),
        name: z.string().optional(),
        product: z.enum(["guide_149", "course_249"]),
        paymentRef: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const token = crypto.randomBytes(32).toString("hex");
        const expiresAt = Date.now() + 365 * 24 * 60 * 60 * 1000; // 1 year
        const now = Date.now();

        await db.insert(productAccessTokens).values({
          token,
          email: input.email,
          name: input.name,
          product: input.product,
          paymentRef: input.paymentRef,
          expiresAt,
          accessCount: 0,
          createdAt: now,
        });

        const baseUrl = "https://hilitcaspi.com";
        const path = input.product === "guide_149" ? "/guide/view" : "/course/view";
        return { token, link: `${baseUrl}${path}?token=${token}` };
      }),

    /**
     * Look up a product access token by email.
     * Used on thank-you pages when sessionStorage token is missing (e.g. user opened on different device).
     * Returns the most recent valid token for the given product.
     */
    getByEmail: publicProcedure
      .input(z.object({
        email: z.string().email(),
        product: z.enum(["guide_149", "course_249"]),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const rows = await db.select()
          .from(productAccessTokens)
          .where(and(
            eq(productAccessTokens.email, input.email.toLowerCase()),
            eq(productAccessTokens.product, input.product),
          ))
          .limit(5);
        // Return the most recent valid (non-expired) token
        const valid = rows.filter(r => r.expiresAt > Date.now()).pop();
        if (!valid) return { found: false, token: null };
        return { found: true, token: valid.token };
      }),
    /**
     * Save user profile at guide start (name, gender, birthdate).
     */
    saveProfile: publicProcedure
      .input(z.object({
        token: z.string(),
        userName: z.string().min(1).max(100),
        userGender: z.enum(["female", "male", "other"]),
        userBirthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [accessRow] = await db.select()
          .from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token))
          .limit(1);
        if (!accessRow) throw new TRPCError({ code: "NOT_FOUND" });
        const now = Date.now();
        const [existing] = await db.select()
          .from(courseProgress)
          .where(eq(courseProgress.token, input.token))
          .limit(1);
        if (!existing) {
          await db.insert(courseProgress).values({
            token: input.token,
            product: accessRow.product,
            completedChapters: "[]",
            exerciseAnswers: "{}",
            lastChapterId: 1,
            userName: input.userName,
            userGender: input.userGender,
            userBirthdate: input.userBirthdate,
            createdAt: now,
            updatedAt: now,
          });
        } else {
          await db.update(courseProgress)
            .set({
              userName: input.userName,
              userGender: input.userGender,
              userBirthdate: input.userBirthdate,
              updatedAt: now,
            })
            .where(eq(courseProgress.token, input.token));
        }
        return { success: true };
      }),
    /**
     * Generate a personalized AI analysis after completing all guide chapters.
     * Reads all exercise answers + user profile, calls LLM, saves result, sends email.
     */
    generateAnalysis: publicProcedure
      .input(z.object({ token: z.string() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [accessRow] = await db.select()
          .from(productAccessTokens)
          .where(eq(productAccessTokens.token, input.token))
          .limit(1);
        if (!accessRow) throw new TRPCError({ code: "NOT_FOUND" });
        const [progress] = await db.select()
          .from(courseProgress)
          .where(eq(courseProgress.token, input.token))
          .limit(1);
        if (!progress) throw new TRPCError({ code: "NOT_FOUND", message: "No progress found" });
        // If already generated, return cached
        if (progress.analysisResult) {
          return { analysis: progress.analysisResult };
        }
        const answers = JSON.parse(progress.exerciseAnswers || "{}") as Record<string, string>;
        const userName = progress.userName || accessRow.name || "משתתף/ת";
        const userGender = progress.userGender || "other";
        const userBirthdate = progress.userBirthdate;
        // Calculate zodiac sign if birthdate provided
        let zodiacInfo = "";
        if (userBirthdate) {
          const [, monthStr, dayStr] = userBirthdate.split("-");
          const month = parseInt(monthStr, 10);
          const day = parseInt(dayStr, 10);
          const zodiacSigns = [
            { sign: "גדי", start: [12, 22], end: [1, 19] },
            { sign: "דלי", start: [1, 20], end: [2, 18] },
            { sign: "דגים", start: [2, 19], end: [3, 20] },
            { sign: "טלה", start: [3, 21], end: [4, 19] },
            { sign: "שור", start: [4, 20], end: [5, 20] },
            { sign: "תאומים", start: [5, 21], end: [6, 20] },
            { sign: "סרטן", start: [6, 21], end: [7, 22] },
            { sign: "אריה", start: [7, 23], end: [8, 22] },
            { sign: "בתולה", start: [8, 23], end: [9, 22] },
            { sign: "מאזניים", start: [9, 23], end: [10, 22] },
            { sign: "עקרב", start: [10, 23], end: [11, 21] },
            { sign: "קשת", start: [11, 22], end: [12, 21] },
          ];
          for (const z of zodiacSigns) {
            const [sm, sd] = z.start;
            const [em, ed] = z.end;
            const afterStart = month > sm || (month === sm && day >= sd);
            const beforeEnd = month < em || (month === em && day <= ed);
            if ((sm <= em && afterStart && beforeEnd) || (sm > em && (afterStart || beforeEnd))) {
              zodiacInfo = `מזל: ${z.sign}`;
              break;
            }
          }
        }
        const QUESTIONS: Record<string, string> = {
          ch1_q1: "5 הקריטריונים הכי חשובים שלך לפרטנר",
          ch1_q2: "הצורך האמיתי מאחורי כל קריטריון",
          ch2_q1: "קשר עבר שהיה טוב - מה היה בו",
          ch2_q2: "קשר שעזבת כי האש כבתה - בדיעבד, האם היה נכון?",
          ch2_q3: "ה'ניצוץ' שאת/ה מחפש/ת - תיאור מפורט",
          ch3_q1: "דפוס שאני מזהה בקשרים שלי",
          ch3_q2: "סגנון התקשרות הכי קרוב אלי ומה בסיפור שלי מסביר אותו",
          ch3_q3: "הפחד הכי גדול שלי בקשר",
          ch4_q1: "שלושת הערכים הכי חשובים לי בחיים",
          ch4_q2: "מה קורה אצלי כשיש קונפליקט בקשר",
          ch5_q1: "התובנה הכי גדולה מהמדריך",
          ch5_q2: "שינוי אחד קטן שאעשה השבוע",
          ch5_q3: "הודעה לעצמי לפני 5 שנים על זוגיות",
        };
        const genderPronoun = userGender === "female" ? "את" : userGender === "male" ? "אתה" : "את/ה";
        const genderPossessive = userGender === "female" ? "שלך" : userGender === "male" ? "שלך" : "שלך";
        const answersText = Object.entries(QUESTIONS)
          .map(([key, question]) => {
            const answer = answers[key];
            if (!answer || answer.trim() === "") return null;
            return `שאלה: ${question}\nתשובה: ${answer.trim()}`;
          })
          .filter(Boolean)
          .join("\n\n");
        const { invokeLLM } = await import("./_core/llm");
        const systemPrompt = `את הילית כספי, מומחית לזוגיות ושדכנית עם ניסיון של שנים רבות. ${
          userGender === "female" ? `עכשיו כתבי ניתוח אישי עמוק ל${userName}, אישה שסיימה את המדריך "לבחור נכון".` :
          userGender === "male" ? `עכשיו כתבי ניתוח אישי עמוק ל${userName}, גבר שסיים את המדריך "לבחור נכון".` :
          `עכשיו כתבי ניתוח אישי עמוק ל${userName}, שסיים/ה את המדריך "לבחור נכון".`
        }

כללים קריטיים:
- כתבי בעברית חמה, אישית, ישירה. לא רשמית ולא קלינית.
- פני ישירות ל${userName} בגוף שני ${genderPronoun === "את" ? "נקבה" : genderPronoun === "אתה" ? "זכר" : "נייטרלי"}
- אסור להשתמש במקף ארוך (,) בשום מקום
- אסור לכתוב "ראיתי", "האלגוריתם", "ציון", "אחוז"
- אסור לבטיח שימצאו זוגיות או שהשיטה מבטיחה תוצאות
- כתבי רק על בסיס מה שהם כתבו, לא הנחות כלליות
- הניתוח צריך להרגיש כמו מכתב אישי ממני, לא דוח

מבנה הניתוח (כתבי בדיוק לפי המבנה הזה, עם כותרות):

## מה שראיתי בך, ${userName}

פסקה אחת חמה ואישית שמסכמת את הדפוס המרכזי שעולה מכל התשובות. מה הנושא שחוזר? מה הסיפור שמתחת לסיפור?

## הכוחות שלך

2-3 כוחות ספציפיים שעולים מהתשובות. לא מחמאות כלליות, אלא דברים ספציפיים שראיתי בתשובות שלהם.

## הדפוס שכדאי לשים לב אליו

דפוס אחד מרכזי שחוזר בתשובות (בקשרים, בבחירות, בפחדים). כתבי בחמלה ובלי שיפוטיות. הסבירי למה הדפוס הזה הגיוני בהתחשב במה שכתבו.

## מה אני ממליצה לך לקחת מכאן

2-3 המלצות ספציפיות ומעשיות שנובעות ישירות מהתשובות שלהם. לא עצות כלליות.

## הצעד הבא

פסקה קצרה שמסיימת בחמימות ומזמינה לפגישה אישית אם הם רוצים להמשיך את העבודה הזו בצורה מעמיקה יותר. ציינו שבפגישה נוכל להשתמש בתשובות שכתבו כנקודת פתיחה. לינק לפגישה: https://hilitcaspi.com/single-session`;

        const userMessage = `שם: ${userName}
${zodiacInfo ? zodiacInfo + "\n" : ""}${userGender !== "other" ? `מגדר: ${userGender === "female" ? "אישה" : "גבר"}\n` : ""}

תשובות המדריך:

${answersText}

כתבי ניתוח אישי מלא לפי המבנה שביקשתי.`;

        const response = await invokeLLM({
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
        });
        const analysisText = response?.choices?.[0]?.message?.content;
        if (!analysisText || typeof analysisText !== "string") {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to generate analysis" });
        }
        const now = Date.now();
        await db.update(courseProgress)
          .set({ analysisResult: analysisText, analysisGeneratedAt: now, updatedAt: now })
          .where(eq(courseProgress.token, input.token));
        // Send analysis email
        const email = accessRow.email;
        if (email) {
          const htmlBody = `
<div dir="rtl" style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #191265;">
  <div style="background: #191265; padding: 24px; text-align: center; border-radius: 12px 12px 0 0;">
    <h1 style="color: #ffe27c; margin: 0; font-size: 22px;">הניתוח האישי שלך</h1>
    <p style="color: rgba(255,255,255,0.8); margin: 8px 0 0; font-size: 14px;">לבחור נכון - המדריך המעשי לזוגיות</p>
  </div>
  <div style="background: #f0eadc; padding: 32px; border-radius: 0 0 12px 12px;">
    <p style="font-size: 16px; margin-bottom: 24px;">שלום ${userName},</p>
    <p style="font-size: 15px; color: #444; margin-bottom: 24px;">סיימת את המדריך. הנה הניתוח האישי שלי עבורך, על בסיס כל מה שכתבת:</p>
    <div style="background: white; border-radius: 12px; padding: 24px; line-height: 1.8; font-size: 15px; white-space: pre-wrap;">
${analysisText.replace(/## /g, '<h3 style="color: #191265; margin-top: 20px;">').replace(/\n/g, '<br>')}
    </div>
    <div style="margin-top: 32px; text-align: center;">
      <a href="https://hilitcaspi.com/single-session" style="background: #ffe27c; color: #191265; font-weight: bold; padding: 14px 28px; border-radius: 12px; text-decoration: none; font-size: 16px; display: inline-block;">
        פגישה אישית עם הילית, 500 שח
      </a>
    </div>
    <p style="font-size: 12px; color: #999; margin-top: 24px; text-align: center;">
      לביטול הרשמה לרשימת התפוצה: <a href="mailto:hilitcaspi@gmail.com?subject=הסרה מרשימת תפוצה" style="color: #999;">לחצו כאן</a>
    </p>
  </div>
</div>`;
          await sendEmail({
            to: { email, name: userName },
            subject: `הניתוח האישי שלך, ${userName} - לבחור נכון`,
            htmlContent: htmlBody,
          });
        }
        return { analysis: analysisText };
      }),
  }),
  // ── Matchmaking Questionnaire ────────────────────────────────────────────────
  matchmaking: router({
    /**
     * Save OkCupid-style compatibility answers for a registered single.
     * Called after completing the questionnaire step in /join flow.
     */
    saveAnswers: publicProcedure
      .input(z.object({
        singleId: z.number(),
        answers: z.array(z.object({
          qId: z.string(),
          myAnswer: z.union([z.number(), z.array(z.number())]),
          importance: z.union([z.literal(0), z.literal(1), z.literal(2)]),
        })),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        // Upsert: delete old answers and insert new
        await db.delete(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, input.singleId));
        await db.insert(matchmakingAnswers).values({
          singleId: input.singleId,
          answersJson: JSON.stringify(input.answers),
          completedAt: now,
          updatedAt: now,
        });
        return { success: true };
      }),

    /**
     * Get answers for a single (admin use).
     */
    getAnswers: teamProcedure
      .input(z.object({ singleId: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) return null;
        const [row] = await db.select().from(matchmakingAnswers)
          .where(eq(matchmakingAnswers.singleId, input.singleId)).limit(1);
        if (!row) return null;
        return {
          ...row,
          answers: JSON.parse(row.answersJson) as MatchAnswer[],
        };
      }),

    /**
     * Run compatibility algorithm for all active singles.
     * Returns top matches per person (admin only).
     * Threshold: 90% first, fallback to 80% if no matches found.
     */
    runMatching: teamProcedure
      .input(z.object({
        threshold: z.number().min(30).max(100).default(60),
        fallbackThreshold: z.number().min(20).max(100).default(45),
      }).optional())
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const threshold = input?.threshold ?? 60;
        const fallbackThreshold = input?.fallbackThreshold ?? 45;

        // Run matching in background to avoid 504 Gateway Timeout
        // The process takes 3-5 minutes for 130+ singles
        const runInBackground = async () => {
          try {
            console.log("[RunMatching] Background task started...");
            const bgDb = await getDb();
            if (!bgDb) return;

            const allSingles = await bgDb.select().from(singles)
              .where(eq(singles.isActive, true));
            const allAnswerRows = await bgDb.select().from(matchmakingAnswers);
            const answersMap = new Map(
              allAnswerRows.map(r => [r.singleId, JSON.parse(r.answersJson) as MatchAnswer[]])
            );
            const pool = allSingles.map(s => ({
              ...s,
              seekingGender: s.seekingGender ?? (s.gender === "female" ? "male" : "female"),
              answers: answersMap.get(s.id) ?? [],
            }));

            const newMatches: Array<{ singleAId: number; singleBId: number; score: number; scoreBreakdown?: string; autoExplanation?: string }> = [];
            const seen = new Set<string>();

            for (const person of pool) {
              let results = await findMatchesWithText(
                person.id, person.answers, person.dnaType,
                person.gender, person.seekingGender,
                person.about, person.partnerDescription,
                pool, threshold
              );
              if (results.length === 0) {
                results = await findMatchesWithText(
                  person.id, person.answers, person.dnaType,
                  person.gender, person.seekingGender,
                  person.about, person.partnerDescription,
                  pool, fallbackThreshold
                );
              }
              for (const { memberId, score } of results) {
                const key = [Math.min(person.id, memberId), Math.max(person.id, memberId)].join("-");
                if (seen.has(key)) continue;
                seen.add(key);
                const candidateInPool = pool.find(s => s.id === memberId);
                let scoreBreakdown: string | undefined;
                let autoExplanation: string | undefined;
                if (candidateInPool) {
                  const bd = computeFullScore(
                    person, candidateInPool,
                    person.answers ?? [],
                    candidateInPool.answers ?? []
                  );
                  scoreBreakdown = JSON.stringify(bd);
                  autoExplanation = await buildMatchExplanation(person, candidateInPool, bd);
                }
                newMatches.push({ singleAId: person.id, singleBId: memberId, score, scoreBreakdown, autoExplanation });
              }
            }

            let inserted = 0;
            for (const m of newMatches) {
              const [existing] = await bgDb.select().from(matches).where(
                or(
                  and(eq(matches.singleAId, m.singleAId), eq(matches.singleBId, m.singleBId)),
                  and(eq(matches.singleAId, m.singleBId), eq(matches.singleBId, m.singleAId))
                )
              ).limit(1);
              // Never re-propose a rejected pair — if it exists in any status (including rejected), skip it
              if (existing) continue;

              await bgDb.insert(matches).values({
                singleAId: m.singleAId,
                singleBId: m.singleBId,
                score: m.score,
                scoreBreakdown: m.scoreBreakdown,
                autoExplanation: m.autoExplanation,
                status: "pending",
                updatedAt: Date.now(),
              });
              inserted++;
            }
            console.log(`[RunMatching] Background complete: ${newMatches.length} found, ${inserted} newly inserted`);
          } catch (err) {
            console.error("[RunMatching] Background error:", err);
          }
        };

        // Fire and forget, return immediately
        runInBackground();

        return { totalFound: 0, newlyInserted: 0, status: "started", message: "ההתאמות רצות ברקע. תוצאות יופיעו תוך מספר דקות." };
      }),

    /**
     * Run the matching algorithm for a single specific person.
     * Useful when a person has fewer than 3 matches and you want to top them up.
     */
    runMatchingForSingle: teamProcedure
      .input(z.object({ singleId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [single] = await db.select().from(singles).where(eq(singles.id, input.singleId)).limit(1);
        if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "רווק לא נמצא" });
        await generateMatchesForSingle(single.id, single.gender);
        return { success: true };
      }),

    /**
     * Refresh scoreBreakdown for existing matches that have hasAnswers=false.
     * Run this after singles complete the scientific questionnaire.
     */
    refreshMatchScores: teamProcedure.mutation(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      // Load all active singles with their questionnaire answers
      const allSingles = await db.select().from(singles).where(eq(singles.isActive, true));
      const allAnswerRows = await db.select().from(matchmakingAnswers);
      const answersMap = new Map(
        allAnswerRows.map(r => [r.singleId, JSON.parse(r.answersJson) as MatchAnswer[]])
      );
      const singlesMap = new Map(allSingles.map(s => [s.id, { ...s, answers: answersMap.get(s.id) ?? [] }]));

      // Get all matches with scoreBreakdown
      const allMatches = await db.select().from(matches).where(isNotNull(matches.scoreBreakdown));

      let updated = 0;
      for (const m of allMatches) {
        try {
          const bd = JSON.parse(m.scoreBreakdown!);
          // Only refresh if hasAnswers is false
          if (bd.hasAnswers) continue;

          const sA = singlesMap.get(m.singleAId);
          const sB = singlesMap.get(m.singleBId);
          if (!sA || !sB) continue;

          // Recompute with latest answers
          const newBd = computeFullScore(sA as any, sB as any, sA.answers, sB.answers);
          const newExplanation = await buildMatchExplanation(sA, sB, newBd);

          await db.update(matches)
            .set({
              score: newBd.total,
              scoreBreakdown: JSON.stringify(newBd),
              autoExplanation: newExplanation,
              updatedAt: Date.now(),
            })
            .where(eq(matches.id, m.id));
          updated++;
        } catch {
          // skip malformed breakdown
        }
      }

      return { updated };
    }),

    /**
     * Get all pending matches awaiting Hilit's approval.
     */
    getPendingMatches: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      const pendingMatches = await db.select().from(matches)
        .where(pendingOwnerReviewSql())
        .orderBy(desc(matches.score ?? 0));

      const inputs = await loadMatchScoreInputs(db, Array.from(new Set(pendingMatches.flatMap(m => [m.singleAId, m.singleBId]))));
      return pendingMatches.map(m => {
        const singleA = inputs.people.get(m.singleAId);
        const singleB = inputs.people.get(m.singleBId);
        const score = presentMatchScore(m, singleA, singleB, inputs.answers.get(m.singleAId), inputs.answers.get(m.singleBId));
        return { match: { ...m, ...score }, singleA: singleA ?? null, singleB: singleB ?? null };
      }).sort((a, b) => (b.match.score ?? -1) - (a.match.score ?? -1));
    }),

    /**
     * Approve a match and send proposal emails to both parties.
     * Hilit reviews and clicks "approve" - emails go out automatically.
     */
    approveMatch: teamProcedure
      .input(z.object({
        matchId: z.number(),
        hilitsNote: z.string().optional(), // Personal note from Hilit about why she believes in this match
        allowCriteriaOverride: z.boolean().optional().default(false),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [match] = await db.select().from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (!match) throw new TRPCError({ code: "NOT_FOUND" });
        if (match.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "Match is not pending" });
        if (String(match.notes || "").startsWith(BOOST_CANDIDATE_NOTE_MARKER)) {
          const [manualCandidate] = await db.select({ id: matches.id }).from(matches)
            .where(and(eq(matches.id, match.id), unclaimedHighBoostReviewSql())).limit(1);
          if (!manualCandidate) {
            throw new TRPCError({ code: "CONFLICT", message: "אפשרות Boost זו אינה זמינה לאישור במסלול הרגיל או קשורה לבקשת Boost בטיפול." });
          }
        }

        const [singleA] = await db.select().from(singles).where(eq(singles.id, match.singleAId)).limit(1);
        const [singleB] = await db.select().from(singles).where(eq(singles.id, match.singleBId)).limit(1);
        if (!singleA || !singleB) throw new TRPCError({ code: "NOT_FOUND" });
        const [answerRowA, answerRowB] = await Promise.all([
          db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleA.id)).limit(1),
          db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleB.id)).limit(1),
        ]);
        const parsedA: MatchAnswer[] = answerRowA[0]?.answersJson ? (typeof answerRowA[0].answersJson === "string" ? JSON.parse(answerRowA[0].answersJson) : answerRowA[0].answersJson as MatchAnswer[]) : [];
        const parsedB: MatchAnswer[] = answerRowB[0]?.answersJson ? (typeof answerRowB[0].answersJson === "string" ? JSON.parse(answerRowB[0].answersJson) : answerRowB[0].answersJson as MatchAnswer[]) : [];
        const {
          breakdown: verifiedBreakdown,
          criteriaOverrideApplied,
          warnings: criteriaWarnings,
        } = computeFullScoreForAdminSend(
          singleA as any,
          singleB as any,
          parsedA,
          parsedB,
          input.allowCriteriaOverride,
        );
        if (verifiedBreakdown.total === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: verifiedBreakdown.details.find(detail => detail.startsWith("פסילה מוחלטת:")) || "ההתאמה סותרת קו אדום ולא תישלח." });
        }

        // Exclude only this unsent draft; every other real blocker remains protected.
        const availabilityNow = Date.now();
        const [activeMatchA, activeMatchB] = await Promise.all([
          findBlockingMatchForSingle(db, match.singleAId, availabilityNow, input.matchId),
          findBlockingMatchForSingle(db, match.singleBId, availabilityNow, input.matchId),
        ]);
        const activeWarnings: string[] = [];
        if (activeMatchA) activeWarnings.push(`${singleA.firstName} כבר בהתאמה פעילה`);
        if (activeMatchB) activeWarnings.push(`${singleB.firstName} כבר בהתאמה פעילה`);
        if (activeWarnings.length > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `שים לב: ${activeWarnings.join(" ו-")}. יש לבדוק את ההתאמה החוסמת בפרופיל לפני שליחה נוספת. סיום התאמה נעשה ידנית בלבד.`
          });
        }

        // Generate approval tokens for both singles
        const tokenA = crypto.randomBytes(24).toString("hex");
        const tokenB = crypto.randomBytes(24).toString("hex");
        const expiresAt = Date.now() + 48 * 60 * 60 * 1000; // 48 hours
        const now = Date.now();

        const criteriaOverrideNote = criteriaOverrideApplied
          ? `[CRITERIA_OVERRIDE] ${criteriaWarnings.join(" | ") || "Admin-approved one-off match"}`
          : null;
        const [clickNoteA, clickNoteB] = await Promise.all([
          getClickRecommendationRecipientNarrative(db, match, singleA.id),
          getClickRecommendationRecipientNarrative(db, match, singleB.id),
        ]);
        const existingNotes = regularReviewNotes(match.notes).trim();
        const updatedNotes = criteriaOverrideNote && !existingNotes.includes("[CRITERIA_OVERRIDE]")
          ? [existingNotes, criteriaOverrideNote].filter(Boolean).join("\n")
          : existingNotes || null;

        await db.update(matches).set({
          status: "proposed",
          approvalTokenA: tokenA,
          approvalTokenB: tokenB,
          approvalExpiresAt: expiresAt,
          proposedAt: now,
          ownerApprovedAt: now,
          score: verifiedBreakdown.total,
          notes: updatedNotes,
          updatedAt: now,
        }).where(eq(matches.id, input.matchId));

        const score = verifiedBreakdown.total;
        const baseUrl = "https://hilitcaspi.com";

        // Build Hilit's personal note based on DNA compatibility + profile details
        const dnaLabels = DNA_HEBREW_LABELS;
        const dnaA = singleA.dnaType ? (singleA.gender === "female" ? DNA_PROFILES[singleA.dnaType]?.label_f : singleA.gender === "male" ? DNA_PROFILES[singleA.dnaType]?.label_m : undefined) || dnaLabels[singleA.dnaType] || singleA.dnaType : null;
        const dnaB = singleB.dnaType ? (singleB.gender === "female" ? DNA_PROFILES[singleB.dnaType]?.label_f : singleB.gender === "male" ? DNA_PROFILES[singleB.dnaType]?.label_m : undefined) || dnaLabels[singleB.dnaType] || singleB.dnaType : null;
        const defaultNote = input.hilitsNote ||
          `ההצעה נבחרה על בסיס ${score >= 80 ? "התאמה גבוהה בנתוני הפרופיל" : score >= 60 ? "התאמה בנתוני הפרופיל" : "פוטנציאל להיכרות"} בכמה רמות${dnaA && dnaB ? `. הפרופיל של ${singleA.firstName}: ${dnaA}, והפרופיל של ${singleB.firstName}: ${dnaB}, ושאלוני ההתאמה מצביעים על נקודות שכדאי לבדוק בהיכרות` : ""}. ${singleA.city === singleB.city ? `שניכם מ${singleA.city}, מה שמקל על מפגש ראשון. ` : ""}ההיכרות תאפשר לבדוק אם יש גם חיבור אישי.`;

        // Send proposal emails to both singles
        const emailA = buildMatchProposalEmailTemplate({
          firstName: singleA.firstName,
          recipientGender: (singleA.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleB),
          compatibilityScore: score,
          hilitsNote: clickNoteA ?? defaultNote,
          noteSource: input.hilitsNote?.trim() ? "hilit" : "ai",
          yesUrl: `${baseUrl}/match/respond?token=${tokenA}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenA}&response=no`,
          recipientEmail: singleA.email!,
          singleId: singleA.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenA}&side=a`,
        });
        const emailB = buildMatchProposalEmailTemplate({
          firstName: singleB.firstName,
          recipientGender: (singleB.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleA),
          compatibilityScore: score,
          hilitsNote: clickNoteB ?? defaultNote,
          noteSource: input.hilitsNote?.trim() ? "hilit" : "ai",
          yesUrl: `${baseUrl}/match/respond?token=${tokenB}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenB}&response=no`,
          recipientEmail: singleB.email!,
          singleId: singleB.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenB}&side=b`,
        });

        const [emailResultA, emailResultB] = await Promise.all([
          sendMatchProposalEmail(db, singleA.id, now, { to: { email: singleA.email!, name: singleA.firstName }, subject: emailA.subject, htmlContent: emailA.htmlBody, textContent: emailA.textBody }),
          sendMatchProposalEmail(db, singleB.id, now, { to: { email: singleB.email!, name: singleB.firstName }, subject: emailB.subject, htmlContent: emailB.htmlBody, textContent: emailB.textBody }),
        ]);
        await recordProposalEmailResults(db, {
          matchId: input.matchId,
          recipientA: { singleId: singleA.id, result: emailResultA },
          recipientB: { singleId: singleB.id, result: emailResultB },
        });
        const smsResult = await sendInitialMatchSmsOnce(db, {
          matchId: input.matchId,
          score,
          recipientA: { singleId: singleA.id, phone: singleA.phone, firstName: singleA.firstName, matchFirstName: singleB.firstName, isActive: singleA.isActive, isSeed: singleA.isSeed },
          recipientB: { singleId: singleB.id, phone: singleB.phone, firstName: singleB.firstName, matchFirstName: singleA.firstName, isActive: singleB.isActive, isSeed: singleB.isSeed },
          proposalEmailResults: { A: emailResultA, B: emailResultB },
        });

        await syncBoostRequestAfterMatchDecision(db, { matchId: input.matchId, decision: "approved" });

        return { success: true, sentTo: [emailResultA.success ? singleA.email : null, emailResultB.success ? singleB.email : null].filter(Boolean), smsSent: { A: smsResult.sentA, B: smsResult.sentB } };
      }),

    /**
     * Owner clicks approve/reject in email. If approve → sends proposal emails to both singles.
     */
    ownerApproveMatch: publicProcedure
      .input(z.object({
        token: z.string(),
        action: z.enum(["approve", "reject"]),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [match] = await db.select().from(matches).where(eq(matches.ownerApprovalToken, input.token)).limit(1);
        if (!match) throw new TRPCError({ code: "NOT_FOUND", message: "קישור לא תקין" });
        if (input.action === "reject") {
          await db.update(matches).set({ status: "rejected", updatedAt: Date.now() }).where(eq(matches.id, match.id));
          return { success: true, action: "rejected" };
        }
        if (wasMatchProposalSent(match)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "ההתאמה הזו כבר נשלחה בעבר ולא תישלח פעם נוספת.",
          });
        }
        // action === "approve" → generate tokens and send to both singles
        const [singleA] = await db.select().from(singles).where(eq(singles.id, match.singleAId)).limit(1);
        const [singleB] = await db.select().from(singles).where(eq(singles.id, match.singleBId)).limit(1);
        if (!singleA || !singleB) throw new TRPCError({ code: "NOT_FOUND" });
        const activeConnection = await db.select({ id: matches.id }).from(matches).where(and(
          ne(matches.id, match.id),
          or(
            eq(matches.singleAId, singleA.id), eq(matches.singleBId, singleA.id),
            eq(matches.singleAId, singleB.id), eq(matches.singleBId, singleB.id),
          ),
          or(
            eq(matches.status, "proposed"),
            and(eq(matches.status, "matched"), isNull(matches.returnedToPoolAt), or(isNull(matches.matchDetailStatus), ne(matches.matchDetailStatus, "ended"))),
          ),
        )).limit(1);
        if (activeConnection.length) throw new TRPCError({ code: "CONFLICT", message: "אחד הצדדים כבר בהתאמה או קשר פעיל, ולכן ההצעה לא נשלחה." });
        const [answerRowA, answerRowB] = await Promise.all([
          db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleA.id)).limit(1),
          db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, singleB.id)).limit(1),
        ]);
        const parsedA: MatchAnswer[] = answerRowA[0]?.answersJson ? (typeof answerRowA[0].answersJson === "string" ? JSON.parse(answerRowA[0].answersJson) : answerRowA[0].answersJson as MatchAnswer[]) : [];
        const parsedB: MatchAnswer[] = answerRowB[0]?.answersJson ? (typeof answerRowB[0].answersJson === "string" ? JSON.parse(answerRowB[0].answersJson) : answerRowB[0].answersJson as MatchAnswer[]) : [];
        const verifiedBreakdown = computeFullScore(singleA as any, singleB as any, parsedA, parsedB);
        if (verifiedBreakdown.total === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: verifiedBreakdown.details.find(detail => detail.startsWith("פסילה מוחלטת:")) || "ההתאמה סותרת קו אדום ולא תישלח." });
        }
        const [clickNoteA, clickNoteB] = await Promise.all([
          getClickRecommendationRecipientNarrative(db, match, singleA.id),
          getClickRecommendationRecipientNarrative(db, match, singleB.id),
        ]);
        const tokenA = crypto.randomBytes(24).toString("hex");
        const tokenB = crypto.randomBytes(24).toString("hex");
        const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
        const now = Date.now();
        await db.update(matches).set({
          status: "proposed",
          approvalTokenA: tokenA,
          approvalTokenB: tokenB,
          approvalExpiresAt: expiresAt,
          proposedAt: now,
          ownerApprovedAt: now,
          score: verifiedBreakdown.total,
          updatedAt: now,
        }).where(eq(matches.id, match.id));
        const score = verifiedBreakdown.total;
        const baseUrl = "https://hilitcaspi.com";
        const matchReason = "ההצעה מבוססת על השוואת נתוני הפרופיל, ההעדפות ושאלוני ההתאמה. כדאי לבדוק בשיחה את הציפיות, אורח החיים והתקשורת, ולראות אם יש גם חיבור אישי.";
        const emailA = buildMatchProposalEmailTemplate({
          firstName: singleA.firstName,
          recipientGender: (singleA.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleB),
          compatibilityScore: score,
          hilitsNote: clickNoteA ?? matchReason,
          yesUrl: `${baseUrl}/match/respond?token=${tokenA}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenA}&response=no`,
          recipientEmail: singleA.email!,
          singleId: singleA.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenA}&side=a`,
        });
        const emailB = buildMatchProposalEmailTemplate({
          firstName: singleB.firstName,
          recipientGender: (singleB.gender as "male" | "female" | "other") ?? undefined,
          ...matchEmailProfile(singleA),
          compatibilityScore: score,
          hilitsNote: clickNoteB ?? matchReason,
          yesUrl: `${baseUrl}/match/respond?token=${tokenB}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${tokenB}&response=no`,
          recipientEmail: singleB.email!,
          singleId: singleB.id,
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenB}&side=b`,
        });
        const [emailResultA, emailResultB] = await Promise.all([
          sendMatchProposalEmail(db, singleA.id, now, { to: { email: singleA.email!, name: singleA.firstName }, subject: emailA.subject, htmlContent: emailA.htmlBody, textContent: emailA.textBody }),
          sendMatchProposalEmail(db, singleB.id, now, { to: { email: singleB.email!, name: singleB.firstName }, subject: emailB.subject, htmlContent: emailB.htmlBody, textContent: emailB.textBody }),
        ]);
        await recordProposalEmailResults(db, {
          matchId: match.id,
          recipientA: { singleId: singleA.id, result: emailResultA },
          recipientB: { singleId: singleB.id, result: emailResultB },
        });
        await notifyOwner({ title: "✅ התאמה נשלחה!", content: `ההצעה ל-${singleA.firstName} ו-${singleB.firstName} נשלחה בהצלחה.` });
        const smsResult = await sendInitialMatchSmsOnce(db, {
          matchId: match.id,
          score,
          recipientA: { singleId: singleA.id, phone: singleA.phone, firstName: singleA.firstName, matchFirstName: singleB.firstName, isActive: singleA.isActive, isSeed: singleA.isSeed },
          recipientB: { singleId: singleB.id, phone: singleB.phone, firstName: singleB.firstName, matchFirstName: singleA.firstName, isActive: singleB.isActive, isSeed: singleB.isSeed },
          proposalEmailResults: { A: emailResultA, B: emailResultB },
        });
        return { success: true, action: "approved", sentTo: [emailResultA.success ? singleA.email : null, emailResultB.success ? singleB.email : null].filter(Boolean), smsSent: { A: smsResult.sentA, B: smsResult.sentB } };
      }),

    /**
     * Get match details by token — used to show the match card before the user responds.
     * Does NOT consume the token.
     */
    getMatchDetails: publicProcedure
      .input(z.object({ token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [match] = await db.select().from(matches).where(
          or(
            eq(matches.approvalTokenA, input.token),
            eq(matches.approvalTokenB, input.token)
          )
        ).limit(1);

        if (!match) throw new TRPCError({ code: "NOT_FOUND", message: "קישור לא תקין" });

        const isA = match.approvalTokenA === input.token;
        const mySingleId = isA ? match.singleAId : match.singleBId;
        const partnerSingleId = isA ? match.singleBId : match.singleAId;

        // Check if expired — return expired flag instead of throwing so frontend can show a specific message
        const proposalDeadline = getProposalDeadline(match);
        const isExpired = (proposalDeadline != null && Date.now() >= proposalDeadline) || match.status === "expired";

        const [[me], [partner]] = await Promise.all([
          db.select().from(singles).where(eq(singles.id, mySingleId)).limit(1),
          db.select().from(singles).where(eq(singles.id, partnerSingleId)).limit(1),
        ]);

        const responseView = getMatchResponseView(match, input.token, Date.now());
        const isBoost = String(match.autoExplanation || "").startsWith("[BOOST]") || String(match.notes || "").startsWith("[BOOST_SENT]");
        const boostPartnerCard = partner && isBoost ? buildAnonymousBoostCard(partner, match, me) : null;

        return {
          matchId: match.id,
          score: Math.round(Number(match.score || 0)),
          ...responseView,
          canRespondAfterDecline: responseView.canRespond,
          proposalSource: isBoost ? "boost" as const : "manual" as const,
          partner: partner ? (isBoost ? {
            firstName: partner.firstName,
            age: partner.age,
            city: partner.city,
            height: partner.height,
            education: partner.education,
            occupation: redactMatchProposalText(partner.occupation),
            about: redactMatchProposalText(partner.about),
            photoUrl: partner.photoUrl,
            religiosity: partner.religiosity,
            maritalStatus: partner.maritalStatus,
            hasKids: partner.hasKids,
            numKids: partner.numKids,
            wantsKids: partner.wantsKids,
            dnaType: partner.dnaType,
            gender: partner.gender,
            reasons: boostPartnerCard?.reasons || [],
            considerations: [],
            isAnonymous: false,
          } : {
            firstName: partner.firstName,
            age: partner.age,
            city: partner.city,
            height: partner.height,
            education: partner.education,
            occupation: redactMatchProposalText(partner.occupation),
            about: redactMatchProposalText(partner.about),
            photoUrl: partner.photoUrl,
            religiosity: partner.religiosity,
            maritalStatus: partner.maritalStatus,
            hasKids: partner.hasKids,
            numKids: partner.numKids,
            wantsKids: partner.wantsKids,
            dnaType: partner.dnaType,
            gender: partner.gender,
            reasons: [],
            considerations: [],
            isAnonymous: false,
          }) : null,
          myName: me?.firstName ?? "",
          narrative: isExpired ? null : await getClickRecommendationRecipientNarrative(db, match, mySingleId),
        };
      }),

    /**
     * Handle match response (yes/no) from a single via email link.
     * When both say yes → send contact reveal emails.
     */
    respondToMatch: publicProcedure
      .input(z.object({
        token: z.string(),
        response: z.enum(["yes", "no"]),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const now = Date.now();
        const recorded = await recordMatchDecision(db, input.token, input.response);
        if (recorded.kind === "invalid") throw new TRPCError({ code: "NOT_FOUND", message: "קישור לא תקין" });
        if (recorded.kind === "expired") throw new TRPCError({ code: "BAD_REQUEST", message: "הקישור פג תוקף" });
        if (recorded.kind === "already") return getMatchResponseView(recorded.match, input.token, now);
        if (recorded.kind === "closed") return { alreadyResponded: false, closed: true, status: recorded.match.status };
        const { match, isA } = recorded;
        const isBoost = String(match.autoExplanation || "").startsWith("[BOOST]") || String(match.notes || "").startsWith("[BOOST_SENT]");
        if (recorded.lateFeedback) {
          // Choice is recorded; the current page explains the outcome. No duplicate email.
          return { success: true, closed: true, lateFeedback: true, status: "rejected", responseOutcome: "not_matched" as const };
        }
        if (input.response === "no") {
          if (isBoost) {
            await syncBoostRequestAfterMatchDecision(db, {
              matchId: match.id,
              decision: "rejected",
              reason: "boost_participant_declined",
              now,
            });
          }
          // If the other party already said yes, send them a consolation email
          const otherAlreadyApproved = isA ? match.approvedByB : match.approvedByA;
          if (otherAlreadyApproved) {
            const otherSingleId = isA ? match.singleBId : match.singleAId;
            const declinerSingleId = isA ? match.singleAId : match.singleBId;
            const [[otherSingle], [declinerSingle]] = await Promise.all([
              db.select().from(singles).where(eq(singles.id, otherSingleId)).limit(1),
              db.select().from(singles).where(eq(singles.id, declinerSingleId)).limit(1),
            ]);
            if (otherSingle?.email) {
              const consolation = buildConsolationEmail({
                firstName: otherSingle.firstName,
                matchFirstName: declinerSingle?.firstName,
                recipientEmail: otherSingle.email,
                singleId: otherSingle.id,
              });
              sendEmail({
                to: { email: otherSingle.email, name: otherSingle.firstName },
                subject: consolation.subject,
                htmlContent: consolation.htmlBody, textContent: consolation.textBody,
              }).catch(err => console.error("[Consolation email] Failed:", err));
            }
          }
          return { success: true, status: "rejected", responseOutcome: "not_matched" as const };
        }

        // Only the transaction that transitions to mutual yes performs reveal effects.
        if (recorded.becameMatched) {
          const [singleA] = await db.select().from(singles).where(eq(singles.id, match.singleAId)).limit(1);
          const [singleB] = await db.select().from(singles).where(eq(singles.id, match.singleBId)).limit(1);

          if (singleA && singleB) {
            const score = match.score ?? 0;
            await Promise.all([
              singleA.email ? ensurePositiveFeedbackRequest({
                requestKey: buildFeedbackRequestKey({ touchpoint: "match_mutual", subjectId: match.id, contactId: singleA.id }),
                touchpoint: "match_mutual",
                deliveryChannel: "email",
                proofType: "success",
                sourceType: isBoost ? "boost" : "match",
                contactName: singleA.firstName,
                contactEmail: singleA.email,
                contactPhone: singleA.phone,
                singleId: singleA.id,
                matchId: match.id,
                sourceSnapshot: { matchedAt: now, proposalSource: isBoost ? "boost" : "regular", score, campaignVariant: "match_testimonial_request" },
                scheduledAt: now,
              }) : Promise.resolve(null),
              singleB.email ? ensurePositiveFeedbackRequest({
                requestKey: buildFeedbackRequestKey({ touchpoint: "match_mutual", subjectId: match.id, contactId: singleB.id }),
                touchpoint: "match_mutual",
                deliveryChannel: "email",
                proofType: "success",
                sourceType: isBoost ? "boost" : "match",
                contactName: singleB.firstName,
                contactEmail: singleB.email,
                contactPhone: singleB.phone,
                singleId: singleB.id,
                matchId: match.id,
                sourceSnapshot: { matchedAt: now, proposalSource: isBoost ? "boost" : "regular", score, campaignVariant: "match_testimonial_request" },
                scheduledAt: now,
              }) : Promise.resolve(null),
            ]);
            const dashboardUrlA = singleA.questionnaireToken
              ? `https://hilitcaspi.com/my-profile?email=${encodeURIComponent(singleA.email || "")}&token=${encodeURIComponent(singleA.questionnaireToken)}&tab=matches`
              : "https://hilitcaspi.com/my-profile";
            const dashboardUrlB = singleB.questionnaireToken
              ? `https://hilitcaspi.com/my-profile?email=${encodeURIComponent(singleB.email || "")}&token=${encodeURIComponent(singleB.questionnaireToken)}&tab=matches`
              : "https://hilitcaspi.com/my-profile";
            const tipFemale = `בחרי מקום שקט שמאפשר שיחה אמיתית. בואי פתוחה, בלי ציפיות מוגדרות מראש. תני לשיחה לזרום באופן טבעי   הסקרנות האמיתית שלך היא הנכס הגדול ביותר שלך.`;
            const tipMale = `בחר מקום שקט שמאפשר שיחה אמיתית. בוא סקרן, לא מוכן. שאל שאלות אמיתיות ותקשיב   לא כדי לענות, אלא כדי להבין. הנוכחות שלך היא מה שתזכר.`;

            const emailRevealA = buildContactRevealEmailTemplate({
              firstName: singleA.firstName,
              gender: (singleA.gender as "male" | "female" | "other") ?? "other",
              ...matchEmailProfile(singleB),
              matchLastName: singleB.lastName ?? undefined,
              matchPhone: singleB.phone ?? "",
              matchEmail: singleB.email ?? "",
              compatibilityScore: score,
              preDateTip: singleA.gender === "female" ? tipFemale : singleA.gender === "male" ? tipMale : "כדאי להגיע למפגש בסקרנות ובלב פתוח, בלי ציפייה לשלמות.",
              recipientEmail: singleA.email!,
              singleId: singleA.id,
              dashboardUrl: dashboardUrlA,
              proposalSource: isBoost ? "boost" : "regular",
            });

            const emailRevealB = buildContactRevealEmailTemplate({
              firstName: singleB.firstName,
              gender: (singleB.gender as "male" | "female" | "other") ?? "other",
              ...matchEmailProfile(singleA),
              matchLastName: singleA.lastName ?? undefined,
              matchPhone: singleA.phone ?? "",
              matchEmail: singleA.email ?? "",
              compatibilityScore: score,
              preDateTip: singleB.gender === "female" ? tipFemale : singleB.gender === "male" ? tipMale : "כדאי להגיע למפגש בסקרנות ובלב פתוח, בלי ציפייה לשלמות.",
              recipientEmail: singleB.email!,
              singleId: singleB.id,
              dashboardUrl: dashboardUrlB,
              proposalSource: isBoost ? "boost" : "regular",
            });

            // Send contact reveal emails to both
            await Promise.all([
              sendEmail({
                to: { email: singleA.email!, name: singleA.firstName },
                subject: emailRevealA.subject,
                htmlContent: emailRevealA.htmlBody, textContent: emailRevealA.textBody,
              }),
              sendEmail({
                to: { email: singleB.email!, name: singleB.firstName },
                subject: emailRevealB.subject,
                htmlContent: emailRevealB.htmlBody, textContent: emailRevealB.textBody,
              }),
            ]);
            await notifyOwner({
              title: "💛 התאמה הצליחה!",
              content: `${singleA.firstName} ו-${singleB.firstName} שניהם אמרו כן! הפרטים נשלחו.`,
            });
          }

          return { success: true, status: "matched", bothApproved: true, responseOutcome: "matched" as const };
        }

        return { success: true, status: "waiting", bothApproved: false, responseOutcome: "waiting" as const };
      }),

    /**
     * Reject a pending match (admin dismisses it without sending).
     */
    rejectMatch: teamProcedure
      .input(z.object({ matchId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        await db.update(matches).set({ status: "rejected", matchDetailStatus: "ended", updatedAt: now }).where(eq(matches.id, input.matchId));
        await syncBoostRequestAfterMatchDecision(db, { matchId: input.matchId, decision: "rejected", now });
        return { success: true };
      }),

    /**
     * Admin: list all singles in the database.
     */
    listSingles: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const [singleRows, boostRows, plusRows] = await Promise.all([
        db.select().from(singles)
          .where(and(eq(singles.isSeed, false), eq(singles.isActive, true)))
          .orderBy(desc(singles.createdAt)),
        db.select({
          singleId: matchBoostMemberships.singleId,
          status: matchBoostMemberships.status,
          consentedAt: matchBoostMemberships.consentedAt,
          consentVersion: matchBoostMemberships.consentVersion,
        }).from(matchBoostMemberships),
        db.select({
          singleId: plusPilotMembers.singleId,
          status: plusPilotMembers.status,
          billingStatus: plusPilotMembers.billingStatus,
        }).from(plusPilotMembers),
      ]);
      const boostBySingle = new Map(boostRows.map(row => [row.singleId, row]));
      const plusBySingle = new Map(plusRows.map(row => [row.singleId, row]));
      return singleRows.map(single => ({
        ...single,
        boostStatus: boostBySingle.get(single.id)?.status ?? null,
        boostConsentedAt: boostBySingle.get(single.id)?.consentedAt ?? null,
        boostConsentVersion: boostBySingle.get(single.id)?.consentVersion ?? null,
        plusStatus: plusBySingle.get(single.id)?.status ?? null,
        plusBillingStatus: plusBySingle.get(single.id)?.billingStatus ?? null,
      }));
    }),

    boostMembersOverview: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const membershipRows = await db.select({
        membershipId: matchBoostMemberships.id,
        singleId: matchBoostMemberships.singleId,
        membershipStatus: matchBoostMemberships.status,
        consentVersion: matchBoostMemberships.consentVersion,
        algorithmicDisclosureAccepted: matchBoostMemberships.algorithmicDisclosureAccepted,
        anonymousProfileAccepted: matchBoostMemberships.anonymousProfileAccepted,
        termsAccepted: matchBoostMemberships.termsAccepted,
        consentedAt: matchBoostMemberships.consentedAt,
        optedOutAt: matchBoostMemberships.optedOutAt,
        source: matchBoostMemberships.source,
        pilotCohort: matchBoostMemberships.pilotCohort,
        lastActiveAt: matchBoostMemberships.lastActiveAt,
        membershipUpdatedAt: matchBoostMemberships.updatedAt,
        firstName: singles.firstName,
        isCoachingClient: singles.isCoachingClient,
        isNotBasic: singles.isNotBasic,
        isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
        lastName: singles.lastName,
        email: singles.email,
        phone: singles.phone,
        gender: singles.gender,
        age: singles.age,
        city: singles.city,
        isActive: singles.isActive,
        isPaid: singles.isPaid,
      }).from(matchBoostMemberships)
        .innerJoin(singles, eq(matchBoostMemberships.singleId, singles.id))
        .where(eq(singles.isSeed, false))
        .orderBy(desc(matchBoostMemberships.consentedAt), desc(matchBoostMemberships.updatedAt));

      const rows = membershipRows.map(row => ({
        ...row,
        state: getBoostAdminState(row, BOOST_CONSENT_VERSION),
      }));
      return {
        consentVersion: BOOST_CONSENT_VERSION,
        counts: summarizeBoostMembers(membershipRows, BOOST_CONSENT_VERSION),
        rows,
      };
    }),

    /**
     * Admin: list inactive singles (paid but didn't complete questionnaire) - shown as leads.
     */
    listInactiveSingles: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const [singleRows, boostRows] = await Promise.all([
        db.select().from(singles)
          .where(and(eq(singles.isSeed, false), eq(singles.isActive, false), eq(singles.isPaid, true)))
          .orderBy(desc(singles.createdAt)),
        db.select({
          singleId: matchBoostMemberships.singleId,
          status: matchBoostMemberships.status,
          consentedAt: matchBoostMemberships.consentedAt,
          consentVersion: matchBoostMemberships.consentVersion,
        }).from(matchBoostMemberships),
      ]);
      const boostBySingle = new Map(boostRows.map(row => [row.singleId, row]));
      return singleRows.map(single => ({
        ...single,
        boostStatus: boostBySingle.get(single.id)?.status ?? null,
        boostConsentedAt: boostBySingle.get(single.id)?.consentedAt ?? null,
        boostConsentVersion: boostBySingle.get(single.id)?.consentVersion ?? null,
      }));
    }),

    /**
     * Admin: list all matches (all statuses) for CRM.
     */
    getCrmMatchIndex: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      return db ? getCrmMatchIndex(db) : [];
    }),
    getCrmMatchDetails: teamProcedure
      .input(z.object({ matchId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        return db ? getCrmMatchDetails(db, input.matchId) : null;
      }),
    listPendingMatches: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];

      const rawMatches = await db.select().from(matches)
        .where(or(visibleMatchSql(BOOST_CANDIDATE_NOTE_MARKER), unclaimedHighBoostReviewSql()))
        .orderBy(desc(matches.createdAt), desc(matches.score), desc(matches.id)); // newest first; stable ties

      // Keep every historical proposal. If the same pair was sent again later, each
      // proposal is a separate lifecycle event and must remain visible in the CRM.
      const allMatches = [...rawMatches]
        .sort((a, b) => {
          const aTime = a.proposedAt ? Number(a.proposedAt) : (a.createdAt instanceof Date ? a.createdAt.getTime() : Number(a.createdAt) || 0);
          const bTime = b.proposedAt ? Number(b.proposedAt) : (b.createdAt instanceof Date ? b.createdAt.getTime() : Number(b.createdAt) || 0);
          return bTime - aTime;
        });

      // Enrich with single names
      const singleIds = Array.from(new Set(allMatches.flatMap(m => [m.singleAId, m.singleBId])));
      // Score with full profiles and answers, not the partial display projection.
      const scoreInputs = await loadMatchScoreInputs(db, singleIds);
      const singleMap = scoreInputs.people;

      const boostRequestRows = await db.select({ matchId: matchBoostRequests.matchId, singleId: matchBoostRequests.singleId, fulfilledAt: matchBoostRequests.fulfilledAt })
        .from(matchBoostRequests).where(isNotNull(matchBoostRequests.fulfilledAt)).orderBy(desc(matchBoostRequests.fulfilledAt));
      const boostSenderByMatch = new Map<number, number>();
      for (const request of boostRequestRows) {
        if (request.matchId === null) continue; // An unused gift credit is not a match.
        if (!boostSenderByMatch.has(request.matchId)) boostSenderByMatch.set(request.matchId, request.singleId);
      }
      return allMatches.map(m => {
        const a = singleMap.get(m.singleAId);
        const b = singleMap.get(m.singleBId);
        return {
          ...m,
          ...presentMatchScore(m, a, b, scoreInputs.answers.get(m.singleAId), scoreInputs.answers.get(m.singleBId)),
          boostInitiatorId: boostSenderByMatch.get(m.id) ?? null,
          proposalSource: String(m.autoExplanation || "").startsWith("[BOOST]") || String(m.notes || "").startsWith("[BOOST_SENT]") ? "boost" as const : "regular" as const,
          outcomeFeedback: parseMatchOutcomeNotes(m.notes),
          singleAName: a ? `${a.firstName} ${a.lastName || ""}`.trim() : undefined,
          singleBName: b ? `${b.firstName} ${b.lastName || ""}`.trim() : undefined,
          singleAGender: a?.gender,
          singleBGender: b?.gender,
          singleACity: a?.city,
          singleBCity: b?.city,
          singleAAge: a?.age,
          singleBAge: b?.age,
          singleADna: a?.dnaType,
          singleBDna: b?.dnaType,
          singleAOccupation: a?.occupation,
          singleBOccupation: b?.occupation,
          singleAPhone: a?.phone,
          singleBPhone: b?.phone,
          singleAPhotoUrl: a?.photoUrl,
          singleBPhotoUrl: b?.photoUrl,
          singleAEducation: a?.education,
          singleBEducation: b?.education,
          singleAHasKids: a?.hasKids,
          singleBHasKids: b?.hasKids,
          singleANumKids: a?.numKids,
          singleBNumKids: b?.numKids,
          singleAWantsKids: a?.wantsKids,
          singleBWantsKids: b?.wantsKids,
          singleAReligiosity: a?.religiosity,
          singleBReligiosity: b?.religiosity,
          singleAAbout: a?.about,
          singleBAbout: b?.about,
          singleAPartnerDesc: a?.partnerDescription,
          singleBPartnerDesc: b?.partnerDescription,
          singleAHeight: a?.height,
          singleBHeight: b?.height,
          singleAMinAge: a?.minAgePreference,
          singleAMaxAge: a?.maxAgePreference,
          singleBMinAge: b?.minAgePreference,
          singleBMaxAge: b?.maxAgePreference,
          singleAMaritalStatus: a?.maritalStatus,
          singleBMaritalStatus: b?.maritalStatus,
          singleAShomerShabbat: a?.shomerShabbat,
          singleBShomerShabbat: b?.shomerShabbat,
          singleAHasPets: a?.hasPets,
          singleBHasPets: b?.hasPets,
          singleAPetType: a?.petType,
          singleBPetType: b?.petType,
          singleALocationPref: a?.locationPreference,
          singleBLocationPref: b?.locationPreference,
          singleAAcceptsPets: a?.acceptsPets,
          singleBAcceptsPets: b?.acceptsPets,
          singleASmokingStatus: a?.smokingStatus,
          singleBSmokingStatus: b?.smokingStatus,
          singleASubscriptionEnd: a?.subscriptionRenewsAt,
          singleBSubscriptionEnd: b?.subscriptionRenewsAt,
          singleAEmail: a?.email,
          singleBEmail: b?.email,
          singleAIsActive: a?.isActive,
          singleBIsActive: b?.isActive,
          singleAIsCoachingClient: a?.isCoachingClient,
          singleBIsCoachingClient: b?.isCoachingClient,
          singleAIsNotBasic: a?.isNotBasic,
          singleBIsNotBasic: b?.isNotBasic,
          singleAIsPersonalMatchmaking: a?.isPersonalMatchmaking,
          singleBIsPersonalMatchmaking: b?.isPersonalMatchmaking,
          singleAIsMatchingDifficult: a?.isMatchingDifficult,
          singleBIsMatchingDifficult: b?.isMatchingDifficult,
          singleAMatchingDifficultyNote: a?.matchingDifficultyNote,
          singleBMatchingDifficultyNote: b?.matchingDifficultyNote,
          singleAUpdatedAt: a?.updatedAt,
          singleBUpdatedAt: b?.updatedAt,
          singleAQuestionnaireCompleted: !!a?.questionnaireCompletedAt,
          singleBQuestionnaireCompleted: !!b?.questionnaireCompletedAt,
        };
      });
    }),

    /**
     * Admin: backfill scores for all existing matches that have no score.
     * Run once to populate scoreBreakdown and autoExplanation for old matches.
     */
    backfillMatchScores: teamProcedure.mutation(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      // Recalculate ALL matches with the full v2.2 algorithm
      const allMatches = await db.select().from(matches);
      if (allMatches.length === 0) return { updated: 0 };
      const singleIds = Array.from(new Set(allMatches.flatMap(m => [m.singleAId, m.singleBId])));
      const singleRows = await db.select().from(singles).where(inArray(singles.id, singleIds));
      const singleMap = new Map(singleRows.map(s => [s.id, s]));
      // Fetch all matchmaking answers for these singles
      const allAnswers = await db.select().from(matchmakingAnswers)
        .where(inArray(matchmakingAnswers.singleId, singleIds));
      const answersMap = new Map(allAnswers.map(a => [
        a.singleId,
        JSON.parse(a.answersJson || '[]') as MatchAnswer[]
      ]));
      let updated = 0;
      for (const m of allMatches) {
        const a = singleMap.get(m.singleAId);
        const b = singleMap.get(m.singleBId);
        if (!a || !b) continue;
        const answersA = answersMap.get(a.id) ?? [];
        const answersB = answersMap.get(b.id) ?? [];
        // Run AI visual scoring if both have photos
        let visualScore: number | undefined;
        if (a.photoUrl && b.photoUrl) {
          try { visualScore = await scoreVisualAsync(a.photoUrl, b.photoUrl); } catch { /* use default */ }
        }
        // Compute full score with all v7.0 components
        const fullScore = computeFullScore(a, b, answersA, answersB);
        // Build RICH breakdown for display, includes all dimension scores
        const breakdown = {
          total: fullScore.total,
          // Dimension scores (0-100 each)
          questionnaire: fullScore.questionnaire,
          lifeStage: fullScore.lifeStage,
          dna: fullScore.dna,
          practical: fullScore.practical,
          religiosity: fullScore.religiosity,
          education: fullScore.education,
          interactionBonus: fullScore.interactionBonus,
          // Meta
          visual: visualScore ?? 50,
          hasAnswers: answersA.length > 0 && answersB.length > 0,
          algorithm: 'v7.0',
          // Human-readable reasons
          details: fullScore.details,
        };
        const explanation = await buildMatchExplanation(a as SingleRow, b as SingleRow, fullScore as unknown as { dna: number; age: number; religiosity: number; kids: number; city: number; total: number });
        await db.update(matches)
          .set({
            score: fullScore.total,
            scoreBreakdown: JSON.stringify(breakdown),
            autoExplanation: explanation,
          })
          .where(eq(matches.id, m.id));
        updated++;
      }
      return { updated };
    }),

    /**
     * Staff operational categories over the same eligible base pool. Default:
     * waitingFrom is strictly older than 14 days, with no active delivered connection.
     * Difficulty retains every marked eligible profile after sending; delivery
     * changes its waiting priority, while blocker metadata and send gates remain.
     * Recipient-level delivery evidence never counts a failed recipient as delivered.
     */
    getSinglesWithoutMatches: teamProcedure
      .input(z.object({ page: z.number().int().min(1).default(1), limit: z.number().int().min(10).max(100).default(40), search: z.string().max(100).optional(), sortOrder: z.enum(["longest", "shortest"]).default("longest"), category: z.enum(WAITING_QUEUE_CATEGORIES).default("over14") }).optional())
      .query(async ({ ctx, input }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      const page = input?.page ?? 1;
      const limit = input?.limit ?? 40;
      if (!db) return { items: [], total: 0, page, limit, summary: emptyWaitingQueueSummary() };

      // Get all active singles
      const allSingles = await db.select({
        id: singles.id,
        firstName: singles.firstName,
        lastName: singles.lastName,
        gender: singles.gender,
        age: singles.age,
        city: singles.city,
        dnaType: singles.dnaType,
        photoUrl: singles.photoUrl,
        email: singles.email,
        subscriptionStartedAt: singles.subscriptionStartedAt,
        subscriptionRenewsAt: singles.subscriptionRenewsAt,
        seekingGender: singles.seekingGender,
        questionnaireCompletedAt: singles.questionnaireCompletedAt,
        isCoachingClient: singles.isCoachingClient,
        isNotBasic: singles.isNotBasic,
        isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
        isPersonalMatchmaking: singles.isPersonalMatchmaking,
        personalMatchmakingStartedAt: singles.personalMatchmakingStartedAt,
        isVipWeekly: singles.isVipWeekly,
        vipWeeklyStartedAt: singles.vipWeeklyStartedAt,
        createdAt: singles.createdAt,
      }).from(singles)
        .where(and(
          eq(singles.isActive, true),
          eq(singles.isPaid, true),
          eq(singles.isSeed, false),
          regularMatchingAccessSql(),
          isNotNull(singles.questionnaireCompletedAt),
        ))
        .orderBy(asc(singles.createdAt)); // oldest first = waiting longest

      // Scope evidence to the complete eligible base, never the selected
      // category/search/page. A match matters when EITHER participant is in
      // that base; keep all its lifecycle/history fields, including legacy rows.
      // Delivery is recipient-specific, so retain every accepted event for those
      // recipients (even if the original match no longer exists).
      const eligibleSingleIds = allSingles.map(single => single.id);
      const [allMatchRows, acceptedDeliveries, feedbackAttentionRows] = await Promise.all([
        // Keep every field read by delivery, availability and recipient history;
        // omit scoreBreakdown and unrelated lifecycle/admin tracking columns.
        eligibleSingleIds.length > 0 ? db.select({
          id: matches.id,
          singleAId: matches.singleAId,
          singleBId: matches.singleBId,
          status: matches.status,
          score: matches.score,
          proposedAt: matches.proposedAt,
          approvalExpiresAt: matches.approvalExpiresAt,
          ownerApprovedAt: matches.ownerApprovedAt,
          approvalTokenA: matches.approvalTokenA,
          approvalTokenB: matches.approvalTokenB,
          singleAToken: matches.singleAToken,
          singleBToken: matches.singleBToken,
          emailAOpenedAt: matches.emailAOpenedAt,
          emailBOpenedAt: matches.emailBOpenedAt,
          tokenAUsedAt: matches.tokenAUsedAt,
          tokenBUsedAt: matches.tokenBUsedAt,
          singleAConsentAt: matches.singleAConsentAt,
          singleBConsentAt: matches.singleBConsentAt,
          approvedByA: matches.approvedByA,
          approvedByB: matches.approvedByB,
          emailRetriedAt: matches.emailRetriedAt,
          waSentAt: matches.waSentAt,
          matchedAt: matches.matchedAt,
          contactRevealedAt: matches.contactRevealedAt,
          returnedToPoolAt: matches.returnedToPoolAt,
          matchDetailStatus: matches.matchDetailStatus,
          notes: matches.notes,
          autoExplanation: matches.autoExplanation,
        }).from(matches).where(or(
          inArray(matches.singleAId, eligibleSingleIds),
          inArray(matches.singleBId, eligibleSingleIds),
        )) : Promise.resolve([]),
        eligibleSingleIds.length > 0 ? db.select({
          matchId: matchDeliveryEvents.matchId,
          singleId: matchDeliveryEvents.singleId,
          acceptedAt: matchDeliveryEvents.acceptedAt,
        }).from(matchDeliveryEvents).where(and(
          eq(matchDeliveryEvents.status, "accepted"),
          inArray(matchDeliveryEvents.singleId, eligibleSingleIds),
        )) : Promise.resolve([]),
        eligibleSingleIds.length > 0 ? db.select({ singleId: feedbackFollowups.singleId }).from(feedbackFollowups).where(and(
          eq(feedbackFollowups.needsMatchmakingAttention, true),
          inArray(feedbackFollowups.status, ["open", "in_progress", "waiting_customer"]),
          isNotNull(feedbackFollowups.singleId),
          inArray(feedbackFollowups.singleId, eligibleSingleIds),
        )) : Promise.resolve([]),
      ]);
      const queueNow = Date.now();
      const acceptedByMatchAndSingle = new Set(acceptedDeliveries.map(row => `${row.matchId}:${row.singleId}`));
      const feedbackAttentionIds = new Set(feedbackAttentionRows.map(row => Number(row.singleId)).filter(Boolean));
      // Track the latest provider-accepted delivery for each recipient.
      const lastMatchDateBySingle = buildLastAcceptedDeliveryBySingle(acceptedDeliveries);
      const blockingProposalIds = new Set<number>();
      const blockingMatchStatusBySingle = new Map<number, "proposed" | "matched">();
      const activeDeliveredConnectionIds = new Set<number>();
      for (const match of allMatchRows) {
        // blocksNewMatch delegates to this same policy. Evaluate it once per row,
        // retaining input order for the existing last-blocker status metadata.
        const availability = getMatchAvailability(match, queueNow);
        if (!availability.blocksNewMatch) continue;
        blockingProposalIds.add(match.singleAId);
        blockingProposalIds.add(match.singleBId);
        const activeStatus = availability.reason === "active_connection" ? "matched" : "proposed";
        blockingMatchStatusBySingle.set(match.singleAId, activeStatus);
        blockingMatchStatusBySingle.set(match.singleBId, activeStatus);
        if (wasMatchProposalSent(match)) {
          if (acceptedByMatchAndSingle.has(`${match.id}:${match.singleAId}`)) activeDeliveredConnectionIds.add(match.singleAId);
          if (acceptedByMatchAndSingle.has(`${match.id}:${match.singleBId}`)) activeDeliveredConnectionIds.add(match.singleBId);
        }
      }

      // Counts are global to the name-filtered eligible pool, independent of the
      // selected category/page. Category filtering must precede sorting/paging.
      const queue = selectWaitingQueueCategory(allSingles, {
        lastAcceptedDeliveryBySingle: lastMatchDateBySingle,
        activeDeliveredConnectionIds,
        feedbackAttentionIds,
        blockingIds: blockingProposalIds,
      }, {
        category: input?.category,
        search: input?.search,
        sortOrder: input?.sortOrder,
        page,
        limit,
        now: queueNow,
      });
      const pagedSingles = queue.items;
      const pagedSingleIds = new Set(pagedSingles.map(single => single.id));
      const historicalOpponentIds = new Set<number>();
      const historyMatchRows: Array<typeof allMatchRows[number] & { proposalSource: "boost" | "regular" }> = [];
      for (const match of allMatchRows) {
        // Only the requested page needs history decoration/opponent enrichment.
        // Do not filter by sent status: personal legacy evidence also belongs here.
        if (!pagedSingleIds.has(match.singleAId) && !pagedSingleIds.has(match.singleBId)) continue;
        if (pagedSingleIds.has(match.singleAId) && match.singleBId > 0) historicalOpponentIds.add(match.singleBId);
        if (pagedSingleIds.has(match.singleBId) && match.singleAId > 0) historicalOpponentIds.add(match.singleAId);
        historyMatchRows.push({
          ...match,
          proposalSource: String(match.autoExplanation || "").startsWith("[BOOST]") || String(match.notes || "").startsWith("[BOOST_SENT]") ? "boost" : "regular",
        });
      }
      const pagedEmails = Array.from(new Set(pagedSingles
        .map(single => normalizeQueueEmail(single.email))
        .filter((email): email is string => Boolean(email))));
      const [historicalOpponents, verifiedDatabasePayments] = await Promise.all([
        historicalOpponentIds.size > 0
          ? db.select({
              id: singles.id,
              firstName: singles.firstName,
              lastName: singles.lastName,
              photoUrl: singles.photoUrl,
            }).from(singles).where(inArray(singles.id, Array.from(historicalOpponentIds)))
          : Promise.resolve([]),
        pagedEmails.length > 0
          ? db.select({ email: completedPayments.email, paidAt: completedPayments.paidAt })
              .from(completedPayments)
              .where(and(
                eq(completedPayments.product, "database"),
                eq(completedPayments.amountSource, "grow"),
                gt(completedPayments.amountAgorot, 100),
                inArray(sql`LOWER(TRIM(${completedPayments.email}))`, pagedEmails),
              ))
          : Promise.resolve([]),
      ]);
      const matchHistoryBySingle = buildRecipientMatchHistory(
        historyMatchRows,
        acceptedDeliveries,
        new Map(historicalOpponents.map(opponent => [opponent.id, opponent])),
        pagedSingleIds,
      );
      const databasePurchasedAtByEmail = new Map<string, number>();
      for (const payment of verifiedDatabasePayments) {
        const email = normalizeQueueEmail(payment.email);
        const paidAt = Number(payment.paidAt || 0);
        if (!email || !paidAt) continue;
        const previous = databasePurchasedAtByEmail.get(email);
        if (!previous || paidAt < previous) databasePurchasedAtByEmail.set(email, paidAt);
      }

      const items = pagedSingles.map(s => {
        const waitingFrom = getWaitingFrom(s, lastMatchDateBySingle, queueNow);
        const waitingDays = Math.max(0, Math.floor((queueNow - waitingFrom) / (1000 * 60 * 60 * 24)));

        return {
          id: s.id,
          firstName: s.firstName,
          lastName: s.lastName,
          gender: s.gender,
          age: s.age,
          city: s.city,
          dnaType: s.dnaType,
          photoUrl: s.photoUrl,
          subscriptionStartedAt: s.subscriptionStartedAt,
          subscriptionEnd: s.subscriptionRenewsAt,
          seekingGender: s.seekingGender,
          questionnaireCompletedAt: s.questionnaireCompletedAt,
          isCoachingClient: s.isCoachingClient,
          isNotBasic: s.isNotBasic,
          isMatchingDifficult: s.isMatchingDifficult,
          matchingDifficultyNote: s.matchingDifficultyNote,
          isPersonalMatchmaking: s.isPersonalMatchmaking,
          personalMatchmakingStartedAt: s.personalMatchmakingStartedAt,
          isVipWeekly: s.isVipWeekly,
          vipWeeklyStartedAt: s.vipWeeklyStartedAt,
          createdAt: s.createdAt,
          waitingFrom,
          waitingDays,
          lastMatchAt: lastMatchDateBySingle.get(s.id) ?? null,
          feedbackNeedsMatchmaking: feedbackAttentionIds.has(s.id),
          hasBlockingProposal: blockingProposalIds.has(s.id),
          blockingMatchStatus: blockingMatchStatusBySingle.get(s.id) ?? null,
          databasePurchasedAt: databasePurchasedAtByEmail.get(normalizeQueueEmail(s.email) || "") ?? null,
          matchHistory: matchHistoryBySingle.get(s.id) ?? [],
          // The client now requests advanced search separately; retain the old key for callers still expecting it.
          suggestions: [],
        };
      });
      return {
        items,
        total: queue.total,
        page,
        limit,
        historyDisclaimer: UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
        summary: queue.summary,
      };
    }),

    /**
     * Admin: get top 3 matches for a specific single (by score).
     */
    getTopMatchesForSingle: teamProcedure
      .input(z.object({ singleId: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) return [];
        // Fetch the main single's age preferences for hard filtering
        const [mainSingle] = await db.select({
          id: singles.id, age: singles.age,
          minAgePreference: singles.minAgePreference,
          maxAgePreference: singles.maxAgePreference,
        }).from(singles).where(eq(singles.id, input.singleId)).limit(1);
        // Get all matches involving this single
        const allMatches = await db.select().from(matches)
          .where(
            or(
              eq(matches.singleAId, input.singleId),
              eq(matches.singleBId, input.singleId)
            )
          )
          .orderBy(desc(matches.score))
          .limit(50);
        // Deduplicate by opponent ID, keep highest score
        const bestByOpponent = new Map<number, typeof allMatches[0]>();
        for (const m of allMatches) {
          if (isInvalidMatchPlaceholder(m) || String(m.notes || "").includes(BOOST_CANDIDATE_NOTE_MARKER)) continue;
          const opponentId = m.singleAId === input.singleId ? m.singleBId : m.singleAId;
          const existing = bestByOpponent.get(opponentId);
          if (!existing || (m.score ?? 0) > (existing.score ?? 0)) {
            bestByOpponent.set(opponentId, m);
          }
        }
        // Enrich all candidates first so we can apply age hard-filter
        const allOpponentIds = Array.from(bestByOpponent.keys());
        const allOpponents = allOpponentIds.length > 0
          ? await db.select({
              id: singles.id, firstName: singles.firstName, lastName: singles.lastName,
              age: singles.age, city: singles.city, gender: singles.gender,
              dnaType: singles.dnaType, photoUrl: singles.photoUrl, phone: singles.phone,
              occupation: singles.occupation, religiosity: singles.religiosity,
              height: singles.height, education: singles.education,
              maritalStatus: singles.maritalStatus, hasKids: singles.hasKids,
              numKids: singles.numKids, wantsKids: singles.wantsKids,
              smokingStatus: singles.smokingStatus, hasPets: singles.hasPets,
              shomerShabbat: singles.shomerShabbat, about: singles.about,
              partnerDescription: singles.partnerDescription, email: singles.email,
              minAgePreference: singles.minAgePreference,
              maxAgePreference: singles.maxAgePreference,
              isMatchingDifficult: singles.isMatchingDifficult,
              matchingDifficultyNote: singles.matchingDifficultyNote,
              isPersonalMatchmaking: singles.isPersonalMatchmaking,
            }).from(singles).where(inArray(singles.id, allOpponentIds))
          : [];
        const allOpponentMap = new Map(allOpponents.map(o => [o.id, o]));
        // Get all singles currently UNAVAILABLE:
        // 1. In an active PROPOSED match (waiting for response)
        // 2. In a MATCHED state and haven't returned to pool yet
        const availabilityNow = Date.now();
        const allActiveMatches = await db.select(matchAvailabilityColumns).from(matches)
          .where(possibleBlockingMatchSql());
        const unavailableSingleIds = new Set<number>();
        for (const am of allActiveMatches) {
          if (!isBlockingMatch(am, availabilityNow)) continue;
          unavailableSingleIds.add(am.singleAId);
          unavailableSingleIds.add(am.singleBId);
        }
        // Get inactive singles to exclude
        const inactiveSingles = await db.select({ id: singles.id })
          .from(singles).where(eq(singles.isActive, false));
        const inactiveSingleIds = new Set(inactiveSingles.map(s => s.id));
        // Hard-filter: exclude opponents who are unavailable, inactive, or outside age preference
        const filteredMatches = Array.from(bestByOpponent.entries())
          .filter(([opponentId, m]) => {
            const opponent = allOpponentMap.get(opponentId);
            // Exclude if opponent is unavailable (proposed or matched without return)
            if (unavailableSingleIds.has(opponentId)) return false;
            // Exclude if opponent is inactive
            if (inactiveSingleIds.has(opponentId)) return false;
            // Also exclude if the main single is currently unavailable
            if (unavailableSingleIds.has(input.singleId)) return false;
            if (!opponent || opponent.age == null) return true; // keep if no age data
            const minPref = mainSingle?.minAgePreference;
            const maxPref = mainSingle?.maxAgePreference;
            if (minPref != null && opponent.age < minPref) return false;
            if (maxPref != null && opponent.age > maxPref) return false;
            // Exclude if this specific pair is already proposed
            if (m.status === 'proposed') return false;
            return true;
          })
          .map(([, m]) => m);
        const top9 = filteredMatches
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
          .slice(0, 9);
        if (top9.length === 0) return previewRegularCandidates(input.singleId);
        // Enrich with opponent details
        const opponentIds = top9.map(m => m.singleAId === input.singleId ? m.singleBId : m.singleAId);
        const opponents = allOpponents.filter(o => opponentIds.includes(o.id));
        const opponentMap = new Map(opponents.map(o => [o.id, o]));
        return top9.map(m => {
          const opponentId = m.singleAId === input.singleId ? m.singleBId : m.singleAId;
          const opponent = opponentMap.get(opponentId);
          return {
            matchId: m.id,
            score: m.score ?? 0,
            status: m.status,
            approvedByA: m.approvedByA,
            approvedByB: m.approvedByB,
            scoreBreakdown: m.scoreBreakdown,
            opponent: opponent ? {
              id: opponent.id,
              name: `${opponent.firstName} ${opponent.lastName || ''}`.trim(),
              age: opponent.age,
              city: opponent.city,
              gender: opponent.gender,
              dnaType: opponent.dnaType,
              photoUrl: opponent.photoUrl,
              phone: opponent.phone,
              occupation: opponent.occupation,
              religiosity: opponent.religiosity,
              height: opponent.height,
              education: opponent.education,
              maritalStatus: opponent.maritalStatus,
              hasKids: opponent.hasKids,
              numKids: opponent.numKids,
              wantsKids: opponent.wantsKids,
              smokingStatus: opponent.smokingStatus,
              hasPets: opponent.hasPets,
              shomerShabbat: opponent.shomerShabbat,
              about: opponent.about,
              partnerDescription: opponent.partnerDescription,
              email: opponent.email,
              isMatchingDifficult: opponent.isMatchingDifficult,
              matchingDifficultyNote: opponent.matchingDifficultyNote,
              isPersonalMatchmaking: opponent.isPersonalMatchmaking,
            } : null,
          };
        });
      }),
    /**
     * Public: single returns to the pool after a successful match.
     * Called from the /match/return-to-pool page (linked in follow-up emails).
     */
    returnToPool: publicProcedure
      .input(z.object({
        matchId: z.number(),
        email: z.string().email(),
        token: z.string().min(1),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [profile] = await db.select({
          id: singles.id,
          questionnaireToken: singles.questionnaireToken,
        }).from(singles)
          .where(sql`LOWER(${singles.email}) = ${input.email.trim().toLowerCase()}`)
          .limit(1);
        if (!profile || profile.questionnaireToken !== input.token) {
          throw new TRPCError({ code: "FORBIDDEN", message: "הקישור אינו תקין או שפג תוקפו" });
        }
        const [match] = await db.select().from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (!match) throw new TRPCError({ code: "NOT_FOUND", message: "התאמה לא נמצאה" });
        if (match.singleAId !== profile.id && match.singleBId !== profile.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "אין הרשאה לשחרר התאמה זו" });
        }
        if (match.returnedToPoolAt) return { success: true, alreadyReleased: true };
        if (match.status !== "matched") throw new TRPCError({ code: "BAD_REQUEST", message: "ההתאמה אינה פעילה" });
        const now = Date.now();
        const releaseUpdate = getReleaseLifecycleUpdate(match);
        await db.update(matches).set({
          ...releaseUpdate,
          returnedToPoolAt: now,
          updatedAt: now,
          notes: setLegacyMatchNote(match.notes, "שוחרר מהאזור האישי"),
        }).where(and(
          eq(matches.id, input.matchId),
          or(eq(matches.singleAId, profile.id), eq(matches.singleBId, profile.id)),
        ));
        return { success: true, alreadyReleased: false };
      }),

    /**
     * Admin: release a single from an active match (returnedToPool = now).
     */
    releaseFromMatch: teamProcedure
      .input(z.object({ matchId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        const [current] = await db.select({
          status: matches.status,
          approvedByA: matches.approvedByA,
          approvedByB: matches.approvedByB,
          matchedAt: matches.matchedAt,
          contactRevealedAt: matches.contactRevealedAt,
          notes: matches.notes,
        }).from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "ההתאמה לא נמצאה" });
        const releaseUpdate = getReleaseLifecycleUpdate(current);
        await db.update(matches).set({
          ...releaseUpdate,
          returnedToPoolAt: now,
          updatedAt: now,
          notes: setLegacyMatchNote(current.notes, "שוחרר ידנית"),
        }).where(eq(matches.id, input.matchId));
        await recordSelfServiceEventSafely(db, {
          eventKey: `match:${input.matchId}:released:${now}`,
          actionKey: "match.release",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: now,
        });
        return { success: true };
      }),
    /**
     * Admin: mark a pending match as "already sent before" (status → rejected with note).
     * This removes it from the top-3 suggestions without sending it.
     */
    markMatchSentBefore: teamProcedure
      .input(z.object({ matchId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({ notes: matches.notes }).from(matches).where(eq(matches.id, input.matchId)).limit(1);
        await db.update(matches).set({
          status: "rejected",
          matchDetailStatus: "ended",
          notes: setLegacyMatchNote(current?.notes, "נשלחה בעבר"),
          updatedAt: Date.now()
        }).where(eq(matches.id, input.matchId));
        return { success: true };
      }),

    /**
     * Admin: get full match history for a single (all statuses).
     */
    getMatchHistory: teamProcedure
      .input(z.object({ singleId: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) return [];
        const allMatchRows = await db.select().from(matches).where(
          or(
            eq(matches.singleAId, input.singleId),
            eq(matches.singleBId, input.singleId)
          )
        ).orderBy(desc(matches.createdAt));
        const allMatches = allMatchRows.filter(wasMatchProposalSent);

        // Get all opponent IDs
        const opponentIds = allMatches.map(m => m.singleAId === input.singleId ? m.singleBId : m.singleAId);
        const uniqueOpponentIds = Array.from(new Set(opponentIds));
        const opponents = uniqueOpponentIds.length > 0
          ? await db.select({
              id: singles.id, firstName: singles.firstName, lastName: singles.lastName,
              age: singles.age, city: singles.city, gender: singles.gender,
              dnaType: singles.dnaType, photoUrl: singles.photoUrl, phone: singles.phone,
              religiosity: singles.religiosity, occupation: singles.occupation,
            }).from(singles).where(inArray(singles.id, uniqueOpponentIds))
          : [];
        const opponentMap = new Map(opponents.map(o => [o.id, o]));

        return allMatches.map(m => {
          const opponentId = m.singleAId === input.singleId ? m.singleBId : m.singleAId;
          const opponent = opponentMap.get(opponentId);
          const daysInMatch = m.proposedAt
            ? Math.floor((Date.now() - m.proposedAt) / (1000 * 60 * 60 * 24))
            : null;
          return {
            matchId: m.id,
            status: m.status,
            score: m.score,
            proposedAt: m.proposedAt,
            matchedAt: m.matchedAt,
            returnedToPoolAt: m.returnedToPoolAt,
            notes: m.notes,
            daysInMatch,
            approvedByA: m.approvedByA,
            approvedByB: m.approvedByB,
            isA: m.singleAId === input.singleId,
            opponent: opponent ? {
              id: opponent.id,
              name: `${opponent.firstName} ${opponent.lastName || ''}`.trim(),
              age: opponent.age,
              city: opponent.city,
              gender: opponent.gender,
              dnaType: opponent.dnaType,
              photoUrl: opponent.photoUrl,
              phone: opponent.phone,
              religiosity: opponent.religiosity,
              occupation: opponent.occupation,
            } : null,
          };
        });
      }),

    /**
     * Admin: get the current active match (proposed or matched) for a single.
     */
    getSingleActiveMatch: teamProcedure
      .input(z.object({ singleId: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) return null;
        const now = Date.now();
        const m = await findBlockingMatchForSingle(db, input.singleId, now);
        if (!m) return null;
        const availability = getMatchAvailability(m, now);
        const opponentId = m.singleAId === input.singleId ? m.singleBId : m.singleAId;
        const [opponent] = await db.select({
          id: singles.id, firstName: singles.firstName, lastName: singles.lastName,
          age: singles.age, city: singles.city, gender: singles.gender,
          dnaType: singles.dnaType, photoUrl: singles.photoUrl, phone: singles.phone,
        }).from(singles).where(eq(singles.id, opponentId)).limit(1);

        const daysInMatch = m.proposedAt
          ? Math.floor((Date.now() - m.proposedAt) / (1000 * 60 * 60 * 24))
          : 0;

        return {
          matchId: m.id,
          status: m.status,
          score: m.score,
          proposedAt: m.proposedAt,
          matchedAt: m.matchedAt,
          daysInMatch,
          availabilityReason: availability.reason,
          approvalExpiresAt: availability.deadline,
          approvedByA: m.approvedByA,
          approvedByB: m.approvedByB,
          isA: m.singleAId === input.singleId,
          opponent: opponent ? {
            id: opponent.id,
            name: `${opponent.firstName} ${opponent.lastName || ''}`.trim(),
            age: opponent.age,
            city: opponent.city,
            gender: opponent.gender,
            dnaType: opponent.dnaType,
            photoUrl: opponent.photoUrl,
            phone: opponent.phone,
          } : null,
        };
      }),

    /**
     * Admin: toggle a single's active status.
     */
    toggleSingleActive: teamProcedure
      .input(z.object({ singleId: z.number(), isActive: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        await db.update(singles).set({ isActive: input.isActive, updatedAt: now }).where(eq(singles.id, input.singleId));
        await recordSelfServiceEventSafely(db, {
          eventKey: `profile:${input.singleId}:active:${input.isActive}:${now}`,
          actionKey: input.isActive ? "profile.activate" : "profile.deactivate",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: now,
        });
        return { success: true };
      }),
    /**
     * Admin: send a reminder email to a single who has not responded to a match proposal.
     */
    sendMatchReminder: teamProcedure
      .input(z.object({ matchId: z.number(), singleId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [match] = await db.select().from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (!match) throw new TRPCError({ code: "NOT_FOUND", message: "התאמה לא נמצאה" });
        if (match.status !== 'proposed') throw new TRPCError({ code: "BAD_REQUEST", message: "ההתאמה אינה פעילה" });
        if (match.singleAId !== input.singleId && match.singleBId !== input.singleId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "הנמען אינו משתתף בהתאמה" });
        }
        const isA = match.singleAId === input.singleId;
        const [single] = await db.select().from(singles).where(eq(singles.id, input.singleId)).limit(1);
        if (!single || !single.email) throw new TRPCError({ code: "BAD_REQUEST", message: "אין כתובת מייל לרווק/ה" });
        const opponentId = isA ? match.singleBId : match.singleAId;
        const [opponent] = await db.select().from(singles).where(eq(singles.id, opponentId)).limit(1);
        const token = isA ? match.approvalTokenA : match.approvalTokenB;
        if (!opponent || !token || classifyMatchDecision(match, token, Date.now()).kind !== "active") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "ההצעה אינה ממתינה לתשובה או שתוקפה הסתיים" });
        }
        const baseUrl = "https://hilitcaspi.com";
        const isBoost = String(match.autoExplanation || "").startsWith("[BOOST]") || String(match.notes || "").startsWith("[BOOST_SENT]");
        const template = buildMatchProposalEmailTemplate({
          firstName: single.firstName,
          recipientGender: single.gender,
          ...matchEmailProfile(opponent),
          compatibilityScore: Math.round(Number(match.score || 0)),
          hilitsNote: await getClickRecommendationRecipientNarrative(db, match, single.id) ?? matchEmailReason(match, isBoost),
          yesUrl: `${baseUrl}/match/respond?token=${token}&response=yes`,
          noUrl: `${baseUrl}/match/respond?token=${token}&response=no`,
          recipientEmail: single.email,
          singleId: single.id,
          proposalSource: isBoost ? "boost" : "manual",
          trackingPixelUrl: `${baseUrl}/api/match-open?token=${token}&side=${isA ? "a" : "b"}`,
        });
        const attemptedAt = Date.now();
        const result = await sendMatchProposalEmail(db, single.id, match.proposedAt, { to: { email: single.email, name: single.firstName }, subject: `תזכורת: ${template.subject}`, htmlContent: template.htmlBody, textContent: template.textBody });
        if (result.skipped) return { success: true, skipped: true as const, channel: "sms" as const };
        await recordMatchDelivery(db, {
          eventKey: matchDeliveryEventKey({ matchId: match.id, singleId: single.id, channel: "email", attemptType: "followup", attemptRef: attemptedAt }),
          matchId: match.id,
          singleId: single.id,
          side: isA ? "A" : "B",
          channel: "email",
          attemptType: "followup",
          success: result.success,
          providerMessageId: result.messageId,
          failureReason: result.error,
          attemptedAt,
        });
        if (!result.success) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "ספק המייל לא קיבל את התזכורת" });
        await recordSelfServiceEventSafely(db, {
          eventKey: `match:${input.matchId}:reminder:${input.singleId}:${attemptedAt}`,
          actionKey: "match.reminder",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: attemptedAt,
        });
        return { success: true };
      }),
    /**
     * Admin: update a single's photo URL directly (for fixing missing photos).
     */
    updateSinglePhoto: teamProcedure
      .input(z.object({
        singleId: z.number(),
        photoBase64: z.string(),
        photoMime: z.string().default('image/jpeg'),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: 'FORBIDDEN' }); if (ctx.user && ctx.user.role !== 'admin') throw new TRPCError({ code: 'FORBIDDEN' });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
        const base64Data = input.photoBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        const ext = input.photoMime.split('/')[1] || 'jpg';
        const key = `singles/${input.singleId}-photo-${Date.now()}.${ext}`;
        const result = await storagePut(key, buffer, input.photoMime);
        await db.update(singles).set({ photoUrl: result.url, updatedAt: Date.now() }).where(eq(singles.id, input.singleId));
        await notifyRegistrationCompletionIfWatched(input.singleId)
          .catch(() => console.error("[updateSinglePhoto] Owner registration reminder failed"));
        return { success: true, photoUrl: result.url };
      }),

    /**
     * Admin: comprehensive inline edit for any single's profile fields.
     */
    updateSingleInline: teamProcedure
      .input(z.object({
        id: z.number(),
        firstName: z.string().min(1).optional(),
        lastName: z.string().optional(),
        age: z.number().min(18).max(120).optional(),
        city: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional(),
        gender: z.enum(["male", "female"]).optional(),
        seekingGender: z.enum(["male", "female", "any"]).optional(),
        height: z.number().min(100).max(250).optional(),
        education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).optional(),
        religiosity: z.enum(["secular", "traditional", "religious", "orthodox", "datlash"]).optional(),
        shomerShabbat: z.boolean().optional(),
        occupation: z.string().optional(),
        about: z.string().optional(),
        maritalStatus: z.enum(["single", "divorced", "widowed"]).optional(),
        hasKids: z.boolean().optional(),
        numKids: z.number().optional(),
        wantsKids: z.enum(["yes", "no", "open"]).optional(),
        hasPets: z.boolean().optional(),
        petType: z.string().optional(),
        acceptsPets: z.boolean().optional(),
        locationPreference: z.enum(["close", "anywhere"]).optional(),
        smokingStatus: z.enum(["no", "occasionally", "yes"]).optional(),
        smokingPreference: z.enum(["no_smokers", "occasionally_ok", "doesnt_matter"]).optional(),
        minAgePreference: z.number().optional(),
        maxAgePreference: z.number().optional(),
        minHeightPreference: z.number().int().min(100).max(250).nullish(),
        maxHeightPreference: z.number().int().min(100).max(250).nullish(),
        partnerDescription: z.string().optional(),
        acceptsKids: z.boolean().optional(),
        birthDate: z.string().optional(), // YYYY-MM-DD
      }).strict())
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { id, ...fields } = input;
        const editsHeight = input.minHeightPreference !== undefined || input.maxHeightPreference !== undefined;
        if (editsHeight) {
          const [stored] = await db.select({
            minHeightPreference: singles.minHeightPreference,
            maxHeightPreference: singles.maxHeightPreference,
          }).from(singles).where(eq(singles.id, id)).limit(1);
          if (!stored) throw new TRPCError({ code: "NOT_FOUND", message: "הפרופיל לא נמצא" });
          const min = input.minHeightPreference !== undefined ? input.minHeightPreference : stored.minHeightPreference;
          const max = input.maxHeightPreference !== undefined ? input.maxHeightPreference : stored.maxHeightPreference;
          if (min != null && max != null && min > max) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "הגובה המינימלי לא יכול להיות גבוה מהגובה המקסימלי" });
          }
        }
        const patch: Record<string, any> = { updatedAt: Date.now() };
        for (const [key, val] of Object.entries(fields)) {
          if (val !== undefined) patch[key] = val;
        }
        // Auto-calculate age from birthDate
        if (input.birthDate) {
          const bd = new Date(input.birthDate);
          const today = new Date();
          let age = today.getFullYear() - bd.getFullYear();
          const monthDiff = today.getMonth() - bd.getMonth();
          if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < bd.getDate())) age--;
          patch.age = age;
        }
        await db.update(singles).set(patch).where(eq(singles.id, id));
        if (editsHeight) {
          const [saved] = await db.select({
            minHeightPreference: singles.minHeightPreference,
            maxHeightPreference: singles.maxHeightPreference,
          }).from(singles).where(eq(singles.id, id)).limit(1);
          if (!saved || (input.minHeightPreference !== undefined && saved.minHeightPreference !== input.minHeightPreference)
            || (input.maxHeightPreference !== undefined && saved.maxHeightPreference !== input.maxHeightPreference)) {
            throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לאמת את שמירת טווח הגובה. יש לרענן את הפרופיל ולבדוק את הערכים" });
          }
        }
        await recordSelfServiceEventSafely(db, {
          eventKey: `profile:${id}:updated:${patch.updatedAt}`,
          actionKey: "profile.update",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: patch.updatedAt,
          metadata: { filterCount: Object.values(fields).filter(value => value !== undefined).length },
        });
        await notifyRegistrationCompletionIfWatched(id)
          .catch(() => console.error("[updateSingleInline] Owner registration reminder failed"));
        return { success: true };
      }),

    /**
     * Admin: update match detail status (talking, dating, met, together, ended).
     */
    updateMatchDetailStatus: teamProcedure
      .input(z.object({
        matchId: z.number(),
        status: z.enum(["talking", "dating", "met", "together", "ended"]).nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(matches).set({ matchDetailStatus: input.status, updatedAt: Date.now() }).where(eq(matches.id, input.matchId));
        return { success: true };
      }),

    /**
     * Participant: load the outcome feedback form using the private match token.
     * Only first names and lifecycle data are returned; no contact details are exposed.
     */
    getOutcomeFeedback: publicProcedure
      .input(z.object({ token: z.string().min(16).max(128) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [match] = await db.select().from(matches)
          .where(or(eq(matches.approvalTokenA, input.token), eq(matches.approvalTokenB, input.token)))
          .limit(1);

        if (!match || (!match.matchedAt && !match.contactRevealedAt)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "ההתאמה לא נמצאה" });
        }

        const side: "A" | "B" = match.approvalTokenA === input.token ? "A" : "B";
        const participantId = side === "A" ? match.singleAId : match.singleBId;
        const partnerId = side === "A" ? match.singleBId : match.singleAId;
        const people = await db.select({ id: singles.id, firstName: singles.firstName })
          .from(singles)
          .where(inArray(singles.id, [participantId, partnerId]));
        const peopleMap = new Map(people.map(person => [person.id, person.firstName]));
        const outcome = parseMatchOutcomeNotes(match.notes);

        return {
          matchId: match.id,
          firstName: peopleMap.get(participantId) || "",
          partnerFirstName: peopleMap.get(partnerId) || "",
          matchedAt: match.matchedAt || match.contactRevealedAt,
          existingFeedback: side === "A" ? outcome.participantA || null : outcome.participantB || null,
        };
      }),

    /**
     * Participant: report what happened after contact details were revealed.
     * Publicity consent is explicit, scoped and versioned. It is never inferred.
     */
    submitOutcomeFeedback: publicProcedure
      .input(z.object({
        token: z.string().min(16).max(128),
        status: z.enum(PARTICIPANT_OUTCOME_STATUSES),
        rating: z.number().int().min(1).max(5).nullable().optional(),
        comment: z.string().trim().max(2000).nullable().optional(),
        testimonialText: z.string().trim().max(1500).nullable().optional(),
        publicityScope: z.enum(PUBLICITY_SCOPES).default("none"),
        consentToFollowUp: z.boolean().default(true),
        consentConfirmed: z.boolean().default(false),
      }).superRefine((value, ctx) => {
        if (value.publicityScope !== "none" && !value.consentConfirmed) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["consentConfirmed"],
            message: "יש לאשר במפורש את תנאי הפרסום",
          });
        }
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [match] = await db.select().from(matches)
          .where(or(eq(matches.approvalTokenA, input.token), eq(matches.approvalTokenB, input.token)))
          .limit(1);

        if (!match || (!match.matchedAt && !match.contactRevealedAt)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "ההתאמה לא נמצאה" });
        }

        const side: "A" | "B" = match.approvalTokenA === input.token ? "A" : "B";
        const now = Date.now();
        const publicityAllowed = input.publicityScope !== "none" && input.consentConfirmed;
        const notes = setParticipantFeedback(match.notes, side, {
          status: input.status,
          rating: input.rating ?? null,
          comment: input.comment || null,
          testimonialText: input.testimonialText || null,
          publicityScope: publicityAllowed ? input.publicityScope : "none",
          consentToFollowUp: input.consentToFollowUp,
          consentConfirmed: publicityAllowed,
          consentTextVersion: publicityAllowed ? "2026-08-22-v1" : null,
          consentAt: publicityAllowed ? now : null,
          submittedAt: now,
          source: "participant_portal",
        });

        await db.update(matches).set({ notes, updatedAt: now }).where(eq(matches.id, match.id));
        return { success: true };
      }),

    /** Admin: verify the reported outcome before it is counted as a confirmed result. */
    updateMatchOutcome: teamProcedure
      .input(z.object({
        matchId: z.number(),
        status: z.enum(["talking", "dating", "met", "together", "ended"]).nullable(),
        adminNote: z.string().trim().max(1000).nullable().optional(),
        verified: z.boolean(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [match] = await db.select({ id: matches.id, notes: matches.notes }).from(matches)
          .where(eq(matches.id, input.matchId)).limit(1);
        if (!match) throw new TRPCError({ code: "NOT_FOUND" });

        await db.update(matches).set({
          matchDetailStatus: input.status,
          notes: setAdminOutcome(match.notes, input.adminNote, input.verified),
          updatedAt: Date.now(),
        }).where(eq(matches.id, input.matchId));
        return { success: true };
      }),

    /** Admin: send a private feedback request after a genuinely positive outcome. */
    requestOutcomeFeedback: teamProcedure
      .input(z.object({ matchId: z.number(), side: z.enum(["A", "B"]) }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [match] = await db.select().from(matches).where(eq(matches.id, input.matchId)).limit(1);
        if (!match || (!match.matchedAt && !match.contactRevealedAt)) {
          throw new TRPCError({ code: "NOT_FOUND", message: "ההתאמה לא נמצאה" });
        }

        const outcome = parseMatchOutcomeNotes(match.notes);
        const feedback = input.side === "A" ? outcome.participantA : outcome.participantB;
        if (!shouldOfferTestimonialRequest({ detailStatus: match.matchDetailStatus, feedback })) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "בקשת עדות נשלחת רק לאחר תוצאה חיובית אמיתית" });
        }

        const lastRequest = input.side === "A" ? outcome.feedbackRequestA : outcome.feedbackRequestB;
        const now = Date.now();
        if (lastRequest && now - lastRequest.requestedAt < TESTIMONIAL_REQUEST_COOLDOWN_MS) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "כבר נשלחה בקשת משוב ב־24 השעות האחרונות" });
        }

        const participantId = input.side === "A" ? match.singleAId : match.singleBId;
        const partnerId = input.side === "A" ? match.singleBId : match.singleAId;
        const people = await db.select({ id: singles.id, firstName: singles.firstName, email: singles.email })
          .from(singles)
          .where(inArray(singles.id, [participantId, partnerId]));
        const peopleMap = new Map(people.map(person => [person.id, person]));
        const participant = peopleMap.get(participantId);
        const partner = peopleMap.get(partnerId);
        const token = input.side === "A" ? match.approvalTokenA : match.approvalTokenB;
        if (!participant?.email || !token) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "אין כתובת מייל או קישור אישי תקין" });
        }

        const feedbackUrl = `https://hilitcaspi.com/match/outcome?token=${encodeURIComponent(token)}`;
        const email = buildOutcomeFeedbackRequestEmail({ firstName: participant.firstName, partnerFirstName: partner?.firstName || "", feedbackUrl });
        const sent = await sendEmail({ to: { email: participant.email, name: participant.firstName }, ...email });
        if (!sent.success || sent.messageId === "blocked") {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "בקשת המשוב לא נשלחה" });
        }

        const notes = setFeedbackRequest(match.notes, input.side, {
          requestedAt: now,
          requestedBy: "team",
          channel: "email",
          mode: "manual",
        });
        await db.update(matches).set({ notes, updatedAt: now }).where(eq(matches.id, match.id));
        return { success: true, requestedAt: now };
      }),

    /**
     * Admin: deactivate a single (remove from database/pool).
     */
    deactivateSingle: teamProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        await db.update(singles).set({ isActive: false, updatedAt: now }).where(eq(singles.id, input.id));
        await recordSelfServiceEventSafely(db, {
          eventKey: `profile:${input.id}:deactivated:${now}`,
          actionKey: "profile.deactivate",
          category: "database",
          channel: "self_service",
          outcome: "completed",
          actorHash: hashActor(ctx),
          occurredAt: now,
        });
        return { success: true };
      }),

    /**
     * Admin: release a match (set status to rejected, return both to pool).
     */
    releaseMatch: teamProcedure
      .input(z.object({ matchId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(matches).set({
          status: "rejected",
          matchDetailStatus: "ended",
          returnedToPoolAt: Date.now(),
          updatedAt: Date.now(),
        }).where(eq(matches.id, input.matchId));
        return { success: true };
      }),

    // Explicit SET, never a toggle. Omitted note preserves it; empty note clears it.
    // Coaching and special-attention flags are intentionally not read or written.
    setMatchingDifficulty: teamProcedure
      .input(z.object({ id: z.number().int().positive(), isMatchingDifficult: z.boolean(), note: z.string().max(2000).optional() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({
          isMatchingDifficult: singles.isMatchingDifficult,
          matchingDifficultyNote: singles.matchingDifficultyNote,
        }).from(singles).where(eq(singles.id, input.id)).limit(1);
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        const matchingDifficultyNote = input.note === undefined ? current.matchingDifficultyNote : input.note.trim() || null;
        if (current.isMatchingDifficult !== input.isMatchingDifficult || current.matchingDifficultyNote !== matchingDifficultyNote) {
          await db.update(singles).set({
            isMatchingDifficult: input.isMatchingDifficult,
            ...(input.note === undefined ? {} : { matchingDifficultyNote }),
            updatedAt: Date.now(),
          }).where(eq(singles.id, input.id));
        }
        return { success: true, isMatchingDifficult: input.isMatchingDifficult, matchingDifficultyNote };
      }),

    // Toggle coaching client flag (pink highlight)
    toggleCoachingClient: teamProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({ isCoachingClient: singles.isCoachingClient }).from(singles).where(eq(singles.id, input.id));
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        const newVal = !current.isCoachingClient;
        await db.update(singles).set({ isCoachingClient: newVal, updatedAt: Date.now() }).where(eq(singles.id, input.id));
        return { success: true, isCoachingClient: newVal };
      }),

    // Toggle "not basic" flag
    toggleNotBasic: teamProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({ isNotBasic: singles.isNotBasic }).from(singles).where(eq(singles.id, input.id));
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        const newVal = !current.isNotBasic;
        await db.update(singles).set({ isNotBasic: newVal, updatedAt: Date.now() }).where(eq(singles.id, input.id));
        return { success: true, isNotBasic: newVal };
      }),

    setPersonalMatchmaking: teamProcedure
      .input(z.object({ id: z.number().int().positive(), enabled: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({ isPersonalMatchmaking: singles.isPersonalMatchmaking, startedAt: singles.personalMatchmakingStartedAt })
          .from(singles).where(eq(singles.id, input.id)).limit(1);
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        const now = Date.now();
        await db.update(singles).set({
          isPersonalMatchmaking: input.enabled,
          personalMatchmakingStartedAt: input.enabled ? (current.isPersonalMatchmaking ? current.startedAt : now) : null,
          updatedAt: now,
        }).where(eq(singles.id, input.id));
        return { success: true, isPersonalMatchmaking: input.enabled, personalMatchmakingStartedAt: input.enabled ? (current.isPersonalMatchmaking ? current.startedAt : now) : null };
      }),

    setVipWeekly: teamProcedure
      .input(z.object({ id: z.number().int().positive(), enabled: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [current] = await db.select({ isVipWeekly: singles.isVipWeekly, startedAt: singles.vipWeeklyStartedAt })
          .from(singles).where(eq(singles.id, input.id)).limit(1);
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        const now = Date.now();
        await db.update(singles).set({
          isVipWeekly: input.enabled,
          vipWeeklyStartedAt: input.enabled ? (current.isVipWeekly ? current.startedAt : now) : null,
          updatedAt: now,
        }).where(eq(singles.id, input.id));
        return { success: true, isVipWeekly: input.enabled, vipWeeklyStartedAt: input.enabled ? (current.isVipWeekly ? current.startedAt : now) : null };
      }),

    // Compatibility endpoint: current consecutive unanswered deliveries, not declines.
    getNonResponseCounts: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const summaries = await getMatchResponseSummaries();
      return Object.fromEntries(Object.entries(summaries).map(([id, summary]) => [id, summary.consecutiveUnanswered]));
    }),
    getResponseSummaries: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
      if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const summaries = await getMatchResponseSummaries();
      const db = await getDb();
      const ids = Object.keys(summaries).map(Number);
      const profiles = db && ids.length ? await db.select({
        id: singles.id, isMatchingDifficult: singles.isMatchingDifficult,
        matchingDifficultyNote: singles.matchingDifficultyNote,
      }).from(singles).where(inArray(singles.id, ids)) : [];
      const byId = new Map(profiles.map(profile => [profile.id, profile]));
      return Object.fromEntries(Object.entries(summaries).map(([id, summary]) => [id, {
        ...summary,
        isMatchingDifficult: byId.get(Number(id))?.isMatchingDifficult ?? false,
        matchingDifficultyNote: byId.get(Number(id))?.matchingDifficultyNote ?? null,
      }]));
    }),

    // Update admin notes for a single (internal only, never sent to clients)
    updateAdminNotes: teamProcedure
      .input(z.object({ id: z.number(), notes: z.string().max(2000) }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.update(singles).set({ adminNotes: input.notes, updatedAt: Date.now() }).where(eq(singles.id, input.id));
        return { success: true };
      }),

    // Get admin notes for a single
    getAdminNotes: teamProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [row] = await db.select({ adminNotes: singles.adminNotes }).from(singles).where(eq(singles.id, input.id));
        return { notes: row?.adminNotes || "" };
      }),
    getDatabaseDemographics: teamProcedure
      .input(databaseDemographicsFiltersSchema)
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" });
        if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        ctx.res.setHeader("Cache-Control", "private, no-store");
        try {
          return await getDatabaseDemographics(input);
        } catch {
          // Do not expose raw SQL/transport errors or fabricate empty counts on failure.
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "נתוני הדמוגרפיה אינם זמינים כרגע. לא מוצגים נתונים חלקיים." });
        }
      }),
    // ── Dashboard: comprehensive matchmaking analytics ──────────────────────
    getDashboardData: teamProcedure
      .input(z.object({ from: z.number().optional(), to: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        const from = input.from || 0;
        const to = input.to || now;
        const [allSingles, allMatches, leadAttribution, purchaseHistory] = await Promise.all([
          db.select({
            id: singles.id,
            firstName: singles.firstName,
            lastName: singles.lastName,
            email: singles.email,
            phone: singles.phone,
            gender: singles.gender,
            age: singles.age,
            city: singles.city,
            height: singles.height,
            occupation: singles.occupation,
            religiosity: singles.religiosity,
            about: singles.about,
            partnerDescription: singles.partnerDescription,
            photoUrl: singles.photoUrl,
            dnaType: singles.dnaType,
            questionnaireCompletedAt: singles.questionnaireCompletedAt,
            createdAt: singles.createdAt,
            isActive: singles.isActive,
            isPaid: singles.isPaid,
            isSeed: singles.isSeed,
            subscriptionRenewsAt: singles.subscriptionRenewsAt,
            registrationSource: singles.registrationSource,
            utmSource: singles.utmSource,
            utmCampaign: singles.utmCampaign,
          }).from(singles).where(eq(singles.isSeed, false)),
          db.select({
            id: matches.id,
            singleAId: matches.singleAId,
            singleBId: matches.singleBId,
            status: matches.status,
            proposedAt: matches.proposedAt,
            ownerApprovedAt: matches.ownerApprovedAt,
            approvalTokenA: matches.approvalTokenA,
            approvalTokenB: matches.approvalTokenB,
            singleAToken: matches.singleAToken,
            singleBToken: matches.singleBToken,
            emailAOpenedAt: matches.emailAOpenedAt,
            emailBOpenedAt: matches.emailBOpenedAt,
            tokenAUsedAt: matches.tokenAUsedAt,
            tokenBUsedAt: matches.tokenBUsedAt,
            approvedByA: matches.approvedByA,
            approvedByB: matches.approvedByB,
            emailRetriedAt: matches.emailRetriedAt,
            waSentAt: matches.waSentAt,
            notes: matches.notes,
            matchedAt: matches.matchedAt,
            contactRevealedAt: matches.contactRevealedAt,
            returnedToPoolAt: matches.returnedToPoolAt,
            matchDetailStatus: matches.matchDetailStatus,
          }).from(matches),
          db.select({
            singleId: crmLeads.singleId,
            email: crmLeads.email,
            source: crmLeads.source,
            product: crmLeads.product,
            utmSource: crmLeads.utmSource,
            utmCampaign: crmLeads.utmCampaign,
          }).from(crmLeads),
          db.select({ email: paymentLeads.email, product: paymentLeads.product }).from(paymentLeads),
        ]);

        const metrics = calculateMatchmakingMetrics(allSingles as any, allMatches as any, { from, to, now });
        const leadBySingle = new Map<number, any>();
        const leadByEmail = new Map<string, any>();
        for (const lead of leadAttribution) {
          if (lead.singleId) leadBySingle.set(lead.singleId, lead);
          if (lead.email) leadByEmail.set(lead.email.toLowerCase(), lead);
        }
        const productsByEmail = new Map<string, Set<string>>();
        for (const purchase of purchaseHistory) {
          const key = (purchase.email || "").toLowerCase();
          if (!key) continue;
          if (!productsByEmail.has(key)) productsByEmail.set(key, new Set());
          productsByEmail.get(key)!.add(purchase.product || "database");
        }
        const sourceLabels: Record<string, string> = {
          meta: "Meta Ads",
          facebook: "Meta Ads",
          instagram: "Instagram",
          email: "מייל",
          referral: "הפניה",
          organic: "אורגני",
          direct: "ישיר",
          dna_quiz: "שאלון DNA",
          podcast: "פודקאסט",
        };
        const religiosityLabels: Record<string, string> = {
          secular: "חילוני/ת",
          traditional: "מסורתי/ת",
          religious: "דתי/ה",
          orthodox: "חרדי/ת",
          datlash: "דתל״ש/ית",
        };
        const segmentedSingles = allSingles
          .filter(single => single.isActive && single.isPaid)
          .map(single => {
            const email = (single.email || "").toLowerCase();
            const lead = leadBySingle.get(single.id) || leadByEmail.get(email);
            const rawSource = String(single.utmSource || lead?.utmSource || single.registrationSource || lead?.source || "לא ידוע").toLowerCase();
            const sourceKey = rawSource.includes("facebook") || rawSource.includes("meta") ? "meta" : rawSource;
            const products = productsByEmail.get(email) || new Set<string>(["database"]);
            const productLabel = products.has("coaching") || products.has("coaching_mas")
              ? "מאגר + ליווי"
              : products.has("course")
                ? "מאגר + קורס"
                : products.has("guide")
                  ? "מאגר + מדריך"
                  : "מאגר בלבד";
            return {
              ...single,
              sourceLabel: sourceLabels[sourceKey] || rawSource || "לא ידוע",
              productLabel,
              religiosity: religiosityLabels[single.religiosity || ""] || single.religiosity || "לא ידוע",
            };
          });
        return {
          ...metrics,
          outcomeSegments: calculateOutcomeSegments(segmentedSingles, allMatches as any),
        };
      }),
  }),

  // ── Invite Tokens (Hilit sends free access manually) ──────────────────────
  invites: router({
    /**
     * Admin: generate a free invite token to send to someone.
     */
    generate: teamProcedure
      .input(z.object({
        boundEmail: z.string().email().optional(),
        note: z.string().max(200).optional(),
        expiryDays: z.number().min(1).max(365).default(30),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const token = crypto.randomBytes(24).toString("hex");
        const expiresAt = Date.now() + input.expiryDays * 24 * 60 * 60 * 1000;
        const now = Date.now();

        await db.insert(inviteTokens).values({
          token,
          boundEmail: input.boundEmail,
          note: input.note,
          expiresAt,
          createdAt: now,
        });

        const link = `https://hilitcaspi.com/join?invite=${token}`;
        return { token, link, expiresAt };
      }),

    /**
     * Validate an invite token (called from /join page).
     */
    validate: publicProcedure
      .input(z.object({ token: z.string(), email: z.string().email().optional() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return { valid: false, reason: "server_error" };
        const normalizedToken = normalizeFreeAccessToken(input.token);
        const [row] = await db.select().from(inviteTokens)
          .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedToken}`).limit(1);
        const validation = validateFreeAccessTokenState(row ? {
          usedAt: row.usedAt,
          expiresAt: row.expiresAt,
          boundEmail: row.boundEmail,
        } : null, input.email);
        if (!validation.valid) return validation;
        return { valid: true, boundEmail: row.boundEmail };
      }),

    /**
     * Validate an invite token (mutation version - avoids useQuery/refetch anti-pattern).
     */
    validateMutation: publicProcedure
      .input(z.object({ token: z.string(), email: z.string().email().optional() }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { valid: false, reason: "server_error" };
        const normalizedToken = normalizeFreeAccessToken(input.token);
        const [row] = await db.select().from(inviteTokens)
          .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedToken}`).limit(1);
        const validation = validateFreeAccessTokenState(row ? {
          usedAt: row.usedAt,
          expiresAt: row.expiresAt,
          boundEmail: row.boundEmail,
        } : null, input.email);
        if (!validation.valid) return validation;
        return { valid: true, boundEmail: row.boundEmail };
      }),

    /**
     * Redeem an invite token (called when registration completes).
     */
    redeem: publicProcedure
      .input(z.object({
        token: z.string(),
        email: z.string().email(),
        singleId: z.number(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const normalizedToken = normalizeFreeAccessToken(input.token);
        const [row] = await db.select().from(inviteTokens)
          .where(sql`LOWER(TRIM(${inviteTokens.token})) = ${normalizedToken}`).limit(1);
        const validation = validateFreeAccessTokenState(row ? {
          usedAt: row.usedAt,
          expiresAt: row.expiresAt,
          boundEmail: row.boundEmail,
        } : null, input.email);
        if (!validation.valid) {
          const messages = {
            not_found: "קוד לא תקין",
            already_used: "קוד זה כבר נוצל",
            expired: "הקוד פג תוקף",
            email_mismatch: "הקוד שייך לכתובת מייל אחרת",
          } as const;
          throw new TRPCError({ code: "BAD_REQUEST", message: messages[validation.reason] });
        }

        await db.update(inviteTokens).set({
          usedAt: Date.now(),
          usedByEmail: input.email.trim().toLowerCase(),
          usedBySingleId: input.singleId,
        }).where(eq(inviteTokens.id, row.id));

        return { success: true };
      }),

    /**
     * Admin: list all invite tokens.
     */
    getAll: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      return db.select().from(inviteTokens).orderBy(desc(inviteTokens.createdAt));
    }),
  }),

  // ── Blog ──────────────────────────────────────────────────────────────────
  blog: router({
    list: publicProcedure
      .input(z.object({ limit: z.number().min(1).max(50).default(20) }).optional())
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const posts = await db.select({
          id: blogPosts.id,
          title: blogPosts.title,
          slug: blogPosts.slug,
          excerpt: blogPosts.excerpt,
          coverImage: blogPosts.coverImage,
          tags: blogPosts.tags,
          publishedAt: blogPosts.publishedAt,
          createdAt: blogPosts.createdAt,
          updatedAt: blogPosts.updatedAt,
        })
          .from(blogPosts)
          .where(eq(blogPosts.isPublished, true))
          .orderBy(desc(blogPosts.publishedAt));
        return mergePersonalMatchmakingArticles(posts).slice(0, input?.limit ?? 20).map(({ id, title, slug, excerpt, coverImage, tags, publishedAt, createdAt, updatedAt }) => ({ id, title, slug, excerpt, coverImage, tags, publishedAt, createdAt, updatedAt }));
      }),
    getBySlug: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [storedPost] = await db.select().from(blogPosts)
          .where(and(eq(blogPosts.slug, input.slug), eq(blogPosts.isPublished, true)))
          .limit(1);
        const post = storedPost ?? personalMatchmakingArticle(input.slug);
        if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "מאמר לא נמצא" });
        return { ...post, content: sanitizeBlogContent(post.content) };
      }),
    listAdmin: teamProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional())
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return [];
        return db.select().from(blogPosts)
          .orderBy(desc(blogPosts.updatedAt), desc(blogPosts.id))
          .limit(input?.limit ?? 50);
      }),
    getForEdit: teamProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [post] = await db.select().from(blogPosts)
          .where(eq(blogPosts.id, input.id)).limit(1);
        if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "מאמר לא נמצא" });
        return post;
      }),
    upsert: teamProcedure
      .input(z.object({
        id: z.number().int().positive().optional(),
        title: z.string().trim().min(1).max(300),
        slug: z.string().trim().min(1).max(300),
        excerpt: z.string().trim().min(1),
        content: z.string().trim().min(1),
        coverImage: z.string().trim().refine(isSafeBlogCoverImage, "כתובת תמונה לא תקינה").optional(),
        metaDescription: z.string().max(160).optional(),
        tags: z.string().max(500).optional(),
        isPublished: z.boolean().optional(),
        publishedAt: z.number().int().positive().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const now = Date.now();
        const content = sanitizeBlogContent(input.content);
        if (!content.replace(/<[^>]*>/g, "").trim() && !/<img\b[^>]*\bsrc=/.test(content)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "תוכן המאמר ריק לאחר ניקוי HTML" });
        }
        const fields = {
          title: input.title,
          slug: input.slug,
          excerpt: input.excerpt,
          content,
          ...(input.coverImage !== undefined ? { coverImage: input.coverImage || null } : {}),
          ...(input.metaDescription !== undefined ? { metaDescription: input.metaDescription || null } : {}),
          ...(input.tags !== undefined ? {
            tags: Array.from(new Set(input.tags.split(",").map(tag => tag.trim()).filter(Boolean))).join(",") || null,
          } : {}),
        };
        if (input.id) {
          const [existing] = await db.select().from(blogPosts)
            .where(eq(blogPosts.id, input.id)).limit(1);
          if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "מאמר לא נמצא" });
          const isPublished = input.isPublished ?? existing.isPublished;
          // Zero is the unpublished sentinel required by the existing NOT NULL schema.
          // Once set, the original publication date survives edits and republication.
          const publishedAt = existing.publishedAt > 0 ? existing.publishedAt : isPublished ? now : 0;
          const changes = { ...fields, isPublished, publishedAt };
          const changed = Object.entries(changes).some(([key, value]) =>
            existing[key as keyof typeof existing] !== value);
          if (!changed) return { id: input.id };
          await db.update(blogPosts)
            .set({ ...changes, updatedAt: now })
            .where(eq(blogPosts.id, input.id));
          return { id: input.id };
        } else {
          const isPublished = input.isPublished ?? false;
          const [result] = await db.insert(blogPosts).values({
            ...fields,
            isPublished,
            publishedAt: isPublished ? input.publishedAt ?? now : 0,
            createdAt: now,
            updatedAt: now,
          });
          return { id: result.insertId };
        }
      }),
    delete: teamProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.delete(blogPosts).where(eq(blogPosts.id, input.id));
        return { success: true };
      }),
  }),

  // ─── Analytics ──────────────────────────────────────────────────────────────────────────────
  analytics: router({
    // רשום אירוע אנליטיקס (פומבלי - לא דורש אימות)
    track: publicProcedure
      .input(z.object({
        eventType: z.enum([
          "email_open", "email_click", "guide_view", "guide_download",
          "database_view", "database_cta", "course_view", "course_cta",
          "coaching_view", "coaching_cta", "dna_quiz_start", "dna_quiz_complete",
          "calendly_click", "whatsapp_click", "podcast_click", "page_view",
        ]),
        email: z.string().email().optional(),
        leadId: z.number().optional(),
        page: z.string().max(200).optional(),
        emailJourney: z.string().max(100).optional(),
        emailIndex: z.number().optional(),
        utmSource: z.string().max(100).optional(),
        utmMedium: z.string().max(100).optional(),
        utmCampaign: z.string().max(100).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const db = await getDb();
        if (!db) return { success: false };
        const userAgent = (ctx as any).req?.headers?.["user-agent"]?.slice(0, 500) ?? null;
        await db.insert(analyticsEvents).values({
          eventType: input.eventType,
          email: input.email ?? null,
          leadId: input.leadId ?? null,
          page: input.page ?? null,
          emailJourney: input.emailJourney ?? null,
          emailIndex: input.emailIndex ?? null,
          utmSource: input.utmSource ?? null,
          utmMedium: input.utmMedium ?? null,
          utmCampaign: input.utmCampaign ?? null,
          userAgent: userAgent,
          createdAt: Date.now(),
        });
        return { success: true };
      }),

    // פאנל מסעות מפורט
    journeyFunnel: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      // Per-journey aggregate stats
      const journeyRows = await db.execute(sql`
        SELECT 
          el.journeyKey,
          COUNT(DISTINCT el.leadId) as totalLeads,
          SUM(CASE WHEN el.status='sent' THEN 1 ELSE 0 END) as totalSent,
          SUM(CASE WHEN el.status='pending' THEN 1 ELSE 0 END) as totalPending,
          SUM(CASE WHEN el.status='failed' THEN 1 ELSE 0 END) as totalFailed,
          SUM(CASE WHEN el.openCount > 0 THEN 1 ELSE 0 END) as uniqueOpens,
          SUM(CASE WHEN el.clickCount > 0 THEN 1 ELSE 0 END) as uniqueClicks,
          COUNT(DISTINCT CASE WHEN s.id IS NOT NULL THEN el.leadId END) as convertedToMatchmaking
        FROM email_log el
        LEFT JOIN crm_leads cl ON cl.id = el.leadId
        LEFT JOIN singles s ON s.email = cl.email
        GROUP BY el.journeyKey
        ORDER BY totalLeads DESC
      `);

      // Per-email-index stats per journey
      const emailIndexRows = await db.execute(sql`
        SELECT 
          journeyKey,
          emailIndex,
          COUNT(*) as total,
          SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) as sent,
          SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
          SUM(CASE WHEN openCount > 0 THEN 1 ELSE 0 END) as opened,
          SUM(CASE WHEN clickCount > 0 THEN 1 ELSE 0 END) as clicked
        FROM email_log
        GROUP BY journeyKey, emailIndex
        ORDER BY journeyKey, emailIndex
      `);

      // Leads with NO journey
      const noJourneyRows = await db.execute(sql`
        SELECT cl.id, cl.name, cl.email, cl.gender, cl.source,
               FROM_UNIXTIME(cl.createdAt/1000, '%Y-%m-%d') as created
        FROM crm_leads cl
        WHERE cl.id NOT IN (
          SELECT DISTINCT leadId FROM email_log WHERE leadId IS NOT NULL
        )
        ORDER BY cl.createdAt DESC
      `);

      // Source breakdown (leads by source + gender)
      const sourceRows = await db.execute(sql`
        SELECT 
          COALESCE(cl.source, 'unknown') as source,
          COALESCE(cl.gender, 'unknown') as gender,
          COUNT(DISTINCT cl.id) as cnt,
          COUNT(DISTINCT CASE WHEN el.leadId IS NOT NULL THEN cl.id END) as withJourney,
          COUNT(DISTINCT CASE WHEN s.id IS NOT NULL THEN cl.id END) as inMatchmaking
        FROM crm_leads cl
        LEFT JOIN email_log el ON el.leadId = cl.id
        LEFT JOIN singles s ON s.email = cl.email
        GROUP BY cl.source, cl.gender
        ORDER BY cnt DESC
      `);

      return {
        journeys: (journeyRows as any)[0] as any[],
        emailIndex: (emailIndexRows as any)[0] as any[],
        noJourney: (noJourneyRows as any)[0] as any[],
        sources: (sourceRows as any)[0] as any[],
      };
    }),

    // פאנל שאלון DNA
    quizFunnel: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const [pageViewRow] = await db.execute(sql`SELECT COUNT(*) as cnt FROM analytics_events WHERE eventType = 'page_view' AND page = '/dna-quiz'`) as any;
      const pageViews = Number((pageViewRow as any[])[0]?.cnt ?? 0);

      const [startRow] = await db.execute(sql`SELECT COUNT(*) as cnt FROM analytics_events WHERE eventType = 'dna_quiz_start'`) as any;
      const quizStarts = Number((startRow as any[])[0]?.cnt ?? 0);

      const [completeRow] = await db.execute(sql`SELECT COUNT(*) as cnt FROM dna_quiz_results`) as any;
      const quizCompletes = Number((completeRow as any[])[0]?.cnt ?? 0);

      const [leadRow] = await db.execute(sql`SELECT COUNT(*) as cnt FROM crm_leads WHERE source = 'dna_quiz'`) as any;
      const becameLeads = Number((leadRow as any[])[0]?.cnt ?? 0);

      const [journeyRow] = await db.execute(sql`SELECT COUNT(DISTINCT el.leadId) as cnt FROM email_log el JOIN crm_leads cl ON cl.id = el.leadId WHERE cl.source = 'dna_quiz'`) as any;
      const inJourney = Number((journeyRow as any[])[0]?.cnt ?? 0);

      const [matchRow] = await db.execute(sql`SELECT COUNT(DISTINCT cl.id) as cnt FROM crm_leads cl JOIN singles s ON s.email = cl.email WHERE cl.source = 'dna_quiz'`) as any;
      const inMatchmaking = Number((matchRow as any[])[0]?.cnt ?? 0);

      const twoWeeksAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
      const [dailyRows] = await db.execute(sql`
        SELECT FROM_UNIXTIME(createdAt/1000, '%Y-%m-%d') as day,
          SUM(CASE WHEN eventType='dna_quiz_start' THEN 1 ELSE 0 END) as starts,
          SUM(CASE WHEN eventType='dna_quiz_complete' THEN 1 ELSE 0 END) as completes
        FROM analytics_events
        WHERE eventType IN ('dna_quiz_start','dna_quiz_complete') AND createdAt > ${twoWeeksAgo}
        GROUP BY day ORDER BY day ASC
      `) as any;

      const [dailyLeadRows] = await db.execute(sql`
        SELECT FROM_UNIXTIME(createdAt/1000, '%Y-%m-%d') as day, COUNT(*) as leads
        FROM crm_leads WHERE source = 'dna_quiz' AND createdAt > ${twoWeeksAgo}
        GROUP BY day ORDER BY day ASC
      `) as any;

      return { pageViews, quizStarts, quizCompletes, becameLeads, inJourney, inMatchmaking, daily: dailyRows as any[], dailyLeads: dailyLeadRows as any[] };
    }),

    // ── פאנל מאגר רווקים ──────────────────────────────────────────────────────
    matchmakingFunnel: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      // ── Overview counts ──────────────────────────────────────────────────────
      const [[totalRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM singles WHERE isSeed=0`) as any;
      const total = Number(totalRow?.cnt ?? 0);

      const [[activeRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM singles WHERE isSeed=0 AND isActive=1`) as any;
      const active = Number(activeRow?.cnt ?? 0);

      const [[paidRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM singles WHERE isSeed=0 AND isPaid=1`) as any;
      const paid = Number(paidRow?.cnt ?? 0);

      const [[questionnaireRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM singles WHERE isSeed=0 AND questionnaireCompletedAt IS NOT NULL`) as any;
      const questionnaireCompleted = Number(questionnaireRow?.cnt ?? 0);

      const [[photoRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM singles WHERE isSeed=0 AND photoUrl IS NOT NULL AND photoUrl != ''`) as any;
      const hasPhoto = Number(photoRow?.cnt ?? 0);

      // ── Gender breakdown ─────────────────────────────────────────────────────
      const [genderRows] = await db.execute(sql`
        SELECT gender, COUNT(*) as cnt,
          SUM(CASE WHEN isPaid=1 THEN 1 ELSE 0 END) as paid,
          SUM(CASE WHEN questionnaireCompletedAt IS NOT NULL THEN 1 ELSE 0 END) as questionnaire,
          SUM(CASE WHEN photoUrl IS NOT NULL AND photoUrl != '' THEN 1 ELSE 0 END) as photo
        FROM singles WHERE isSeed=0
        GROUP BY gender
      `) as any;

      // ── Age distribution ─────────────────────────────────────────────────────
      const [ageRows] = await db.execute(sql`
        SELECT 
          CASE 
            WHEN age < 25 THEN 'מתחת 25'
            WHEN age BETWEEN 25 AND 29 THEN '25-29'
            WHEN age BETWEEN 30 AND 34 THEN '30-34'
            WHEN age BETWEEN 35 AND 39 THEN '35-39'
            WHEN age BETWEEN 40 AND 44 THEN '40-44'
            WHEN age BETWEEN 45 AND 49 THEN '45-49'
            WHEN age >= 50 THEN '50+'
          END as ageGroup,
          COUNT(*) as cnt
        FROM singles WHERE isSeed=0
        GROUP BY ageGroup ORDER BY MIN(age)
      `) as any;

      // ── City distribution (top 10) ───────────────────────────────────────────
      const [cityRows] = await db.execute(sql`
        SELECT city, COUNT(*) as cnt FROM singles WHERE isSeed=0
        GROUP BY city ORDER BY cnt DESC LIMIT 10
      `) as any;

      // ── Marital status ───────────────────────────────────────────────────────
      const [maritalRows] = await db.execute(sql`
        SELECT maritalStatus, COUNT(*) as cnt FROM singles WHERE isSeed=0
        GROUP BY maritalStatus ORDER BY cnt DESC
      `) as any;

      // ── Religiosity ──────────────────────────────────────────────────────────
      const [religiosityRows] = await db.execute(sql`
        SELECT religiosity, COUNT(*) as cnt FROM singles WHERE isSeed=0
        GROUP BY religiosity ORDER BY cnt DESC
      `) as any;

      // ── DNA type breakdown ───────────────────────────────────────────────────
      const [dnaRows] = await db.execute(sql`
        SELECT dnaType, COUNT(*) as cnt FROM singles WHERE isSeed=0 AND dnaType IS NOT NULL
        GROUP BY dnaType ORDER BY cnt DESC
      `) as any;

      // ── Matches stats ────────────────────────────────────────────────────────
      const [[matchTotalRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM matches`) as any;
      const matchTotal = Number(matchTotalRow?.cnt ?? 0);

      const [[matchProposedRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM matches WHERE status='proposed'`) as any;
      const matchProposed = Number(matchProposedRow?.cnt ?? 0);

      const [[matchMatchedRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM matches WHERE status='matched'`) as any;
      const matchMatched = Number(matchMatchedRow?.cnt ?? 0);

      const [[matchBothApprovedRow]] = await db.execute(sql`SELECT COUNT(*) as cnt FROM matches WHERE approvedByA=1 AND approvedByB=1`) as any;
      const matchBothApproved = Number(matchBothApprovedRow?.cnt ?? 0);

      // ── Welcome journey stats ────────────────────────────────────────────────
      const [welcomeJourneyRows] = await db.execute(sql`
        SELECT 
          el.journeyKey,
          COUNT(DISTINCT el.leadId) as enrolled,
          SUM(CASE WHEN el.status='sent' THEN 1 ELSE 0 END) as sent,
          SUM(CASE WHEN el.status='pending' THEN 1 ELSE 0 END) as pending,
          SUM(CASE WHEN el.openCount > 0 THEN 1 ELSE 0 END) as opened,
          SUM(CASE WHEN el.clickCount > 0 THEN 1 ELSE 0 END) as clicked,
          el.emailIndex
        FROM email_log el
        WHERE el.journeyKey IN ('women_matchmaking_welcome', 'men_matchmaking_welcome')
        GROUP BY el.journeyKey, el.emailIndex
        ORDER BY el.journeyKey, el.emailIndex
      `) as any;

      // ── Registration trend (last 30 days) ────────────────────────────────────
      const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const [trendRows] = await db.execute(sql`
        SELECT FROM_UNIXTIME(createdAt/1000, '%Y-%m-%d') as day, COUNT(*) as cnt
        FROM singles WHERE isSeed=0 AND createdAt > ${thirtyDaysAgo}
        GROUP BY day ORDER BY day ASC
      `) as any;

      return {
        total, active, paid, questionnaireCompleted, hasPhoto,
        genderBreakdown: genderRows as any[],
        ageDistribution: ageRows as any[],
        cityDistribution: cityRows as any[],
        maritalStatus: maritalRows as any[],
        religiosity: religiosityRows as any[],
        dnaTypes: dnaRows as any[],
        matches: { total: matchTotal, proposed: matchProposed, matched: matchMatched, bothApproved: matchBothApproved },
        welcomeJourney: welcomeJourneyRows as any[],
        registrationTrend: trendRows as any[],
      };
    }),

    // סטטיסטיקות לדשבורד אדמין
    getStats: teamProcedure
      .query(async ({ ctx }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        // Page/event analytics
        const events = await db.select().from(analyticsEvents)
          .orderBy(desc(analyticsEvents.createdAt))
          .limit(1000);
        const byType: Record<string, number> = {};
        for (const e of events) {
          byType[e.eventType] = (byType[e.eventType] ?? 0) + 1;
        }
        // Email tracking stats per journey
        const emailStats = await db
          .select({
            journeyKey: emailLog.journeyKey,
            emailIndex: emailLog.emailIndex,
            total: sql<number>`COUNT(*)`,
            sent: sql<number>`SUM(CASE WHEN ${emailLog.status} = 'sent' THEN 1 ELSE 0 END)`,
            opened: sql<number>`SUM(CASE WHEN ${emailLog.openedAt} IS NOT NULL THEN 1 ELSE 0 END)`,
            clicked: sql<number>`SUM(CASE WHEN ${emailLog.clickedAt} IS NOT NULL THEN 1 ELSE 0 END)`,
            totalOpens: sql<number>`SUM(${emailLog.openCount})`,
            totalClicks: sql<number>`SUM(${emailLog.clickCount})`,
          })
          .from(emailLog)
          .groupBy(emailLog.journeyKey, emailLog.emailIndex)
          .orderBy(emailLog.journeyKey, emailLog.emailIndex);
        // UTM breakdown
        const utmStats = await db
          .select({
            utmSource: analyticsEvents.utmSource,
            utmCampaign: analyticsEvents.utmCampaign,
            count: sql<number>`COUNT(*)`,
          })
          .from(analyticsEvents)
          .where(isNotNull(analyticsEvents.utmSource))
          .groupBy(analyticsEvents.utmSource, analyticsEvents.utmCampaign)
          .orderBy(desc(sql`COUNT(*)`))
          .limit(20);
        return { events, byType, total: events.length, emailStats, utmStats };
      }),

    // ── Sales by Channel (purchases with UTM attribution) ───────────────
    salesByChannel: teamProcedure
      .input(z.object({
        period: z.enum(["week", "month", "quarter", "all"]).default("all"),
      }).optional())
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const period = input?.period ?? "all";
        let since = 0;
        if (period === "week") since = Date.now() - 7 * 24 * 60 * 60 * 1000;
        else if (period === "month") since = Date.now() - 30 * 24 * 60 * 60 * 1000;
        else if (period === "quarter") since = Date.now() - 90 * 24 * 60 * 60 * 1000;

        const salesResult = await db.execute(sql`
          SELECT 
            COALESCE(cl.product, wi.product, 'unknown') as product,
            cl.utmSource,
            cl.utmMedium,
            cl.utmCampaign,
            COUNT(*) as count
          FROM crm_leads cl
          LEFT JOIN webhook_idempotency wi ON wi.email = cl.email
          WHERE cl.paymentRef IS NOT NULL
            AND (${since} = 0 OR cl.createdAt > ${since})
          GROUP BY product, cl.utmSource, cl.utmMedium, cl.utmCampaign
          ORDER BY count DESC
        `);
        const rows = (salesResult as any)[0] as any[];
        return rows.map(r => ({
          product: r.product ?? 'unknown',
          utmSource: r.utmSource ?? null,
          utmMedium: r.utmMedium ?? null,
          utmCampaign: r.utmCampaign ?? null,
          count: Number(r.count),
        }));
      }),

    // ── Email Detail - per-email stats with recipients ───────────────
    emailDetail: teamProcedure
      .input(z.object({
        journeyKey: z.string(),
        emailIndex: z.number(),
        period: z.enum(["week", "month", "quarter", "all"]).default("all"),
      }))
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        let since = 0;
        if (input.period === "week") since = Date.now() - 7 * 24 * 60 * 60 * 1000;
        else if (input.period === "month") since = Date.now() - 30 * 24 * 60 * 60 * 1000;
        else if (input.period === "quarter") since = Date.now() - 90 * 24 * 60 * 60 * 1000;

        const emails = await db.select()
          .from(emailLog)
          .where(and(
            eq(emailLog.journeyKey, input.journeyKey),
            eq(emailLog.emailIndex, input.emailIndex),
            since > 0 ? sql`${emailLog.createdAt} > ${since}` : undefined,
          ))
          .orderBy(desc(emailLog.sentAt));

        // Get subject from first email
        const subject = emails[0]?.subject ?? '';

        // Aggregate stats
        const total = emails.length;
        const sent = emails.filter(e => e.status === 'sent').length;
        const pending = emails.filter(e => e.status === 'pending').length;
        const failed = emails.filter(e => e.status === 'failed').length;
        const opened = emails.filter(e => e.openedAt).length;
        const clicked = emails.filter(e => e.clickedAt).length;
        const totalOpens = emails.reduce((s, e) => s + (e.openCount ?? 0), 0);
        const totalClicks = emails.reduce((s, e) => s + (e.clickCount ?? 0), 0);

        // Get UTM data for recipients who converted
        const recipientEmails = emails.map(e => e.recipientEmail);
        let conversions: any[] = [];
        if (recipientEmails.length > 0) {
          const convResult = await db.execute(sql`
            SELECT cl.email, cl.utmSource, cl.utmCampaign, cl.product, cl.paymentRef,
                   s.id as singleId
            FROM crm_leads cl
            LEFT JOIN singles s ON s.email = cl.email
            WHERE cl.email IN (${sql.join(recipientEmails.slice(0, 500).map(e => sql`${e}`), sql`, `)})
              AND (cl.paymentRef IS NOT NULL OR s.id IS NOT NULL)
          `) as any;
          conversions = Array.isArray(convResult[0]) ? convResult[0] : convResult;
        }

        // Recipients list (last 50)
        const recipients = emails.slice(0, 50).map(e => ({
          email: e.recipientEmail,
          name: e.recipientName,
          status: e.status,
          sentAt: e.sentAt,
          openCount: e.openCount,
          clickCount: e.clickCount,
          openedAt: e.openedAt,
          clickedAt: e.clickedAt,
        }));

        return {
          journeyKey: input.journeyKey,
          emailIndex: input.emailIndex,
          subject,
          stats: { total, sent, pending, failed, opened, clicked, totalOpens, totalClicks },
          openRate: sent > 0 ? Math.round((opened / sent) * 100) : 0,
          clickRate: sent > 0 ? Math.round((clicked / sent) * 100) : 0,
          conversions,
          recipients,
        };
      }),

    // ── WhatsApp Group Stats ──────────────────────────────────────────
    waGroupStats: teamProcedure
      .input(z.object({
        period: z.enum(["week", "month", "quarter", "all"]).default("month"),
      }).optional())
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const period = input?.period ?? "month";
        let since = 0;
        if (period === "week") since = Date.now() - 7 * 24 * 60 * 60 * 1000;
        else if (period === "month") since = Date.now() - 30 * 24 * 60 * 60 * 1000;
        else if (period === "quarter") since = Date.now() - 90 * 24 * 60 * 60 * 1000;

        // By source
        const sourceResult = await db.execute(sql`
          SELECT source, COUNT(*) as count
          FROM wa_clicks
          WHERE ${since} = 0 OR createdAt > ${since}
          GROUP BY source
          ORDER BY count DESC
        `) as any;
        const sourceRows = Array.isArray(sourceResult[0]) ? sourceResult[0] : sourceResult;

        // Daily trend
        const dailyResult = await db.execute(sql`
          SELECT FROM_UNIXTIME(createdAt/1000, '%Y-%m-%d') as day, source, COUNT(*) as count
          FROM wa_clicks
          WHERE ${since} = 0 OR createdAt > ${since}
          GROUP BY day, source
          ORDER BY day ASC
        `) as any;
        const dailyRows = Array.isArray(dailyResult[0]) ? dailyResult[0] : dailyResult;

        // Total
        const totalResult = await db.execute(sql`
          SELECT COUNT(*) as total FROM wa_clicks
          WHERE ${since} = 0 OR createdAt > ${since}
        `) as any;
        const totalArr = Array.isArray(totalResult[0]) ? totalResult[0] : totalResult;
        const totalRow = totalArr[0];

        return {
          total: Number(totalRow?.total ?? 0),
          bySource: (sourceRows as any[]).map((r: any) => ({ source: r.source, count: Number(r.count) })),
          daily: (dailyRows as any[]).map((r: any) => ({ day: r.day, source: r.source, count: Number(r.count) })),
        };
      }),

    // ── Journey Funnel with time filter ──────────────────────────────
    journeyFunnelFiltered: teamProcedure
      .input(z.object({
        period: z.enum(["week", "month", "quarter", "all"]).default("all"),
      }).optional())
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const period = input?.period ?? "all";
        let since = 0;
        if (period === "week") since = Date.now() - 7 * 24 * 60 * 60 * 1000;
        else if (period === "month") since = Date.now() - 30 * 24 * 60 * 60 * 1000;
        else if (period === "quarter") since = Date.now() - 90 * 24 * 60 * 60 * 1000;

        const journeyResult = await db.execute(sql`
          SELECT 
            el.journeyKey,
            COUNT(DISTINCT el.leadId) as totalLeads,
            SUM(CASE WHEN el.status='sent' THEN 1 ELSE 0 END) as totalSent,
            SUM(CASE WHEN el.status='pending' THEN 1 ELSE 0 END) as totalPending,
            SUM(CASE WHEN el.status='failed' THEN 1 ELSE 0 END) as totalFailed,
            SUM(CASE WHEN el.openCount > 0 THEN 1 ELSE 0 END) as uniqueOpens,
            SUM(CASE WHEN el.clickCount > 0 THEN 1 ELSE 0 END) as uniqueClicks,
            SUM(el.openCount) as totalOpenCount,
            SUM(el.clickCount) as totalClickCount,
            COUNT(DISTINCT CASE WHEN s.id IS NOT NULL THEN el.leadId END) as convertedToMatchmaking,
            COUNT(DISTINCT CASE WHEN cl.paymentRef IS NOT NULL THEN el.leadId END) as convertedToPurchase
          FROM email_log el
          LEFT JOIN crm_leads cl ON cl.id = el.leadId
          LEFT JOIN singles s ON s.email = cl.email
          WHERE ${since} = 0 OR el.createdAt > ${since}
          GROUP BY el.journeyKey
          ORDER BY totalLeads DESC
        `) as any;
        const journeyRows = Array.isArray(journeyResult[0]) ? journeyResult[0] : journeyResult;

        const emailIndexResult = await db.execute(sql`
          SELECT 
            journeyKey,
            emailIndex,
            subject,
            COUNT(*) as total,
            SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) as sent,
            SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
            SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) as failed,
            SUM(CASE WHEN openCount > 0 THEN 1 ELSE 0 END) as opened,
            SUM(CASE WHEN clickCount > 0 THEN 1 ELSE 0 END) as clicked,
            SUM(openCount) as totalOpens,
            SUM(clickCount) as totalClicks
          FROM email_log
          WHERE ${since} = 0 OR createdAt > ${since}
          GROUP BY journeyKey, emailIndex, subject
          ORDER BY journeyKey, emailIndex
        `) as any;
        const emailIndexRows = Array.isArray(emailIndexResult[0]) ? emailIndexResult[0] : emailIndexResult;

        return {
          journeys: journeyRows as any[],
          emailIndex: emailIndexRows as any[],
        };
      }),

    // ── Smart Alerts & Recommendations ──────────────────────────────
    alerts: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const alerts: { type: 'error' | 'warning' | 'success' | 'info'; title: string; message: string; action?: string }[] = [];
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

      // 1. Check for failed emails in last 7 days
      const [[failedRow]] = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM email_log WHERE status='failed' AND createdAt > ${sevenDaysAgo}
      `) as any;
      const failedCount = Number(failedRow?.cnt ?? 0);
      if (failedCount > 0) {
        alerts.push({
          type: 'error',
          title: `${failedCount} מיילים נכשלו בשבוע האחרון`,
          message: 'בדוק את סיבת הכשלון - ייתכן שיש כתובות שגויות או בעיות bounce',
          action: 'עבור לטאב מסעות לפרטים',
        });
      }

      // 2. Check for leads without journey
      const [[noJourneyRow]] = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM crm_leads
        WHERE id NOT IN (SELECT DISTINCT leadId FROM email_log WHERE leadId IS NOT NULL)
          AND createdAt > ${sevenDaysAgo}
      `) as any;
      const noJourneyCount = Number(noJourneyRow?.cnt ?? 0);
      if (noJourneyCount > 0) {
        alerts.push({
          type: 'warning',
          title: `${noJourneyCount} לידים חדשים ללא מסע מיילים`,
          message: 'לידים שנכנסו בשבוע האחרון ולא נכנסו לאף מסע אוטומטי. בדוק אם חסר להם מגדר או מייל.',
          action: 'עבור לטאב ללא מסע',
        });
      }

      // 3. Check low open rates
      const [lowOpenRows] = await db.execute(sql`
        SELECT journeyKey, emailIndex,
          SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) as sent,
          SUM(CASE WHEN openCount > 0 THEN 1 ELSE 0 END) as opened
        FROM email_log
        WHERE createdAt > ${sevenDaysAgo} AND status = 'sent'
        GROUP BY journeyKey, emailIndex
        HAVING sent >= 5 AND (opened / sent) < 0.15
      `) as any;
      for (const row of (lowOpenRows as any[])) {
        const openRate = Math.round((Number(row.opened) / Number(row.sent)) * 100);
        const jLabel = (JOURNEY_LABELS_SERVER as any)[row.journeyKey] ?? row.journeyKey;
        alerts.push({
          type: 'warning',
          title: `שיעור פתיחה נמוך: ${openRate}%`,
          message: `מייל ${row.emailIndex} במסע "${jLabel}" - שקול לשנות את כותרת הנושא או התוכן`,
        });
      }

      // 4. Check high bounce rate
      const [[bounceRow]] = await db.execute(sql`
        SELECT 
          SUM(CASE WHEN status='failed' AND errorMessage IN ('hard_bounce','soft_bounce','invalid_email') THEN 1 ELSE 0 END) as bounced,
          SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) as sent
        FROM email_log WHERE createdAt > ${sevenDaysAgo}
      `) as any;
      const bounced = Number(bounceRow?.bounced ?? 0);
      const sentRecent = Number(bounceRow?.sent ?? 0);
      if (sentRecent > 10 && bounced / sentRecent > 0.05) {
        alerts.push({
          type: 'error',
          title: `שיעור bounce גבוה: ${Math.round(bounced/sentRecent*100)}%`,
          message: `${bounced} מיילים חזרו (מתוך ${sentRecent} שנשלחו). בדוק את איכות רשימת התפוצה.`,
        });
      }

      // 5. Good news - high performing emails
      const [highPerformRows] = await db.execute(sql`
        SELECT journeyKey, emailIndex,
          SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) as sent,
          SUM(CASE WHEN clickCount > 0 THEN 1 ELSE 0 END) as clicked
        FROM email_log
        WHERE createdAt > ${sevenDaysAgo} AND status = 'sent'
        GROUP BY journeyKey, emailIndex
        HAVING sent >= 5 AND (clicked / sent) > 0.10
      `) as any;
      for (const row of (highPerformRows as any[])) {
        const clickRate = Math.round((Number(row.clicked) / Number(row.sent)) * 100);
        const jLabel = (JOURNEY_LABELS_SERVER as any)[row.journeyKey] ?? row.journeyKey;
        alerts.push({
          type: 'success',
          title: `מייל עם קליקים גבוהים: ${clickRate}%`,
          message: `מייל ${row.emailIndex} במסע "${jLabel}" משיג ביצועים מעולים - שמור על הנוסחה הזו!`,
        });
      }

      // 6. Unsubscribes in last 7 days
      const [[unsubRow]] = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM crm_leads
        WHERE emailUnsubscribed = 1 AND emailUnsubscribedAt > ${sevenDaysAgo}
      `) as any;
      const unsubCount = Number(unsubRow?.cnt ?? 0);
      if (unsubCount > 0) {
        alerts.push({
          type: 'info',
          title: `${unsubCount} אנשים הסירו עצמם השבוע`,
          message: 'בדוק אם יש מגמה - אם הרבה מסירים אחרי מייל מסוים, שקול לשנות את התוכן.',
        });
      }

      // 7. Pending emails stuck (scheduled > 1 hour ago but not sent)
      const oneHourAgo = Date.now() - 60 * 60 * 1000;
      const [[stuckRow]] = await db.execute(sql`
        SELECT COUNT(*) as cnt FROM email_log
        WHERE status = 'pending' AND scheduledAt < ${oneHourAgo}
      `) as any;
      const stuckCount = Number(stuckRow?.cnt ?? 0);
      if (stuckCount > 0) {
        alerts.push({
          type: 'error',
          title: `${stuckCount} מיילים תקועים`,
          message: 'מיילים שהיו אמורים להישלח אבל לא נשלחו. ייתכן שיש תקלה בשרת Brevo.',
          action: 'בדוק את חיבור Brevo',
        });
      }

      return alerts;
    }),

    // ── Behavior Tracking Stats (Hotjar-style) ───────────────────────
    behaviorStats: teamProcedure
      .input(z.object({
        period: z.enum(["week", "month", "quarter", "all"]).default("month"),
      }).optional())
      .query(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const period = input?.period ?? "month";
        let since = 0;
        if (period === "week") since = Date.now() - 7 * 24 * 60 * 60 * 1000;
        else if (period === "month") since = Date.now() - 30 * 24 * 60 * 60 * 1000;
        else if (period === "quarter") since = Date.now() - 90 * 24 * 60 * 60 * 1000;

        // Page views by page
        const pvResult = await db.execute(sql`
          SELECT page, COUNT(*) as views
          FROM analytics_events
          WHERE eventType = 'page_view'
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page
          ORDER BY views DESC
          LIMIT 20
        `) as any;
        const pageViewRows = Array.isArray(pvResult[0]) ? pvResult[0] : pvResult;

        // Button clicks by page + metadata
        const bcResult = await db.execute(sql`
          SELECT page, metadata, COUNT(*) as clicks
          FROM analytics_events
          WHERE eventType = 'button_click'
            AND (metadata IS NULL OR metadata NOT LIKE '%"action":"checkout_stage"%')
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page, metadata
          ORDER BY clicks DESC
          LIMIT 30
        `) as any;
        const buttonClickRows = Array.isArray(bcResult[0]) ? bcResult[0] : bcResult;

        // Scroll depth distribution
        const sdResult = await db.execute(sql`
          SELECT page, metadata, COUNT(*) as cnt
          FROM analytics_events
          WHERE eventType = 'scroll_depth'
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page, metadata
          ORDER BY page, metadata
        `) as any;
        const scrollRows = Array.isArray(sdResult[0]) ? sdResult[0] : sdResult;

        // Form starts vs submits (conversion)
        const fResult = await db.execute(sql`
          SELECT page, eventType, COUNT(*) as cnt
          FROM analytics_events
          WHERE eventType IN ('form_start', 'form_submit')
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page, eventType
          ORDER BY page
        `) as any;
        const formRows = Array.isArray(fResult[0]) ? fResult[0] : fResult;

        // CTA clicks
        const ctaResult = await db.execute(sql`
          SELECT page, eventType, COUNT(*) as cnt
          FROM analytics_events
          WHERE eventType IN ('database_cta', 'course_cta', 'coaching_cta', 'free_guide_cta', 'product_click', 'intro_meeting_click')
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page, eventType
          ORDER BY cnt DESC
          LIMIT 30
        `) as any;
        const ctaRows = Array.isArray(ctaResult[0]) ? ctaResult[0] : ctaResult;

        // Section views (which sections people see)
        const svResult = await db.execute(sql`
          SELECT page, metadata, COUNT(*) as views
          FROM analytics_events
          WHERE eventType = 'section_view'
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY page, metadata
          ORDER BY views DESC
          LIMIT 30
        `) as any;
        const sectionRows = Array.isArray(svResult[0]) ? svResult[0] : svResult;

        // Anonymous checkout funnel (fixed stage/reason codes only, no PII).
        const cfResult = await db.execute(sql`
          SELECT metadata, COUNT(*) as cnt
          FROM analytics_events
          WHERE eventType = 'button_click'
            AND metadata LIKE '%"action":"checkout_stage"%'
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY metadata
          LIMIT 2000
        `) as any;
        const cfRows = Array.isArray(cfResult[0]) ? cfResult[0] : cfResult;
        const icResult = await db.execute(sql`
          SELECT metadata, COUNT(*) as cnt
          FROM analytics_events
          WHERE eventType = 'button_click'
            AND metadata LIKE '%"action":"initiate_checkout"%'
            AND (${since} = 0 OR createdAt > ${since})
          GROUP BY metadata
          LIMIT 2000
        `) as any;
        const icRows = Array.isArray(icResult[0]) ? icResult[0] : icResult;
        const checkoutFunnel = buildCheckoutFunnelFromEventRows(cfRows as any[], icRows as any[]);

        return {
          pageViews: (pageViewRows as any[]).map((r: any) => ({ page: r.page, views: Number(r.views) })),
          buttonClicks: (buttonClickRows as any[]).map((r: any) => ({ page: r.page, metadata: r.metadata, clicks: Number(r.clicks) })),
          scrollDepth: (scrollRows as any[]).map((r: any) => ({ page: r.page, metadata: r.metadata, count: Number(r.cnt) })),
          formConversion: (formRows as any[]).map((r: any) => ({ page: r.page, eventType: r.eventType, count: Number(r.cnt) })),
          ctaClicks: (ctaRows as any[]).map((r: any) => ({ page: r.page, eventType: r.eventType, count: Number(r.cnt) })),
          sectionViews: (sectionRows as any[]).map((r: any) => ({ page: r.page, metadata: r.metadata, views: Number(r.views) })),
          checkoutFunnel,
        };
      }),
  }),
  // ── Profile Update Requests ─────────────────────────────────────────────
  profileUpdates: router({
    // Single submits a profile update request
    submit: publicProcedure
      .input(z.object({
        token: z.string(),
       changes: z.object({
         height: z.number().optional(),
         education: z.enum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]).optional(),
         religiosity: z.enum(["secular", "traditional", "religious", "orthodox"]).optional(),
         occupation: z.string().optional(),
         aboutMe: z.string().optional(),
         partnerDescription: z.string().optional(),
         city: z.string().optional(),
         maritalStatus: z.enum(["single", "divorced", "widowed"]).optional(),
         wantsChildren: z.enum(["yes", "no", "open"]).optional(),
         hasChildren: z.boolean().optional(),
         numberOfChildren: z.number().optional(),
         hasPets: z.boolean().optional(),
         petType: z.string().optional(),
         acceptsPets: z.boolean().optional(),
         locationFlexibility: z.string().optional(),
         minAgePreference: z.number().optional(),
         maxAgePreference: z.number().optional(),
         minHeightPreference: z.number().optional(),
         maxHeightPreference: z.number().optional(),
         partnerReligiosity: z.string().optional(),
          stepParentOpenness: z.string().optional(),
          relationshipPace: z.string().optional(),
          photoUrl: z.string().optional(),
        }),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [single] = await db.select({ id: singles.id, firstName: singles.firstName, lastName: singles.lastName, email: singles.email })
          .from(singles).where(eq(singles.questionnaireToken, input.token)).limit(1);
        if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "פרופיל לא נמצא" });
        const { profileUpdateRequests } = await import("../drizzle/schema");
        // Cancel any existing pending request
        await db.delete(profileUpdateRequests).where(
          and(eq(profileUpdateRequests.singleId, single.id), eq(profileUpdateRequests.status, "pending"))
        );
        const { photoUrl, ...otherChanges } = input.changes;
        await db.insert(profileUpdateRequests).values({
          singleId: single.id,
          changesJson: JSON.stringify(otherChanges),
          pendingPhotoUrl: photoUrl ?? null,
          status: "pending",
          createdAt: Date.now(),
        });
        // notifyOwner removed — profile update requests no longer send email/push
        // (was: notifyOwner with title 'בקשת עדכון פרופיל')
        return { success: true };
      }),
    // Get pending request for a single (by token)
    getMyPending: publicProcedure
      .input(z.object({ token: z.string() }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return null;
        const [single] = await db.select({ id: singles.id }).from(singles)
          .where(eq(singles.questionnaireToken, input.token)).limit(1);
        if (!single) return null;
        const { profileUpdateRequests } = await import("../drizzle/schema");
        const [req] = await db.select().from(profileUpdateRequests)
          .where(and(eq(profileUpdateRequests.singleId, single.id), eq(profileUpdateRequests.status, "pending")))
          .orderBy(desc(profileUpdateRequests.createdAt)).limit(1);
        return req ?? null;
      }),
    // Admin: get all pending requests
    getAllPending: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const { profileUpdateRequests } = await import("../drizzle/schema");
      return db.select({
        req: profileUpdateRequests,
        single: { id: singles.id, firstName: singles.firstName, lastName: singles.lastName, email: singles.email, photoUrl: singles.photoUrl, city: singles.city, age: singles.age },
      }).from(profileUpdateRequests)
        .innerJoin(singles, eq(profileUpdateRequests.singleId, singles.id))
        .where(eq(profileUpdateRequests.status, "pending"))
        .orderBy(desc(profileUpdateRequests.createdAt));
    }),
    // Admin: approve or reject
    review: teamProcedure
      .input(z.object({
        requestId: z.number(),
        action: z.enum(["approve", "reject"]),
        adminNote: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { profileUpdateRequests } = await import("../drizzle/schema");
        const [req] = await db.select().from(profileUpdateRequests)
          .where(eq(profileUpdateRequests.id, input.requestId)).limit(1);
        if (!req) throw new TRPCError({ code: "NOT_FOUND" });
        if (input.action === "approve") {
          const changes = JSON.parse(req.changesJson || "{}");
          const updateData: Record<string, unknown> = {};
          if (changes.height !== undefined) updateData.height = changes.height;
          if (changes.education !== undefined) updateData.education = changes.education;
          if (changes.religiosity !== undefined) updateData.religiosity = changes.religiosity;
          if (changes.occupation !== undefined) updateData.occupation = changes.occupation;
          if (changes.aboutMe !== undefined) updateData.about = changes.aboutMe;
          if (changes.partnerDescription !== undefined) updateData.partnerDescription = changes.partnerDescription;
          if (changes.city !== undefined) updateData.city = changes.city;
          if (changes.maritalStatus !== undefined) updateData.maritalStatus = changes.maritalStatus;
          if (changes.wantsChildren !== undefined) updateData.wantsKids = changes.wantsChildren;
          if (changes.hasChildren !== undefined) updateData.hasKids = changes.hasChildren;
          if (changes.numberOfChildren !== undefined) updateData.numKids = changes.numberOfChildren;
          if (changes.hasPets !== undefined) updateData.hasPets = changes.hasPets;
          if (changes.petType !== undefined) updateData.petType = changes.petType;
          if (changes.acceptsPets !== undefined) updateData.acceptsPets = changes.acceptsPets;
          if (changes.locationFlexibility !== undefined) updateData.locationFlexibility = changes.locationFlexibility;
          if (changes.minAgePreference !== undefined) updateData.minAgePreference = changes.minAgePreference;
          if (changes.maxAgePreference !== undefined) updateData.maxAgePreference = changes.maxAgePreference;
          if (changes.minHeightPreference !== undefined) updateData.minHeightPreference = changes.minHeightPreference;
          if (changes.maxHeightPreference !== undefined) updateData.maxHeightPreference = changes.maxHeightPreference;
          if (changes.partnerReligiosity !== undefined) updateData.partnerReligiosity = changes.partnerReligiosity;
          if (changes.stepParentOpenness !== undefined) updateData.stepParentOpenness = changes.stepParentOpenness;
          if (changes.relationshipPace !== undefined) updateData.relationshipPace = changes.relationshipPace;
          if (req.pendingPhotoUrl) updateData.photoUrl = req.pendingPhotoUrl;
          if (Object.keys(updateData).length > 0) {
            await db.update(singles).set(updateData).where(eq(singles.id, req.singleId));
            await notifyRegistrationCompletionIfWatched(req.singleId)
              .catch(() => console.error("[profileUpdates.review] Owner registration reminder failed"));
          }
        }
        await db.update(profileUpdateRequests).set({
          status: input.action === "approve" ? "approved" : "rejected",
          adminNote: input.adminNote ?? null,
          reviewedAt: Date.now(),
        }).where(eq(profileUpdateRequests.id, input.requestId));
        return { success: true };
      }),
  }),

  // ── Live Events ────────────────────────────────────────────────────────────
  events: router({
    registerLiveEvent: publicProcedure
      .input(z.object({ name: z.string().min(1), email: z.string().email(), phone: z.string().optional() }))
      .mutation(async () => {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ההרשמה לאירוע זה הסתיימה" });
      }),

    getSpotsLeft: publicProcedure.query(async () => {
      const db = await getDb();
      if (!db) return { spotsLeft: 50, total: 50, registered: 0 };
      const { liveEventRegistrations } = await import("../drizzle/schema");
      const rows = await db.select().from(liveEventRegistrations);
      const spotsLeft = Math.max(0, 50 - rows.length);
      return { spotsLeft, total: 50, registered: rows.length };
    }),

    getLiveRegistrations: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const { liveEventRegistrations } = await import("../drizzle/schema");
      const rows = await db.select().from(liveEventRegistrations).orderBy(desc(liveEventRegistrations.createdAt));
      return rows;
    }),
  }),

  // ─── Discount Coupons ─────────────────────────────────────────────────────
  coupons: router({
    // Public: validate a coupon code before payment
    validate: publicProcedure
      .input(z.object({
        code: z.string().min(1).max(50),
        product: z.string().optional(),
        email: z.string().email().optional(),
        personalToken: z.string().min(16).max(200).optional(),
      }))
      .mutation(async ({ input }) => {
        const { normalizePersonalMatchmakingCouponCode } = await import("../shared/personalMatchmakingLaunch");
        const requested = isOutagePersonalPriceCode(input.code) ? normalizePersonalMatchmakingCouponCode(input.code) : input.code.trim().toUpperCase();
        if (isOutagePersonalPriceCode(requested)) {
          if (input.product === "personal_matchmaking" && input.email) {
            try {
              const { quotePersonalMatchmaking } = await import("./personalMatchmakingQuote");
              const quote = await quotePersonalMatchmaking({ email: input.email, personalToken: input.personalToken, couponCode: requested, launchRequested: false });
              return { valid: true as const, code: requested, discountPercent: 20, discountAmount: undefined, fixedPrice: quote.amountAgorot / 100 };
            } catch { return { valid: false as const, error: `הטבת ${requested} אינה זמינה כרגע. לא נפתח תשלום במחיר אחר.` }; }
          }
          return validateOutageRecoveryPrice({ code: requested, product: input.product });
        }
        const { validatePersonalMatchmakingTimedCoupon } = await import("../shared/personalMatchmakingLaunch");
        const personalCoupon = validatePersonalMatchmakingTimedCoupon(input);
        if (personalCoupon) return personalCoupon;
        const { isSessionUpgradeCoupon, validateSessionUpgradeCoupon } = await import("./sessionUpgradeOffers");
        if (isSessionUpgradeCoupon(requested)) {
          return validateSessionUpgradeCoupon({ code: requested, product: input.product, email: input.email });
        }
        if (requested === NOVEMBER_COUPON_CODE && !isNovemberCouponAllowed(input.product)) {
          return { valid: false as const, error: NOVEMBER_COUPON_ERROR };
        }

        const { isPurchaseRecoveryOfferCode, validatePurchaseRecoveryCoupon } = await import("./purchaseRecoveryOffers");
        if (isPurchaseRecoveryOfferCode(requested)) {
          return validatePurchaseRecoveryCoupon({ code: requested, product: input.product, email: input.email });
        }
        if (requested === "PLUS" || requested === "PLUS3") {
          const { validatePlusWednesdayCoupon } = await import("./plusWednesdayCoupon");
          return validatePlusWednesdayCoupon(input);
        }
        if (requested === "LIVE48" || requested === "LIVEPLUS") {
          if (!input.email) return { valid: false as const, error: "יש להזין כתובת מייל כדי לאמת את הטבת הלייב" };
          const { validateLivePostOfferCheckout } = await import("./livePostOfferEligibility");
          const eligibility = await validateLivePostOfferCheckout({
            code: requested,
            product: input.product,
            email: input.email,
            personalToken: input.personalToken,
          });
          return eligibility.valid
            ? { valid: true as const, code: eligibility.code, discountPercent: undefined, discountAmount: undefined, fixedPrice: undefined }
            : { valid: false as const, error: eligibility.error };
        }
        if (requested === "TEST1") {
          const { isLiveTestCheckout } = await import("./liveTestCoupon");
          if (!isLiveTestCheckout(input.product || "", requested, input.email))
            return { valid: false as const, error: "קוד הבדיקה אינו זמין עבור כתובת המייל או המוצר הזה" };
          const { isClosedSeasonalProduct, TU_BAV_CLOSED_MESSAGE } = await import("../shared/closedSeasonalOffers");
          if (isClosedSeasonalProduct(input.product || ""))
            return { valid: false as const, error: TU_BAV_CLOSED_MESSAGE };
          if (input.product === "live_october") {
            const { existingLiveTicket } = await import("./liveOctober");
            if (await existingLiveTicket(input.email!))
              return { valid: false as const, error: "כבר קיים כרטיס עבור כתובת המייל הזו" };
          }
          return {
            valid: true as const,
            code: "TEST1",
            discountPercent: undefined,
            discountAmount: undefined,
            fixedPrice: 1,
          };
        }
        const { isLiveCheckoutOpen } = await import("./liveOctober");
        if (requested === "FRIENDS" && !isLiveCheckoutOpen("live_october", "FRIENDS"))
          return { valid: false as const, error: "הרשמת הלייב טרם נפתחה" };
        if (requested === "LIVE" && input.product === "database") {
          if (!isLiveCheckoutOpen("database", "LIVE"))
            return { valid: false as const, error: "הטבת הלייב הסתיימה" };
          if (!input.email) return { valid: false as const, error: "יש להזין כתובת מייל כדי לאמת את הטבת המצטרפים החדשים" };
          const db = await getDb();
          if (!db) return { valid: false as const, error: "לא ניתן לאמת זכאות כרגע" };
          const [existingMember] = await db.select({ isPaid: singles.isPaid }).from(singles)
            .where(eq(singles.email, input.email.trim().toLowerCase())).limit(1);
          const [priorPurchase] = await db.select({ id: completedPayments.id }).from(completedPayments)
            .where(and(sql`LOWER(TRIM(${completedPayments.email})) = ${input.email.trim().toLowerCase()}`, eq(completedPayments.product, "database"))).limit(1);
          if (existingMember?.isPaid || priorPurchase)
            return { valid: false as const, error: "הטבת LIVE למצטרפים חדשים בלבד. לחברי המאגר קיימת הטבת כרטיס FRIENDS" };
          return {
            valid: true as const,
            code: "LIVE",
            discountPercent: undefined,
            discountAmount: undefined,
            fixedPrice: undefined,
          };
        }
        if (requested === "FRIENDS" && input.product === "live_october") {
          const { getVerifiedLiveMember, existingLiveTicket } = await import("./liveOctober");
          const member = input.email && input.personalToken && await getVerifiedLiveMember(input.email, input.personalToken);
          if (!member)
            return { valid: false as const, error: "כדי לקבל מחיר חברים, יש לפתוח את הקישור האישי שנשלח למייל" };
          if (member.plus) return { valid: false as const, error: "לחברי Plus פעילים יש כרטיס ללא עלות באזור האישי" };
          if (await existingLiveTicket(input.email!))
            return { valid: false as const, error: "כבר שמור לך כרטיס ללייב באזור האישי" };
          return {
            valid: true as const,
            code: "FRIENDS",
            discountPercent: undefined,
            discountAmount: undefined,
            fixedPrice: 49,
          };
        }
        if (requested === "LIVE" || requested === "LIVE48" || requested === "LIVEPLUS" || requested === "FRIENDS")
          return { valid: false as const, error: "הקוד אינו תקף למוצר זה" };
        const db = await getDb();
        if (!db) return { valid: false as const, error: "שגיאת שרת" };
        const { discountCodes } = await import("../drizzle/schema");
        const [code] = await db.select().from(discountCodes)
          .where(eq(discountCodes.code, requested))
          .limit(1);
        if (!code) return { valid: false as const, error: "קוד קופון לא נמצא" };
        if (!code.isActive) return { valid: false as const, error: "קוד קופון אינו פעיל" };
        if (code.expiresAt && code.expiresAt < Date.now()) return { valid: false as const, error: "קוד הקופון פג תוקף" };
        if (code.maxUses !== null && code.maxUses !== undefined && code.usedCount >= code.maxUses) return { valid: false as const, error: "קוד הקופון מוצה" };
        if (isHanukkah80Code(code.code) && (!isHanukkah80Product(input.product) || code.discountPercent !== 80 || code.discountAmount != null || code.fixedPrice != null)) {
          return { valid: false as const, error: "הטבת חנוכה תקפה למדריך ולקורס בלבד" };
        }
        // Support comma-separated product list (e.g. "guide,course")
        if (code.product && input.product) {
          const allowedProducts = code.product.split(",").map(p => p.trim());
          if (!allowedProducts.includes(input.product)) {
            return { valid: false as const, error: "קוד קופון זה אינו תקף למוצר זה" };
          }
        }
        if (code.code === CHOOSE50_CODE) {
          // Respect the stored active/expiry/usage gates above; the dedicated
          // guide offer also enforces its start date and exact half-shekel price.
          const offer = validateChoose50Coupon({ code: requested, product: input.product });
          return offer.valid ? { ...offer, discountAmount: undefined } : offer;
        }
        if (code.code === "PLUS50") {
          const { hasActivePlusCouponEntitlement, isPlus50ProductAllowed } = await import("./couponPolicy");
          if (!isPlus50ProductAllowed(input.product)) {
            return { valid: false as const, error: "הטבת PLUS50 אינה תקפה למוצר זה" };
          }
          if (!input.email) {
            return { valid: false as const, error: "יש להזין את כתובת המייל של מנוי Plus לפני הפעלת הקופון" };
          }
          const normalizedEmail = input.email.trim().toLowerCase();
          const [single] = await db.select({ id: singles.id }).from(singles)
            .where(eq(singles.email, normalizedEmail)).limit(1);
          const [plusMember] = single
            ? await db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, single.id)).limit(1)
            : [];
          if (!hasActivePlusCouponEntitlement(plusMember)) {
            return { valid: false as const, error: "קוד PLUS50 זמין לחברי Plus פעילים בלבד" };
          }
        }
        const hanukkahPrice = isHanukkah80Code(code.code) && isHanukkah80Product(input.product)
          ? hanukkah80Price((await import("./growPayment")).PRODUCT_CONFIGS[input.product].sum)
          : undefined;
        return {
          valid: true as const,
          discountPercent: code.discountPercent ?? undefined,
          discountAmount: code.discountAmount ?? undefined,
          fixedPrice: hanukkahPrice ?? code.fixedPrice ?? undefined,
          code: code.code,
        };
      }),
    // Admin: list all coupons
    list: teamProcedure.query(async ({ ctx }) => {
      if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) return [];
      const { discountCodes } = await import("../drizzle/schema");
      return db.select().from(discountCodes).orderBy(desc(discountCodes.createdAt));
    }),
    // Admin: create a coupon
    create: teamProcedure
      .input(z.object({
        code: z.string().min(2).max(50),
        discountPercent: z.number().min(1).max(100).optional(),
        discountAmount: z.number().min(1).optional(),
        product: z.string().optional(),
        maxUses: z.number().min(1).optional(),
        expiresAt: z.number().optional(),
        note: z.string().max(200).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { discountCodes } = await import("../drizzle/schema");
        await db.insert(discountCodes).values({
          code: input.code.toUpperCase(),
          discountPercent: input.discountPercent ?? null,
          discountAmount: input.discountAmount ?? null,
          product: input.product ?? null,
          maxUses: input.maxUses ?? null,
          expiresAt: input.expiresAt ?? null,
          note: input.note ?? null,
          createdAt: Date.now(),
        });
        return { success: true };
      }),
    // Admin: toggle active status
    toggle: teamProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user && !ctx.teamMember) throw new TRPCError({ code: "FORBIDDEN" }); if (ctx.user && ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const { discountCodes } = await import("../drizzle/schema");
        const [existing] = await db.select().from(discountCodes).where(eq(discountCodes.id, input.id)).limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND" });
        await db.update(discountCodes).set({ isActive: !existing.isActive }).where(eq(discountCodes.id, input.id));
        return { success: true };
      }),
    // Public: save a payment lead (name + email + phone) for tracking
    saveLead: publicProcedure
      .input(z.object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().transform((value, ctx) => {
          const normalized = normalizeIsraeliPhone(value);
          if (!normalized) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: "יש להזין מספר טלפון ישראלי תקין" });
            return z.NEVER;
          }
          return normalized;
        }),
        product: z.string(),
      }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) return { success: false };
        const { paymentLeads } = await import("../drizzle/schema");
        // Upsert by email+product — avoid duplicate rows on re-attempts
        await db.insert(paymentLeads).values({
          name: input.name,
          email: input.email,
          phone: input.phone,
          product: input.product,
          createdAt: Date.now(),
        // A preflight retry must not refresh the age of an existing provider process.
        // The reservation legacy guard uses createdAt; refreshing it here can keep
        // an abandoned process blocked forever. Only createProcess may start a new
        // payment tracking lifecycle after acquiring the durable reservation.
        }).onDuplicateKeyUpdate({ set: { name: input.name, phone: input.phone } });
        return { success: true };
      }),
  }),

  // ─── Grow SDK Payment ──────────────────────────────────────────────────────
  // Creates a payment process on Grow's server and returns an authCode for the
  // frontend SDK to open the inline wallet (no redirect to pay.grow.link).
  payment: router({
    checkoutAvailability: publicProcedure.use(growPaymentProcedureRateLimit).query(async () => {
      const { getGrowApiCheckoutAvailability } = await import("../shared/growApiSecurity");
      return getGrowApiCheckoutAvailability();
    }),
    plusCheckoutConfig: publicProcedure.use(growPaymentProcedureRateLimit).query(async () => {
      const { getPlusCheckoutConfig } = await import("./growPayment");
      const { getPlusWednesdayOfferPublicStatus } = await import("../shared/plusWednesdayOffer");
      return {
        ...getPlusCheckoutConfig(),
        ...PLUS_ENROLLMENT_POLICY,
        attributionVersion: "plus_checkout_utm_v1" as const,
        wednesdayOffer: getPlusWednesdayOfferPublicStatus(),
      };
    }),
    issueCheckoutIntent: publicProcedure.input(z.unknown()).mutation(({ input, ctx }) => {
      // Suspension is first; issuance is CPU-only and never authorizes benefits.
      assertGrowCheckoutAvailable();
      enforceGrowPaymentRateLimit(ctx.req, "issueCheckoutIntent");
      ctx.res.setHeader?.("Cache-Control", "private, no-store");
      return issueGrowCheckoutIntent(input);
    }),
    createProcess: publicProcedure
      .input(z.object({
        product: z.enum(["database", "guide", "course", "coaching", "coaching_mas", "personal_matchmaking", "session", "bundle_tubav", "bundle_new_year", "bundle_november", "match_boost", "plus", "live_october"]),
        fullName: z.string().min(2),
        email: z.string().email(),
        phone: z.string().optional().transform((value, ctx) => {
          if (!value) return undefined;
          const normalized = normalizeIsraeliPhone(value);
          if (!normalized) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: "יש להזין מספר טלפון ישראלי תקין" });
            return z.NEVER;
          }
          return normalized;
        }),
        // A retry keeps this opaque identity; the server also locks by buyer/product.
        checkoutAttemptId: z.string().uuid().optional(),
        // Optional in the schema ONLY to retain the suspension-first rejection.
        // Once approved, every creation/replay call requires this capability.
        paymentIntent: z.string().max(2048).optional(),
        // A separate bearer proof authorizes replay of the SAME open registration checkout.
        // It is deliberately not part of the original payment identity fingerprint.
        registrationResumeToken: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
        // Client passes coupon code; server validates and computes final price
        couponCode: z.string().max(50).optional(),
        // Dedicated personal price/benefit proof; opaque authenticated server quote.
        quoteToken: z.string().min(20).max(4096).optional(),
        // UTM tracking
        firstTouch: acquisitionInputSchema.optional(),
        utmSource: z.string().max(100).optional(),
        utmMedium: z.string().max(100).optional(),
        utmCampaign: z.string().max(200).optional(),
        utmContent: z.string().max(200).optional(),
        utmTerm: z.string().max(200).optional(),
        metaCampaignId: z.string().max(100).optional(),
        metaAdSetId: z.string().max(100).optional(),
        metaAdId: z.string().max(100).optional(),
        // GA4 client_id from browser _ga cookie — enables DebugView and accurate user stitching
        ga4ClientId: z.string().max(100).optional(),
        // GA4 session_id from _ga_ZH1CYQCTMN cookie — required for campaign_details UTM attribution
        ga4SessionId: z.string().max(50).optional(),
        // Meta browser identifiers captured at checkout and used only after a verified Grow webhook.
        fbp: z.string().max(255).optional(),
        fbc: z.string().max(255).optional(),
        personalToken: z.string().min(16).max(200).optional(),
        boostTermsAccepted: z.literal(true).optional(),
        boostMatchId: z.number().int().positive().optional(),
        boostEntryChannel: z.enum(["email", "personal_area", "other", "unknown"]).optional(),
        plusRenewalAccepted: z.literal(true).optional(),
        plusTermsAccepted: z.literal(true).optional(),
        plusBoostAccepted: z.literal(true).optional(),
        origin: z.string().url().max(500).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (GROW_API_CHECKOUT_SUSPENDED) {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
        }
        enforceGrowPaymentRateLimit(ctx.req, "createProcess");
        requireGrowCheckoutIntent(input.paymentIntent, input);
        ctx.res.setHeader?.("Cache-Control", "private, no-store");
        const { isClosedSeasonalProduct, TU_BAV_CLOSED_MESSAGE } = await import("../shared/closedSeasonalOffers");
        const { isNovemberBundleOfferActive, NOVEMBER_BUNDLE_PRODUCT } = await import("../shared/novemberBundleOffer");
        if (isClosedSeasonalProduct(input.product)) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: TU_BAV_CLOSED_MESSAGE });
        }
        // This gate protects only a new provider process. A payment process
        // created within the campaign window can still complete later and is
        // intentionally fulfilled by the webhook after the public window ends.
        if (input.product === NOVEMBER_BUNDLE_PRODUCT && !isNovemberBundleOfferActive()) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הטבת נובמבר הסתיימה ואינה פתוחה לרכישות חדשות" });
        }
        const { createPaymentProcess, getPlusCheckoutConfig, PRODUCT_CONFIGS } = await import("./growPayment");
        const db = await getDb();
        if (!db) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "התשלום אינו זמין כרגע בגלל תקלה זמנית בשמירת ההזמנה. לא נפתח מסך חיוב; נא לנסות שוב מאוחר יותר.",
          });
        }
        const normalizedCheckoutEmail = input.email.trim().toLowerCase();
        const { PERSONAL_CODES, quotePersonalMatchmaking, verifyPersonalQuote, preparePersonalMatchmakingOrder, bindPersonalMatchmakingProcess } = await import("./personalMatchmakingQuote");
        const { normalizePersonalMatchmakingCouponCode } = await import("../shared/personalMatchmakingLaunch");
        const reservedCode = normalizePersonalMatchmakingCouponCode(input.couponCode) || undefined;
        // The public CLICK alias must share signed proof, reservation identity,
        // and stored checkout coupon with CLICK10; never rewrite older orders.
        if (input.product === "personal_matchmaking" && input.couponCode?.trim().toUpperCase() === "CLICK") input.couponCode = "CLICK10";
        if (input.product === "personal_matchmaking" && isOutagePersonalPriceCode(reservedCode)) input.couponCode = reservedCode;
        if (input.product !== "personal_matchmaking" && reservedCode === "LOVE299") throw new TRPCError({ code: "BAD_REQUEST", message: "קוד LOVE299 תקף לקליק אישי בלבד" });
        if (input.product !== "personal_matchmaking" && ((PERSONAL_CODES as readonly string[]).includes(reservedCode || "") && reservedCode !== "DATABASE299")) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "קוד ההשקה תקף לקליק אישי בלבד" });
        }
        if (input.product !== "personal_matchmaking" && input.quoteToken) throw new TRPCError({ code: "BAD_REQUEST", message: "הצעת המחיר תקפה לקליק אישי בלבד" });
        let personalQuote: ReturnType<typeof verifyPersonalQuote> | null = null;
        if (input.product === "personal_matchmaking" && reservedCode !== "TEST1") {
          // Preserve anonymous legacy base checkout while requiring proof for every
          // discount. New campaign UI supplies the opaque token from quote.
          if (!input.quoteToken && reservedCode) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש לאמת הצעת מחיר לקליק אישי לפני פתיחת התשלום" });
          const quoteToken = input.quoteToken || (await quotePersonalMatchmaking({ email: normalizedCheckoutEmail, personalToken: input.personalToken, launchRequested: false })).quoteToken;
          personalQuote = verifyPersonalQuote(quoteToken, normalizedCheckoutEmail, input.personalToken, input.couponCode);
          if (personalQuote.couponCode === "LOVE299" && reservedCode !== "LOVE299") throw new TRPCError({ code: "FORBIDDEN", message: "הצעת המחיר אינה תואמת לקוד ההטבה" });
        }
        if (reservedCode === NOVEMBER_COUPON_CODE) {
          if (!isNovemberCouponAllowed(input.product)) throw new TRPCError({ code: "BAD_REQUEST", message: NOVEMBER_COUPON_ERROR });
          const { discountCodes } = await import("../drizzle/schema");
          const [promo] = await db.select().from(discountCodes).where(eq(discountCodes.code, NOVEMBER_COUPON_CODE)).limit(1);
          if (!promo?.isActive || promo.discountPercent !== 10 || promo.discountAmount != null || promo.fixedPrice != null
            || (promo.expiresAt != null && promo.expiresAt <= Date.now())
            || (promo.maxUses != null && promo.usedCount >= promo.maxUses)) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "קוד november10 אינו זמין כרגע. לא נפתח תשלום במחיר מלא." });
          }
        }

        const diagnosticTest = reservedCode === "TEST1";
        if (input.product === NOVEMBER_BUNDLE_PRODUCT && reservedCode && reservedCode !== "TEST1") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "קודי קופון אינם תקפים לחבילת נובמבר" });
        }
        let verifiedLivePostOfferCode: "LIVE48" | "LIVEPLUS" | null = null;
        let choose50FixedPrice: number | undefined;
        if (reservedCode === CHOOSE50_CODE) {
          const offer = validateChoose50Coupon({ code: reservedCode, product: input.product });
          if (!offer.valid) throw new TRPCError({ code: "PRECONDITION_FAILED", message: offer.error });
          const { discountCodes } = await import("../drizzle/schema");
          const [storedCoupon] = await db.select().from(discountCodes)
            .where(eq(discountCodes.code, CHOOSE50_CODE)).limit(1);
          if (!storedCoupon?.isActive
            || (storedCoupon.expiresAt && storedCoupon.expiresAt < Date.now())
            || (storedCoupon.maxUses != null && storedCoupon.usedCount >= storedCoupon.maxUses)
            || storedCoupon.product !== "guide") {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "קוד Choose50 אינו זמין כרגע. לא נפתח תשלום במחיר מלא." });
          }
          choose50FixedPrice = offer.fixedPrice;
        }
        const recoveryProduct = input.product === "database" || input.product === "session" || input.product === "plus"
          ? input.product
          : null;
        let validatedRecoveryCode: string | null = null;
        let recoveryFixedPrice: number | undefined;
        if (diagnosticTest) {
          const { isLiveTestCheckout } = await import("./liveTestCoupon");
          if (!isLiveTestCheckout(input.product, reservedCode, normalizedCheckoutEmail)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "קוד TEST1 אינו זמין עבור כתובת המייל או המוצר הזה" });
          }
        }
        const { isPurchaseRecoveryOfferCode, validatePurchaseRecoveryCoupon } = await import("./purchaseRecoveryOffers");
        if (isPurchaseRecoveryOfferCode(reservedCode)) {
          // Validate before any intent, lead, attribution, or provider write.
          // reservePurchaseRecoveryOffer rechecks atomically before Grow opens.
          const recoveryValidation = await validatePurchaseRecoveryCoupon({
            code: reservedCode,
            product: recoveryProduct || undefined,
            email: normalizedCheckoutEmail,
          });
          if (!recoveryProduct || !recoveryValidation.valid) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: recoveryValidation.valid ? "לא ניתן לאמת את ההטבה עבור הפרטים שהוזנו" : recoveryValidation.error,
            });
          }
          validatedRecoveryCode = recoveryValidation.code;
          recoveryFixedPrice = recoveryValidation.fixedPrice;
        }
        if (reservedCode === "LIVE48" || reservedCode === "LIVEPLUS") {
          const { validateLivePostOfferCheckout } = await import("./livePostOfferEligibility");
          const eligibility = await validateLivePostOfferCheckout({
            code: reservedCode,
            product: input.product,
            email: normalizedCheckoutEmail,
            personalToken: input.personalToken,
            now: Date.now(),
            db,
          });
          if (!eligibility.valid) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: eligibility.error });
          }
          verifiedLivePostOfferCode = eligibility.code;
        }
        const {
          withCheckoutReservation, createCheckoutReservationFingerprint,
          CheckoutReservationConflictError, CheckoutReservationInputError,
        } = await import("./checkoutReservation");
        let verifiedOpenResume = false;
        if (input.registrationResumeToken) {
          const { verifyRegistrationCheckoutResume } = await import("./registrationCheckoutResume");
          verifiedOpenResume = await verifyRegistrationCheckoutResume({
            product: input.product, token: input.registrationResumeToken,
            email: normalizedCheckoutEmail, phone: input.phone, fullName: input.fullName,
          }, db);
          if (!verifiedOpenResume) throw new TRPCError({
            code: "FORBIDDEN",
            message: "לא ניתן לאמת את קישור ההמשך עם הפרטים שהוזנו. אין צורך להתחיל מחדש; אפשר לחזור לפרטים השמורים או לפנות לתמיכה.",
          });
        }
        let providerCreateStarted = false;
        let providerCreateAccepted = false;
        const { isGrowCreateDefinitelyRejected } = await import("./growPayment");
        const canSafelyRetry = (error: unknown) => !providerCreateAccepted
          && (!providerCreateStarted || isGrowCreateDefinitelyRejected(error));
        try {
        const reservedResult = await withCheckoutReservation({
          email: normalizedCheckoutEmail,
          product: input.product,
          boostMatchId: input.boostMatchId ? String(input.boostMatchId) : undefined,
          boostPersonalToken: input.product === "match_boost" ? input.personalToken : undefined,
          checkoutAttemptId: input.checkoutAttemptId,
          diagnosticTest,
          verifiedOpenResume,
          fingerprint: createCheckoutReservationFingerprint({
            email: normalizedCheckoutEmail, product: input.product, phone: input.phone,
            couponCode: reservedCode, personalToken: input.personalToken,
            identity: input.fullName.trim(),
            personalQuoteBinding: personalQuote ? JSON.stringify([personalQuote.amountAgorot, personalQuote.databaseCreditAgorot, personalQuote.launchDiscountAgorot, personalQuote.proposalTarget, personalQuote.priorityMeeting, personalQuote.launchActive, personalQuote.verifiedSingleId, personalQuote.identityHmac, personalQuote.couponCode]) : undefined,
          }),
        }, async () => {
        // This callback runs only for a NEW reservation. Replays keep the exact
        // original provider process, rather than changing its price or eligibility.
        const outagePrice = isOutagePersonalPriceCode(reservedCode)
          ? await validateOutageRecoveryPrice({ code: reservedCode, product: input.product }) : null;
        if (outagePrice && !outagePrice.valid) throw new TRPCError({ code: "PRECONDITION_FAILED", message: outagePrice.error });
        let sessionUpgradeFixedPrice: number | undefined;
        if (reservedCode === "MEET10") {
          const { validateSessionUpgradeCoupon } = await import("./sessionUpgradeOffers");
          const offer = await validateSessionUpgradeCoupon({ code: reservedCode, product: input.product, email: normalizedCheckoutEmail });
          if (!offer.valid) throw new TRPCError({ code: "PRECONDITION_FAILED", message: offer.error });
          sessionUpgradeFixedPrice = offer.fixedPrice;
        }
        const paymentTracking = createPurchaseTrackingIdentity();
        let paymentTrackingSaved = false;
        const preparedPersonalOrderId = personalQuote ? await preparePersonalMatchmakingOrder(personalQuote, {
          email: normalizedCheckoutEmail, fullName: input.fullName, phone: input.phone, personalToken: input.personalToken,
          trackingToken: paymentTracking.trackingToken,
        }) : null;

        let preparedBoostRequestId: number | null = null;
        let preparedBoostCheckoutReference: string | null = null;
        let preparedPlusCheckoutReference: string | null = null;
        let preparedLiveCheckoutReference: string | null = null;
        let preparedRecoveryCheckoutReference: string | null = null;
        let verifiedPaymentIdentity: { fullName: string; email: string; phone: string } | null = null;
        let verifiedPaymentSingleId: number | undefined;

        if (input.product === "match_boost") {
          if (!db || !input.personalToken || input.boostTermsAccepted !== true) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "נדרש קישור אישי ואישור תקנון Boost לפני התשלום" });
          }
          const prepared = await preparePaidBoostCheckout({
            email: input.email,
            token: input.personalToken,
            termsAccepted: true,
            matchId: input.boostMatchId,
            entryChannel: input.boostEntryChannel,
            diagnosticTest,
            couponCode: outagePrice?.valid ? reservedCode : undefined,
          });
          preparedBoostRequestId = prepared.requestId;
          preparedBoostCheckoutReference = prepared.checkoutReference;
          verifiedPaymentIdentity = { fullName: prepared.fullName, email: prepared.email, phone: prepared.phone };
        }

        if (input.product === "plus") {
          const plusCheckout = getPlusCheckoutConfig();
          if (!plusCheckout.configured) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "מסך החיוב החודשי עדיין לא הופעל" });
          }
          if (input.plusRenewalAccepted !== true || input.plusTermsAccepted !== true || input.plusBoostAccepted !== true) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "יש לאשר את תנאי החיוב, התקנון והשתתפות ב־Boost לפני התשלום" });
          }
          if (!db) {
            throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "מסד הנתונים אינו זמין" });
          }
          const normalizedEmail = input.email.trim().toLowerCase();
          const normalizedPhone = (input.phone || "").replace(/\D/g, "");
          if (normalizedPhone.length < 9) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "יש להזין מספר טלפון תקין" });
          }
          const { requirePlusDatabaseCheckout } = await import("./plusDatabaseCheckout");
          const existingSingle = await requirePlusDatabaseCheckout(normalizedEmail, input.personalToken);
          verifiedPaymentSingleId = existingSingle?.id;
          const now = Date.now();
          const [existingIntent] = await db.select({ status: plusCheckoutIntents.status })
            .from(plusCheckoutIntents)
            .where(eq(plusCheckoutIntents.email, normalizedEmail))
            .limit(1);
          if (existingIntent?.status === "paid_pending_profile" || existingIntent?.status === "active") {
            throw new TRPCError({ code: "CONFLICT", message: "התשלום עבור Plus כבר נקלט. אין צורך לשלם שוב" });
          }
          if (existingSingle) {
            const [priorPlusMember] = await db.select({
              id: plusPilotMembers.id,
              status: plusPilotMembers.status,
              billingStatus: plusPilotMembers.billingStatus,
              activatedAt: plusPilotMembers.activatedAt,
              lastPaymentAt: plusPilotMembers.lastPaymentAt,
              lastPaymentTransactionId: plusPilotMembers.lastPaymentTransactionId,
            })
              .from(plusPilotMembers)
              .where(eq(plusPilotMembers.singleId, existingSingle.id))
              .limit(1);
            if (priorPlusMember?.status === "active" && priorPlusMember.billingStatus === "active") {
              throw new TRPCError({ code: "CONFLICT", message: "מנוי Plus כבר פעיל עבור כתובת המייל הזו" });
            }
            // Enrollment is open regardless of service counts; retain profile validity.
            if (existingSingle.gender !== "female" && existingSingle.gender !== "male") {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש לעדכן מגדר בפרופיל לפני הצטרפות ל־Plus" });
            }

            const { appendPlusWednesdayOfferMarker, canApplyPlusWednesdayOfferCoupon, stripPlusWednesdayOfferMarker, isPlusBonusCouponCode } = await import("../shared/plusWednesdayOffer");
            const { appendLivePostPlusOfferMarker, stripLivePostPlusOfferMarker } = await import("../shared/livePostOffer");
            const requestedCoupon = input.couponCode?.trim().toUpperCase();
            const cleanUtmTerm = stripLivePostPlusOfferMarker(stripPlusWednesdayOfferMarker(input.utmTerm));
            if (requestedCoupon && requestedCoupon !== "TEST1" && requestedCoupon !== validatedRecoveryCode
              && !isPlusBonusCouponCode(requestedCoupon) && requestedCoupon !== "LIVEPLUS") {
              throw new TRPCError({ code: "BAD_REQUEST", message: "במסלול Plus קוד הטבה מאומת אינו משנה את המחיר של 99 ₪" });
            }
            if (isPlusBonusCouponCode(requestedCoupon) && !canApplyPlusWednesdayOfferCoupon({
              couponCode: requestedCoupon,
              paidAt: now,
              existingMember: priorPlusMember,
            })) {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הטבת PLUS מיועדת להצטרפות ראשונה בלבד ובחלון ההטבה הפעיל. ההטבה הנוכחית בתוקף עד סוף יום רביעי 2.12 לפי שעון ישראל. המחיר נשאר 99 ₪" });
            }
            input.utmTerm = verifiedLivePostOfferCode === "LIVEPLUS"
              ? appendLivePostPlusOfferMarker(cleanUtmTerm)
              : isPlusBonusCouponCode(requestedCoupon)
                ? appendPlusWednesdayOfferMarker(cleanUtmTerm)
                : cleanUtmTerm || undefined;
          }
          if (!diagnosticTest) await db.insert(plusCheckoutIntents).values({
            email: normalizedEmail,
            fullName: input.fullName.trim(),
            phone: input.phone?.trim() || normalizedPhone,
            status: "pending",
            checkoutMode: plusCheckout.mode === "production" ? "production" : "sandbox",
            renewalAccepted: true,
            termsAccepted: true,
            boostAccepted: true,
            utmSource: input.utmSource,
            utmMedium: input.utmMedium,
            utmCampaign: input.utmCampaign,
            utmContent: input.utmContent,
            utmTerm: input.utmTerm,
            createdAt: now,
            updatedAt: now,
          }).onDuplicateKeyUpdate({ set: {
            fullName: input.fullName.trim(),
            phone: input.phone?.trim() || normalizedPhone,
            status: "pending",
            checkoutMode: plusCheckout.mode === "production" ? "production" : "sandbox",
            renewalAccepted: true,
            termsAccepted: true,
            boostAccepted: true,
            utmSource: input.utmSource,
            utmMedium: input.utmMedium,
            utmCampaign: input.utmCampaign,
            utmContent: input.utmContent,
            utmTerm: input.utmTerm,
            processToken: null,
            providerTransactionId: null,
            providerSubscriptionId: null,
            amountAgorot: null,
            paidAt: null,
            updatedAt: now,
          }});
          if (!diagnosticTest) preparedPlusCheckoutReference = createPlusCheckoutReference(normalizedEmail);
          verifiedPaymentIdentity = {
            fullName: input.fullName.trim(),
            email: normalizedEmail,
            phone: input.phone?.trim() || normalizedPhone,
          };
        }

        // Reserved live campaign/test codes are verified here, never priced by the browser.
        if ((reservedCode === "LIVE" && input.product !== "database") ||
            (reservedCode === "LIVE48" && input.product !== "database") ||
            (reservedCode === "LIVEPLUS" && input.product !== "plus") ||
            (reservedCode === "FRIENDS" && input.product !== "live_october")) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "קוד ההטבה אינו תקף למוצר הזה" });
        }
        if (input.product === "live_october" && reservedCode && !["FRIENDS", "TEST1"].includes(reservedCode)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "קוד ההטבה אינו תקף לכרטיס הלייב" });
        }
        if (reservedCode === "TEST1") {
          const { isLiveTestCheckout } = await import("./liveTestCoupon");
          if (!isLiveTestCheckout(input.product, reservedCode, normalizedCheckoutEmail)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "קוד TEST1 אינו זמין עבור כתובת המייל או המוצר הזה" });
          }
        }
        if (reservedCode === "LIVE" || input.product === "live_october") {
          if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
          const { existingLiveTicket, getVerifiedLiveMember, liveCheckoutPrice, isLiveCheckoutOpen } = await import("./liveOctober");
          if (reservedCode !== "TEST1" && !isLiveCheckoutOpen(input.product, reservedCode))
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ההרשמה למסלול זה עדיין אינה זמינה" });
          if (input.product === "live_october") {
            if (await existingLiveTicket(normalizedCheckoutEmail))
              throw new TRPCError({ code: "CONFLICT", message: "כבר שמור לך כרטיס ללייב. אין צורך לרכוש כרטיס נוסף" });
            if (reservedCode === "FRIENDS") {
              const member = input.personalToken && await getVerifiedLiveMember(normalizedCheckoutEmail, input.personalToken);
              if (!member) throw new TRPCError({ code: "FORBIDDEN", message: "מחיר החברים דורש כניסה בקישור האישי שנשלח למייל" });
              if (member.plus) throw new TRPCError({ code: "CONFLICT", message: "לחברי Plus פעילים יש כבר כרטיס ללא תשלום באזור האישי" });
              verifiedPaymentIdentity = {
                fullName: [member.firstName, member.lastName].filter(Boolean).join(" ") || input.fullName,
                email: normalizedCheckoutEmail, phone: input.phone || "",
              };
            }
            const { createLiveCheckoutReference } = await import("./liveCheckoutReference");
            preparedLiveCheckoutReference = createLiveCheckoutReference(normalizedCheckoutEmail,
              reservedCode === "TEST1" ? "standalone_test" : reservedCode === "FRIENDS" ? "friends" : "standalone");
          }
          if (reservedCode === "LIVE") {
            const [existingMember] = await db.select({ isPaid: singles.isPaid }).from(singles)
              .where(eq(singles.email, normalizedCheckoutEmail)).limit(1);
            const [priorPurchase] = await db.select({ id: completedPayments.id }).from(completedPayments)
              .where(and(sql`LOWER(TRIM(${completedPayments.email})) = ${normalizedCheckoutEmail}`, eq(completedPayments.product, "database"))).limit(1);
            if (existingMember?.isPaid || priorPurchase)
              throw new TRPCError({ code: "CONFLICT", message: "הטבת LIVE למצטרפים חדשים בלבד. חברי המאגר יכולים לממש את הטבת FRIENDS" });
            if (await existingLiveTicket(normalizedCheckoutEmail))
              throw new TRPCError({ code: "CONFLICT", message: "כבר שמור לך כרטיס ללייב. אין צורך להצטרף מחדש למאגר" });
            if (reservedCode === "LIVE") liveCheckoutPrice("database", "LIVE");
            const { createLiveCheckoutReference } = await import("./liveCheckoutReference");
            preparedLiveCheckoutReference = createLiveCheckoutReference(normalizedCheckoutEmail, "database_live");
          }
        }

        // Server-side coupon validation — never trust client-supplied price
        let finalSum: number | undefined = undefined;
        if (input.product === "live_october") finalSum = reservedCode === "FRIENDS" ? 49 : 149;
        if (reservedCode === "LIVE") finalSum = 299;
        if (reservedCode === "TEST1") finalSum = 1;
        // Recovery discounts use their helper-provided amount exactly. Never
        // derive 269.10 through generic whole-shekel coupon rounding.
        if (validatedRecoveryCode) finalSum = recoveryFixedPrice;
        if (choose50FixedPrice !== undefined) finalSum = choose50FixedPrice;
        if (outagePrice?.valid) finalSum = outagePrice.fixedPrice;
        if (personalQuote) finalSum = personalQuote.amountAgorot / 100;
        if (sessionUpgradeFixedPrice !== undefined) finalSum = sessionUpgradeFixedPrice;
        if (input.couponCode && db && !personalQuote && !isOutagePersonalPriceCode(reservedCode) && sessionUpgradeFixedPrice === undefined && choose50FixedPrice === undefined && !validatedRecoveryCode && input.product !== "plus" && input.product !== "match_boost" && reservedCode !== "LIVE" && reservedCode !== "LIVE48" && reservedCode !== "LIVEPLUS" && reservedCode !== "FRIENDS" && reservedCode !== "TEST1") {
          const { discountCodes } = await import("../drizzle/schema");
          const [code] = await db.select().from(discountCodes)
            .where(eq(discountCodes.code, reservedCode!))
            .limit(1);
          // Client validation is advisory: a supplied coupon must still be
          // valid now, never silently fall back to a full-price Grow process.
          if (!code || !code.isActive ||
            (code.expiresAt && code.expiresAt <= Date.now()) ||
            (code.maxUses != null && code.usedCount >= code.maxUses) ||
            (code.product && !code.product.split(",").map(p => p.trim()).includes(input.product))) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "קוד הקופון אינו זמין או אינו תקף למוצר הזה. לא נפתח תשלום במחיר מלא." });
          }
          if (code.code === "PLUS50") {
            const { hasActivePlusCouponEntitlement, isPlus50ProductAllowed } = await import("./couponPolicy");
            if (!isPlus50ProductAllowed(input.product)) {
              throw new TRPCError({ code: "FORBIDDEN", message: "הטבת PLUS50 אינה תקפה למוצר זה" });
            }
            const normalizedEmail = input.email.trim().toLowerCase();
            const [single] = await db.select({ id: singles.id }).from(singles)
              .where(eq(singles.email, normalizedEmail)).limit(1);
            const [plusMember] = single
              ? await db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, single.id)).limit(1)
              : [];
            if (!hasActivePlusCouponEntitlement(plusMember)) {
              throw new TRPCError({ code: "FORBIDDEN", message: "קוד PLUS50 זמין לחברי Plus פעילים בלבד" });
            }
          }
          const basePrice = PRODUCT_CONFIGS[input.product]?.sum ?? 0;
          const { computeCouponPrice } = await import("./couponPolicy");
          finalSum = computeCouponPrice(basePrice, code);
        }

        // Save/update UTM + ga4ClientId + ga4SessionId in crm_leads so the webhook can use them later
        if (!diagnosticTest && db && input.product !== "plus" && (input.utmSource || input.utmMedium || input.utmCampaign || input.metaCampaignId || input.metaAdId || input.ga4ClientId || input.ga4SessionId)) {
          try {
            const { crmLeads: crmLeadsTable } = await import("../drizzle/schema");
            // Upsert: update existing lead or insert new one
            const [existing] = await db.select().from(crmLeadsTable)
              .where(eq(crmLeadsTable.email, input.email))
              .limit(1);
            if (existing) {
              await db.update(crmLeadsTable)
                .set({
                  ...captureAcquisitionIfMissing(existing, input),
                  // Always overwrite ga4ClientId and ga4SessionId with the freshest browser values
                  ...(input.ga4ClientId ? { ga4ClientId: input.ga4ClientId } : {}),
                  ...(input.ga4SessionId ? { ga4SessionId: input.ga4SessionId } : {}),
                  updatedAt: Date.now(),
                })
                .where(eq(crmLeadsTable.email, input.email));
            } else {
              // Map product to valid crm product enum (session not in crm enum, use null)
              const crmProduct = input.product === "bundle_new_year" || input.product === "bundle_november"
                ? "database"
                : (["database", "guide", "course", "coaching", "coaching_mas"] as const)
                    .includes(input.product as any)
                  ? (input.product as "database" | "guide" | "course" | "coaching" | "coaching_mas")
                  : undefined;
              await db.insert(crmLeadsTable).values({
                name: input.fullName,
                email: input.email,
                phone: input.phone,
                product: crmProduct,
                source: "direct",
                status: "new_lead",
                utmSource: input.utmSource,
                utmMedium: input.utmMedium,
                utmCampaign: input.utmCampaign,
                utmContent: input.utmContent,
                utmTerm: input.utmTerm,
                metaCampaignId: input.metaCampaignId,
                metaAdSetId: input.metaAdSetId,
                metaAdId: input.metaAdId,
                ga4ClientId: input.ga4ClientId,
                ga4SessionId: input.ga4SessionId,
                createdAt: Date.now(),
                updatedAt: Date.now(),
              });
            }
          } catch (e) {
            console.error("[createProcess] Failed to save UTM/GA4 to CRM:", e);
          }
        }

        if (!diagnosticTest) await recordAcquisitionSafely(normalizedCheckoutEmail, input.firstTouch);

        // Save short-lived browser attribution before opening Grow. The row is
        // reset on every new attempt and can become a Purchase only after the
        // verified webhook marks it confirmed.
        if (db) {
          try {
            const now = Date.now();
            await db.insert(paymentLeads).values({
              name: input.fullName.trim(),
              email: normalizedCheckoutEmail,
              phone: input.phone || "",
              product: input.product,
              couponCode: input.couponCode?.trim().toUpperCase() || null,
              utmSource: input.utmSource?.trim() || null,
              utmMedium: input.utmMedium?.trim() || null,
              utmCampaign: input.utmCampaign?.trim() || null,
              utmContent: input.utmContent?.trim() || null,
              trackingToken: paymentTracking.trackingToken,
              purchaseEventId: paymentTracking.purchaseEventId,
              fbp: normalizeMetaCookie(input.fbp),
              fbc: normalizeMetaCookie(input.fbc),
              clientIp: getClientIp(ctx.req),
              clientUserAgent: String(ctx.req.headers["user-agent"] || "").slice(0, 500) || undefined,
              attributionExpiresAt: now + PAYMENT_ATTRIBUTION_TTL_MS,
              confirmedTransactionId: null,
              confirmedAmountAgorot: null,
              confirmedAt: null,
              browserTrackedAt: null,
              createdAt: now,
            }).onDuplicateKeyUpdate({ set: {
              name: input.fullName.trim(),
              phone: input.phone || "",
              couponCode: input.couponCode?.trim().toUpperCase() || null,
              utmSource: input.utmSource?.trim() || null,
              utmMedium: input.utmMedium?.trim() || null,
              utmCampaign: input.utmCampaign?.trim() || null,
              utmContent: input.utmContent?.trim() || null,
              trackingToken: paymentTracking.trackingToken,
              providerProcessToken: null,
              purchaseEventId: paymentTracking.purchaseEventId,
              fbp: normalizeMetaCookie(input.fbp),
              fbc: normalizeMetaCookie(input.fbc),
              clientIp: getClientIp(ctx.req),
              clientUserAgent: String(ctx.req.headers["user-agent"] || "").slice(0, 500) || null,
              attributionExpiresAt: now + PAYMENT_ATTRIBUTION_TTL_MS,
              confirmedTransactionId: null,
              confirmedAmountAgorot: null,
              confirmedAt: null,
              browserTrackedAt: null,
              createdAt: now,
            }});
            paymentTrackingSaved = true;
          } catch (error) {
            console.error("[PurchaseTracking] Failed to save checkout attribution:", error);
          }
        }

        // A LIVE gift depends on the persisted order to match a paid Grow webhook.
        // Do not open a payable wallet when that order cannot be verified later.
        if (preparedLiveCheckoutReference && !paymentTrackingSaved) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לשמור את הטבת הלייב כרגע. אנא נסו שוב בעוד רגע." });
        }
        // Every product needs a durable order before returning a payable wallet.
        // Never allow a database outage to create an unrecorded payment process.
        if (!paymentTrackingSaved) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "התשלום אינו זמין כרגע בגלל תקלה זמנית בשמירת ההזמנה. לא נפתח מסך חיוב; נא לנסות שוב מאוחר יותר.",
          });
        }

        if (validatedRecoveryCode && recoveryProduct) {
          const { reservePurchaseRecoveryOffer } = await import("./purchaseRecoveryOffers");
          try {
            const reservation = await reservePurchaseRecoveryOffer({
              email: normalizedCheckoutEmail,
              product: recoveryProduct,
              code: validatedRecoveryCode,
            });
            preparedRecoveryCheckoutReference = reservation.reference;
            // Database/session recovery prices come only from the immutable
            // reservation offer. Plus intentionally remains the normal 99 ₪
            // monthly recurring checkout with its ordinary service cadence.
            recoveryFixedPrice = reservation.offer.fixedPrice;
            if (recoveryProduct !== "plus") finalSum = recoveryFixedPrice;
          } catch {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "לא ניתן לאמת את ההטבה עבור הפרטים שהוזנו" });
          }
        }

        // Snapshot the exact server price used by the transport. Recurring Plus
        // ignores one-time discounts; TEST1 remains the explicit one-time price.
        const checkoutSum = input.product === "plus" && !diagnosticTest
          ? getPlusCheckoutConfig().checkoutAmount
          : finalSum ?? PRODUCT_CONFIGS[input.product]?.sum;
        const checkoutAmountAgorot = typeof checkoutSum === "number" ? Math.round(checkoutSum * 100) : NaN;
        if (!Number.isFinite(checkoutSum) || !Number.isSafeInteger(checkoutAmountAgorot) || checkoutAmountAgorot <= 0) {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לאמת את סכום התשלום. לא נפתח תהליך תשלום חדש." });
        }
        let recoveryProviderProcessAccepted = false;
        if (sessionUpgradeFixedPrice !== undefined) {
          const { validateSessionUpgradeCoupon } = await import("./sessionUpgradeOffers");
          const offer = await validateSessionUpgradeCoupon({ code: "MEET10", product: input.product, email: normalizedCheckoutEmail });
          if (!offer.valid || offer.fixedPrice !== sessionUpgradeFixedPrice) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הזכאות להטבת המאגר השתנתה. לא נפתח מסך חיוב; יש לבדוק את המחיר מחדש" });
          }
        }
        try {
          if (outagePrice?.valid) {
            const currentWindow = await requireOutagePriceWindow();
            if (currentWindow.startedAt !== outagePrice.marker.startedAt || currentWindow.endsAt !== outagePrice.marker.endsAt) {
              throw new TRPCError({ code: "PRECONDITION_FAILED", message: "חלון ההטבה השתנה. לא נפתח תהליך תשלום חדש." });
            }
          }
          // Reserve ownership durably before this POST. A transport error is
          // ambiguous and must not release a second payable process.
          providerCreateStarted = true;
          const result = await createPaymentProcess({
            ...input,
            ...(verifiedPaymentIdentity || {}),
            sum: finalSum,
            diagnosticTest,
            webhookReference: preparedBoostCheckoutReference || undefined,
            plusWebhookReference: preparedPlusCheckoutReference || undefined,
            liveWebhookReference: preparedLiveCheckoutReference || undefined,
            recoveryWebhookReference: preparedRecoveryCheckoutReference || undefined,
          });
          providerCreateAccepted = true;
          if (typeof result.processToken !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(result.processToken)) {
            throw new Error("Checkout original process binding unavailable");
          }
          if (preparedPersonalOrderId) await bindPersonalMatchmakingProcess(preparedPersonalOrderId, result.processToken);
          if (preparedRecoveryCheckoutReference && recoveryProduct) {
            // A successful create-process response can represent a provider
            // process even if its token is unexpectedly absent. Preserve the
            // reservation/Plus intent rather than treating that as a proven
            // failed setup that is safe to retry.
            recoveryProviderProcessAccepted = true;
            if (!result.processToken) {
              throw new Error("Recovery checkout missing Grow processToken");
            }
            const { bindPurchaseRecoveryProviderProcess } = await import("./purchaseRecoveryOffers");
            // Grow accepted a process, so a binding failure is ambiguous. Do not
            // return a wallet, release the reservation, or retry Grow here.
            await bindPurchaseRecoveryProviderProcess({
              reference: preparedRecoveryCheckoutReference,
              email: normalizedCheckoutEmail,
              product: recoveryProduct,
              processToken: result.processToken,
            });
          }
          if (preparedLiveCheckoutReference && !result.processToken) {
            throw new Error("LIVE checkout missing Grow processToken");
          }
          if (input.product === "plus" && db && !diagnosticTest) {
            await db.update(plusCheckoutIntents)
              .set({ processToken: result.processToken || null, updatedAt: Date.now() })
              .where(eq(plusCheckoutIntents.email, input.email.trim().toLowerCase()));
          }
          if (db && paymentTrackingSaved) {
            await db.update(paymentLeads)
              .set({ providerProcessToken: result.processToken || null })
              .where(and(
                eq(paymentLeads.email, normalizedCheckoutEmail),
                eq(paymentLeads.product, input.product),
                eq(paymentLeads.trackingToken, paymentTracking.trackingToken),
              ));
            if (preparedLiveCheckoutReference) {
              const [persisted] = await db.select({ providerProcessToken: paymentLeads.providerProcessToken })
                .from(paymentLeads).where(and(
                  eq(paymentLeads.email, normalizedCheckoutEmail),
                  eq(paymentLeads.product, input.product),
                  eq(paymentLeads.trackingToken, paymentTracking.trackingToken),
                )).limit(1);
              if (persisted?.providerProcessToken !== result.processToken) {
                throw new Error("LIVE checkout Grow processToken was not persisted");
              }
            }
          }
          return {
            ...result,
            boostRequestId: preparedBoostRequestId,
            purchaseTrackingToken: paymentTrackingSaved ? paymentTracking.trackingToken : undefined,
            testCheckout: diagnosticTest,
            // Stored durably by withCheckoutReservation before any wallet is returned.
            checkoutBinding: {
              product: input.product,
              email: (verifiedPaymentIdentity?.email || normalizedCheckoutEmail).trim().toLowerCase(),
              amountAgorot: checkoutAmountAgorot,
              processToken: result.processToken,
              fullName: (verifiedPaymentIdentity?.fullName || input.fullName).trim(),
              ...((verifiedPaymentIdentity?.phone || input.phone)
                ? { phone: verifiedPaymentIdentity?.phone || input.phone } : {}),
              ...(preparedBoostRequestId ? { boostRequestId: preparedBoostRequestId } : {}),
              ...(preparedBoostCheckoutReference ? { boostCheckoutReference: preparedBoostCheckoutReference } : {}),
              ...(preparedPlusCheckoutReference ? { plusCheckoutReference: preparedPlusCheckoutReference } : {}),
              ...(verifiedPaymentSingleId ? { verifiedSingleId: verifiedPaymentSingleId } : {}),
              credentialVersion: GROW_CREDENTIAL_VERSION,
            },
          };
        } catch (error: any) {
          if (preparedBoostRequestId && canSafelyRetry(error)) {
            await cancelPaidBoostCheckout(preparedBoostRequestId, "grow_create_process_rejected");
          }
          // A Grow token was returned, but its recovery binding failed. Retain
          // the pending Plus intent for reconciliation rather than calling this
          // an ordinary failed setup that implies a provider retry is safe.
          if (input.product === "plus" && db && !diagnosticTest && !recoveryProviderProcessAccepted && canSafelyRetry(error)) {
            await db.update(plusCheckoutIntents)
              .set({ status: "failed", updatedAt: Date.now() })
              .where(and(
                eq(plusCheckoutIntents.email, input.email.trim().toLowerCase()),
                eq(plusCheckoutIntents.status, "pending"),
              ));
          }
          throw error;
        }
        }, { isSafeToRetry: canSafelyRetry });
        // Internal price/identity metadata must never leave the reservation store,
        // including when an older browser replays the same immutable process.
        const { checkoutBinding: _internalCheckoutBinding, ...publicResult } = reservedResult;
        return publicResult;
        } catch (error) {
          if (error instanceof CheckoutReservationConflictError) {
            throw new TRPCError({ code: "CONFLICT", message: error.safeMessage });
          }
          if (error instanceof CheckoutReservationInputError) {
            throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
          }
          if (error instanceof TRPCError) throw error;
          // Preserve proved pre-provider business errors, but never expose SQL,
          // connection details or provider references on an infrastructure fault.
          if (canSafelyRetry(error) && error instanceof Error &&
            /^(PAYMENT_PHONE_INVALID|קוד|הטבת|מסך|נדרש|נדרשת|יש לאשר)/.test(error.message)) throw error;
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE",
            message: "לא ניתן לאמת את מצב התשלום כרגע. לא נפתח תהליך תשלום חדש. אם כבר ניסית לשלם, אין לשלם שוב לפני בדיקה." });
        }
      }),

    growAccountingStatus: teamProcedure
      .input(z.object({ startDate: z.number().int().nonnegative(), endDate: z.number().int().positive() }))
      .query(async ({ input }) => {
        if (input.endDate <= input.startDate || input.endDate - input.startDate > 93 * 86_400_000) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid reporting range" });
        }
        const { growAccountingSummary } = await import("./growPaymentAccounting");
        try { return await growAccountingSummary(input.startDate, input.endDate); }
        catch { return {available:false as const,rows:[]}; }
      }),

    measurementStatus: teamProcedure
      .input(z.object({ startDate: z.number().int().nonnegative(), endDate: z.number().int().positive() }))
      .query(async ({ input }) => {
        if (input.endDate <= input.startDate || input.endDate - input.startDate > 93 * 86_400_000) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid reporting range" });
        }
        const { metaPurchaseDeliverySummary } = await import("./metaPurchaseDelivery");
        return metaPurchaseDeliverySummary(input.startDate, input.endDate);
      }),

    // Read-only exact-process proof; independent of the browser analytics claim below.
    checkoutStatus: publicProcedure.use(growPaymentProcedureRateLimit)
      .input(checkoutStatusInputSchema)
      .query(({ input }) => getCheckoutPaymentStatus(input)),

    confirmPurchaseTracking: publicProcedure.use(growPaymentProcedureRateLimit)
      .input(z.object({ trackingToken: z.string().regex(/^[a-f0-9]{64}$/), expectedProduct: z.string().max(64).optional() }))
      .mutation(async ({ input }) => {
        if (process.env.NODE_ENV !== "production") return { status: "invalid" as const };
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });

        const [row] = await db.select({
          id: paymentLeads.id,
          product: paymentLeads.product,
          purchaseEventId: paymentLeads.purchaseEventId,
          confirmedTransactionId: paymentLeads.confirmedTransactionId,
          confirmedAmountAgorot: paymentLeads.confirmedAmountAgorot,
          confirmedAt: paymentLeads.confirmedAt,
          browserTrackedAt: paymentLeads.browserTrackedAt,
          attributionExpiresAt: paymentLeads.attributionExpiresAt,
          couponCode: paymentLeads.couponCode,
        }).from(paymentLeads)
          .where(eq(paymentLeads.trackingToken, input.trackingToken))
          .limit(1);

        if (!row || !row.attributionExpiresAt || row.attributionExpiresAt < Date.now()) {
          return { status: "invalid" as const };
        }
        if (input.expectedProduct && row.product !== input.expectedProduct) return { status: "invalid" as const };
        if (row.couponCode?.toUpperCase() === "TEST1") return { status: "invalid" as const };
        if (!row.confirmedAt || !row.confirmedTransactionId || !row.confirmedAmountAgorot || !row.purchaseEventId) {
          return { status: "pending" as const };
        }
        if (row.browserTrackedAt) {
          return { status: "already_tracked" as const };
        }

        const [claimResult] = await db.update(paymentLeads)
          .set({ browserTrackedAt: Date.now() })
          .where(and(eq(paymentLeads.id, row.id), isNull(paymentLeads.browserTrackedAt)));
        if (claimResult.affectedRows !== 1) {
          return { status: "already_tracked" as const };
        }

        return {
          status: "confirmed" as const,
          eventId: row.purchaseEventId,
          transactionId: row.confirmedTransactionId,
          product: row.product,
          value: row.confirmedAmountAgorot / 100,
          currency: "ILS" as const,
        };
      }),

    // Client reports SDK-level payment failure (onFailure callback from Grow SDK)
    reportFailure: publicProcedure.use(growPaymentProcedureRateLimit)
      .input(z.object({
        customerName: z.string(),
        customerEmail: z.string(),
        customerPhone: z.string().optional(),
        product: z.string(),
        amount: z.number().optional(),
        errorMessage: z.string().optional(),
        stage: z.enum(["profile_save", "createProcess", "doPayment", "sdk_failure"]),
        processToken: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE } = await import("../shared/growApiSecurity");
        // An already-open tab may still run the former client and report the
        // exact create hold with its stack suffix. Do not emit another failure
        // email for this known pre-provider rejection; preserve real failures.
        if (GROW_API_CHECKOUT_SUSPENDED && input.stage === "createProcess" && !input.processToken &&
            (input.errorMessage === GROW_API_SUSPENSION_MESSAGE ||
             input.errorMessage?.startsWith(`${GROW_API_SUSPENSION_MESSAGE} | stack:`))) return { ok: true };
        const emailDomain = input.customerEmail.includes("@")
          ? input.customerEmail.split("@").pop()
          : "unknown";
        const sanitizedError = (input.errorMessage || "N/A")
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
          .replace(/\b(?:\+?972|0)5\d[\d\s()-]{7,}\b/g, "[phone]")
          .slice(0, 160);
        const failLog = `[PaymentFailure] stage=${input.stage} product=${input.product} emailDomain=${emailDomain} hasPhone=${Boolean(input.customerPhone)} hasProcessToken=${Boolean(input.processToken)} error=${sanitizedError}`;
        console.log(failLog);
        addToPaymentLogBuffer(failLog);
        const { notifyPaymentFailure } = await import("./paymentFailureAlert");
        await notifyPaymentFailure({
          customerName: input.customerName,
          customerEmail: input.customerEmail,
          customerPhone: input.customerPhone,
          product: input.product,
          amount: input.amount,
          errorMessage: input.errorMessage,
          stage: input.stage,
          processToken: input.processToken,
        });
        return { ok: true };
      }),

    logStep: publicProcedure.use(growPaymentProcedureRateLimit)
      .input(z.object({
        product: z.string().regex(/^[a-z0-9_]{1,50}$/),
        step: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        detail: z.string().max(1000).optional(),
        email: z.string().max(320).optional(),
      }))
      .mutation(async ({ input }) => {
        const msg = `[PaymentStep] ${input.product} | ${input.step} | emailDomain=${getSafeEmailDomain(input.email)} | ${sanitizePaymentLogDetail(input.detail)}`;
        console.log(msg);
        addToPaymentLogBuffer(msg);
        return { ok: true };
      }),

    // Only authenticated staff can read diagnostic logs. No fragment of a
    // signing/encryption secret is an authorization credential.
    getLogs: teamProcedure.use(growPaymentProcedureRateLimit)
      .input(z.object({ last: z.number().int().min(1).max(200).default(50) }))
      .query(async ({ input }) => {
        return { logs: getPaymentLogBuffer(input.last) };
      }),
  }),

  photoUpload: router({
    getByToken: publicProcedure
      .input(z.object({ token: z.string().min(1) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [single] = await db.select({
          id: singles.id,
          firstName: singles.firstName,
          photoUrl: singles.photoUrl,
          photoUploadTokenExpiresAt: singles.photoUploadTokenExpiresAt,
        })
          .from(singles)
          .where(eq(singles.photoUploadToken, input.token))
          .limit(1);
        if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "Token not found" });
        if (single.photoUploadTokenExpiresAt && single.photoUploadTokenExpiresAt < Date.now()) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Token expired" });
        }
        return {
          firstName: single.firstName,
          existingPhotoUrl: single.photoUrl
            ? (single.photoUrl.startsWith("http") ? single.photoUrl : `https://hilitcaspi.com${single.photoUrl}`)
            : null,
        };
      }),

    savePhoto: publicProcedure
      .input(z.object({ token: z.string().min(1), photoUrl: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [single] = await db.select({ id: singles.id, email: singles.email, questionnaireToken: singles.questionnaireToken, photoUploadTokenExpiresAt: singles.photoUploadTokenExpiresAt })
          .from(singles)
          .where(eq(singles.photoUploadToken, input.token))
          .limit(1);
        if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "Token not found" });
        if (single.photoUploadTokenExpiresAt && single.photoUploadTokenExpiresAt < Date.now()) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Token expired" });
        }
        await db.update(singles)
          .set({ photoUrl: input.photoUrl, photoUploadToken: null, photoUploadTokenExpiresAt: null })
          .where(eq(singles.id, single.id));
        if (single.email && single.questionnaireToken) {
          try {
            const { linkPersonalMatchmakingAfterQuestionnaire } = await import("./personalMatchmakingService");
            await linkPersonalMatchmakingAfterQuestionnaire({ email: single.email, personalToken: single.questionnaireToken });
          } catch {
            console.error("[savePhoto] Personal purchase linkage deferred to CRM reconciliation");
          }
        }
        await notifyRegistrationCompletionIfWatched(single.id)
          .catch(() => console.error("[savePhoto] Owner registration reminder failed"));
        return { success: true };
      }),
  }),
});
export type AppRouter = typeof appRouter;
