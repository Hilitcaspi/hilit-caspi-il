import { inArray, or } from "drizzle-orm";
import { matches, matchmakingAnswers, singles, type Match, type Single } from "../drizzle/schema";
import { getMatchAvailability } from "../shared/matchAvailability";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { BOOST_CANDIDATE_NOTE_MARKER } from "../shared/boostScorePolicy";
import { getWaitingProfileCompleteness } from "../shared/waitingProfileCompleteness";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import { computeFullScore, passesHardFilters } from "./compatibility";
import { matchAvailabilityColumns, type AvailabilityMatchRow } from "./matchAvailabilityQueries";
import { readRegularReviewInterests } from "./regularReviewInterest";
import { hasRegularMatchingAccess } from "./regularMatchingEligibility";

export const REGULAR_REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REVIEW_CANDIDATES = 2;
const POTENTIAL_LABEL = "פוטנציאל לפי השאלונים" as const;

export type PersonalDashboardReviewCandidate = {
  matchId: number;
  kind: "initial";
  potentialLabel: typeof POTENTIAL_LABEL;
  createdAt: number;
  interested: boolean;
  interestAt: number | null;
};
export type PersonalDashboardReviewState = {
  reason: "available" | "active_proposal" | "active_connection" | "profile_incomplete" | "none";
  /** Only the number actually shown, never the size of the internal pool. */
  availableCount?: number;
};
export type PersonalDashboardReview = {
  reviewCandidates: PersonalDashboardReviewCandidate[];
  reviewState: PersonalDashboardReviewState;
};

function createdTime(match: Match): number {
  const value = match.createdAt instanceof Date ? match.createdAt.getTime() : Number(match.createdAt);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Preserve canonical legacy IL access; never admit a foreign, seed, inactive or unpaid profile. */
export function isPersonalDashboardReviewProfileEligible(profile: Single): boolean {
  return hasRegularMatchingAccess(profile)
    && (profile.market === "il" || profile.market == null) && (profile.country === "IL" || profile.country == null)
    && (profile.gender === "female" || profile.gender === "male")
    && getWaitingProfileCompleteness(profile).isComplete;
}

/** A draft is an initial possibility, not evidence of sending or human review. */
export function isInitialRegularReviewDraft(match: Match, singleId: number, now: number): boolean {
  const createdAt = createdTime(match);
  return (match.singleAId === singleId || match.singleBId === singleId)
    && Number.isSafeInteger(match.id) && match.id > 0
    && Number.isSafeInteger(match.singleAId) && match.singleAId > 0
    && Number.isSafeInteger(match.singleBId) && match.singleBId > 0 && match.singleAId !== match.singleBId
    && match.status === "pending" && !wasMatchProposalSent(match)
    && !match.ownerApprovalToken && !match.ownerApprovedAt
    && !match.matchedAt && !match.contactRevealedAt
    && !match.singleAConsent && !match.singleBConsent
    && !match.singleAConsentAt && !match.singleBConsentAt
    && match.returnedToPoolAt == null && match.matchDetailStatus == null
    && !String(match.notes || "").includes(BOOST_CANDIDATE_NOTE_MARKER)
    && !String(match.notes || "").includes("[BOOST_SENT]")
    && !String(match.autoExplanation || "").startsWith("[BOOST]")
    && createdAt > 0 && createdAt >= now - REGULAR_REVIEW_WINDOW_MS && createdAt <= now
    && !(typeof match.approvalExpiresAt === "number" && match.approvalExpiresAt > 0 && now >= match.approvalExpiresAt);
}

/** Pure policy: all blockers, current profile/answers, and scoring share one clock. */
export function selectPersonalDashboardReviewCandidates(input: {
  profile: Single;
  rows: Match[];
  profiles: Map<number, Single>;
  answers: Map<number, MatchAnswer[]>;
  blockers: AvailabilityMatchRow[];
  now: number;
  interests?: Map<string, number>;
  score?: typeof computeFullScore;
  hardFilters?: typeof passesHardFilters;
}): PersonalDashboardReview {
  const { profile, rows, profiles, answers, blockers, now } = input;
  const blocked = new Map<number, "active_proposal" | "active_connection">();
  for (const row of blockers) {
    const availability = getMatchAvailability(row, now);
    if (!availability.blocksNewMatch) continue;
    const reason = availability.reason === "active_connection" ? "active_connection" : "active_proposal";
    for (const id of [row.singleAId, row.singleBId]) {
      if (blocked.get(id) !== "active_connection") blocked.set(id, reason);
    }
  }
  const ownReason = blocked.get(profile.id);
  if (ownReason) return { reviewCandidates: [], reviewState: { reason: ownReason } };
  if (!getWaitingProfileCompleteness(profile).isComplete) {
    return { reviewCandidates: [], reviewState: { reason: "profile_incomplete" } };
  }
  if (!isPersonalDashboardReviewProfileEligible(profile)) {
    return { reviewCandidates: [], reviewState: { reason: "none" } };
  }
  const score = input.score ?? computeFullScore;
  const hardFilters = input.hardFilters ?? passesHardFilters;
  const eligible: Array<{ match: Match; score: number; createdAt: number; otherId: number }> = [];
  for (const match of rows) {
    if (!isInitialRegularReviewDraft(match, profile.id, now)) continue;
    const otherId = match.singleAId === profile.id ? match.singleBId : match.singleAId;
    const other = profiles.get(otherId);
    if (!other || !isPersonalDashboardReviewProfileEligible(other) || blocked.has(otherId)) continue;
    const a = match.singleAId === profile.id ? profile : other;
    const b = match.singleBId === profile.id ? profile : other;
    const answersA = answers.get(a.id), answersB = answers.get(b.id);
    if (!answersA?.length || !answersB?.length || !hardFilters(a, b).pass) continue;
    const freshScore = score(a, b, answersA, answersB).total;
    if (!Number.isFinite(freshScore) || freshScore < 80 || freshScore > 100) continue;
    eligible.push({ match, score: freshScore, createdAt: createdTime(match), otherId });
  }
  eligible.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt || b.match.id - a.match.id);
  const seenMatches = new Set<number>(), seenPeople = new Set<number>();
  const reviewCandidates: PersonalDashboardReviewCandidate[] = [];
  for (const item of eligible) {
    if (seenMatches.has(item.match.id) || seenPeople.has(item.otherId)) continue;
    seenMatches.add(item.match.id); seenPeople.add(item.otherId);
    const savedAt = input.interests?.get(`${item.match.id}:${profile.id}`);
    const interestAt = typeof savedAt === "number" && Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null;
    reviewCandidates.push({ matchId: item.match.id, kind: "initial", potentialLabel: POTENTIAL_LABEL,
      createdAt: item.createdAt, interested: interestAt !== null, interestAt });
    if (reviewCandidates.length === MAX_REVIEW_CANDIDATES) break;
  }
  return { reviewCandidates, reviewState: reviewCandidates.length
    ? { reason: "available", availableCount: reviewCandidates.length } : { reason: "none" } };
}

function parseAnswers(value: string): MatchAnswer[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.some(answer => !answer || typeof answer !== "object"
      || typeof answer.qId !== "string"
      || !(typeof answer.myAnswer === "number" && Number.isFinite(answer.myAnswer)
        || Array.isArray(answer.myAnswer) && answer.myAnswer.length > 0
          && answer.myAnswer.every((rank: unknown) => typeof rank === "number" && Number.isFinite(rank)))
      || ![0, 1, 2].includes(answer.importance))) return null;
    return parsed as MatchAnswer[];
  } catch { return null; }
}

/** Read-only batched inputs. Never query opponents or blockers once per candidate. */
export async function loadPersonalDashboardReviewCandidates(
  db: any, profile: Single, rows: Match[], now: number,
): Promise<PersonalDashboardReview> {
  const drafts = rows.filter(row => isInitialRegularReviewDraft(row, profile.id, now));
  const otherIds = Array.from(new Set(drafts.map(row => row.singleAId === profile.id ? row.singleBId : row.singleAId)));
  const participantIds = [profile.id, ...otherIds];
  // All lifecycles involving either party are checked; no newest-row or history limit.
  const [otherProfiles, answerRows, blockers]: [Single[], Array<{ singleId: number; answersJson: string }>, AvailabilityMatchRow[]] = await Promise.all([
    otherIds.length ? db.select().from(singles).where(inArray(singles.id, otherIds)) : Promise.resolve([]),
    drafts.length ? db.select({ singleId: matchmakingAnswers.singleId, answersJson: matchmakingAnswers.answersJson })
      .from(matchmakingAnswers).where(inArray(matchmakingAnswers.singleId, participantIds)) : Promise.resolve([]),
    db.select(matchAvailabilityColumns).from(matches).where(or(
      inArray(matches.singleAId, participantIds), inArray(matches.singleBId, participantIds),
    )),
  ]);
  const answers = new Map<number, MatchAnswer[]>();
  for (const row of answerRows) {
    const parsed = parseAnswers(row.answersJson);
    if (parsed) answers.set(row.singleId, parsed);
  }
  const result = selectPersonalDashboardReviewCandidates({ profile, rows: drafts,
    profiles: new Map(otherProfiles.map(person => [person.id, person])), answers, blockers, now });
  if (!result.reviewCandidates.length) return result;
  // Read only this participant's visible two signals; never return another person's interest.
  const interests = await readRegularReviewInterests(db, result.reviewCandidates.map(candidate => ({ matchId: candidate.matchId, singleId: profile.id })));
  return { ...result, reviewCandidates: result.reviewCandidates.map(candidate => {
    const interestAt = interests.get(`${candidate.matchId}:${profile.id}`) ?? null;
    return { ...candidate, interested: interestAt !== null, interestAt };
  }) };
}
