import { TRPCError } from "@trpc/server";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { matchBoostRequests, matchDeliveryEvents, matches, personalMatchmakingAssignments, personalMatchmakingExternalProposals, personalMatchmakingPurchases, personalMatchmakingSavedCandidates, singles, type Match, type MatchDeliveryEvent, type PersonalMatchmakingAssignment, type PersonalMatchmakingExternalProposal, type PersonalMatchmakingPurchase, type PersonalMatchmakingSavedCandidate } from "../drizzle/schema";
import { getDb } from "./db";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import type { PersonalMatchmakingPurchaseView } from "../shared/personalMatchmakingLaunch";
import { externalProposalCandidateKey, externalProposalCountsTowardTarget, externalProposalView, normalizeExternalProposalPhone } from "./personalMatchmakingExternal";
import { savedCandidateCountsTowardTarget } from "./personalMatchmakingCandidates";
import { clickGoldAssignmentSentAt, clickGoldCounterpart, retrospectiveClickGoldAssignedAt } from "../shared/clickGoldTracking";

export type PersonalCandidateIdentity = { id: number; candidateName: string; phone: string | null };
type ProgressOptions = { includeExternalDetails?: boolean; now?: number; savedCandidates?: PersonalMatchmakingSavedCandidate[]; candidateIdentities?: PersonalCandidateIdentity[] };

/** Same-name fallback is permitted only if at least one phone is unknown. */
function samePerson(a: { candidateName: string; phone: string | null }, b: { candidateName: string; phone: string | null }) {
  const phoneA = normalizeExternalProposalPhone(a.phone || ""), phoneB = normalizeExternalProposalPhone(b.phone || "");
  return phoneA && phoneB
    ? externalProposalCandidateKey({ candidateName: a.candidateName, phone: phoneA }) === externalProposalCandidateKey({ candidateName: b.candidateName, phone: phoneB })
    : externalProposalCandidateKey({ candidateName: a.candidateName, phone: "" }) === externalProposalCandidateKey({ candidateName: b.candidateName, phone: "" });
}

export function canAssignPersonalProposal(purchase: PersonalMatchmakingPurchase, match: Match, hasBoost: boolean, hasPriorDelivery: boolean, now = Date.now()) {
  if (!purchase.singleId || !purchase.meetingAt || purchase.meetingAt > now || !["active", "continuing"].includes(purchase.status)) return false;
  if (match.singleAId !== purchase.singleId && match.singleBId !== purchase.singleId) return false;
  return match.status === "pending" && !match.returnedToPoolAt && !hasBoost && !hasPriorDelivery &&
    !String(match.autoExplanation || "").includes("[BOOST]") && !String(match.notes || "").includes("[BOOST") && !wasMatchProposalSent(match);
}

/** Union of proved recipient deliveries and explicit staff manual declarations.
 * Saving potential/archived candidates is never delivery or target progress. */
export function personalProposalProgress(purchase: PersonalMatchmakingPurchase, assignments: PersonalMatchmakingAssignment[], matchRows: Match[], events: MatchDeliveryEvent[], boostIds: Set<number> = new Set(), names: Map<number, string> = new Map(), externalRows: PersonalMatchmakingExternalProposal[] = [], options: ProgressOptions = {}) {
  const byMatch = new Map(matchRows.map(m => [m.id, m]));
  const deliveredCandidates = new Set<number>();
  const now = options.now ?? Date.now();
  const assignedProposals: PersonalMatchmakingPurchaseView["assignedProposals"] = assignments.map(assignment => {
    const match = byMatch.get(assignment.matchId);
    const sentAt = match ? clickGoldAssignmentSentAt(purchase, assignment, match, events, boostIds.has(match.id), now) : null;
    if (sentAt != null) deliveredCandidates.add(assignment.candidateSingleId);
    return { id: assignment.id, matchId: assignment.matchId, candidateName: names.get(assignment.candidateSingleId) || "", sentAt,
      status: sentAt != null ? "delivered" as const : "assigned" as const };
  });
  const purchaseExternalRows = externalRows.filter(row => row.purchaseId === purchase.id);
  for (const row of options.savedCandidates || []) if (savedCandidateCountsTowardTarget(purchase, row, now)) deliveredCandidates.add(row.candidateSingleId);
  const identities = new Map((options.candidateIdentities || []).map(person => [person.id, person]));
  const knownPeople = Array.from(deliveredCandidates).flatMap(id => {
    const identity = identities.get(id);
    return identity ? [identity] : names.get(id) ? [{ id, candidateName: names.get(id)!, phone: null }] : [];
  });
  const externalCandidates = new Set(purchaseExternalRows.filter(row => externalProposalCountsTowardTarget(purchase, row, now) &&
    !knownPeople.some(person => samePerson(person, row))).map(row => row.candidateKey));
  const deliveredPersonalCount = deliveredCandidates.size + externalCandidates.size;
  return { assignedProposals, externalProposals: options.includeExternalDetails === false ? [] : purchaseExternalRows.map(row => externalProposalView(purchase, row, now)),
    deliveredPersonalCount, remainingPersonalCount: Math.max(0, purchase.proposalTarget - deliveredPersonalCount), proposalTrackingStatus: "explicit_assignment" as const };
}

export async function loadPersonalProposalProgress(purchases: PersonalMatchmakingPurchase[], options: { includeExternalDetails?: boolean } = {}) {
  const result = new Map<number, ReturnType<typeof personalProposalProgress>>();
  if (!purchases.length) return result;
  const db = await getDb(); if (!db) throw new Error("personal_proposals_database_unavailable");
  const assignments = await db.select().from(personalMatchmakingAssignments).where(inArray(personalMatchmakingAssignments.purchaseId, purchases.map(p => p.id)));
  const externalRows = await db.select().from(personalMatchmakingExternalProposals).where(inArray(personalMatchmakingExternalProposals.purchaseId, purchases.map(p => p.id)));
  const savedCandidates = await db.select().from(personalMatchmakingSavedCandidates).where(inArray(personalMatchmakingSavedCandidates.purchaseId, purchases.map(p => p.id)));
  const matchIds = Array.from(new Set(assignments.map(a => a.matchId)));
  const candidateIds = Array.from(new Set([...assignments.map(a => a.candidateSingleId), ...savedCandidates.map(row => row.candidateSingleId)]));
  const matchRows = matchIds.length ? await db.select().from(matches).where(inArray(matches.id, matchIds)) : [];
  const events = matchIds.length ? await db.select().from(matchDeliveryEvents).where(and(inArray(matchDeliveryEvents.matchId, matchIds), eq(matchDeliveryEvents.status, "accepted"))) : [];
  const boostRows = matchIds.length ? await db.select({ matchId: matchBoostRequests.matchId }).from(matchBoostRequests).where(inArray(matchBoostRequests.matchId, matchIds)) : [];
  const candidates = candidateIds.length ? await db.select({ id: singles.id, firstName: singles.firstName, lastName: singles.lastName, phone: singles.phone }).from(singles).where(inArray(singles.id, candidateIds)) : [];
  const names = new Map(candidates.map(p => [p.id, [p.firstName, p.lastName].filter(Boolean).join(" ")]));
  const candidateIdentities = candidates.map(p => ({ id: p.id, candidateName: names.get(p.id) || "", phone: p.phone }));
  const boostIds = new Set(boostRows.map(row => row.matchId).filter((id): id is number => id != null));
  for (const purchase of purchases) result.set(purchase.id, personalProposalProgress(purchase, assignments.filter(a => a.purchaseId === purchase.id), matchRows, events, boostIds, names, externalRows,
    { ...options, savedCandidates, candidateIdentities }));
  return result;
}

export type PersonalProposalAssignmentInput = { purchaseId: number; matchId: number } &
  ({ mode?: "pending" } | { mode: "sent"; singleId: number; candidateSingleId: number });

/** Explicit team action only. Does not approve, resend, or contact either customer. */
export function tagSentPersonalProposalAsClickGold(input: { purchaseId: number; matchId: number; singleId: number; candidateSingleId: number }) {
  return assignPersonalProposal({ ...input, mode: "sent" });
}

export async function assignPersonalProposal(input: PersonalProposalAssignmentInput) {
  if (![input.purchaseId, input.matchId, ...(input.mode === "sent" ? [input.singleId, input.candidateSingleId] : [])]
    .every(id => Number.isSafeInteger(id) && id > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "יש לבחור רכישה, חבר ומועמד תקינים" });
  const db = await getDb(); if (!db) throw new Error("personal_proposals_database_unavailable");
  try {
    return await db.transaction(async tx => {
      // Locks serialize competing personal assignments and normal match mutations.
      const [purchase] = await tx.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.id, input.purchaseId)).limit(1).for("update");
      const [match] = await tx.select().from(matches).where(eq(matches.id, input.matchId)).limit(1).for("update");
      if (!purchase || !match) throw new TRPCError({ code: "NOT_FOUND", message: "רכישה או התאמה לא נמצאו" });
      const candidateSingleId = clickGoldCounterpart(match, purchase.singleId!);
      if (!candidateSingleId || (input.mode === "sent" && (input.singleId !== purchase.singleId || input.candidateSingleId !== candidateSingleId))) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ההתאמה אינה שייכת לחבר ולמועמד שנבחרו" });
      }
      const priors = await tx.select().from(personalMatchmakingAssignments).where(or(
        and(eq(personalMatchmakingAssignments.singleId, purchase.singleId!), eq(personalMatchmakingAssignments.matchId, match.id)),
        and(eq(personalMatchmakingAssignments.purchaseId, purchase.id), eq(personalMatchmakingAssignments.candidateSingleId, candidateSingleId)),
      ));
      const exact = priors.find(prior => prior.purchaseId === purchase.id && prior.matchId === match.id && prior.singleId === purchase.singleId && prior.candidateSingleId === candidateSingleId);
      if (priors.some(prior => prior !== exact)) throw new TRPCError({ code: "CONFLICT", message: "ההצעה או המועמד כבר משויכים לשירות אחר" });
      // Exact retries never rewrite effective assignment time or move a purchase.
      if (exact) return { success: true as const, purchaseId: purchase.id, matchId: match.id };
      const now = Date.now();
      const [boost] = await tx.select({ id: matchBoostRequests.id }).from(matchBoostRequests).where(eq(matchBoostRequests.matchId, match.id)).limit(1);
      let assignedAt = now;
      if (input.mode === "sent") {
        const deliveries = await tx.select().from(matchDeliveryEvents).where(and(eq(matchDeliveryEvents.matchId, match.id), eq(matchDeliveryEvents.status, "accepted")));
        const proofAt = retrospectiveClickGoldAssignedAt(purchase, match, deliveries, !!boost, now);
        if (proofAt === null) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "נדרש אישור בעלים ומשלוח שהתקבל בפועל לחבר לאחר הפגישה והרכישה, ללא Boost" });
        const cycles = await tx.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.singleId, purchase.singleId!));
        if (cycles.some(cycle => cycle.id !== purchase.id && cycle.paidAt <= proofAt &&
          (cycle.paidAt > purchase.paidAt || (cycle.paidAt === purchase.paidAt && cycle.id > purchase.id)))) {
          throw new TRPCError({ code: "CONFLICT", message: "המשלוח שייך למחזור רכישה מאוחר יותר; אין לשייך לרכישה הישנה" });
        }
        assignedAt = proofAt;
      } else {
        const [delivery] = await tx.select({ id: matchDeliveryEvents.id }).from(matchDeliveryEvents).where(and(eq(matchDeliveryEvents.matchId, match.id), eq(matchDeliveryEvents.status, "accepted"))).limit(1);
        if (!canAssignPersonalProposal(purchase, match, !!boost, !!delivery, now)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ניתן לשייך רק טיוטה ממתינה שלא נשלחה ואינה Boost, לאחר פגישה בפועל ובשירות פעיל" });
      }
      const [recipient] = await tx.select().from(singles).where(eq(singles.id, purchase.singleId!)).limit(1);
      // Retrospective tagging does not send anything: a real completed-service
      // member may now be inactive or have removed profile fields. Keep the
      // stricter current delivery eligibility only for the original draft path.
      if (!recipient || recipient.isSeed || (input.mode !== "sent" &&
        (!recipient.isPaid || !recipient.isActive || !recipient.questionnaireCompletedAt || !recipient.photoUrl || !recipient.dnaType))) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש להשלים פרופיל תקין לפני שיוך הצעה" });
      }
      // The service target is a minimum. Failed/cancelled drafts must never block
      // replacement candidates or continuation beyond the three-month window.
      await tx.insert(personalMatchmakingAssignments).values({ purchaseId: purchase.id, singleId: purchase.singleId!, candidateSingleId, matchId: match.id, assignedAt });
      return { success: true as const, purchaseId: purchase.id, matchId: match.id };
    });
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    if ((error?.code || error?.cause?.code) === "ER_DUP_ENTRY") throw new TRPCError({ code: "CONFLICT", message: "ההצעה או המועמד כבר משויכים לשירות" });
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לשמור כרגע את שיוך ההצעה" });
  }
}
