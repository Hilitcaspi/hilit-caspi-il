import { createHmac } from "node:crypto";

/** Non-decodable, stable, owner-scoped and purpose-separated. Never a send/approval credential. */
export function initialReviewCandidateRef(ownerId: number, candidateId: number): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || ![ownerId, candidateId].every(id => Number.isSafeInteger(id) && id > 0) || ownerId === candidateId) {
    throw new Error("Review unavailable");
  }
  return `rr1_${createHmac("sha256", secret).update(`hilit-initial-review:v1:${ownerId}:${candidateId}`).digest("base64url")}`;
}
