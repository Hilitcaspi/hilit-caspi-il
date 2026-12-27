import { matchEmailProfile } from "./matchEmailProfile";
import { TRPCError } from "@trpc/server";
import crypto from "crypto";
import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import {
  crmTeamTasks,
  matchBoostConsentEvents,
  matchBoostMemberships,
  matchBoostPilotInterests,
  matchBoostRequests,
  matchmakingAnswers,
  matches,
  plusPilotMembers,
  singles,
} from "../drizzle/schema";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import { computeFullScore, passesHardFilters } from "./compatibility";
import { getDb } from "./db";
import { sendEmail } from "./brevo";
import { buildMatchProposalEmail } from "./emailTemplates";
import { normalizeEmail, normalizedEmailEquals } from "./emailNormalization";
import { getMissingProfileFields } from "./matchmakingMetrics";
import { sendInitialMatchSmsOnce } from "./matchSms";
import { sendMatchProposalEmail } from "./matchProposalEmail";
import { recordProposalEmailResults } from "./matchDeliveryLog";
import { isBoostExcludedProfile, loadBoostExclusionAnchors, type BoostExclusionAnchors } from "./boostExclusions";
import { BOOST_CANDIDATE_NOTE_MARKER, REGULAR_REVIEW_NOTE_MARKER, isBoostCandidate, isBoostScore, isRegularReviewScore, regularReviewNotes } from "../shared/boostScorePolicy";
import { resolvePlusServiceCycle } from "../shared/plusServiceCycle";
import { calculateOutageRecoveryPrice, isOutagePriceCode, requireOutagePriceWindow } from "./outageRecoveryPricing";
export { BOOST_CANDIDATE_NOTE_MARKER, MIN_BOOST_SCORE, MAX_BOOST_SCORE } from "../shared/boostScorePolicy";

const DAY_MS = 24 * 60 * 60 * 1000;
export const BOOST_PRICE_AGOROT = 1990;
const LEGACY_BOOST_PRICE_AGOROT = 1999;
const MAX_BOOST_OPTIONS = 6;
export const BOOST_CONSENT_VERSION = "2026-08-29-v2";
export const OUTAGE_BOOST_PRICE_AGOROT = calculateOutageRecoveryPrice(BOOST_PRICE_AGOROT).amountAgorot;
/** The discounted amount needs a signed reference AND the immutable paid request. */
export function isPaidBoostPaymentAmountAllowed(amountAgorot: number, request: { source?: string; amountAgorot?: number } | null, hasBoundReference: boolean) {
  if (request?.amountAgorot === OUTAGE_BOOST_PRICE_AGOROT || amountAgorot === OUTAGE_BOOST_PRICE_AGOROT) {
    return hasBoundReference && request?.source === "paid" && request.amountAgorot === OUTAGE_BOOST_PRICE_AGOROT && amountAgorot === OUTAGE_BOOST_PRICE_AGOROT;
  }
  return [BOOST_PRICE_AGOROT, LEGACY_BOOST_PRICE_AGOROT].some(amount => Math.abs(amountAgorot - amount) <= 1);
}
const OPEN_BOOST_STATUSES = ["paid", "queued", "reviewing"] as const;
/**
 * The Plus service cycle is computed from the original activation (30-day windows), exactly like
 * the manual-proposal counter. billingCycleStartedAt can stay frozen on the first payment, which
 * previously made a Boost used in an old cycle look "used" forever.
 */
export function getPlusBoostCycle(plusMember: any, now = Date.now()) {
  if (!plusMember) return { cycleStart: 0, cycleEnd: 0 };
  const resolved = resolvePlusServiceCycle(plusMember, now);
  if (resolved.valid && resolved.cycleStart > 0) return { cycleStart: resolved.cycleStart, cycleEnd: resolved.cycleEnd };
  const legacyStart = Number(plusMember.billingCycleStartedAt || 0);
  return { cycleStart: legacyStart, cycleEnd: legacyStart > 0 ? legacyStart + 30 * DAY_MS : 0 };
}
export function isPlusBoostRequestInCycle(request: any, cycle: { cycleStart: number; cycleEnd: number }) {
  if (request?.source !== "plus_included" || cycle.cycleStart <= 0) return false;
  if (Number(request.plusBillingCycleStartedAt || 0) === cycle.cycleStart) return true;
  const at = Number(request.fulfilledAt || request.requestedAt || 0);
  return at >= cycle.cycleStart && at < cycle.cycleEnd;
}

const REVIEWABLE_BOOST_STATUSES = ["paid", "queued", "reviewing"] as const;

export function isDuplicateBoostRequestError(error: unknown): boolean {
  let current: any = error;
  for (let depth = 0; depth < 4 && current; depth++, current = current.cause) {
    if (current.code === "ER_DUP_ENTRY" || current.errno === 1062) return true;
  }
  return false;
}

function boostCheckoutSigningSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET unavailable for Boost checkout binding");
  return secret;
}

export function createBoostCheckoutReference(requestId: number, singleId: number) {
  const payload = `${requestId}.${singleId}`;
  const signature = crypto.createHmac("sha256", boostCheckoutSigningSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function parseBoostCheckoutReference(reference: string) {
  const [requestIdRaw, singleIdRaw, signature] = String(reference || "").split(".");
  const requestId = Number(requestIdRaw);
  const singleId = Number(singleIdRaw);
  if (!Number.isInteger(requestId) || requestId <= 0 || !Number.isInteger(singleId) || singleId <= 0 || !signature) return null;
  const payload = `${requestId}.${singleId}`;
  const expected = crypto.createHmac("sha256", boostCheckoutSigningSecret()).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;
  return { requestId, singleId };
}

function hasActiveBoostConsent(membership: any) {
  return Boolean(
    membership
    && membership.status === "active"
    && membership.consentVersion === BOOST_CONSENT_VERSION
    && membership.algorithmicDisclosureAccepted
    && membership.anonymousProfileAccepted
    && membership.termsAccepted,
  );
}

const OPTIONAL_BOOST_PROFILE_FIELDS = new Set(["מחפש בבת זוג", "מחפשת בבן זוג"]);

export function getMissingBoostProfileFields(single: any) {
  return getMissingProfileFields(single).filter(field => !OPTIONAL_BOOST_PROFILE_FIELDS.has(field));
}

export function getBoostProfileReadiness(single: any) {
  const missingFields = getMissingBoostProfileFields(single);
  const scientificQuestionnaireComplete = Boolean(single.questionnaireCompletedAt);
  const photoStored = Boolean(single.photoUrl);
  return {
    profileComplete: missingFields.length === 0,
    scientificQuestionnaireComplete,
    photoStored,
    ready: missingFields.length === 0 && scientificQuestionnaireComplete && photoStored,
    missingFieldsCount: missingFields.length,
    missingFields,
  };
}

function parseAnswersJson(raw: unknown) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

type OnDemandCandidateInput = {
  single: any;
  candidateProfiles: any[];
  memberships: any[];
  answersBySingle: Map<number, any[]>;
  exclusions?: BoostExclusionAnchors;
  existingCandidateIds?: Set<number>;
  unavailableCandidateIds?: Set<number>;
  now?: number;
  limit?: number;
};

function selectOnDemandCandidates(input: OnDemandCandidateInput, lane: "boost" | "regular") {
  const now = input.now ?? Date.now();
  const existingCandidateIds = input.existingCandidateIds ?? new Set<number>();
  const unavailableCandidateIds = input.unavailableCandidateIds ?? new Set<number>();
  const membershipBySingle = new Map<number, any>(input.memberships.map((membership: any) => [membership.singleId, membership]));
  const answersA = input.answersBySingle.get(input.single.id) ?? [];

  return input.candidateProfiles
    .flatMap((candidate: any) => {
      if (!candidate || candidate.id === input.single.id || isBoostExcludedProfile(candidate, input.exclusions) || existingCandidateIds.has(candidate.id) || unavailableCandidateIds.has(candidate.id)) return [];
      const membership = membershipBySingle.get(candidate.id);
      const recentActivityAt = Number(membership?.lastActiveAt || membership?.consentedAt || 0);
      if (
        !candidate.isPaid
        || !candidate.isActive
        || !getBoostProfileReadiness(candidate).ready
        || !hasActiveBoostConsent(membership)
        || recentActivityAt < now - 90 * DAY_MS
        || !passesHardFilters(input.single, candidate).pass
        || !passesHardFilters(candidate, input.single).pass
      ) return [];

      const breakdown = computeFullScore(
        input.single,
        candidate,
        answersA,
        input.answersBySingle.get(candidate.id) ?? [],
      );
      if (!(lane === "boost" ? isBoostScore(breakdown.total) : isRegularReviewScore(breakdown.total))) return [];
      return [{ candidate, score: breakdown.total, breakdown }];
    })
    .sort((a: any, b: any) => b.score - a.score)
    .slice(0, input.limit ?? MAX_BOOST_OPTIONS);
}

export function selectOnDemandBoostCandidates(input: OnDemandCandidateInput) {
  return selectOnDemandCandidates(input, "boost");
}

export function selectOnDemandRegularCandidates(input: OnDemandCandidateInput) {
  return selectOnDemandCandidates(input, "regular");
}

export async function ensureBoostCandidatesForSingle(db: any, single: any, now = Date.now(), unavailableSingleIds: ReadonlySet<number> = new Set<number>()) {
  if (unavailableSingleIds.has(single.id)) return 0;
  const exclusions = await loadBoostExclusionAnchors(db);
  if (isBoostExcludedProfile(single, exclusions)) return 0;
  const [membershipRows, memberMatches] = await Promise.all([
    db.select().from(matchBoostMemberships).where(eq(matchBoostMemberships.singleId, single.id)).limit(1),
    db.select().from(matches).where(or(eq(matches.singleAId, single.id), eq(matches.singleBId, single.id))),
  ]);
  const membership = membershipRows[0];
  if (!hasActiveBoostConsent(membership) || !getBoostProfileReadiness(single).ready) return 0;
  if (!single.isPaid || !single.isActive) return 0;
  if (memberMatches.some((match: any) => !match.returnedToPoolAt && match.status === "matched" && match.matchDetailStatus !== "ended")) return 0;

  await db.update(matchBoostMemberships).set({ lastActiveAt: now, updatedAt: now })
    .where(eq(matchBoostMemberships.singleId, single.id));

  const memberships = await db.select().from(matchBoostMemberships).where(eq(matchBoostMemberships.status, "active"));
  const candidateIds = memberships
    .filter((candidateMembership: any) => candidateMembership.singleId !== single.id && hasActiveBoostConsent(candidateMembership))
    .map((candidateMembership: any) => candidateMembership.singleId);
  if (candidateIds.length === 0) return 0;

  const [candidateProfiles, activeMatches, answerRows] = await Promise.all([
    db.select().from(singles).where(and(
      inArray(singles.id, candidateIds),
      eq(singles.isActive, true),
      eq(singles.isPaid, true),
      eq(singles.boostExcluded, false),
    )),
    db.select({ singleAId: matches.singleAId, singleBId: matches.singleBId }).from(matches).where(and(
      isNull(matches.returnedToPoolAt),
      eq(matches.status, "matched"),
      or(isNull(matches.matchDetailStatus), ne(matches.matchDetailStatus, "ended")),
      or(inArray(matches.singleAId, candidateIds), inArray(matches.singleBId, candidateIds)),
    )),
    db.select().from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, [single.id, ...candidateIds])),
  ]);

  const unavailableCandidateIds = new Set<number>(unavailableSingleIds);
  for (const activeMatch of activeMatches as any[]) {
    if (candidateIds.includes(activeMatch.singleAId)) unavailableCandidateIds.add(activeMatch.singleAId);
    if (candidateIds.includes(activeMatch.singleBId)) unavailableCandidateIds.add(activeMatch.singleBId);
  }
  const existingCandidateIds = new Set<number>(memberMatches.map((match: any) =>
    match.singleAId === single.id ? match.singleBId : match.singleAId,
  ));
  const answersBySingle = new Map<number, any[]>((answerRows as any[]).map((row: any) => [row.singleId, parseAnswersJson(row.answersJson)]));
  const candidateInput = {
    single,
    candidateProfiles,
    memberships,
    answersBySingle,
    exclusions,
    existingCandidateIds,
    unavailableCandidateIds,
    now,
  };
  const ranked = [
    ...selectOnDemandBoostCandidates(candidateInput).map(option => ({ ...option, lane: "boost" as const })),
    ...selectOnDemandRegularCandidates(candidateInput).map(option => ({ ...option, lane: "regular" as const })),
  ];

  let created = 0;
  for (const option of ranked) {
    const candidate = option.candidate;
    const existing = await db.select({ id: matches.id }).from(matches).where(or(
      and(eq(matches.singleAId, single.id), eq(matches.singleBId, candidate.id)),
      and(eq(matches.singleAId, candidate.id), eq(matches.singleBId, single.id)),
    )).limit(1);
    if (existing[0]) continue;
    const [insertResult] = await db.insert(matches).values({
      singleId: single.id,
      matchedSingleId: candidate.id,
      singleAId: single.id,
      singleBId: candidate.id,
      score: option.score,
      scoreBreakdown: JSON.stringify({ ...option.breakdown, source: option.lane === "boost" ? "boost_on_demand" : "regular_review_on_demand" }),
      notes: option.lane === "boost"
        ? `${BOOST_CANDIDATE_NOTE_MARKER} נוצרה כאפשרות אנונימית לפי דרישה; לא נשלחה הודעה ולא בוצע חיוב`
        : `${REGULAR_REVIEW_NOTE_MARKER} התאמה של 80 ומעלה ממתינה לבדיקה ידנית; לא נשלחה הודעה ולא בוצע חיוב`,
      status: "pending",
      updatedAt: now,
    } as any);
    const insertedId = Number((insertResult as any)?.insertId || 0);
    const duplicateRows = await db.select({ id: matches.id }).from(matches).where(or(
      and(eq(matches.singleAId, single.id), eq(matches.singleBId, candidate.id)),
      and(eq(matches.singleAId, candidate.id), eq(matches.singleBId, single.id)),
    )).orderBy(matches.id);
    if (insertedId && duplicateRows[0]?.id !== insertedId) {
      await db.delete(matches).where(and(eq(matches.id, insertedId), eq(matches.status, "pending")));
      continue;
    }
    created++;
  }
  return created;
}

const EDUCATION_LABELS: Record<string, string> = {
  high_school: "תיכון",
  vocational: "הכשרה מקצועית",
  technician: "הנדסאי/ת",
  student: "סטודנט/ית",
  bachelor: "תואר ראשון",
  master: "תואר שני",
  phd: "דוקטורט",
  other: "השכלה אחרת",
};
const MARITAL_LABELS: Record<string, string> = { single: "רווק/ה", divorced: "גרוש/ה", widowed: "אלמן/ה" };
const RELIGIOSITY_LABELS: Record<string, string> = { secular: "חילוני/ת", traditional: "מסורתי/ת", religious: "דתי/ת", orthodox: "חרדי/ת", datlash: "דתל״ש/ית" };
const SMOKING_LABELS: Record<string, string> = { no: "לא מעשן/ת", occasionally: "מעשן/ת מדי פעם", yes: "מעשן/ת" };
const WANTS_KIDS_LABELS: Record<string, string> = { yes: "רוצה ילדים", no: "לא רוצה ילדים נוספים", open: "פתוח/ה בנושא ילדים" };

function broadRegion(city: string | null | undefined) {
  const value = String(city || "").trim();
  const north = ["חיפה", "קריית", "קרית", "עכו", "נהריה", "כרמיאל", "טבריה", "צפת", "עפולה", "יקנעם", "זכרון יעקב"];
  const sharon = ["נתניה", "כפר סבא", "רעננה", "הוד השרון", "הרצליה", "רמת השרון", "חדרה", "פרדס חנה"];
  const jerusalem = ["ירושלים", "מבשרת", "מעלה אדומים", "בית שמש", "מודיעין"];
  const south = ["באר שבע", "אשדוד", "אשקלון", "נתיבות", "שדרות", "אילת", "דימונה", "ערד"];
  if (north.some(item => value.includes(item))) return "צפון וחיפה";
  if (sharon.some(item => value.includes(item))) return "השרון";
  if (jerusalem.some(item => value.includes(item))) return "ירושלים והסביבה";
  if (south.some(item => value.includes(item))) return "דרום";
  return "מרכז והשפלה";
}

function occupationCategory(occupation: string | null | undefined) {
  const value = String(occupation || "").toLowerCase();
  if (/הייטק|תוכנ|מהנדס|data|product|סייבר|מפתח/.test(value)) return "טכנולוגיה והנדסה";
  if (/רופא|אחות|טיפול|פסיכ|עובד.*סוציא|בריאות|תרפ/.test(value)) return "טיפול ובריאות";
  if (/מורה|חינוך|מרצה|גננ|הוראה|אקדמ/.test(value)) return "חינוך ואקדמיה";
  if (/מנהל|ניהול|משאבי אנוש|שיווק|מכירות|עסק/.test(value)) return "ניהול ועסקים";
  if (/עורך דין|משפט|רו״ח|רואה חשבון|פיננס|כלכל/.test(value)) return "מקצועות חופשיים ופיננסים";
  if (/מעצב|אמנ|מוזיק|צילום|כתיב|יציר/.test(value)) return "יצירה ותקשורת";
  return "תחום מקצועי אחר";
}

function parseScoreBreakdown(raw: unknown): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>)
      .filter(([, value]) => Number.isFinite(Number(value)))
      .map(([key, value]) => [key, Number(value)]));
  } catch {
    return {};
  }
}

const DNA_CONNECTION_TONES: Record<string, string> = {
  leader: "הובלה וביטחון",
  anchor: "יציבות ושקט",
  romantic: "עומק ורגש",
  free_spirit: "חופש וסקרנות",
};

function buildDnaConnectionReason(candidate: any, viewer?: any) {
  const candidateTone = DNA_CONNECTION_TONES[String(candidate?.dnaType || "")];
  const viewerTone = DNA_CONNECTION_TONES[String(viewer?.dnaType || "")];
  if (!candidateTone || !viewerTone) return "סגנונות ה־DNA הזוגי מצביעים על פוטנציאל לחיבור משלים";
  if (candidateTone === viewerTone) return `סגנונות ה־DNA הזוגי שלכם חולקים דגש על ${candidateTone}`;
  return `ה־DNA הזוגי מחבר בין ${viewerTone} לבין ${candidateTone}`;
}

export function buildAnonymousBoostCard(candidate: any, match: any, viewer?: any) {
  const scores = parseScoreBreakdown(match?.scoreBreakdown);
  const dimensions: Array<[string, string]> = [
    ["questionnaire", "השאלון המדעי מצא חיבור משמעותי בדפוסי הזוגיות"],
    ["general", "הצרכים והנטיות הזוגיות משתלבים היטב"],
    ["lifeStage", "נמצאה התאמה טובה בשלב החיים"],
    ["age", "טווחי הגיל מתאימים באופן הדדי"],
    ["religiosity", "הגישה לאורח חיים ולזיקה דתית קרובה"],
    ["kids", "הכיוון בנושא משפחה וילדים דומה"],
    ["city", "העדפות המרחק מאפשרות היכרות מעשית"],
    ["practicality", "התנאים המעשיים תומכים באפשרות להיכרות"],
    ["education", "נמצא חיבור ברקע הלימודי"],
  ];
  const reasons: string[] = [];
  if (Number(scores.dna || 0) >= 60) reasons.push(buildDnaConnectionReason(candidate, viewer));
  reasons.push(...dimensions
    .filter(([key]) => Number(scores[key] || 0) >= 70)
    .sort(([a], [b]) => Number(scores[b] || 0) - Number(scores[a] || 0))
    .map(([, label]) => label)
    .slice(0, 4));
  const fallbackReasons = [
    "עברתם את כל תנאי הסף ההדדיים",
    "הפרופילים והשאלונים שלכם מלאים",
  ];
  for (const reason of fallbackReasons) {
    if (reasons.length >= 3) break;
    reasons.push(reason);
  }

  return {
    age: candidate.age,
    region: broadRegion(candidate.city),
    occupation: occupationCategory(candidate.occupation),
    education: EDUCATION_LABELS[candidate.education] || "לא צוין",
    height: candidate.height || null,
    maritalStatus: MARITAL_LABELS[candidate.maritalStatus] || "לא צוין",
    hasKids: candidate.hasKids ? "יש ילדים" : "ללא ילדים",
    smoking: SMOKING_LABELS[candidate.smokingStatus] || "לא צוין",
    religiosity: RELIGIOSITY_LABELS[candidate.religiosity] || "לא צוין",
    relationshipIntent: WANTS_KIDS_LABELS[candidate.wantsKids] || "קשר רציני",
    score: Math.round(Number(match?.score || 0)),
    reasons: Array.from(new Set(reasons)).slice(0, 4),
    participationReason: "שני הצדדים אישרו Boost ולכן האפשרות פתוחה לבחירה עצמאית",
    disclosure: "הצעת Boost אלגוריתמית, לא נבדקה ידנית על ידי הילית",
  };
}

export async function syncBoostRequestAfterMatchDecision(
  db: any,
  input: { matchId: number; decision: "approved" | "rejected"; reason?: string; now?: number },
) {
  const now = input.now ?? Date.now();
  const statusFilter = input.decision === "rejected"
    ? inArray(matchBoostRequests.status, ["paid", "queued", "reviewing", "approved"] as const)
    : inArray(matchBoostRequests.status, REVIEWABLE_BOOST_STATUSES);
  await db.transaction(async (tx: any) => {
    await tx.update(matchBoostRequests).set({
      status: input.decision,
      decidedAt: now,
      // Delivery, not the recipient's answer, consumes a Boost. Keep an existing
      // fulfilledAt on rejection so the Plus benefit isn't offered twice.
      ...(input.decision === "approved" ? { fulfilledAt: now } : {}),
      decisionReason: input.reason || (input.decision === "approved"
        ? "ההתאמה אושרה ונשלחה בזרימה הרגילה"
        : "ההתאמה נדחתה בבדיקת CRM"),
      updatedAt: now,
    }).where(and(
      eq(matchBoostRequests.matchId, input.matchId),
      statusFilter,
    ));
    await tx.update(crmTeamTasks).set({
      status: "done",
      completedAt: now,
      updatedAt: now,
    }).where(and(
      eq(crmTeamTasks.matchId, input.matchId),
      eq(crmTeamTasks.taskType, "match_review"),
      inArray(crmTeamTasks.status, ["todo", "in_progress"]),
    ));
  });
}

async function getVerifiedSingle(email: string, token: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  const [single] = await db.select().from(singles).where(and(
    normalizedEmailEquals(singles.email, email),
    eq(singles.questionnaireToken, token),
  )).limit(1);
  if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "הקישור האישי אינו תקין" });
  return { db, single };
}

export function evaluateBoostEligibility(input: {
  single: any;
  memberMatches: any[];
  plusMember?: any | null;
  membership?: any | null;
  boostRequests?: any[];
  exclusions?: BoostExclusionAnchors;
  now?: number;
}) {
  const now = input.now ?? Date.now();
  const missingFields = getMissingBoostProfileFields(input.single);
  const activeMatch = input.memberMatches.some(match =>
    !match.returnedToPoolAt && match.status === "matched" && match.matchDetailStatus !== "ended",
  );
  const positiveOutcome = input.memberMatches.some(match =>
    !match.returnedToPoolAt && ["continuing", "together", "relationship", "engaged", "married"].includes(match.matchDetailStatus || ""),
  );
  const inFlightMatchIds = new Set((input.boostRequests || [])
    .filter(request => OPEN_BOOST_STATUSES.includes(request.status)
      || (request.status === "awaiting_payment" && Number(request.expiresAt || 0) > now))
    .map(request => Number(request.matchId)));
  const candidates = input.memberMatches
    .filter(match =>
      !match.returnedToPoolAt
      && match.status === "pending"
      && !inFlightMatchIds.has(Number(match.id))
      && isBoostCandidate(match)
      && match.candidateEligible !== false,
    )
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  const openRequest = (input.boostRequests || []).find(request =>
    OPEN_BOOST_STATUSES.includes(request.status)
    && !(request.status === "awaiting_payment" && Number(request.expiresAt || 0) > 0 && Number(request.expiresAt) <= now),
  );
  const plusActive = input.plusMember?.status === "active" && input.plusMember?.billingStatus === "active";
  const plusCycle = getPlusBoostCycle(input.plusMember, now);
  const plusBenefitUsed = plusActive && plusCycle.cycleStart > 0 && (input.boostRequests || []).some(request =>
    isPlusBoostRequestInCycle(request, plusCycle)
    && Boolean(request.fulfilledAt),
  );

  const blockers: string[] = [];
  if (isBoostExcludedProfile(input.single, input.exclusions)) blockers.push("פרופיל בדיקה אינו משתתף במסלול Boost");
  if (!input.single.isPaid || !input.single.isActive) blockers.push("החברות במאגר אינה פעילה");
  if (missingFields.length > 0) blockers.push("יש להשלים את הפרופיל לפני הפעלת בוסט");
  if (!input.single.questionnaireCompletedAt) blockers.push("יש להשלים את השאלון המדעי");
  if (!input.single.photoUrl) blockers.push("יש להוסיף תמונה לפרופיל");
  if (!hasActiveBoostConsent(input.membership)) blockers.push("יש להצטרף למסלול Boost ולאשר את תנאי השירות");
  if (activeMatch) blockers.push("יש לך התאמה פעילה כרגע");
  if (positiveOutcome) blockers.push("הבוסט אינו מוצע בזמן תוצאה זוגית פעילה");
  if (candidates.length === 0) blockers.push("אין כרגע התאמה אפשרית שמתאימה לבדיקת בוסט");

  return {
    eligible: blockers.length === 0,
    blockers,
    activeMatch,
    positiveOutcome,
    candidateCount: candidates.length,
    candidates,
    topCandidate: candidates[0] || null,
    topScore: candidates[0] ? Math.round(Number(candidates[0].score || 0)) : null,
    plusActive,
    plusBenefitAvailable: plusActive && plusCycle.cycleStart > 0 && !plusBenefitUsed,
    plusBenefitUsed,
    openRequest: openRequest || null,
  };
}

export function evaluateLoadedBoostContext(input: {
  single: any;
  context: {
    memberMatches: any[];
    plusMember?: any | null;
    membership?: any | null;
    requests: any[];
    exclusions?: BoostExclusionAnchors;
  };
  now?: number;
}) {
  return evaluateBoostEligibility({
    single: input.single,
    memberMatches: input.context.memberMatches,
    plusMember: input.context.plusMember,
    membership: input.context.membership,
    boostRequests: input.context.requests,
    exclusions: input.context.exclusions,
    now: input.now,
  });
}

function hasReusablePaidBoostCredit(request: any) {
  return request?.source === "paid"
    && request?.status === "refunded"
    && String(request?.decisionReason || "").startsWith("boost_credit_available");
}

async function loadBoostContext(db: any, single: any) {
  const [rawMemberMatches, plusRows, requests, membershipRows, exclusions] = await Promise.all([
    db.select({
      id: matches.id,
      singleId: matches.singleId,
      singleAId: matches.singleAId,
      singleBId: matches.singleBId,
      score: matches.score,
      notes: matches.notes,
      status: matches.status,
      matchDetailStatus: matches.matchDetailStatus,
      returnedToPoolAt: matches.returnedToPoolAt,
      createdAt: matches.createdAt,
    }).from(matches).where(or(eq(matches.singleAId, single.id), eq(matches.singleBId, single.id))),
    db.select().from(plusPilotMembers).where(eq(plusPilotMembers.singleId, single.id)).limit(1),
    // Do not truncate: the included Plus Boost can precede many paid Boosts in this cycle.
    db.select().from(matchBoostRequests).where(eq(matchBoostRequests.singleId, single.id)).orderBy(desc(matchBoostRequests.requestedAt)),
    db.select().from(matchBoostMemberships).where(eq(matchBoostMemberships.singleId, single.id)).limit(1),
    loadBoostExclusionAnchors(db),
  ]);
  const candidateIds = Array.from(new Set(rawMemberMatches
    .filter((match: any) => match.status === "pending" && !match.returnedToPoolAt)
    .map((match: any) => match.singleAId === single.id ? match.singleBId : match.singleAId)
    .filter(Boolean))) as number[];
  const [candidateProfiles, candidateActiveMatches, candidateMemberships, candidateAnswerRows] = candidateIds.length > 0 ? await Promise.all([
    db.select().from(singles).where(inArray(singles.id, candidateIds)),
    db.select({
      singleAId: matches.singleAId,
      singleBId: matches.singleBId,
      status: matches.status,
      matchDetailStatus: matches.matchDetailStatus,
      returnedToPoolAt: matches.returnedToPoolAt,
    }).from(matches).where(and(
      isNull(matches.returnedToPoolAt),
      eq(matches.status, "matched"),
      or(isNull(matches.matchDetailStatus), ne(matches.matchDetailStatus, "ended")),
      or(inArray(matches.singleAId, candidateIds), inArray(matches.singleBId, candidateIds)),
    )),
    db.select().from(matchBoostMemberships).where(inArray(matchBoostMemberships.singleId, candidateIds)),
    db.select().from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, [single.id, ...candidateIds])),
  ]) : [[], [], [], []];
  const candidateAnswers = new Map<number, any[]>((candidateAnswerRows as any[]).map((row: any) => [row.singleId, parseAnswersJson(row.answersJson)]));
  const candidateProfileMap = new Map<number, any>(candidateProfiles.map((profile: any) => [profile.id, profile]));
  const candidateMembershipMap = new Map<number, any>((candidateMemberships as any[]).map((membership: any) => [membership.singleId, membership]));
  const unavailableCandidateIds = new Set<number>();
  for (const activeMatch of candidateActiveMatches as any[]) {
    if (candidateIds.includes(activeMatch.singleAId)) unavailableCandidateIds.add(activeMatch.singleAId);
    if (candidateIds.includes(activeMatch.singleBId)) unavailableCandidateIds.add(activeMatch.singleBId);
  }
  const memberMatches = rawMemberMatches.map((match: any) => {
    const candidateId = match.singleAId === single.id ? match.singleBId : match.singleAId;
    const profile = candidateProfileMap.get(candidateId);
    const candidateMembership = candidateMembershipMap.get(candidateId);
    const recentActivityAt = Number(candidateMembership?.lastActiveAt || candidateMembership?.consentedAt || 0);
    const hardFilterResult = profile ? passesHardFilters(single, profile) : { pass: false };
    const reverseHardFilterResult = profile ? passesHardFilters(profile, single) : { pass: false };
    // Stored scores age: rank and offer only what the send step will still accept (60-79 right now).
    let freshScore: number | null = null;
    if (profile && match.status === "pending" && !match.returnedToPoolAt && hardFilterResult.pass && reverseHardFilterResult.pass) {
      const profileIsA = match.singleAId === candidateId;
      const fresh = profileIsA
        ? computeFullScore(profile, single, candidateAnswers.get(candidateId) || [], candidateAnswers.get(single.id) || [])
        : computeFullScore(single, profile, candidateAnswers.get(single.id) || [], candidateAnswers.get(candidateId) || []);
      const total = Number(fresh?.total);
      freshScore = Number.isFinite(total) ? total : null;
    }
    const candidateEligible = Boolean(
      profile
      && !isBoostExcludedProfile(profile, exclusions)
      && profile.isPaid
      && profile.isActive
      && getMissingBoostProfileFields(profile).length === 0
      && Boolean(profile.questionnaireCompletedAt)
      && Boolean(profile.photoUrl)
      && !unavailableCandidateIds.has(candidateId)
      && hasActiveBoostConsent(candidateMembership)
      && recentActivityAt >= Date.now() - 90 * DAY_MS
      && hardFilterResult.pass
      && reverseHardFilterResult.pass
      && (freshScore === null || isBoostScore(freshScore)),
    );
    return { ...match, score: freshScore ?? match.score, candidateEligible, candidateProfile: profile || null };
  });
  return {
    memberMatches,
    plusMember: plusRows[0] || null,
    membership: membershipRows[0] || null,
    requests,
    exclusions,
  };
}

/** Use the same eligibility and exact-card checks as the personal-area button before inviting a member. */
export async function getEligibleBoostOpportunityForSingle(db: any, single: any, matchId?: number, now = Date.now(), options: {
  excludedMatchIds?: ReadonlySet<number>;
  unavailableSingleIds?: ReadonlySet<number>;
  includeEmailPreview?: boolean;
} = {}) {
  if (options.unavailableSingleIds?.has(single.id)) return null;
  const context = await loadBoostContext(db, single);
  const eligibility = evaluateLoadedBoostContext({
    single,
    context,
    now,
  });
  if (!eligibility.eligible) return null;
  const boostOptions = eligibility.candidates.slice(0, MAX_BOOST_OPTIONS).filter((candidate: any) =>
    candidate.singleId === single.id
    && isBoostCandidate(candidate)
    && String(candidate.notes || "").startsWith(BOOST_CANDIDATE_NOTE_MARKER)
    && !options.excludedMatchIds?.has(Number(candidate.id))
    && !options.unavailableSingleIds?.has(candidate.singleAId === single.id ? candidate.singleBId : candidate.singleAId),
  );
  const option = matchId
    ? boostOptions.find((candidate: any) => candidate.id === matchId)
    : boostOptions[0];
  if (!option) return null;
  const result: { id: number; score: number; preview?: import("./boostOpportunityCopy").BoostOpportunityPreview } = {
    id: option.id as number, score: Number(option.score || 0),
  };
  if (options.includeEmailPreview && option.candidateProfile) {
    const card = buildAnonymousBoostCard(option.candidateProfile, option, single);
    const { getIsraeliSearchRegion, ISRAELI_SEARCH_REGIONS } = await import("../shared/israeliSearchRegions");
    const regionId = getIsraeliSearchRegion(option.candidateProfile.city);
    // Only these already-anonymous facts leave this service. Never return the profile,
    // its free text, identity, photo, contact details or stale breakdown reasons.
    result.preview = {
      age: Number.isInteger(card.age) && card.age >= 18 && card.age <= 120 ? card.age : null,
      region: ISRAELI_SEARCH_REGIONS.find(region => region.id === regionId)?.label ?? null,
      occupation: card.occupation === "תחום מקצועי אחר" ? null : card.occupation,
      height: Number.isFinite(card.height) && card.height >= 100 && card.height <= 250 ? card.height : null,
      education: card.education === "לא צוין" ? null
        : card.education === "הנדסאי/ת" ? "הכשרה הנדסאית"
        : card.education === "סטודנט/ית" ? "לימודים אקדמיים" : card.education,
    };
    if (!Object.values(result.preview).some(value => value !== null && value !== "")) delete result.preview;
  }
  return result;
}

export async function preparePaidBoostCheckout(input: {
  email: string;
  token: string;
  termsAccepted: true;
  entryChannel?: "email" | "personal_area" | "other" | "unknown";
  matchId?: number;
  /** TEST1 only: validate eligibility without creating a request, consent event, or match activity. */
  diagnosticTest?: boolean;
  /** Parent checkout supplies only the dedicated server-validated recovery code. */
  couponCode?: string;
}) {
  const { db, single } = await getVerifiedSingle(input.email, input.token);
  const context = await loadBoostContext(db, single);
  const eligibility = evaluateLoadedBoostContext({ single, context });
  const selectedCandidate = input.matchId
    ? eligibility.candidates.find((candidate: any) => candidate.id === input.matchId)
    : eligibility.topCandidate;
  if (!eligibility.eligible || !selectedCandidate || !isBoostCandidate(selectedCandidate)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: eligibility.blockers[0] || "הבוסט אינו זמין כרגע" });
  }

  const verifiedIdentity = {
    singleId: single.id,
    fullName: `${single.firstName || ""} ${single.lastName || ""}`.trim(),
    email: String(single.email || input.email).trim().toLowerCase(),
    phone: String(single.phone || "").trim(),
  };
  if (input.diagnosticTest) {
    return { requestId: null, checkoutReference: null, ...verifiedIdentity };
  }

  const now = Date.now();
  const outage = isOutagePriceCode(input.couponCode);
  if (outage) await requireOutagePriceWindow(now);
  const idempotencyKey = `paid-checkout:${single.id}:${crypto.randomUUID()}`;
  const requestId = await db.transaction(async (tx: any) => {
    const [insertResult] = await tx.insert(matchBoostRequests).values({
      singleId: single.id,
      matchId: selectedCandidate.id,
      source: "paid",
      entryChannel: input.entryChannel || "unknown",
      status: "awaiting_payment",
      amountAgorot: outage ? OUTAGE_BOOST_PRICE_AGOROT : BOOST_PRICE_AGOROT,
      idempotencyKey,
      requestedAt: now,
      expiresAt: now + 30 * 60 * 1000,
      decisionReason: `checkout_terms:${BOOST_CONSENT_VERSION}`,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(matchBoostConsentEvents).values({
      singleId: single.id,
      eventType: "consent_updated",
      consentVersion: BOOST_CONSENT_VERSION,
      algorithmicDisclosureAccepted: true,
      anonymousProfileAccepted: true,
      termsAccepted: true,
      source: "paid_boost_checkout",
      createdAt: now,
    });
    await tx.update(matchBoostMemberships).set({ lastActiveAt: now, updatedAt: now })
      .where(eq(matchBoostMemberships.singleId, single.id));
    return Number((insertResult as any).insertId || 0);
  }).catch((error: unknown) => {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לפתוח תשלום Boost כרגע. לא בוצע חיוב; נסו שוב מאוחר יותר.", cause: error });
  });
  if (!requestId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן היה לפתוח בקשת Boost" });
  return {
    requestId,
    checkoutReference: createBoostCheckoutReference(requestId, single.id),
    ...verifiedIdentity,
  };
}

export async function cancelPaidBoostCheckout(requestId: number, reason: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(matchBoostRequests).set({
    status: "cancelled",
    decisionReason: `checkout_cancelled:${reason}`.slice(0, 1000),
    updatedAt: Date.now(),
  }).where(and(eq(matchBoostRequests.id, requestId), eq(matchBoostRequests.status, "awaiting_payment")));
}

export async function fulfillPaidBoostPayment(input: {
  email: string;
  transactionId: string;
  amountAgorot: number;
  checkoutReference?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  if (![BOOST_PRICE_AGOROT, LEGACY_BOOST_PRICE_AGOROT].some(amount => Math.abs(input.amountAgorot - amount) <= 1) &&
    !(input.amountAgorot === OUTAGE_BOOST_PRICE_AGOROT && input.checkoutReference)) {
    throw new Error(`Unexpected Boost payment amount: ${input.amountAgorot}`);
  }
  const normalizedEmail = normalizeEmail(input.email);
  const [single] = await db.select().from(singles).where(normalizedEmailEquals(singles.email, normalizedEmail)).limit(1);
  if (!single) throw new Error(`Boost payment received for unknown member: ${normalizedEmail}`);

  const [existingByTransaction] = input.transactionId
    ? await db.select().from(matchBoostRequests)
        .where(eq(matchBoostRequests.providerTransactionId, input.transactionId)).limit(1)
    : [];
  let request = existingByTransaction;
  if (!request && input.checkoutReference) {
    const bound = parseBoostCheckoutReference(input.checkoutReference);
    if (!bound || bound.singleId !== single.id) throw new Error("Invalid Boost checkout reference");
    [request] = await db.select().from(matchBoostRequests).where(and(
      eq(matchBoostRequests.id, bound.requestId),
      eq(matchBoostRequests.singleId, single.id),
      eq(matchBoostRequests.source, "paid"),
    )).limit(1);
    if (!request) throw new Error("Bound Boost checkout was not found");
    if (!isPaidBoostPaymentAmountAllowed(input.amountAgorot, request, true)) throw new Error("Boost amount does not match the original checkout");
    if (["paid", "queued", "reviewing", "approved", "rejected"].includes(request.status) || (request.status === "refunded" && request.paidAt)) {
      return {
        success: true,
        delivered: ["approved", "rejected"].includes(request.status),
        creditAvailable: hasReusablePaidBoostCredit(request),
        requestId: request.id,
        alreadyProcessed: true,
      };
    }
  }
  if (!request && !input.checkoutReference) {
    [request] = await db.select().from(matchBoostRequests).where(and(
      eq(matchBoostRequests.singleId, single.id),
      eq(matchBoostRequests.source, "paid"),
      eq(matchBoostRequests.status, "awaiting_payment"),
    )).orderBy(desc(matchBoostRequests.requestedAt)).limit(1);
  }
  if (!request) throw new Error(`No pending Boost checkout found for ${normalizedEmail}`);
  const reference = input.checkoutReference && parseBoostCheckoutReference(input.checkoutReference);
  const boundReference = Boolean(reference && reference.singleId === single.id && reference.requestId === request.id);
  if (!isPaidBoostPaymentAmountAllowed(input.amountAgorot, request, boundReference)) throw new Error("Boost amount does not match the original checkout");
  if (request.status === "approved" && request.fulfilledAt) {
    return { success: true, delivered: true, creditAvailable: false, requestId: request.id, alreadyProcessed: true };
  }
  if (hasReusablePaidBoostCredit(request)) {
    return { success: true, delivered: false, creditAvailable: true, requestId: request.id, alreadyProcessed: true };
  }

  const now = Date.now();
  if (request.status === "awaiting_payment") {
    const updateResult = await db.update(matchBoostRequests).set({
      status: "paid",
      amountAgorot: input.amountAgorot || BOOST_PRICE_AGOROT,
      providerTransactionId: input.transactionId || request.providerTransactionId,
      paidAt: now,
      decisionReason: "grow_payment_confirmed_pending_final_eligibility",
      updatedAt: now,
    }).where(and(eq(matchBoostRequests.id, request.id), eq(matchBoostRequests.status, "awaiting_payment")));
    const affectedRows = Number((Array.isArray(updateResult) ? updateResult[0] : updateResult)?.affectedRows || 0);
    if (affectedRows < 1) {
      return { success: true, delivered: false, creditAvailable: false, requestId: request.id, alreadyProcessed: true };
    }
  }

  try {
    const result = await dispatchAlgorithmicBoostProposal(db, request.id);
    return { ...result, delivered: true, creditAvailable: false, alreadyProcessed: false };
  } catch (error: any) {
    const [current] = await db.select().from(matchBoostRequests).where(eq(matchBoostRequests.id, request.id)).limit(1);
    if (current?.status === "approved" && current.fulfilledAt) {
      return { success: true, delivered: true, creditAvailable: false, requestId: request.id, alreadyProcessed: true };
    }
    await db.update(matchBoostRequests).set({
      status: "refunded",
      decisionReason: `boost_credit_available:${String(error?.message || "candidate_unavailable").slice(0, 700)}`,
      expiresAt: null,
      updatedAt: Date.now(),
    }).where(eq(matchBoostRequests.id, request.id));
    return { success: true, delivered: false, creditAvailable: true, requestId: request.id, alreadyProcessed: false };
  }
}

async function dispatchAlgorithmicBoostProposal(db: any, requestId: number) {
  const [request] = await db.select().from(matchBoostRequests).where(eq(matchBoostRequests.id, requestId)).limit(1);
  if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "בקשת הבוסט לא נמצאה" });
  if (request.status === "approved" && request.fulfilledAt) {
    return { success: true, requestId, matchId: request.matchId, status: "approved" as const, alreadySent: true };
  }
  if (!["paid", "queued"].includes(request.status)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "בקשת הבוסט אינה מוכנה לשליחה" });
  }

  const [match] = await db.select().from(matches).where(eq(matches.id, request.matchId)).limit(1);
  if (!match || match.status !== "pending" || match.returnedToPoolAt) {
    throw new TRPCError({ code: "CONFLICT", message: "ההתאמה אינה זמינה עוד. לא תישלח הצעה." });
  }
  // Verify the lane here, not the stored score: getMyStatus and checkout use
  // a freshly computed score, which can differ from an old pending draft.
  // The mutual eligibility and fresh 60–79 score checks below remain mandatory;
  // regular-review drafts never become Boost merely because their score changed.
  if (!String(match.notes || "").startsWith(BOOST_CANDIDATE_NOTE_MARKER)) {
    throw new TRPCError({ code: "CONFLICT", message: "האפשרות אינה כרטיס Boost. לא תישלח הצעה; תשלום שאושר יישמר כקרדיט." });
  }
  const [singleA, singleB, memberships, exclusions, answerRows] = await Promise.all([
    db.select().from(singles).where(eq(singles.id, match.singleAId)).limit(1),
    db.select().from(singles).where(eq(singles.id, match.singleBId)).limit(1),
    db.select().from(matchBoostMemberships).where(inArray(matchBoostMemberships.singleId, [match.singleAId, match.singleBId])),
    loadBoostExclusionAnchors(db),
    db.select().from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, [match.singleAId, match.singleBId])),
  ]);
  const partyA = singleA[0];
  const partyB = singleB[0];
  if (!partyA || !partyB) throw new TRPCError({ code: "NOT_FOUND", message: "אחד הפרופילים אינו זמין" });
  if (isBoostExcludedProfile(partyA, exclusions) || isBoostExcludedProfile(partyB, exclusions)) {
    throw new TRPCError({ code: "CONFLICT", message: "פרופיל בדיקה הוחרג ממסלול Boost. לא תישלח הצעה; תשלום שכבר אושר יישמר כקרדיט." });
  }
  const senderIsA = request.singleId === match.singleAId;
  if (!senderIsA && request.singleId !== match.singleBId) {
    throw new TRPCError({ code: "CONFLICT", message: "לא ניתן לזהות את שולח ה־Boost" });
  }
  const membershipBySingle = new Map<number, any>((memberships as any[]).map((row: any) => [row.singleId, row]));
  const bothConsented = [partyA, partyB].every((party: any) => {
    const membership = membershipBySingle.get(party.id);
    const recentActivityAt = Number(membership?.lastActiveAt || membership?.consentedAt || 0);
    return party.isPaid
      && party.isActive
      && getMissingBoostProfileFields(party).length === 0
      && hasActiveBoostConsent(membership)
      && recentActivityAt >= Date.now() - 90 * DAY_MS;
  });
  if (!bothConsented || !passesHardFilters(partyA, partyB).pass || !passesHardFilters(partyB, partyA).pass) {
    throw new TRPCError({ code: "CONFLICT", message: "אחד הצדדים אינו עומד עוד בתנאי מסלול Boost. לא תישלח הצעה." });
  }
  const answerMap = new Map<number, any[]>((answerRows as any[]).map(row => [row.singleId, parseAnswersJson(row.answersJson)]));
  const verifiedBreakdown = computeFullScore(partyA, partyB, answerMap.get(partyA.id) || [], answerMap.get(partyB.id) || []);
  if (!isBoostScore(verifiedBreakdown.total)) {
    // Repair the stale row so the same option is not offered (and paid for) again.
    try {
      await db.update(matches).set({
        score: verifiedBreakdown.total,
        notes: verifiedBreakdown.total >= 80 ? regularReviewNotes(match.notes) : match.notes,
        updatedAt: Date.now(),
      }).where(and(eq(matches.id, match.id), eq(matches.status, "pending")));
    } catch { /* best effort; the request below is still rejected */ }
    throw new TRPCError({ code: "CONFLICT", message: "ציון ההתאמה המעודכן אינו בטווח Boost של 60 עד 79 אחוז. לא תישלח הצעה; תשלום שאושר יישמר כקרדיט." });
  }

  const [newActiveRelationship] = await db.select({ id: matches.id }).from(matches).where(and(
    isNull(matches.returnedToPoolAt),
    eq(matches.status, "matched"),
    or(isNull(matches.matchDetailStatus), ne(matches.matchDetailStatus, "ended")),
    or(
      eq(matches.singleAId, partyA.id), eq(matches.singleBId, partyA.id),
      eq(matches.singleAId, partyB.id), eq(matches.singleBId, partyB.id),
    ),
  )).limit(1);
  if (newActiveRelationship) {
    throw new TRPCError({ code: "CONFLICT", message: "אחד הצדדים נמצא כעת בהתאמה פעילה. לא נשלח Boost; תשלום שאושר יישמר כקרדיט." });
  }

  const now = Date.now();
  const tokenA = crypto.randomBytes(24).toString("hex");
  const tokenB = crypto.randomBytes(24).toString("hex");
  const expiresAt = now + 48 * 60 * 60 * 1000;
  const proposalClaimed = await db.transaction(async (tx: any) => {
    const updateResult = await tx.update(matches).set({
      status: "proposed",
      score: verifiedBreakdown.total,
      scoreBreakdown: JSON.stringify({ ...verifiedBreakdown, source: "boost_on_demand" }),
      approvalTokenA: tokenA,
      approvalTokenB: tokenB,
      approvedByA: false,
      approvedByB: false,
      tokenAUsedAt: null,
      tokenBUsedAt: null,
      approvalExpiresAt: expiresAt,
      proposedAt: now,
      ownerApprovedAt: null,
      autoExplanation: "[BOOST] הצעת Boost אלגוריתמית שלא נבדקה ידנית על ידי הילית",
      notes: "[BOOST_SENT] נשלחה כהצעת Boost אלגוריתמית לאחר חיוב או מימוש קרדיט",
      updatedAt: now,
    }).where(and(eq(matches.id, match.id), eq(matches.status, "pending"), isNull(matches.returnedToPoolAt), eq(matches.score, match.score), eq(matches.notes, match.notes)));
    const affectedRows = Number((Array.isArray(updateResult) ? updateResult[0] : updateResult)?.affectedRows || 0);
    if (affectedRows < 1) return false;
    await tx.update(matchBoostRequests).set({
      status: "reviewing",
      reviewStartedAt: now,
      decisionReason: "algorithmic_boost_dispatching",
      updatedAt: now,
    }).where(eq(matchBoostRequests.id, request.id));
    await tx.update(crmTeamTasks).set({ status: "cancelled", completedAt: now, updatedAt: now })
      .where(and(eq(crmTeamTasks.matchId, match.id), eq(crmTeamTasks.taskType, "match_review"), inArray(crmTeamTasks.status, ["todo", "in_progress"])));
    return true;
  });
  if (!proposalClaimed) throw new TRPCError({ code: "CONFLICT", message: "ההתאמה כבר נשלחה או אינה זמינה עוד" });

  const score = Math.round(verifiedBreakdown.total);
  const verifiedMatch = { ...match, score: verifiedBreakdown.total, scoreBreakdown: JSON.stringify(verifiedBreakdown) };
  const cardA = buildAnonymousBoostCard(partyA, verifiedMatch, partyB);
  const cardB = buildAnonymousBoostCard(partyB, verifiedMatch, partyA);
  const reasonText = (card: ReturnType<typeof buildAnonymousBoostCard>) => [
    ...card.reasons,
    card.participationReason,
  ].join(". ");
  const baseUrl = "https://hilitcaspi.com";
  const emailA = buildMatchProposalEmail({
    firstName: partyA.firstName,
    recipientGender: partyA.gender ?? undefined,
    ...matchEmailProfile(partyB),
    compatibilityScore: score,
    hilitsNote: reasonText(cardB),
    yesUrl: `${baseUrl}/match/respond?token=${tokenA}&response=yes`,
    noUrl: `${baseUrl}/match/respond?token=${tokenA}&response=no`,
    recipientEmail: partyA.email,
    singleId: partyA.id,
    trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenA}&side=a`,
    proposalSource: "boost",
    boostRole: senderIsA ? "sender" : "recipient",
  });
  const emailB = buildMatchProposalEmail({
    firstName: partyB.firstName,
    recipientGender: partyB.gender ?? undefined,
    ...matchEmailProfile(partyA),
    compatibilityScore: score,
    hilitsNote: reasonText(cardA),
    yesUrl: `${baseUrl}/match/respond?token=${tokenB}&response=yes`,
    noUrl: `${baseUrl}/match/respond?token=${tokenB}&response=no`,
    recipientEmail: partyB.email,
    singleId: partyB.id,
    trackingPixelUrl: `${baseUrl}/api/match-open?token=${tokenB}&side=b`,
    proposalSource: "boost",
    boostRole: senderIsA ? "recipient" : "sender",
  });
  const [emailAResult, emailBResult] = await Promise.all([
    sendMatchProposalEmail(db, partyA.id, now, { to: { email: partyA.email, name: partyA.firstName }, subject: emailA.subject, htmlContent: emailA.htmlBody, textContent: emailA.textBody }),
    sendMatchProposalEmail(db, partyB.id, now, { to: { email: partyB.email, name: partyB.firstName }, subject: emailB.subject, htmlContent: emailB.htmlBody, textContent: emailB.textBody }),
  ]);
  await recordProposalEmailResults(db, {
    matchId: match.id,
    recipientA: { singleId: partyA.id, result: emailAResult },
    recipientB: { singleId: partyB.id, result: emailBResult },
    attemptType: "initial",
    attemptRef: request.id,
  }).catch(error => {
    // Delivery logging must never turn a successful provider submission into a
    // second send or prevent the existing rollback decision from running.
    console.error(`[Boost] Failed to record email delivery for match ${match.id}:`, error);
  });
  const smsResult = await sendInitialMatchSmsOnce(db, {
    matchId: match.id,
    score,
    proposalSource: "boost",
    boostSenderSide: senderIsA ? "A" : "B",
    boostEmailResults: { A: emailAResult, B: emailBResult },
    recipientA: { singleId: partyA.id, phone: partyA.phone, firstName: partyA.firstName, matchFirstName: partyB.firstName, isActive: partyA.isActive, isSeed: partyA.isSeed },
    recipientB: { singleId: partyB.id, phone: partyB.phone, firstName: partyB.firstName, matchFirstName: partyA.firstName, isActive: partyB.isActive, isSeed: partyB.isSeed },
  });
  const bothSidesReceivedAtLeastOneChannel = Boolean(emailAResult.success || smsResult.sentA)
    && Boolean(emailBResult.success || smsResult.sentB);
  if (!bothSidesReceivedAtLeastOneChannel) {
    await db.transaction(async (tx: any) => {
      await tx.update(matches).set({
        status: "pending",
        approvalTokenA: null,
        approvalTokenB: null,
        approvedByA: false,
        approvedByB: false,
        tokenAUsedAt: null,
        tokenBUsedAt: null,
        approvalExpiresAt: null,
        proposedAt: null,
        autoExplanation: null,
        notes: `${BOOST_CANDIDATE_NOTE_MARKER} הוחזר לאחר כשל מסירה טכני לפני מימוש Boost`,
        waSentAt: null,
        updatedAt: Date.now(),
      }).where(and(eq(matches.id, match.id), eq(matches.status, "proposed")));
    });
    throw new Error("boost_recipient_delivery_failed");
  }
  await db.update(matchBoostRequests).set({
    status: "approved",
    decidedAt: now,
    fulfilledAt: now,
    decisionReason: "algorithmic_boost_auto_dispatch",
    updatedAt: Date.now(),
  }).where(and(eq(matchBoostRequests.id, request.id), eq(matchBoostRequests.status, "reviewing")));
  const boostSender = senderIsA ? partyA : partyB;
  const { queuePostBoostPlusUpsell } = await import("./lifecycleEmailQueue");
  await queuePostBoostPlusUpsell({ db, sender: boostSender, requestId: request.id, now })
    .catch(error => console.error("[BoostPlusUpsell] Failed to queue:", error));
  return { success: true, requestId, matchId: match.id, status: "approved" as const, alreadySent: false };
}

export const matchBoostRouter = router({
  listReviewQueue: teamProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [];
    const requests = await db.select().from(matchBoostRequests)
      .where(inArray(matchBoostRequests.status, [...REVIEWABLE_BOOST_STATUSES]))
      .orderBy(desc(matchBoostRequests.requestedAt));

    return Promise.all(requests.map(async (request: any) => {
      const [match] = await db.select().from(matches).where(eq(matches.id, request.matchId)).limit(1);
      if (!match) return null;
      const [singleA, singleB, taskRows] = await Promise.all([
        db.select().from(singles).where(eq(singles.id, match.singleAId)).limit(1),
        db.select().from(singles).where(eq(singles.id, match.singleBId)).limit(1),
        db.select().from(crmTeamTasks).where(and(
          eq(crmTeamTasks.matchId, match.id),
          eq(crmTeamTasks.taskType, "match_review"),
          inArray(crmTeamTasks.status, ["todo", "in_progress"]),
        )).orderBy(desc(crmTeamTasks.createdAt)).limit(1),
      ]);
      const requester = request.singleId === match.singleAId ? singleA[0] : singleB[0];
      const candidate = request.singleId === match.singleAId ? singleB[0] : singleA[0];
      const profile = (single: any) => single ? ({
        id: single.id,
        firstName: single.firstName,
        lastName: single.lastName,
        gender: single.gender,
        age: single.age,
        city: single.city,
        height: single.height,
        occupation: single.occupation,
        religiosity: single.religiosity,
        dnaType: single.dnaType,
        photoUrl: single.photoUrl,
        hasKids: single.hasKids,
        wantsKids: single.wantsKids,
        about: single.about,
        partnerDescription: single.partnerDescription,
      }) : null;
      return {
        request: {
          id: request.id,
          source: request.source,
          status: request.status,
          amountAgorot: request.amountAgorot,
          requestedAt: request.requestedAt,
        },
        match: { id: match.id, status: match.status, score: Math.round(Number(match.score || 0)) },
        requester: profile(requester),
        candidate: profile(candidate),
        task: taskRows[0] ? {
          id: taskRows[0].id,
          status: taskRows[0].status,
          assignedTeamMemberId: taskRows[0].assignedTeamMemberId,
        } : null,
      };
    })).then(rows => rows.filter(Boolean));
  }),

  startReview: teamProcedure
    .input(z.object({ requestId: z.number().int().positive() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [request] = await db.select().from(matchBoostRequests)
        .where(eq(matchBoostRequests.id, input.requestId)).limit(1);
      if (!request) throw new TRPCError({ code: "NOT_FOUND", message: "בקשת הבוסט לא נמצאה" });
      if (request.status === "reviewing") return { success: true, status: "reviewing" as const };
      if (!REVIEWABLE_BOOST_STATUSES.includes(request.status as any)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "בקשת הבוסט אינה פתוחה לבדיקה" });
      }
      if (request.matchId === null) {
        throw new TRPCError({ code: "CONFLICT", message: "יש לבחור התאמת Boost לפני תחילת בדיקה" });
      }
      const reviewMatchId = request.matchId;
      const now = Date.now();
      await db.transaction(async (tx: any) => {
        await tx.update(matchBoostRequests).set({
          status: "reviewing",
          reviewStartedAt: now,
          updatedAt: now,
        }).where(eq(matchBoostRequests.id, request.id));
        await tx.update(crmTeamTasks).set({
          status: "in_progress",
          updatedAt: now,
        }).where(and(
          eq(crmTeamTasks.matchId, reviewMatchId),
          eq(crmTeamTasks.taskType, "match_review"),
          eq(crmTeamTasks.status, "todo"),
        ));
      });
      return { success: true, status: "reviewing" as const };
    }),

  inviteMember: teamProcedure
    .input(z.object({ email: z.string().email(), pilotCohort: z.string().min(2).max(100).default("pilot_2026_09") }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const normalizedEmail = normalizeEmail(input.email);
      const [single] = await db.select().from(singles)
        .where(normalizedEmailEquals(singles.email, normalizedEmail)).limit(1);
      if (!single) throw new TRPCError({ code: "NOT_FOUND", message: "לא נמצא חבר מאגר עם המייל הזה" });
      if (!single.isPaid || !single.isActive) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "אפשר להזמין רק חבר מאגר פעיל ומשלם" });
      }
      const [existing] = await db.select().from(matchBoostMemberships)
        .where(eq(matchBoostMemberships.singleId, single.id)).limit(1);
      if (hasActiveBoostConsent(existing)) {
        await db.update(matchBoostPilotInterests).set({ status: "joined", matchedSingleId: single.id, updatedAt: Date.now() })
          .where(normalizedEmailEquals(matchBoostPilotInterests.email, normalizedEmail));
        return { success: true, status: "active" as const, alreadyActive: true, singleId: single.id };
      }

      const now = Date.now();
      await db.transaction(async (tx: any) => {
        await tx.insert(matchBoostMemberships).values({
          singleId: single.id,
          status: "invited",
          algorithmicDisclosureAccepted: false,
          anonymousProfileAccepted: false,
          termsAccepted: false,
          invitedAt: now,
          source: "crm_manual",
          pilotCohort: input.pilotCohort,
          createdAt: now,
          updatedAt: now,
        }).onDuplicateKeyUpdate({ set: {
          status: "invited",
          algorithmicDisclosureAccepted: false,
          anonymousProfileAccepted: false,
          termsAccepted: false,
          invitedAt: now,
          source: "crm_manual",
          pilotCohort: input.pilotCohort,
          updatedAt: now,
        } });
        await tx.insert(matchBoostConsentEvents).values({
          singleId: single.id,
          eventType: "invited",
          algorithmicDisclosureAccepted: false,
          anonymousProfileAccepted: false,
          termsAccepted: false,
          source: "crm_manual",
          createdAt: now,
        });
        await tx.update(matchBoostPilotInterests).set({ status: "invited", matchedSingleId: single.id, updatedAt: now })
          .where(normalizedEmailEquals(matchBoostPilotInterests.email, normalizedEmail));
      });
      return {
        success: true,
        status: "invited" as const,
        alreadyActive: false,
        singleId: single.id,
        memberName: `${single.firstName} ${single.lastName || ""}`.trim(),
      };
    }),

  getMyStatus: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16) }))
    .query(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const context = await loadBoostContext(db, single);
      const creditCount = context.requests.filter(hasReusablePaidBoostCredit).length;
      const eligibility = evaluateLoadedBoostContext({ single, context });
      const profileReadiness = getBoostProfileReadiness(single);
      const latestRequest = context.requests[0] || null;
      const latestRequestMatch = latestRequest
        ? context.memberMatches.find((match: any) => match.id === latestRequest.matchId)
        : null;
      const awaitingRecipientResponse = Boolean(
        latestRequest?.status === "approved"
        && latestRequestMatch?.status === "proposed"
        && !latestRequestMatch?.returnedToPoolAt
        && !(Boolean(latestRequestMatch?.approvedByA) && Boolean(latestRequestMatch?.approvedByB)),
      );
      return {
        eligible: eligibility.eligible,
        blockers: eligibility.blockers,
        candidateCount: eligibility.candidateCount,
        topScore: eligibility.topScore,
        plusActive: eligibility.plusActive,
        plusBenefitAvailable: eligibility.plusBenefitAvailable,
        plusBenefitUsed: eligibility.plusBenefitUsed,
        anonymousCard: eligibility.topCandidate?.candidateProfile
          ? buildAnonymousBoostCard(eligibility.topCandidate.candidateProfile, eligibility.topCandidate, single)
          : null,
        options: eligibility.candidates.slice(0, MAX_BOOST_OPTIONS).flatMap((candidate: any) => candidate.candidateProfile ? [{
          matchId: candidate.id,
          card: buildAnonymousBoostCard(candidate.candidateProfile, candidate, single),
        }] : []),
        consentVersion: BOOST_CONSENT_VERSION,
        membership: context.membership ? {
          status: context.membership.status,
          active: hasActiveBoostConsent(context.membership),
          consentVersion: context.membership.consentVersion,
          consentedAt: context.membership.consentedAt,
          optedOutAt: context.membership.optedOutAt,
        } : null,
        openRequest: eligibility.openRequest ? {
          id: eligibility.openRequest.id,
          status: eligibility.openRequest.status,
          source: eligibility.openRequest.source,
          requestedAt: eligibility.openRequest.requestedAt,
        } : null,
        latestRequest: latestRequest ? {
          id: latestRequest.id,
          status: latestRequest.status,
          source: latestRequest.source,
          requestedAt: latestRequest.requestedAt,
          fulfilledAt: latestRequest.fulfilledAt,
        } : null,
        awaitingRecipientResponse,
        creditAvailable: creditCount > 0,
        creditCount,
        priceAgorot: BOOST_PRICE_AGOROT,
        paymentConfigured: true,
        profileReady: profileReadiness.ready,
        missingProfileFieldsCount: profileReadiness.missingFieldsCount,
        missingProfileFields: profileReadiness.missingFields,
      };
    }),

  refreshOptions: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16) }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const created = await ensureBoostCandidatesForSingle(db, single);
      const context = await loadBoostContext(db, single);
      const eligibility = evaluateLoadedBoostContext({ single, context });
      return {
        created,
        candidateCount: eligibility.candidateCount,
        available: eligibility.candidateCount > 0,
      };
    }),

  joinPool: publicProcedure
    .input(z.object({
      email: z.string().email(),
      token: z.string().min(16),
      algorithmicDisclosureAccepted: z.literal(true),
      anonymousProfileAccepted: z.literal(true),
      termsAccepted: z.literal(true),
    }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const [existingMembership] = await db.select().from(matchBoostMemberships)
        .where(eq(matchBoostMemberships.singleId, single.id)).limit(1);
      if (hasActiveBoostConsent(existingMembership)) {
        return { success: true, status: "active" as const, consentedAt: existingMembership.consentedAt };
      }
      if (!single.isPaid || !single.isActive) {
        throw new TRPCError({ code: "FORBIDDEN", message: "ההצטרפות פתוחה לחברי מאגר פעילים בלבד" });
      }

      const now = Date.now();
      const profileReadiness = getBoostProfileReadiness(single);
      const eligibilitySnapshot = JSON.stringify({
        paidAndActive: true,
        profileComplete: profileReadiness.profileComplete,
        scientificQuestionnaireComplete: profileReadiness.scientificQuestionnaireComplete,
        photoStored: profileReadiness.photoStored,
        consentSavedBeforeProfileCompletion: !profileReadiness.ready,
      });
      await db.transaction(async (tx: any) => {
        await tx.insert(matchBoostMemberships).values({
          singleId: single.id,
          status: "active",
          consentVersion: BOOST_CONSENT_VERSION,
          algorithmicDisclosureAccepted: true,
          anonymousProfileAccepted: true,
          termsAccepted: true,
          consentedAt: now,
          optedOutAt: null,
          source: "personal_area",
          pilotCohort: "open_members_2026_09",
          eligibleAt: profileReadiness.ready ? now : null,
          eligibilitySnapshot,
          lastActiveAt: now,
          createdAt: now,
          updatedAt: now,
        }).onDuplicateKeyUpdate({ set: {
          status: "active",
          consentVersion: BOOST_CONSENT_VERSION,
          algorithmicDisclosureAccepted: true,
          anonymousProfileAccepted: true,
          termsAccepted: true,
          consentedAt: now,
          optedOutAt: null,
          source: "personal_area",
          pilotCohort: "open_members_2026_09",
          eligibleAt: profileReadiness.ready ? now : null,
          eligibilitySnapshot,
          lastActiveAt: now,
          updatedAt: now,
        } });
        await tx.insert(matchBoostConsentEvents).values({
          singleId: single.id,
          eventType: existingMembership?.status === "active" ? "consent_updated" : "opted_in",
          consentVersion: BOOST_CONSENT_VERSION,
          algorithmicDisclosureAccepted: true,
          anonymousProfileAccepted: true,
          termsAccepted: true,
          source: "personal_area",
          createdAt: now,
        });
        await tx.update(matchBoostPilotInterests).set({ status: "joined", matchedSingleId: single.id, updatedAt: now })
          .where(or(
            eq(matchBoostPilotInterests.matchedSingleId, single.id),
            normalizedEmailEquals(matchBoostPilotInterests.email, single.email || ""),
          ));
      });
      return { success: true, status: "active" as const, consentedAt: now };
    }),

  leavePool: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16) }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const now = Date.now();
      await db.transaction(async (tx: any) => {
        await tx.update(matchBoostMemberships).set({
          status: "opted_out",
          algorithmicDisclosureAccepted: false,
          anonymousProfileAccepted: false,
          termsAccepted: false,
          optedOutAt: now,
          updatedAt: now,
        }).where(eq(matchBoostMemberships.singleId, single.id));
        await tx.insert(matchBoostConsentEvents).values({
          singleId: single.id,
          eventType: "opted_out",
          consentVersion: BOOST_CONSENT_VERSION,
          algorithmicDisclosureAccepted: false,
          anonymousProfileAccepted: false,
          termsAccepted: false,
          source: "personal_area",
          createdAt: now,
        });
        await tx.update(matchBoostPilotInterests).set({ status: "declined", matchedSingleId: single.id, updatedAt: now })
          .where(or(
            eq(matchBoostPilotInterests.matchedSingleId, single.id),
            normalizedEmailEquals(matchBoostPilotInterests.email, single.email || ""),
          ));
      });
      return { success: true, status: "opted_out" as const, optedOutAt: now };
    }),

  redeemPlusBoost: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16), matchId: z.number().int().positive().optional(), entryChannel: z.enum(["email", "personal_area", "other", "unknown"]).optional() }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const context = await loadBoostContext(db, single);
      const eligibility = evaluateLoadedBoostContext({ single, context });
      if (!eligibility.plusActive || !eligibility.plusBenefitAvailable) {
        throw new TRPCError({ code: "FORBIDDEN", message: "לא נמצאה הטבת בוסט זמינה במחזור Plus הנוכחי" });
      }
      const selectedCandidate = input.matchId
        ? eligibility.candidates.find((candidate: any) => candidate.id === input.matchId)
        : eligibility.topCandidate;
      if (!eligibility.eligible || !selectedCandidate || !isBoostCandidate(selectedCandidate)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: eligibility.blockers[0] || "הבוסט אינו זמין כרגע" });
      }

      const now = Date.now();
      const cycleStart = getPlusBoostCycle(context.plusMember, now).cycleStart;
      const idempotencyKey = `plus:${single.id}:${cycleStart}`;
      const dispatchWithFailureRelease = async (requestId: number) => {
        try {
          return await dispatchAlgorithmicBoostProposal(db, requestId);
        } catch (error: any) {
          if (String(error?.message || "") === "boost_recipient_delivery_failed" || error?.code === "CONFLICT") {
            const failedAt = Date.now();
            await db.update(matchBoostRequests).set({
              status: "cancelled",
              decidedAt: failedAt,
              decisionReason: "plus_boost_delivery_failed_retry_available",
              updatedAt: failedAt,
            }).where(eq(matchBoostRequests.id, requestId));
          }
          throw error;
        }
      };
      try {
        const requestId = await db.transaction(async (tx: any) => {
          const [insertResult] = await tx.insert(matchBoostRequests).values({
            singleId: single.id,
            matchId: selectedCandidate.id,
            source: "plus_included",
            entryChannel: input.entryChannel || "unknown",
            status: "queued",
            amountAgorot: 0,
            idempotencyKey,
            plusBillingCycleStartedAt: cycleStart,
            requestedAt: now,
            expiresAt: now + 7 * DAY_MS,
            createdAt: now,
            updatedAt: now,
          });
          const insertedId = Number((insertResult as any).insertId || 0);
          return insertedId;
        });
        return await dispatchWithFailureRelease(requestId);
      } catch (error: any) {
        if (isDuplicateBoostRequestError(error)) {
          const [existing] = await db.select().from(matchBoostRequests)
            .where(eq(matchBoostRequests.idempotencyKey, idempotencyKey)).limit(1);
          if (!existing) throw new TRPCError({ code: "CONFLICT", message: "הבקשה כבר נרשמה. יש לרענן את האזור האישי לפני ניסיון נוסף." });
          if (existing.fulfilledAt) {
            throw new TRPCError({ code: "FORBIDDEN", message: "ה־Boost הכלול ב־Plus כבר נשלח במחזור הנוכחי. אפשר לשלוח Boost נוסף בתשלום." });
          }
          if (existing.status === "cancelled" && !existing.fulfilledAt) {
            const updateResult = await db.update(matchBoostRequests).set({
              matchId: selectedCandidate.id,
              status: "queued",
              requestedAt: now,
              reviewStartedAt: null,
              decidedAt: null,
              entryChannel: input.entryChannel || "unknown",
              decisionReason: "plus_boost_retry_after_delivery_failure",
              expiresAt: now + 7 * DAY_MS,
              updatedAt: now,
            }).where(and(eq(matchBoostRequests.id, existing.id), eq(matchBoostRequests.status, "cancelled"), isNull(matchBoostRequests.fulfilledAt)));
            const updated = Number((Array.isArray(updateResult) ? updateResult[0] : updateResult)?.affectedRows || 0);
            if (!updated) throw new TRPCError({ code: "CONFLICT", message: "הבקשה כבר מטופלת. יש לרענן את האזור האישי." });
            return await dispatchWithFailureRelease(existing.id);
          }
          throw new TRPCError({ code: "CONFLICT", message: "הבקשה הקודמת כבר טופלה או עדיין בתהליך. יש לרענן את האזור האישי." });
        }
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא הצלחנו לפתוח את בקשת ה־Boost כרגע. לא בוצע חיוב; נסו שוב מאוחר יותר.", cause: error });
      }
    }),

  redeemPaidCredit: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16), matchId: z.number().int().positive().optional(), entryChannel: z.enum(["email", "personal_area", "other", "unknown"]).optional() }))
    .mutation(async ({ input }) => {
      const { db, single } = await getVerifiedSingle(input.email, input.token);
      const context = await loadBoostContext(db, single);
      const credit = context.requests.find(hasReusablePaidBoostCredit);
      if (!credit) throw new TRPCError({ code: "NOT_FOUND", message: "לא נמצא קרדיט Boost זמין" });

      const eligibility = evaluateBoostEligibility({
        single,
        memberMatches: context.memberMatches,
        plusMember: context.plusMember,
        membership: context.membership,
        boostRequests: context.requests.filter((request: any) => request.id !== credit.id),
      });
      const selectedCandidate = input.matchId
        ? eligibility.candidates.find((candidate: any) => candidate.id === input.matchId)
        : eligibility.topCandidate;
      if (!eligibility.eligible || !selectedCandidate || !isBoostCandidate(selectedCandidate)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: eligibility.blockers[0] || "אין כרגע התאמה זמינה למימוש הקרדיט" });
      }

      const now = Date.now();
      const claimResult = await db.update(matchBoostRequests).set({
        matchId: selectedCandidate.id,
        status: "queued",
        requestedAt: now,
        entryChannel: input.entryChannel || "unknown",
        decisionReason: "boost_credit_redeemed",
        updatedAt: now,
      }).where(and(eq(matchBoostRequests.id, credit.id), eq(matchBoostRequests.status, "refunded")));
      const claimedRows = Number((Array.isArray(claimResult) ? claimResult[0] : claimResult)?.affectedRows || 0);
      if (claimedRows !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "הקרדיט כבר ממומש או בטיפול. יש לרענן את האזור האישי." });
      }
      try {
        return await dispatchAlgorithmicBoostProposal(db, credit.id);
      } catch (error: any) {
        const [current] = await db.select().from(matchBoostRequests).where(eq(matchBoostRequests.id, credit.id)).limit(1);
        if (current?.status !== "approved") {
          await db.update(matchBoostRequests).set({
            status: "refunded",
            decisionReason: `boost_credit_available:${String(error?.message || "candidate_unavailable").slice(0, 700)}`,
            updatedAt: Date.now(),
          }).where(eq(matchBoostRequests.id, credit.id));
        }
        throw error;
      }
    }),

  startPaidBoost: publicProcedure
    .input(z.object({ email: z.string().email(), token: z.string().min(16), termsAccepted: z.literal(true), matchId: z.number().int().positive().optional(), entryChannel: z.enum(["email", "personal_area", "other", "unknown"]).optional() }))
    .mutation(async ({ input }) => {
      const prepared = await preparePaidBoostCheckout(input);
      return { configured: true, requestId: prepared.requestId, amountAgorot: BOOST_PRICE_AGOROT, product: "match_boost" as const };
    }),
});
