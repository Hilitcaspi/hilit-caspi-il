import { createHmac, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE } from "../shared/growApiSecurity";
import { normalizePersonalMatchmakingCouponCode } from "../shared/personalMatchmakingLaunch";

export const GROW_CHECKOUT_INTENT_TTL_MS = 2 * 60 * 1000;
export const GROW_CHECKOUT_AUTHORIZATION_ERROR = "לא ניתן לאמת את בקשת התשלום. יש לחזור לפרטי הרכישה ולבדוק את מצב הניסיון לפני המשך.";
const DOMAIN = "grow-checkout-intent:v1";
const productSchema = z.enum(["database", "guide", "course", "coaching", "coaching_mas", "personal_matchmaking", "session", "bundle_tubav", "bundle_new_year", "bundle_november", "match_boost", "plus", "live_october"]);
export const growCheckoutIntentInputSchema = z.object({
  product: productSchema,
  email: z.string().trim().email().max(320),
  checkoutAttemptId: z.string().uuid(),
  couponCode: z.string().max(50).optional(),
  personalToken: z.string().min(16).max(200).optional(),
  quoteToken: z.string().min(20).max(4096).optional(),
  registrationResumeToken: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  boostMatchId: z.number().int().positive().optional(),
});
export type GrowCheckoutIntentInput = z.infer<typeof growCheckoutIntentInputSchema>;

export function assertGrowCheckoutAvailable(): void {
  if (GROW_API_CHECKOUT_SUSPENDED) {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: GROW_API_SUSPENSION_MESSAGE });
  }
}
function denied(): never {
  throw new TRPCError({ code: "FORBIDDEN", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
}
function signingKey(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: GROW_CHECKOUT_AUTHORIZATION_ERROR });
  }
  return createHmac("sha256", secret).update(`${DOMAIN}\0key`).digest();
}
function hmac(key: Buffer, purpose: string, value: string): string {
  return createHmac("sha256", key).update(`${DOMAIN}\0${purpose}\0${value}`).digest("hex");
}
function binding(input: GrowCheckoutIntentInput, key: Buffer) {
  const coupon = input.product === "personal_matchmaking"
    ? normalizePersonalMatchmakingCouponCode(input.couponCode)
    : (input.couponCode || "").trim().toUpperCase();
  return {
    product: input.product,
    emailHash: hmac(key, "email", input.email.trim().toLowerCase()),
    attemptId: input.checkoutAttemptId.toLowerCase(),
    coupon,
    // No raw bearer or quote is placed in the signed, browser-readable payload.
    proofHash: hmac(key, "proof", JSON.stringify([
      input.personalToken || "", input.quoteToken || "",
      input.registrationResumeToken || "", input.boostMatchId ?? null,
    ])),
  };
}

/** A narrow checkout capability, not email identity, price, or membership proof.
 * No database, provider, captcha, IP, origin, or runtime bypass participates.
 * Existing reservations remain the durable replay/concurrency boundary.
 */
export function issueGrowCheckoutIntent(value: unknown, now = Date.now()) {
  assertGrowCheckoutAvailable();
  const parsed = growCheckoutIntentInputSchema.safeParse(value);
  if (!parsed.success || !Number.isSafeInteger(now) || now < 0) return denied();
  const key = signingKey();
  const expiresAt = now + GROW_CHECKOUT_INTENT_TTL_MS;
  const claims = { version: DOMAIN, ...binding(parsed.data, key), issuedAt: now, expiresAt };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = hmac(key, "signature", payload);
  return { paymentIntent: `gci1.${payload}.${signature}`, expiresAt };
}

export function requireGrowCheckoutIntent(token: unknown, value: unknown, now = Date.now()): void {
  assertGrowCheckoutAvailable();
  const parsed = growCheckoutIntentInputSchema.safeParse(value);
  if (!parsed.success || typeof token !== "string" || token.length > 2048 || !Number.isSafeInteger(now)) return denied();
  const key = signingKey();
  try {
    const parts = token.split(".");
    const [prefix, payload, signature] = parts;
    if (parts.length !== 3 || prefix !== "gci1" || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[a-f0-9]{64}$/.test(signature)) return denied();
    const expected = Buffer.from(hmac(key, "signature", payload), "hex");
    if (!timingSafeEqual(Buffer.from(signature, "hex"), expected)) return denied();
    const bytes = Buffer.from(payload, "base64url");
    if (bytes.toString("base64url") !== payload) return denied();
    const claims = JSON.parse(bytes.toString("utf8"));
    if (claims.version !== DOMAIN || !Number.isSafeInteger(claims.issuedAt) || !Number.isSafeInteger(claims.expiresAt) ||
        claims.issuedAt < 0 || claims.issuedAt > now || claims.expiresAt <= now ||
        claims.expiresAt - claims.issuedAt !== GROW_CHECKOUT_INTENT_TTL_MS) return denied();
    for (const [field, expectedValue] of Object.entries(binding(parsed.data, key))) {
      if (claims[field] !== expectedValue) return denied();
    }
  } catch {
    return denied();
  }
}
