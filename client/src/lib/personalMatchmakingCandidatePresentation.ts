export interface CandidateServiceCycle {
  id: number;
  meetingAt: number | null;
  status: string;
  proposalTarget: number;
  deliveredPersonalCount: number;
  remainingPersonalCount: number;
  // The candidates endpoint is owner-scoped; this also guards richer purchase DTOs.
  singleId?: number | null;
}

export const israelCandidateDate = (timestamp = Date.now()) => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(timestamp));

export const displayCandidateDate = (date: string | null) => date ? date.split("-").reverse().join(".") : "";

export function eligibleCandidateCycles<T extends CandidateServiceCycle>(purchases: readonly T[], singleId: number, now = Date.now()): T[] {
  return purchases.filter(purchase => (purchase.singleId == null || purchase.singleId === singleId)
    && purchase.meetingAt !== null && Number.isFinite(purchase.meetingAt) && purchase.meetingAt <= now
    && purchase.status !== "requires_review" && purchase.status !== "pending_profile");
}

/** Explicit IDs never fall back to a different cycle, even when only one other cycle is eligible. */
export function resolveCandidateCycle<T extends CandidateServiceCycle>(eligible: readonly T[], {
  currentPurchaseId, preferredPurchaseId,
}: { currentPurchaseId?: number | null; preferredPurchaseId?: number }): T | undefined {
  if (currentPurchaseId != null) return eligible.find(purchase => purchase.id === currentPurchaseId);
  if (preferredPurchaseId !== undefined) return eligible.find(purchase => purchase.id === preferredPurchaseId);
  return eligible.length === 1 ? eligible[0] : undefined;
}

export function candidateCycleLabel(purchase: CandidateServiceCycle, cycles: readonly CandidateServiceCycle[] = []): string {
  const date = purchase.meetingAt !== null && Number.isFinite(purchase.meetingAt) ? israelCandidateDate(purchase.meetingAt) : null;
  const sameDay = date ? cycles.filter(cycle => cycle.meetingAt !== null && Number.isFinite(cycle.meetingAt)
    && israelCandidateDate(cycle.meetingAt) === date).sort((a, b) => a.id - b.id) : [];
  const suffix = sameDay.length > 1 ? ` · מחזור שירות ${sameDay.findIndex(cycle => cycle.id === purchase.id) + 1}` : "";
  return `${date ? `פגישה ${displayCandidateDate(date)}` : "טרם התקיימה פגישה"}${suffix}`;
}

/** Display only server-computed progress: never re-count or de-duplicate delivery evidence here. */
export function candidateCycleProgress(purchase: CandidateServiceCycle): string {
  return `${purchase.deliveredPersonalCount}/${purchase.proposalTarget} בקליק · ${purchase.remainingPersonalCount > 0
    ? `נותרו ${purchase.remainingPersonalCount}` : "המינימום הושלם · אפשר לתעד התאמות נוספות"}`;
}
