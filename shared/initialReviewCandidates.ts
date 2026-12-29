export const INITIAL_REVIEW_REF_PATTERN = /^rr1_[A-Za-z0-9_-]{43}$/;
export const INITIAL_REVIEW_POTENTIAL_LABEL = "פוטנציאל לפי השאלונים" as const;

/** Initial possibilities are not persisted proposals and contain no counterpart identity. */
export type InitialReviewCandidate = {
  candidateRef: string;
  kind: "initial";
  potentialLabel: typeof INITIAL_REVIEW_POTENTIAL_LABEL;
  interested: boolean;
  interestAt: number | null;
};
export type InitialReviewState = {
  reason: "available" | "active_proposal" | "active_connection" | "profile_incomplete" | "profile_paused" | "unavailable" | "none";
  /** Only the number actually shown, never the size of the internal pool. */
  availableCount?: number;
};
export type InitialReview = {
  reviewCandidates: InitialReviewCandidate[];
  reviewState: InitialReviewState;
};
