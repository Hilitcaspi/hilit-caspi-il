import { createHash } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { lifecycleMessageKeys, singles } from "../drizzle/schema";
import { isPermanentlyBlockedEmail, sendEmail } from "./brevo";
import { getDb } from "./db";
import { normalizeEmail, normalizedEmailEquals } from "./emailNormalization";
import { verifiedPersonalMember } from "./personalMatchmakingQuote";

export const MEMBER_CHECKOUT_LINK_COOLDOWN_MS = 10 * 60 * 1000;
export type MemberCheckoutLinkInput = {
  email: string;
  couponCode: "DATABASE10" | "DATABASE299";
  launchRequested: boolean;
};
export type MemberCheckoutProfile = {
  id: number;
  email: string | null;
  firstName: string | null;
  questionnaireToken: string | null;
  isPaid: boolean;
  isActive: boolean;
  isSeed: boolean;
  market: "il" | "us" | null;
};
export type MemberCheckoutLinkDeps = {
  /** At most two exact normalized-email, non-seed IL (including legacy null-market) profiles; no active filter. */
  loadProfiles: (normalizedEmail: string) => Promise<MemberCheckoutProfile[]>;
  verifyMember: typeof verifiedPersonalMember;
  /** Durable rolling cooldown, serialized on the stable hashed address lock. Never release a claim. */
  claim: (input: { messageKey: string; keyPrefix: string; now: number; cooldownMs: number }) => Promise<boolean>;
  sendEmail: typeof sendEmail;
  isPermanentlyBlockedEmail: (email: string) => boolean;
  now: () => number;
};

function affectedRows(result: unknown): number {
  const value = result as { affectedRows?: unknown; rowsAffected?: unknown } | Array<{ affectedRows?: unknown }>;
  return Array.isArray(value) ? Number(value[0]?.affectedRows ?? 0) : Number(value?.affectedRows ?? value?.rowsAffected ?? 0);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] as string);
}

function checkoutLinkEmail(firstName: string | null, url: string) {
  const greeting = firstName?.trim() ? `שלום ${firstName.trim()},` : "שלום,";
  return {
    subject: "הילית כספי | הקישור שביקשת לתשלום בקליק אישי",
    htmlContent: `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"></head><body style="margin:0;padding:24px;background:#f0eadc;font-family:Arial,sans-serif;direction:rtl"><div style="max-width:600px;margin:auto;background:#fff;border-radius:16px;overflow:hidden"><div style="background:#191265;color:#ffe27c;padding:24px;text-align:center;font-size:24px;font-weight:bold">הילית כספי</div><div style="padding:28px;color:#191265;line-height:1.8"><p>${escapeHtml(greeting)}</p><p>ביקשת קישור אישי להמשך התשלום עבור קליק אישי. פרטי ההצעה והזכאות ייבדקו בעמוד התשלום.</p><p><a href="${escapeHtml(url)}" style="display:inline-block;background:#ffe27c;color:#191265;padding:14px 24px;border-radius:10px;text-decoration:none;font-weight:bold">להמשך התשלום בקליק אישי</a></p><p>הקישור אישי. אין להעביר אותו לאחרים.</p><p style="font-size:13px;color:#777">אם לא ביקשת את הקישור, אפשר להתעלם מההודעה.</p><p>הילית כספי</p></div></div></body></html>`,
    textContent: `${greeting}\n\nביקשת קישור אישי להמשך התשלום עבור קליק אישי. פרטי ההצעה והזכאות ייבדקו בעמוד התשלום.\n${url}\n\nהקישור אישי. אין להעביר אותו לאחרים.\nאם לא ביקשת את הקישור, אפשר להתעלם מההודעה.\n\nהילית כספי`,
  };
}

const defaultDeps: MemberCheckoutLinkDeps = {
  async loadProfiles(normalizedEmail) {
    const db = await getDb();
    if (!db) return [];
    return db.select({
      id: singles.id, email: singles.email, firstName: singles.firstName,
      questionnaireToken: singles.questionnaireToken, isPaid: singles.isPaid,
      isActive: singles.isActive, isSeed: singles.isSeed, market: singles.market,
    }).from(singles).where(and(
      normalizedEmailEquals(singles.email, normalizedEmail),
      or(eq(singles.market, "il"), sql`${singles.market} IS NULL`),
      eq(singles.isSeed, false),
    )).limit(2);
  },
  verifyMember: (email, token, now) => verifiedPersonalMember(email, token, now),
  async claim(input) {
    const db = await getDb();
    if (!db) return false;
    try {
      // Reuse the existing durable table. Serialize even across bucket boundaries
      // and process restarts; unavailable table/transaction means no email.
      return await db.transaction(async (tx: any) => {
        const lockKey = `${input.keyPrefix}lock`;
        await tx.execute(sql`INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at) VALUES (${lockKey}, 0)`);
        const [lock] = await tx.select({ claimedAt: lifecycleMessageKeys.createdAt })
          .from(lifecycleMessageKeys).where(eq(lifecycleMessageKeys.messageKey, lockKey))
          .limit(1).for("update");
        if (!lock || !Number.isFinite(Number(lock.claimedAt)) || Number(lock.claimedAt) > input.now - input.cooldownMs) return false;
        const inserted = await tx.execute(sql`
          INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at)
          VALUES (${input.messageKey}, ${input.now})
        `);
        if (affectedRows(inserted) !== 1) return false;
        await tx.update(lifecycleMessageKeys).set({ createdAt: input.now })
          .where(eq(lifecycleMessageKeys.messageKey, lockKey));
        return true;
      });
    } catch {
      return false;
    }
  },
  sendEmail: message => sendEmail(message),
  isPermanentlyBlockedEmail: email => isPermanentlyBlockedEmail(email),
  now: () => Date.now(),
};

/** Future explicit-click operation only: typed email grants no ownership, quote,
 * or bearer to the caller. All eligibility and delivery outcomes look identical. */
export async function requestMemberCheckoutLink(
  input: MemberCheckoutLinkInput,
  overrides: Partial<MemberCheckoutLinkDeps> = {},
): Promise<{ success: true }> {
  const result = { success: true } as const;
  const deps: MemberCheckoutLinkDeps = { ...defaultDeps, ...overrides };
  try {
    const normalizedEmail = normalizeEmail(input.email || "");
    if (normalizedEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      (input.couponCode !== "DATABASE10" && input.couponCode !== "DATABASE299") ||
      typeof input.launchRequested !== "boolean") return result;
    if (deps.isPermanentlyBlockedEmail(normalizedEmail)) return result;
    const profiles = await deps.loadProfiles(normalizedEmail);
    if (profiles.length !== 1) return result;
    const profile = profiles[0];
    const recipient = normalizeEmail(profile.email || "");
    const token = profile.questionnaireToken;
    // Never trim/replace/rotate a bearer, widen the audience, or require activity.
    if (recipient !== normalizedEmail || !profile.isPaid || profile.isSeed ||
      (profile.market !== null && profile.market !== "il") ||
      typeof token !== "string" || token.length < 16 || token.length > 200 || token.trim() !== token) return result;
    const now = deps.now();
    if (!Number.isSafeInteger(now) || now <= MEMBER_CHECKOUT_LINK_COOLDOWN_MS) return result;
    const member = await deps.verifyMember(recipient, token, now);
    // isPaid can also mean free access. Reuse authoritative paid evidence.
    if (!member?.paidDatabase || member.singleId !== profile.id) return result;
    const hash = createHash("sha256").update(recipient).digest("hex");
    const keyPrefix = `personal-member-checkout:v1:${hash}:`;
    const claimed = await deps.claim({
      messageKey: `${keyPrefix}${Math.floor(now / MEMBER_CHECKOUT_LINK_COOLDOWN_MS)}`,
      keyPrefix, now, cooldownMs: MEMBER_CHECKOUT_LINK_COOLDOWN_MS,
    });
    if (!claimed) return result;
    // Preserve the requested offer even after expiry. Checkout, not this email,
    // revalidates pricing; silently downgrading a requested offer is not allowed.
    const url = `https://hilitcaspi.com/personal-matchmaking?email=${encodeURIComponent(recipient)}&token=${encodeURIComponent(token)}&coupon=${input.couponCode}` +
      (input.launchRequested || input.couponCode === "DATABASE10" ? "&offer=click10" : "") +
      "&from=member_checkout_verification#personal-matchmaking-checkout";
    await deps.sendEmail({ to: { email: recipient }, ...checkoutLinkEmail(profile.firstName, url) });
    // Never release the claim or retry after any provider result or exception:
    // a timeout can mean the provider accepted the message. No preference writes.
    return result;
  } catch {
    // No profile, bearer, URL, or provider error is returned or logged here.
    return result;
  }
}
