import { z } from "zod";
import { normalizeCheckoutFullName, isValidCheckoutFullName } from "./checkoutIdentity";
import { normalizeIsraeliPhone } from "./profileValidation";

export const OUTAGE_RECOVERY_CAMPAIGN = "outage-recovery-dec2026" as const;
export const OUTAGE_RECOVERY_CODE = "LOVE20" as const;
export const OUTAGE_RECOVERY_PERCENT = 20 as const;
/** End of Tuesday 29 December in Israel; exclusive start of Wednesday. */
export const OUTAGE_RECOVERY_ENDS_AT = Date.parse("2026-12-30T00:00:00+02:00");
export const OUTAGE_RECOVERY_DEADLINE_MS = OUTAGE_RECOVERY_ENDS_AT;
export const OUTAGE_RECOVERY_CONSENT_SOURCE = "outage-v1" as const;
export const OUTAGE_RECOVERY_EVIDENCE = "outage_interest_submitted" as const;
export const OUTAGE_RECOVERY_COHORT_FROM = Date.parse("2026-12-23T00:00:00+02:00");

/** Collection does not reopen seasonal products or confer checkout eligibility. */
export const OUTAGE_RECOVERY_PRODUCTS = [
  "database", "guide", "course", "coaching", "coaching_mas", "personal_matchmaking",
  "session", "bundle_tubav", "bundle_new_year", "bundle_november", "match_boost", "live_october", "plus",
] as const;
export type OutageRecoveryProduct = typeof OUTAGE_RECOVERY_PRODUCTS[number];
export type OutagePricingPolicy = "pending" | "base_only" | "after_verified_credit";
export type OutagePlusPolicy = "pending" | "excluded" | "first_charge_only";

export function isOutageRecoveryCode(value: unknown): boolean {
  return typeof value === "string" && value.trim().toUpperCase() === OUTAGE_RECOVERY_CODE;
}

const name = z.string().max(255).transform(normalizeCheckoutFullName).pipe(
  z.string().min(3).max(120)
    .refine(isValidCheckoutFullName, "יש להזין שם מלא")
    .refine(value => !/[\d<>@\u0000-\u001f\u007f]/.test(value), "שם לא תקין")
    .refine(value => new RegExp("^[\\p{L}\\p{M} '\\u2019\\u05f3\\u05f4.\\-]+$", "u").test(value), "שם לא תקין"),
);
const email = z.string().max(320).trim().toLowerCase().pipe(z.string().max(254).email());
const phone = z.string().min(5).max(32).transform((value, ctx) => {
  const normalized = normalizeIsraeliPhone(value);
  if (!normalized) { ctx.addIssue({ code: "custom", message: "יש להזין טלפון ישראלי תקין" }); return z.NEVER; }
  return normalized;
});

export const outageRecoveryInterestInput = z.object({
  name, email, phone, product: z.enum(OUTAGE_RECOVERY_PRODUCTS),
  emailConsent: z.boolean(), smsConsent: z.boolean(),
}).strict().refine(value => value.emailConsent || value.smsConsent, {
  message: "יש לבחור לפחות ערוץ עדכון אחד", path: ["emailConsent"],
});
export type OutageRecoveryInterest = z.output<typeof outageRecoveryInterestInput>;

export type OutagePromotion = {
  active: boolean;
  code: typeof OUTAGE_RECOVERY_CODE;
  percent: typeof OUTAGE_RECOVERY_PERCENT;
  startedAt: number | null;
  endsAt: number | null;
  pricingPolicy: OutagePricingPolicy;
  plusPolicy: OutagePlusPolicy;
};
export type OutageRecoveryStatus = {
  suspended: boolean;
  promotion: Pick<OutagePromotion, "active" | "code" | "percent" | "startedAt" | "endsAt">;
};

export function assertOutagePromotionWindow(startedAt: number, endsAt: number): void {
  if (!Number.isSafeInteger(startedAt) || startedAt <= 0 || !Number.isSafeInteger(endsAt)
      || endsAt !== OUTAGE_RECOVERY_ENDS_AT || startedAt >= endsAt) {
    throw new Error("outage_invalid_launch_window");
  }
}
export function isOutagePromotionWindowActive(startedAt: number | null, endsAt: number | null, now: number): boolean {
  if (startedAt === null || endsAt === null || !Number.isSafeInteger(now)) return false;
  try { assertOutagePromotionWindow(startedAt, endsAt); } catch { return false; }
  return now >= startedAt && now < endsAt;
}
export function inactiveOutagePromotion(): OutagePromotion {
  return { active: false, code: OUTAGE_RECOVERY_CODE, percent: OUTAGE_RECOVERY_PERCENT,
    startedAt: null, endsAt: null, pricingPolicy: "pending", plusPolicy: "pending" };
}
