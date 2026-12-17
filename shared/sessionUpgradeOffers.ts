/** Upgrade pricing only. These codes never prove ownership of a profile or Plus. */
export const SESSION_UPGRADE_OFFERS = {
  // The 10% discount applies AFTER the entire exclusive upgrade credit.
  MATCH500: { product: "personal_matchmaking", creditAgorot: 50000, discountPercent: 10, discountAgorot: 20500, amountAgorot: 184500 },
  MATCH800: { product: "personal_matchmaking", creditAgorot: 80000, discountPercent: 10, discountAgorot: 17500, amountAgorot: 157500 },
} as const;

export type SessionUpgradeCode = keyof typeof SESSION_UPGRADE_OFFERS;
export type SessionUpgradeEligibility = {
  sessionPaid: boolean;
  paidDatabase: boolean;
  hasClick: boolean;
  /** Earliest independently verified exact-500 ILS introductory-session purchase. */
  sessionPaidAt: number | null;
};

export const MEET10_OFFER = {
  code: "MEET10",
  product: "database",
  baseAgorot: 29900,
  discountPercent: 10,
  amountAgorot: 26910,
} as const;

export function isSessionUpgradeCode(code?: string | null): code is SessionUpgradeCode {
  return code === "MATCH500" || code === "MATCH800";
}

/** Recommendations prefer MATCH800; an explicitly selected MATCH500 stays MATCH500. */
export function recommendedSessionUpgradeCode(eligibility: SessionUpgradeEligibility): SessionUpgradeCode | null {
  if (!eligibility.sessionPaid || eligibility.hasClick) return null;
  return eligibility.paidDatabase ? "MATCH800" : "MATCH500";
}

export function canUseSessionUpgrade(code: SessionUpgradeCode, eligibility: SessionUpgradeEligibility): boolean {
  return eligibility.sessionPaid && !eligibility.hasClick && (code !== "MATCH800" || eligibility.paidDatabase);
}
