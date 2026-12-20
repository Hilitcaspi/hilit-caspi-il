export type ClickGoldAssignment = {
  purchaseId: number;
  singleId: number;
  candidateSingleId: number;
  assignedAt: number;
};

export type ClickGoldResponseNotification = {
  id: string;
  matchId: number;
  singleId: number;
  response: "yes" | "no";
  respondedAt: number;
  readAt: number | null;
};

export type ClickGoldPurchaseEvidence = {
  id: number;
  singleId: number | null;
  status: string;
  paidAt: number;
  meetingAt: number | null;
};
export type ClickGoldMatchEvidence = {
  id: number;
  singleAId: number;
  singleBId: number;
  ownerApprovedAt?: number | null;
  autoExplanation?: string | null;
  notes?: string | null;
};
export type ClickGoldDeliveryEvidence = {
  matchId: number;
  singleId: number;
  side: string;
  status: string;
  acceptedAt: number | null;
};

export const isClickGoldTimestamp = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const validId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function isValidClickGoldPurchase(purchase: ClickGoldPurchaseEvidence, now = Date.now()): boolean {
  return validId(purchase.id) && validId(purchase.singleId) &&
    ["active", "continuing", "completed"].includes(purchase.status) &&
    isClickGoldTimestamp(purchase.paidAt) && isClickGoldTimestamp(purchase.meetingAt) &&
    purchase.paidAt <= purchase.meetingAt && purchase.meetingAt <= now;
}

export function clickGoldCounterpart(match: ClickGoldMatchEvidence, singleId: number): number | null {
  if (!validId(match.id) || !validId(singleId) || !validId(match.singleAId) || !validId(match.singleBId) || match.singleAId === match.singleBId) return null;
  return match.singleAId === singleId ? match.singleBId : match.singleBId === singleId ? match.singleAId : null;
}

export function isNonBoostClickGoldMatch(match: ClickGoldMatchEvidence, hasBoost: boolean): boolean {
  return !hasBoost && !String(match.autoExplanation || "").includes("[BOOST]") && !String(match.notes || "").includes("[BOOST");
}

function recipientAcceptedEvents(match: ClickGoldMatchEvidence, singleId: number, events: ClickGoldDeliveryEvidence[], now: number) {
  const side = match.singleAId === singleId ? "A" : match.singleBId === singleId ? "B" : null;
  return side ? events.filter(event => event.matchId === match.id && event.singleId === singleId && event.side === side &&
    event.status === "accepted" && isClickGoldTimestamp(event.acceptedAt) && event.acceptedAt <= now) : [];
}

/** Existing assignments count only accepted delivery for their exact recipient/pair/purchase.
 * Provider acceptance timestamps are never changed by a retrospective tag. */
export function clickGoldAssignmentSentAt(purchase: ClickGoldPurchaseEvidence, assignment: ClickGoldAssignment & { matchId: number }, match: ClickGoldMatchEvidence, events: ClickGoldDeliveryEvidence[], hasBoost = false, now = Date.now()): number | null {
  if (!isValidClickGoldPurchase(purchase, now) || assignment.purchaseId !== purchase.id || assignment.singleId !== purchase.singleId ||
    assignment.matchId !== match.id || clickGoldCounterpart(match, assignment.singleId) !== assignment.candidateSingleId ||
    !isClickGoldTimestamp(assignment.assignedAt) || assignment.assignedAt > now ||
    !isClickGoldTimestamp(match.ownerApprovedAt) || !isNonBoostClickGoldMatch(match, hasBoost)) return null;
  const accepted = recipientAcceptedEvents(match, assignment.singleId, events, now)
    .filter(event => event.acceptedAt! >= Math.max(assignment.assignedAt, purchase.meetingAt!, purchase.paidAt, match.ownerApprovedAt!));
  return accepted.length ? Math.min(...accepted.map(event => event.acceptedAt!)) : null;
}

/** The ORIGINAL recipient acceptance must belong to this purchase. A later resend
 * cannot turn a pre-meeting/old-cycle proposal into a new Gold proposal. */
export function retrospectiveClickGoldAssignedAt(purchase: ClickGoldPurchaseEvidence, match: ClickGoldMatchEvidence, events: ClickGoldDeliveryEvidence[], hasBoost = false, now = Date.now()): number | null {
  if (!isValidClickGoldPurchase(purchase, now) || clickGoldCounterpart(match, purchase.singleId!) === null ||
    !isClickGoldTimestamp(match.ownerApprovedAt) || !isNonBoostClickGoldMatch(match, hasBoost)) return null;
  const accepted = recipientAcceptedEvents(match, purchase.singleId!, events, now);
  if (!accepted.length) return null;
  const firstAcceptedAt = Math.min(...accepted.map(event => event.acceptedAt!));
  return firstAcceptedAt >= Math.max(purchase.paidAt, purchase.meetingAt!, match.ownerApprovedAt) ? firstAcceptedAt : null;
}

export function clickGoldResponseId(matchId: number, singleId: number, respondedAt: number, response: "yes" | "no"): string {
  if (!validId(matchId) || !validId(singleId) || !isClickGoldTimestamp(respondedAt) || !["yes", "no"].includes(response)) throw new Error("Invalid Click Gold response identity");
  return `${matchId}:${singleId}:${respondedAt}:${response}`;
}

/** Defaults, opens, rejection status and unanswered tokens are not decisions. */
export function confirmedClickGoldResponses(match: ClickGoldMatchEvidence & {
  tokenAUsedAt?: number | null; tokenBUsedAt?: number | null;
  approvedByA?: boolean | null; approvedByB?: boolean | null;
}, now = Date.now()): ClickGoldResponseNotification[] {
  if (clickGoldCounterpart(match, match.singleAId) === null) return [];
  return ([{ singleId: match.singleAId, at: match.tokenAUsedAt, yes: match.approvedByA },
    { singleId: match.singleBId, at: match.tokenBUsedAt, yes: match.approvedByB }]).flatMap(({ singleId, at, yes }) => {
    if (!isClickGoldTimestamp(at) || at > now || typeof yes !== "boolean") return [];
    const response = yes ? "yes" as const : "no" as const;
    return [{ id: clickGoldResponseId(match.id, singleId, at, response), matchId: match.id, singleId, response, respondedAt: at, readAt: null }];
  });
}
