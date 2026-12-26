import { OUTAGE_RECOVERY_CODE } from "@shared/outageRecovery";

/** UI prefill only. It grants no price or activation; the server must verify both.
 * Existing explicit coupons and resumable checkout snapshots always win. */
export function resolveOutageRecoveryPrefill(input: { search: string; prefillCoupon?: string; isResume?: boolean }): string | undefined {
  if (input.prefillCoupon) return input.prefillCoupon;
  if (input.isResume) return undefined;
  const codes = new URLSearchParams(input.search).getAll("coupon");
  if (codes.length !== 1 || codes[0].trim().toUpperCase() !== OUTAGE_RECOVERY_CODE) return undefined;
  return OUTAGE_RECOVERY_CODE;
}
