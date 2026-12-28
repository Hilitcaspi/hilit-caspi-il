import { TRPCError } from "@trpc/server";
import { isClosedSeasonalProduct } from "../shared/closedSeasonalOffers";
import { PRODUCT_CONFIGS } from "./growPayment";
import { readOutagePromotion } from "./outageRecovery";
import { normalizePersonalMatchmakingCouponCode, PERSONAL_MATCHMAKING_LOVE299 } from "../shared/personalMatchmakingLaunch";

export const OUTAGE_RECOVERY_PRICE_CODE = "LOVE20";
export const OUTAGE_RECOVERY_PERCENT = 20;
export const OUTAGE_RECOVERY_DEADLINE_MS = Date.parse("2026-12-30T00:00:00+02:00");
export const OUTAGE_ONE_TIME_PRODUCTS = ["database", "guide", "course", "coaching", "coaching_mas", "personal_matchmaking", "session", "match_boost", "bundle_new_year"] as const;
export type OutageCreditKind = "none" | "database" | "session" | "session_database" | "public_database";
export type OutagePriceMarker = { startedAt: number; endsAt: number; creditKind: OutageCreditKind; discountPercent: 20 };
export function isOutagePriceCode(code?: string | null) {
  // Preserve existing Boost and other one-time product consumers exactly.
  return String(code || "").trim().toUpperCase() === OUTAGE_RECOVERY_PRICE_CODE;
}
export function isOutagePersonalPriceCode(code?: string | null) {
  const canonical = normalizePersonalMatchmakingCouponCode(code || undefined);
  return canonical === OUTAGE_RECOVERY_PRICE_CODE || canonical === PERSONAL_MATCHMAKING_LOVE299.code;
}

/** Integer agorot throughout. A coupon never changes the recurring billing amount. */
export function calculateOutageRecoveryPrice(baseAgorot: number, creditAgorot = 0) {
  if (!Number.isSafeInteger(baseAgorot) || baseAgorot <= 0 || !Number.isSafeInteger(creditAgorot) || creditAgorot < 0 || creditAgorot >= baseAgorot) throw new Error("outage_invalid_price");
  const remainder = baseAgorot - creditAgorot;
  const discountAgorot = Math.round(remainder * OUTAGE_RECOVERY_PERCENT / 100);
  return { baseAgorot, creditAgorot, discountAgorot, amountAgorot: remainder - discountAgorot };
}
export function validOutagePriceWindow(marker: OutagePriceMarker, now: number) {
  return Number.isSafeInteger(marker?.startedAt) && Number.isSafeInteger(marker?.endsAt) && marker.startedAt > 0 &&
    marker.startedAt < marker.endsAt && marker.endsAt === OUTAGE_RECOVERY_DEADLINE_MS && marker.discountPercent === 20 &&
    ["none", "database", "session", "session_database", "public_database"].includes(marker.creditKind) && now >= marker.startedAt && now < marker.endsAt;
}
export function outageCreditAmount(kind: OutageCreditKind) {
  return ({ none: 0, database: 29900, session: 50000, session_database: 80000, public_database: PERSONAL_MATCHMAKING_LOVE299.creditAgorot } as const)[kind];
}

export async function requireOutagePriceWindow(now = Date.now()): Promise<OutagePriceMarker> {
  const state = await readOutagePromotion(now);
  const marker: OutagePriceMarker = { startedAt: state.startedAt ?? 0, endsAt: state.endsAt ?? 0, creditKind: "none", discountPercent: 20 };
  if (!state.active || !validOutagePriceWindow(marker, now)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הטבת LOVE20 עדיין לא הופעלה או שכבר הסתיימה. לא נפתח תשלום במחיר אחר." });
  return marker;
}

export async function validateOutageRecoveryPrice(input: { code?: string; product?: string; now?: number }) {
  if (!isOutagePersonalPriceCode(input.code)) return { valid: false as const, error: "קוד ההטבה אינו תקף" };
  const code = normalizePersonalMatchmakingCouponCode(input.code);
  const product = input.product || "";
  if (product === "plus") return { valid: false as const, error: "הטבת החיוב הראשון ב־Plus ממתינה לאישור התאמת הסליקה; אין שינוי בחיובים החודשיים." };
  if (code === PERSONAL_MATCHMAKING_LOVE299.code && product !== "personal_matchmaking") return { valid: false as const, error: "קוד LOVE299 תקף לקליק אישי בלבד" };
  if (!(OUTAGE_ONE_TIME_PRODUCTS as readonly string[]).includes(product) || isClosedSeasonalProduct(product)) return { valid: false as const, error: "הטבת ההתאוששות אינה פותחת מוצרים שההרשמה אליהם הסתיימה" };
  try {
    const marker = await requireOutagePriceWindow(input.now);
    const publicCredit = code === PERSONAL_MATCHMAKING_LOVE299.code;
    const price = calculateOutageRecoveryPrice(Math.round(PRODUCT_CONFIGS[product].sum * 100), publicCredit ? PERSONAL_MATCHMAKING_LOVE299.creditAgorot : 0);
    return { valid: true as const, code, discountPercent: 20, discountAmount: undefined, fixedPrice: price.amountAgorot / 100, ...price,
      marker: publicCredit ? { ...marker, creditKind: "public_database" as const } : marker };
  } catch (error) {
    return { valid: false as const, error: error instanceof TRPCError ? error.message : "לא ניתן לאמת את ההטבה כרגע. לא נפתח תשלום במחיר אחר." };
  }
}
