import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { matchDeliveryEvents, matches, matchmakingAnswers, singles, type Match, type Single } from "../drizzle/schema";
import { MATCH_QUESTIONS } from "../client/src/lib/matchmakingQuestions";
import { getMatchAvailability } from "../shared/matchAvailability";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { BOOST_CANDIDATE_NOTE_MARKER } from "../shared/boostScorePolicy";
import { getWaitingProfileCompleteness } from "../shared/waitingProfileCompleteness";
import { INITIAL_REVIEW_POTENTIAL_LABEL, INITIAL_REVIEW_REF_PATTERN, type InitialReview, type InitialReviewCandidate, type InitialReviewState } from "../shared/initialReviewCandidates";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import { computeFullScore, getStrictMatchEligibility, passesHardFilters } from "./compatibility";
import { matchAvailabilityColumns, type AvailabilityMatchRow } from "./matchAvailabilityQueries";
import { readRegularReviewInterests } from "./regularReviewInterest";
import { readInitialReviewInterests, persistInitialReviewInterest } from "./initialReviewInterest";
import { hasRegularMatchingAccess, regularMatchingAccessSql } from "./regularMatchingEligibility";
import { initialReviewCandidateRef } from "./initialReviewReference";
export { initialReviewCandidateRef } from "./initialReviewReference";

export { INITIAL_REVIEW_REF_PATTERN };
export type PersonalDashboardReviewCandidate = InitialReviewCandidate;
export type PersonalDashboardReviewState = InitialReviewState;
export type PersonalDashboardReview = InitialReview;
/** Kept for callers documenting the removed recency gate; eligibility no longer depends on this window. */
export const REGULAR_REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_REVIEW_CANDIDATES = 3;
const MAX_CORPUS_PROFILES = 10_000;
const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
function createdTime(match: Pick<Match, "createdAt">): number {
  const value = match.createdAt instanceof Date ? match.createdAt.getTime() : Number(match.createdAt);
  return Number.isFinite(value) && value > 0 ? value : 0;
}
/** Preserve canonical legacy IL access; never admit foreign, seed, inactive or unpaid profiles. */
export function isPersonalDashboardReviewProfileEligible(profile: Single): boolean {
  return validId(profile.id) && hasRegularMatchingAccess(profile)
    && (profile.market === "il" || profile.market == null) && (profile.country === "IL" || profile.country == null)
    && (profile.gender === "female" || profile.gender === "male") && getWaitingProfileCompleteness(profile).isComplete;
}
/** Clean old drafts remain useful context, but never determine whether discovery is allowed. */
export function isInitialRegularReviewDraft(match: Match, singleId: number, now: number): boolean {
  const createdAt = createdTime(match);
  return (match.singleAId === singleId || match.singleBId === singleId)
    && validId(match.id) && validId(match.singleAId) && validId(match.singleBId) && match.singleAId !== match.singleBId
    && match.status === "pending" && !wasMatchProposalSent(match)
    && !match.ownerApprovalToken && !match.ownerApprovedAt && !match.matchedAt && !match.contactRevealedAt
    && !match.singleAConsent && !match.singleBConsent && !match.singleAConsentAt && !match.singleBConsentAt
    && match.returnedToPoolAt == null && match.matchDetailStatus == null
    && !String(match.notes || "").includes(BOOST_CANDIDATE_NOTE_MARKER)
    && !String(match.notes || "").includes("[BOOST_SENT]") && !String(match.autoExplanation || "").startsWith("[BOOST]")
    && createdAt > 0 && createdAt <= now
    && !(typeof match.approvalExpiresAt === "number" && match.approvalExpiresAt > 0 && now >= match.approvalExpiresAt);
}
const questionOptions = new Map(MATCH_QUESTIONS.map(question => [question.id, question]));
/** Fail closed on malformed CURRENT rows; never salvage invalid answers or fall back to an old row. */
export function parseInitialReviewAnswers(value: unknown): MatchAnswer[] | null {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > MATCH_QUESTIONS.length) return null;
    const seen = new Set<string>();
    for (const answer of parsed) {
      if (!answer || typeof answer !== "object" || typeof answer.qId !== "string" || seen.has(answer.qId)) return null;
      const question = questionOptions.get(answer.qId);
      if (!question || ![0, 1, 2].includes(answer.importance)) return null;
      const count = question.options.length;
      const validOption = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < count;
      // Historic single-valued versions remain valid. Rankings must be real distinct option indices.
      if (!(validOption(answer.myAnswer) || question.type === "rankTop3" && Array.isArray(answer.myAnswer) && answer.myAnswer.length > 0
        && answer.myAnswer.length <= 3 && new Set(answer.myAnswer).size === answer.myAnswer.length && answer.myAnswer.every(validOption))) return null;
      seen.add(answer.qId);
    }
    return parsed as MatchAnswer[];
  } catch { return null; }
}
type PolicyInput = {
  profile: Single; rows: Match[]; profiles: Map<number, Single>; answers: Map<number, MatchAnswer[]>;
  blockers: AvailabilityMatchRow[]; now: number; sentMatchIds?: Set<number>; interests?: Map<string, number>;
  score?: typeof computeFullScore; hardFilters?: typeof passesHardFilters;
};
/** Current scoring over real profiles. No inserts, generation, cached scores or minimum-fill fallback. */
export function selectPersonalDashboardReviewCandidates(input: PolicyInput): InitialReview {
  const { profile, profiles, answers, blockers, now } = input;
  const empty = (reason: InitialReviewState["reason"]): InitialReview => ({ reviewCandidates: [], reviewState: { reason } });
  if (!profile.isActive) return empty("profile_paused");
  const blocked = new Map<number, "active_proposal" | "active_connection">();
  for (const row of blockers) {
    const availability = getMatchAvailability(row, now);
    if (!availability.blocksNewMatch) continue;
    const reason = availability.reason === "active_connection" ? "active_connection" : "active_proposal";
    for (const id of [row.singleAId, row.singleBId]) if (blocked.get(id) !== "active_connection") blocked.set(id, reason);
  }
  const ownReason = blocked.get(profile.id);
  if (ownReason) return empty(ownReason);
  if (!getWaitingProfileCompleteness(profile).isComplete) return empty("profile_incomplete");
  if (!isPersonalDashboardReviewProfileEligible(profile)) return empty("none");
  const ownAnswers = parseInitialReviewAnswers(answers.get(profile.id));
  if (!ownAnswers) return empty("profile_incomplete");
  const suppressed = new Set<number>();
  const drafts = new Map<number, Match>();
  for (const row of input.rows) {
    if (row.singleAId !== profile.id && row.singleBId !== profile.id) continue;
    const otherId = row.singleAId === profile.id ? row.singleBId : row.singleAId;
    // A clean newer row must never hide a previously sent, declined, ended or reserved pair.
    if (!isInitialRegularReviewDraft(row, profile.id, now) || input.sentMatchIds?.has(row.id)) suppressed.add(otherId);
    else {
      const previous = drafts.get(otherId);
      if (!previous || createdTime(row) > createdTime(previous) || createdTime(row) === createdTime(previous) && row.id > previous.id) drafts.set(otherId, row);
    }
  }
  const scored: Array<{ otherId: number; score: number; draft?: Match }> = [];
  for (const [otherId, other] of Array.from(profiles.entries())) {
    if (otherId !== other.id || otherId === profile.id || suppressed.has(otherId) || blocked.has(otherId)
      || !isPersonalDashboardReviewProfileEligible(other)) continue;
    const theirAnswers = parseInitialReviewAnswers(answers.get(otherId));
    if (!theirAnswers || !(input.hardFilters ?? passesHardFilters)(profile, other).pass
      || !getStrictMatchEligibility(profile, other, ownAnswers, theirAnswers).pass) continue;
    const freshScore = (input.score ?? computeFullScore)(profile, other, ownAnswers, theirAnswers).total;
    if (Number.isFinite(freshScore) && freshScore >= 80 && freshScore <= 100) scored.push({ otherId, score: freshScore, draft: drafts.get(otherId) });
  }
  scored.sort((a, b) => b.score - a.score || createdTime(b.draft ?? { createdAt: null }) - createdTime(a.draft ?? { createdAt: null }) || a.otherId - b.otherId);
  const reviewCandidates = scored.slice(0, MAX_REVIEW_CANDIDATES).map(({ otherId }) => {
    const candidateRef = initialReviewCandidateRef(profile.id, otherId);
    const savedAt = input.interests?.get(candidateRef);
    const interestAt = typeof savedAt === "number" && Number.isSafeInteger(savedAt) && savedAt > 0 && savedAt <= now ? savedAt : null;
    return { candidateRef, kind: "initial" as const, potentialLabel: INITIAL_REVIEW_POTENTIAL_LABEL, interested: interestAt !== null, interestAt };
  });
  return { reviewCandidates, reviewState: reviewCandidates.length ? { reason: "available", availableCount: reviewCandidates.length } : { reason: "none" } };
}
/** Only eligibility/scoring columns; no names, contacts, access tokens, photos of another person in the DTO. */
export const initialReviewProfileColumns = {
  id: singles.id, gender: singles.gender, seekingGender: singles.seekingGender, age: singles.age, height: singles.height,
  city: singles.city, occupation: singles.occupation, about: singles.about, partnerDescription: singles.partnerDescription,
  education: singles.education, religiosity: singles.religiosity, religiosityOrigin: singles.religiosityOrigin,
  dnaType: singles.dnaType, photoUrl: singles.photoUrl, questionnaireCompletedAt: singles.questionnaireCompletedAt,
  isActive: singles.isActive, isPaid: singles.isPaid, isSeed: singles.isSeed, market: singles.market, country: singles.country,
  consentMatchmaking: singles.consentMatchmaking, consentDataSharing: singles.consentDataSharing,
  createdAt: singles.createdAt, subscriptionCancelledAt: singles.subscriptionCancelledAt,
  maritalStatus: singles.maritalStatus, hasKids: singles.hasKids, numKids: singles.numKids, wantsKids: singles.wantsKids,
  openToPartnerWithKids: singles.openToPartnerWithKids, acceptsKids: singles.acceptsKids, kidsInvolvement: singles.kidsInvolvement,
  relationshipPace: singles.relationshipPace, hasPets: singles.hasPets, acceptsPets: singles.acceptsPets,
  minAgePreference: singles.minAgePreference, maxAgePreference: singles.maxAgePreference,
  minHeightPreference: singles.minHeightPreference, maxHeightPreference: singles.maxHeightPreference,
  religiosityPreference: singles.religiosityPreference, locationPreference: singles.locationPreference,
  smokingStatus: singles.smokingStatus, smokingPreference: singles.smokingPreference, interests: singles.interests,
};
const reviewLifecycleColumns = { ...matchAvailabilityColumns, ownerApprovalToken: matches.ownerApprovalToken, autoExplanation: matches.autoExplanation };
/** Fixed batched SELECTs, complete relevant lifecycle history. Never DB-per-candidate or ensure/generation. */
export async function loadPersonalDashboardReviewCandidates(db: any, profile: Single, _rows: Match[], now: number): Promise<InitialReview> {
  if (!profile.isActive) return { reviewCandidates: [], reviewState: { reason: "profile_paused" } };
  const seeking = !profile.seekingGender || profile.seekingGender === "any" ? profile.gender === "female" ? "male" : "female" : profile.seekingGender;
  const corpus: Single[] = await db.select(initialReviewProfileColumns).from(singles).where(and(
    regularMatchingAccessSql(), or(eq(singles.market, "il"), isNull(singles.market)),
    or(eq(singles.country, "IL"), isNull(singles.country)), eq(singles.gender, seeking), ne(singles.id, profile.id),
  )).limit(MAX_CORPUS_PROFILES + 1);
  // Resource bound is explicit failure, never a silently partial/empty result or a lowered eligibility gate.
  if (corpus.length > MAX_CORPUS_PROFILES) throw new Error("Review unavailable");
  const profiles = new Map(corpus.filter(isPersonalDashboardReviewProfileEligible).map(person => [person.id, person]));
  const ids = [profile.id, ...Array.from(profiles.keys())];
  const [answerRows, lifecycles]: [Array<{ singleId: number; answersJson: string }>, Match[]] = await Promise.all([
    db.select({ singleId: matchmakingAnswers.singleId, answersJson: matchmakingAnswers.answersJson }).from(matchmakingAnswers)
      .where(inArray(matchmakingAnswers.singleId, ids)).orderBy(desc(matchmakingAnswers.updatedAt), desc(matchmakingAnswers.completedAt), desc(matchmakingAnswers.id)),
    db.select(reviewLifecycleColumns).from(matches).where(or(inArray(matches.singleAId, ids), inArray(matches.singleBId, ids))),
  ]);
  const ownRows = lifecycles.filter(row => row.singleAId === profile.id || row.singleBId === profile.id);
  const deliveries: Array<{ matchId: number }> = ownRows.length ? await db.select({ matchId: matchDeliveryEvents.matchId }).from(matchDeliveryEvents)
    .where(and(inArray(matchDeliveryEvents.matchId, ownRows.map(row => row.id)), eq(matchDeliveryEvents.status, "accepted"))) : [];
  const answers = new Map<number, MatchAnswer[]>();
  for (const row of answerRows) if (!answers.has(row.singleId)) answers.set(row.singleId, parseInitialReviewAnswers(row.answersJson) ?? []);
  const result = selectPersonalDashboardReviewCandidates({ profile, rows: ownRows, profiles, answers, blockers: lifecycles, now, sentMatchIds: new Set(deliveries.map(row => row.matchId)) });
  if (!result.reviewCandidates.length) return result;
  const refs = result.reviewCandidates.map(candidate => candidate.candidateRef);
  const interests = await readInitialReviewInterests(db, profile.id, refs, now);
  // Preserve genuine legacy owner-only interest bits for visible clean stored drafts, without revealing their IDs.
  const legacyByRef = new Map<string, Match>();
  for (const row of ownRows) {
    if (!isInitialRegularReviewDraft(row, profile.id, now)) continue;
    const ref = initialReviewCandidateRef(profile.id, row.singleAId === profile.id ? row.singleBId : row.singleAId);
    if (!refs.includes(ref)) continue;
    const previous = legacyByRef.get(ref);
    if (!previous || createdTime(row) > createdTime(previous) || createdTime(row) === createdTime(previous) && row.id > previous.id) legacyByRef.set(ref, row);
  }
  const legacyPairs = Array.from(legacyByRef.values(), row => ({ matchId: row.id, singleId: profile.id }));
  const legacyInterests = legacyPairs.length ? await readRegularReviewInterests(db, legacyPairs) : new Map<string, number>();
  for (const row of ownRows) {
    if (!isInitialRegularReviewDraft(row, profile.id, now)) continue;
    const savedAt = legacyInterests.get(`${row.id}:${profile.id}`);
    if (typeof savedAt !== "number" || !Number.isSafeInteger(savedAt) || savedAt <= 0 || savedAt > now) continue;
    const ref = initialReviewCandidateRef(profile.id, row.singleAId === profile.id ? row.singleBId : row.singleAId);
    if (refs.includes(ref)) interests.set(ref, Math.min(interests.get(ref) ?? savedAt, savedAt));
  }
  return { ...result, reviewCandidates: result.reviewCandidates.map(candidate => {
    const interestAt = interests.get(candidate.candidateRef) ?? null;
    return { ...candidate, interested: interestAt !== null, interestAt };
  }) };
}
/** Call only AFTER exact email/questionnaire-token ownership proof. Never authority to send/approve/reserve. */
export async function savePersonalDashboardReviewInterest(db: any, profile: Single, candidateRef: string, now: number) {
  if (!INITIAL_REVIEW_REF_PATTERN.test(candidateRef)) throw new Error("STALE");
  const current = await loadPersonalDashboardReviewCandidates(db, profile, [], now);
  const candidate = current.reviewCandidates.find(item => item.candidateRef === candidateRef);
  if (!candidate) throw new Error("STALE");
  if (candidate.interested && candidate.interestAt !== null) return { createdAt: candidate.interestAt, alreadyInterested: true };
  return persistInitialReviewInterest(db, profile.id, candidateRef, now);
}
