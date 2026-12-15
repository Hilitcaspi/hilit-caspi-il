export type PersonalCandidateStatus = "potential" | "offered" | "archived";

export interface PersonalCandidateInput {
  id: string;
  singleId: number;
  candidateSingleId: number;
  expectedRevision?: number;
  status: PersonalCandidateStatus;
  purchaseId: number | null;
  matchDate: string | null;
  notes: string;
}

/** Staff-only projection. Never include contacts, tokens, or actor audit. */
export interface PersonalCandidateView {
  id: string;
  singleId: number;
  candidateSingleId: number;
  candidateName: string;
  age: number;
  city: string;
  photoUrl: string | null;
  isActive: boolean;
  status: PersonalCandidateStatus;
  purchaseId: number | null;
  matchDate: string | null;
  notes: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  countsTowardTarget: boolean;
}

export interface PersonalCandidateSearchView {
  id: number;
  firstName: string;
  lastName: string | null;
  age: number;
  city: string;
  photoUrl: string | null;
  isActive: boolean;
}
