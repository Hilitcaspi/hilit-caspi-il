import { isPersonalMatchmakingLaunchActive } from "@shared/personalMatchmakingLaunch";

/** Pass only the identity already verified by the personal-area query.
 * URL intent is never entitlement; the checkout re-verifies the exact bearer.
 * No storage, analytics, network, or arbitrary redirect destination.
 */
export function personalMatchmakingMemberLink(email: string, token: string, now = Date.now()): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || token.length < 16 || token.length > 255) return null;
  const launch = isPersonalMatchmakingLaunchActive(now);
  const params = new URLSearchParams({
    email: email.trim().toLowerCase(), token,
    coupon: launch ? "DATABASE10" : "DATABASE299",
    from: "personal_area_member_offer",
  });
  if (launch) params.set("offer", "click10");
  return "/personal-matchmaking?" + params.toString();
}
