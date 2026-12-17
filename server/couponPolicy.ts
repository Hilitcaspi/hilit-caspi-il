import { hanukkah80Price, isHanukkah80Code } from "../shared/hanukkah80Offer";
import { MEET10_OFFER } from "../shared/sessionUpgradeOffers";

export const PLUS_MEMBER_COUPON = "PLUS50";

export const PLUS50_ALLOWED_PRODUCTS = new Set([
  "guide",
  "course",
  "session",
  "coaching",
  "coaching_mas",
]);

type PlusEntitlement = {
  status?: string | null;
  billingStatus?: string | null;
  billingCycleEndsAt?: number | null;
};

export function isPlus50ProductAllowed(product?: string | null) {
  return Boolean(product && PLUS50_ALLOWED_PRODUCTS.has(product));
}

export function hasActivePlusCouponEntitlement(member: PlusEntitlement | null | undefined, now = Date.now()) {
  if (!member) return false;
  if (member.billingStatus === "active" && member.status === "active") return true;
  return member.billingStatus === "cancelled" &&
    (member.status === "churned" || member.status === "active") &&
    Boolean(member.billingCycleEndsAt && member.billingCycleEndsAt > now);
}

type CouponDiscount = {
  code?: string | null;
  fixedPrice?: number | null;
  discountAmount?: number | null;
  discountPercent?: number | null;
};

export function computeCouponPrice(basePrice: number, coupon: CouponDiscount) {
  if (coupon.fixedPrice) return Math.max(1, coupon.fixedPrice);
  if (coupon.discountAmount) return Math.max(1, basePrice - coupon.discountAmount);
  // Product/paid-session eligibility is enforced by sessionUpgradeOffers and the
  // checkout routes. This narrow fallback must never round 269.10 up to 269/270.
  if (coupon.code?.trim().toUpperCase() === MEET10_OFFER.code &&
    basePrice === MEET10_OFFER.baseAgorot / 100 && coupon.discountPercent === MEET10_OFFER.discountPercent) return MEET10_OFFER.amountAgorot / 100;
  if (isHanukkah80Code(coupon.code) && coupon.discountPercent === 80) return hanukkah80Price(basePrice);
  if (coupon.discountPercent) return Math.max(1, Math.round(basePrice * (1 - coupon.discountPercent / 100)));
  return basePrice;
}
