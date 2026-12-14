import { eq } from "drizzle-orm";
import { lifecycleMarketingSettings } from "../drizzle/schema";
import type { getDb } from "./db";
import { sendEmail } from "./brevo";
import { parseMatchSmsLinkPreference, type MatchSmsLinkPreference } from "./matchSmsPreferences";

type AppDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type EmailInput = Parameters<typeof sendEmail>[0];
export const MATCH_SMS_ONLY = "match_sms_only";
export type MatchProposalEmailResult = Awaited<ReturnType<typeof sendEmail>> & { skipped?: boolean };

/** Separate from SMS-link consent, marketing settings and general service mail. */
export function matchSmsOnlyPreferenceKey(singleId: number): string {
  if (!Number.isSafeInteger(singleId) || singleId <= 0) throw new Error("A positive profile ID is required");
  return `match-sms-only:single:${singleId}`;
}

export async function getMatchSmsOnlyPreference(db: AppDb, singleId: number): Promise<MatchSmsLinkPreference> {
  if (!Number.isSafeInteger(singleId) || singleId <= 0) return { enabled: false, effectiveFrom: null };
  try {
    const [row] = await db.select({ isEnabled: lifecycleMarketingSettings.isEnabled, launchedAt: lifecycleMarketingSettings.launchedAt })
      .from(lifecycleMarketingSettings).where(eq(lifecycleMarketingSettings.name, matchSmsOnlyPreferenceKey(singleId))).limit(1);
    return parseMatchSmsLinkPreference(row);
  } catch {
    console.warn("[MatchProposalEmail] Channel preference unavailable; preserving default delivery");
    return { enabled: false, effectiveFrom: null };
  }
}

export function isSmsOnlyForProposal(preference: MatchSmsLinkPreference, proposedAt: number | null | undefined): boolean {
  return preference.enabled === true && Number.isSafeInteger(preference.effectiveFrom)
    && Number(preference.effectiveFrom) > 0 && Number.isSafeInteger(proposedAt)
    && Number(proposedAt) >= Number(preference.effectiveFrom);
}

/** Call only at proposal/reminder email sites, never wrap generic Brevo delivery. */
export async function sendMatchProposalEmail(
  db: AppDb,
  singleId: number,
  proposedAt: number | null | undefined,
  input: EmailInput,
  sender: typeof sendEmail = sendEmail,
): Promise<MatchProposalEmailResult> {
  if (isSmsOnlyForProposal(await getMatchSmsOnlyPreference(db, singleId), proposedAt)) {
    return { success: false, skipped: true, error: MATCH_SMS_ONLY };
  }
  return sender(input);
}
