import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { inviteTokens, personalMatchmakingOrders, singles, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import { getDb } from "./db";
import { validateFreeAccessTokenState } from "./freeAccessTokenPolicy";

/** Transaction-bound deterministic token: duplicate callbacks cannot issue a new invite. */
export function personalRegistrationToken(transactionId: string, email: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("personal_registration_key_unavailable");
  return createHmac("sha256", secret).update(`personal-registration-v1\0${transactionId}\0${email.trim().toLowerCase()}`).digest("hex");
}
export function personalRegistrationNote(transactionId: string) { return `click-personal:${transactionId}`; }

/** Called ONLY after dedicated fulfillment verified receipt+ledger. Never sends. */
export async function ensurePersonalRegistration(purchase: PersonalMatchmakingPurchase) {
  if (purchase.status === "requires_review") return;
  const db = await getDb(); if (!db) throw new Error("personal_registration_database_unavailable");
  const [profile] = await db.select().from(singles).where(sql`LOWER(TRIM(${singles.email})) = ${purchase.email}`).limit(1);
  if (profile) {
    if (profile.isSeed || (profile.market != null && profile.market !== "il")) return;
    // Access can be paid without reactivating an incomplete or closed profile.
    await db.update(singles).set({ isPaid: true, updatedAt: Date.now() }).where(eq(singles.id, profile.id));
    return;
  }
  const token = personalRegistrationToken(purchase.transactionId, purchase.email);
  await db.insert(inviteTokens).values({ token, boundEmail: purchase.email, note: personalRegistrationNote(purchase.transactionId),
    expiresAt: purchase.paidAt + 365 * 86400000, createdAt: purchase.paidAt })
    .onDuplicateKeyUpdate({ set: { token: sql`${inviteTokens.token}` } });
  const [invite] = await db.select().from(inviteTokens).where(eq(inviteTokens.token, token)).limit(1);
  if (!invite || invite.token !== token || invite.boundEmail !== purchase.email || invite.note !== personalRegistrationNote(purchase.transactionId)) throw new Error("personal_registration_binding_mismatch");
}

/** Read-only; caller MUST first pass existing exact, unexpired payment proof.
 * Returns one buyer's registration/profile URL, never another person's access. */
export async function personalRegistrationUrl(purchase: PersonalMatchmakingPurchase): Promise<string | null> {
  if (purchase.status === "requires_review") return null;
  const db = await getDb(); if (!db) throw new Error("personal_registration_database_unavailable");
  const [profile] = await db.select().from(singles).where(sql`LOWER(TRIM(${singles.email})) = ${purchase.email}`).limit(1);
  if (profile) {
    if (profile.email?.trim().toLowerCase() !== purchase.email || profile.isSeed || (profile.market != null && profile.market !== "il")) return null;
    // Payment/tracking proof establishes this purchase, not ownership of a typed email.
    // Only the original order's verified member may receive an existing bearer token.
    const signInUrl = "https://hilitcaspi.com/my-profile";
    if (!purchase.orderId || !purchase.processToken) return signInUrl;
    const [order] = await db.select().from(personalMatchmakingOrders).where(eq(personalMatchmakingOrders.id, purchase.orderId)).limit(1);
    if (!order || order.id !== purchase.orderId || order.processToken !== purchase.processToken ||
      order.email !== purchase.email || order.amountAgorot !== purchase.amountAgorot ||
      order.verifiedSingleId == null || order.verifiedSingleId !== profile.id) return signInUrl;
    if (!profile.questionnaireToken || !profile.isPaid) return null;
    // Never reactivate closed completed profiles from a purchase receipt.
    if (profile.questionnaireCompletedAt && !profile.isActive) return null;
    if (profile.questionnaireCompletedAt && profile.isActive && profile.photoUrl && profile.dnaType) {
      const url = new URL("https://hilitcaspi.com/my-profile");
      url.searchParams.set("email", purchase.email); url.searchParams.set("token", profile.questionnaireToken); return url.toString();
    }
    const url = new URL("https://hilitcaspi.com/join/questionnaire");
    url.searchParams.set("token", profile.questionnaireToken); return url.toString();
  }
  const token = personalRegistrationToken(purchase.transactionId, purchase.email);
  const [invite] = await db.select().from(inviteTokens).where(and(eq(inviteTokens.token, token), eq(inviteTokens.boundEmail, purchase.email))).limit(1);
  if (!invite || invite.token !== token || invite.boundEmail !== purchase.email || invite.note !== personalRegistrationNote(purchase.transactionId) ||
    !validateFreeAccessTokenState(invite, purchase.email).valid) return null;
  const url = new URL("https://hilitcaspi.com/join"); url.searchParams.set("free_token", token); return url.toString();
}

/** Private delivery-only capability. NEVER return this through a receipt/RPC:
 * delivery to the immutable purchase email establishes access to that mailbox.
 * Unlike personalRegistrationUrl, this may resume an unverified existing draft. */
export async function personalRegistrationEmailDestination(purchase: PersonalMatchmakingPurchase): Promise<{ url: string; kind: "registration" | "questionnaire" | "profile" } | null> {
  if (purchase.status === "requires_review") return null;
  const db = await getDb(); if (!db) throw new Error("personal_registration_database_unavailable");
  const profiles = await db.select().from(singles).where(sql`LOWER(TRIM(${singles.email})) = ${purchase.email}`).limit(2);
  if (profiles.length > 1) return null;
  const profile = profiles[0];
  if (!profile) {
    const url = await personalRegistrationUrl(purchase);
    return url ? { url, kind: "registration" } : null;
  }
  if (profile.email?.trim().toLowerCase() !== purchase.email || profile.isSeed || (profile.market != null && profile.market !== "il") || !profile.isPaid) return null;
  // A closed, completed profile stays closed. Sign-in never changes its state.
  if (profile.questionnaireCompletedAt) return { url: "https://hilitcaspi.com/my-profile", kind: "profile" };
  if (!profile.questionnaireToken) return null;
  const url = new URL("https://hilitcaspi.com/join/questionnaire");
  url.searchParams.set("token", profile.questionnaireToken);
  return { url: url.toString(), kind: "questionnaire" };
}
