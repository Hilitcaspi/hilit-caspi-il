import { inArray } from "drizzle-orm";
import { singles, type Match, type Single } from "../drizzle/schema";
import { wasMatchProposalSent } from "../shared/matchDelivery";

export type DashboardResponse = "yes" | "no" | "pending";
type PublicPartner = Pick<Single, "firstName" | "age" | "city" | "photoUrl" | "dnaType">;
type ContactPartner = Pick<Single, "phone" | "email" | "occupation">;

function positiveTimestamp(value: number | null | undefined): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** False approval defaults are not proof that the member answered no. */
export function getDashboardOwnResponse(match: Match, isA: boolean): DashboardResponse {
  const approved = isA ? match.approvedByA : match.approvedByB;
  if (approved === true) return "yes";
  if (positiveTimestamp(isA ? match.tokenAUsedAt : match.tokenBUsedAt)) return "no";
  if (positiveTimestamp(isA ? match.singleAConsentAt : match.singleBConsentAt)) {
    return (isA ? match.singleAConsent : match.singleBConsent) === true ? "yes" : "no";
  }
  return "pending";
}

function createdTime(match: Match): number {
  const time = match.createdAt ? new Date(match.createdAt).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

/** Sending an old draft must place it ahead of newer, never-sent drafts. */
export function sortDashboardMatches(rows: Match[]): Match[] {
  const proposalTime = (match: Match) => positiveTimestamp(match.proposedAt) ? match.proposedAt! : createdTime(match);
  return [...rows].sort((a, b) => proposalTime(b) - proposalTime(a)
    || createdTime(b) - createdTime(a) || b.id - a.id);
}

function canRevealContact(match: Match): boolean {
  return match.status === "matched"
    && match.approvedByA === true && match.approvedByB === true
    && match.returnedToPoolAt == null && match.matchDetailStatus !== "ended";
}

/** Read-only, explicit customer projection. IDs are internal lookup keys only. */
export async function loadPersonalDashboardMatches(db: any, singleId: number, rows: Match[]) {
  const ownRows = sortDashboardMatches(rows.filter(match => match.singleAId === singleId || match.singleBId === singleId));
  const otherId = (match: Match) => match.singleAId === singleId ? match.singleBId : match.singleAId;
  const sentRows = ownRows.filter(wasMatchProposalSent);
  const publicIds = Array.from(new Set(sentRows.map(otherId)));
  const publicProfiles: Array<PublicPartner & { id: number }> = publicIds.length ? await db.select({
    id: singles.id,
    firstName: singles.firstName,
    age: singles.age,
    city: singles.city,
    photoUrl: singles.photoUrl,
    dnaType: singles.dnaType,
  }).from(singles).where(inArray(singles.id, publicIds)) : [];
  const publicById = new Map(publicProfiles.map(person => [person.id, person]));
  const contactIds = Array.from(new Set(sentRows.filter(canRevealContact).map(otherId)));
  const contactProfiles: Array<ContactPartner & { id: number }> = contactIds.length ? await db.select({
    id: singles.id,
    phone: singles.phone,
    email: singles.email,
    occupation: singles.occupation,
  }).from(singles).where(inArray(singles.id, contactIds)) : [];
  const contactById = new Map(contactProfiles.map(person => [person.id, person]));

  return ownRows.map(match => {
    const isA = match.singleAId === singleId;
    const myResponse = getDashboardOwnResponse(match, isA);
    const proposalSent = wasMatchProposalSent(match);
    const publicProfile = proposalSent ? publicById.get(otherId(match)) : undefined;
    const contactRevealed = canRevealContact(match);
    const contactProfile = contactRevealed ? contactById.get(otherId(match)) : undefined;
    // Do not spread database rows: no counterpart IDs, tokens or staff notes leave this helper.
    const other = publicProfile ? {
      firstName: publicProfile.firstName,
      age: publicProfile.age,
      city: publicProfile.city,
      photoUrl: publicProfile.photoUrl,
      dnaType: publicProfile.dnaType,
      ...(contactProfile ? {
        phone: contactProfile.phone,
        email: contactProfile.email,
        occupation: contactProfile.occupation,
      } : {}),
    } : null;
    return {
      matchId: match.id,
      status: match.status,
      score: match.score,
      proposedAt: match.proposedAt,
      myConsent: myResponse === "yes",
      // Deliberately indistinguishable for waiting/declined/closed counterparts.
      // Only an active, genuinely mutual match discloses their affirmative consent.
      theirConsent: contactRevealed,
      myResponse,
      approvalExpiresAt: match.approvalExpiresAt,
      other,
      contactRevealed,
      returnedToPoolAt: match.returnedToPoolAt,
      matchDetailStatus: match.matchDetailStatus,
      proposalSent,
      proposalSource: String(match.autoExplanation || "").startsWith("[BOOST]") || String(match.notes || "").startsWith("[BOOST_SENT]")
        ? "boost" as const : "regular" as const,
    };
  });
}
