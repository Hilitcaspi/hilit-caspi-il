export type ExternalPersonalProposalStatus = "draft" | "proposed" | "in_contact" | "closed" | "void";
export type ExternalPersonalProposalOutcome = "unknown" | "successful" | "unsuccessful";

/** Staff-entered real people only; never creates a database single or match. */
export interface ExternalPersonalProposalInput {
  purchaseId: number;
  id: string;
  expectedRevision?: number;
  candidateName: string;
  phone: string;
  matchDate: string;
  compatibilityNotes: string;
  outcome: ExternalPersonalProposalOutcome;
  notes: string;
  status: ExternalPersonalProposalStatus;
  followUpDate: string | null;
}

export interface ExternalPersonalProposalView extends Omit<ExternalPersonalProposalInput, "expectedRevision"> {
  revision: number;
  createdAt: number;
  updatedAt: number;
  countsTowardTarget: boolean;
}

export const externalProposalStatusLabels: Record<ExternalPersonalProposalStatus, string> = {
  draft: "טיוטה",
  proposed: "הוצעה בפועל",
  in_contact: "נוצר קשר",
  closed: "המעקב הסתיים",
  void: "תיעוד שגוי — מבוטל",
};
export const externalProposalOutcomeLabels: Record<ExternalPersonalProposalOutcome, string> = {
  unknown: "טרם ידוע",
  successful: "הצליחה",
  unsuccessful: "לא הצליחה",
};
