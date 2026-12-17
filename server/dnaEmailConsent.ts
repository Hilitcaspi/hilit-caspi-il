import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { lifecycleMessageKeys } from "../drizzle/schema";
import { getDb } from "./db";

/** Explicit affirmative consent audit, separate from message-delivery claims.
 * A consent key never removes a CRM opt-out or overrides a profile/provider veto.
 * No retrospective inference from DNA/CRM presence and no backfill.
 */
export function dnaEmailConsentKey(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) throw new Error("invalid_consent_email");
  return `dna-email-consent:v1:${crypto.createHash("sha256").update(normalized).digest("hex")}`;
}

export async function recordDnaEmailConsent(
  input: { email: string; confirmed: boolean },
  db?: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  now = Date.now(),
): Promise<boolean> {
  if (input.confirmed !== true) return false;
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error("invalid_consent_time");
  const key = dnaEmailConsentKey(input.email);
  const connection = db || await getDb();
  if (!connection) throw new Error("consent_database_unavailable");
  await connection.insert(lifecycleMessageKeys).values({ messageKey: key, createdAt: now })
    .onDuplicateKeyUpdate({ set: { messageKey: key } });
  const [saved] = await connection.select({ messageKey: lifecycleMessageKeys.messageKey }).from(lifecycleMessageKeys)
    .where(eq(lifecycleMessageKeys.messageKey, key)).limit(1);
  if (!saved || saved.messageKey !== key) throw new Error("consent_not_durable");
  return true;
}
