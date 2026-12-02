export const PERSONAL_MATCHMAKING_THANK_YOU_PATH = "/thank-you/personal-matchmaking";
export const PERSONAL_MATCHMAKING_PROOF_KEY = "personal_matchmaking_checkout_proof";
export const PERSONAL_MATCHMAKING_PRODUCT = "personal_matchmaking" as const;
const PROOF_LIFETIME_MS = 24 * 60 * 60 * 1_000;

export type PersonalMatchmakingCheckoutProof = {
  trackingToken: string;
  processToken: string;
  expectedProduct: typeof PERSONAL_MATCHMAKING_PRODUCT;
  storedAt: number;
};
export type PersonalMatchmakingReceiptStatus = "checking" | "pending" | "confirmed" | "unavailable" | "needs_help";

function isCheckoutProof(value: unknown): value is PersonalMatchmakingCheckoutProof {
  if (!value || typeof value !== "object") return false;
  const proof = value as Partial<PersonalMatchmakingCheckoutProof>;
  return proof.expectedProduct === PERSONAL_MATCHMAKING_PRODUCT &&
    typeof proof.trackingToken === "string" && /^[a-f0-9]{64}$/.test(proof.trackingToken) &&
    typeof proof.processToken === "string" && proof.processToken.trim().length > 0 &&
    proof.processToken.length <= 255 &&
    typeof proof.storedAt === "number" && Number.isSafeInteger(proof.storedAt) &&
    proof.storedAt > 0 && proof.storedAt <= Date.now() &&
    Date.now() - proof.storedAt < PROOF_LIFETIME_MS;
}

/** Save the exact createProcess proof, not SDK success or a shared analytics token.
 * The checkout owner should call this before any provider redirect can occur.
 * Browser storage is only a bearer-proof handoff; the server still verifies payment.
 */
export function rememberPersonalMatchmakingCheckoutProof(input: {
  trackingToken?: unknown;
  processToken?: unknown;
}): boolean {
  const proof = {
    trackingToken: input.trackingToken,
    processToken: input.processToken,
    expectedProduct: PERSONAL_MATCHMAKING_PRODUCT,
    storedAt: Date.now(),
  };
  try {
    // Remove a previous checkout first, including when the new proof is malformed.
    window.sessionStorage.removeItem(PERSONAL_MATCHMAKING_PROOF_KEY);
    if (!isCheckoutProof(proof)) return false;
    window.sessionStorage.setItem(PERSONAL_MATCHMAKING_PROOF_KEY, JSON.stringify(proof));
    return true;
  } catch {
    return false;
  }
}

export function readPersonalMatchmakingCheckoutProof(): PersonalMatchmakingCheckoutProof | undefined {
  try {
    const raw = window.sessionStorage.getItem(PERSONAL_MATCHMAKING_PROOF_KEY);
    const proof: unknown = raw ? JSON.parse(raw) : undefined;
    return isCheckoutProof(proof) ? proof : undefined;
  } catch {
    return undefined;
  }
}

/** A route visit, SDK callback, or analytics claim never proves a paid purchase. */
export function personalMatchmakingReceiptStatus(result: unknown): PersonalMatchmakingReceiptStatus {
  if (!result || typeof result !== "object") return "needs_help";
  const receipt = result as Record<string, unknown>;
  if (receipt.status === "pending") return "pending";
  if (receipt.status === "invalid") return "unavailable";
  if (receipt.status === "confirmed" && receipt.product === PERSONAL_MATCHMAKING_PRODUCT && receipt.currency === "ILS" &&
    typeof receipt.amountAgorot === "number" && Number.isSafeInteger(receipt.amountAgorot) && receipt.amountAgorot > 0 &&
    typeof receipt.confirmedAt === "number" && Number.isSafeInteger(receipt.confirmedAt) &&
    receipt.confirmedAt > 0 && receipt.confirmedAt <= Date.now()) return "confirmed";
  return "needs_help";
}
