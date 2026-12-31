import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { crmLeads, emailLog, lifecycleMessageKeys, matchmakingAnswers, singles, type Single } from "../drizzle/schema";
import { getDb } from "./db";
import { isPermanentlyBlockedEmail, sendEmail } from "./brevo";
import { isRegistrationCompletionReady } from "./registrationCompletionReminder";
import { hasRegularMatchingAccess } from "./regularMatchingEligibility";
import { buildRegistrationWelcomeEmail, REGISTRATION_WELCOME_SUBJECT } from "./registrationWelcomeCopy";

export const REGISTRATION_WELCOME_KEY = "registration_complete_v1";
/** Hilit's explicit approval: 30 December 2026, 15:41:36 Asia/Jerusalem.
 * Fixed cohort, never a sliding launch/backfill window. */
export const REGISTRATION_WELCOME_ACTIVATED_AT = Date.parse("2026-12-30T13:41:36Z");
const normalize = (email: string) => email.trim().toLowerCase();
const hash = (email: string) => crypto.createHash("sha256").update(normalize(email)).digest("hex");
const affected = (result: any) => Number(result?.[0]?.affectedRows ?? result?.affectedRows ?? result?.rowsAffected ?? 0);
function duplicate(error: any): boolean {
  return error?.code === "ER_DUP_ENTRY" || error?.errno === 1062 || (error?.cause && duplicate(error.cause));
}
export function registrationWelcomeMessageKeys(singleId: number, email: string) {
  return [`${REGISTRATION_WELCOME_KEY}:profile:${singleId}`, `${REGISTRATION_WELCOME_KEY}:recipient:${hash(email)}`];
}
export function isLegacyRegistrationWelcome(journeyKey: string): boolean {
  return journeyKey === "women_matchmaking_welcome" || journeyKey === "men_matchmaking_welcome";
}

// Server-side structural contract of the native scientific questionnaire. Keep
// conditional questions aligned with the native UI; no client code is imported
// into the mail service and no new registration/auth/payment gate is imposed.
export const REGISTRATION_WELCOME_QUESTIONS: readonly {
  id: string; count: number; rank?: boolean; chapter2?: boolean; parents?: boolean; age?: number;
}[] = [
  { id: "q_commitment", count: 5, rank: true }, { id: "q_conflict_style", count: 4 },
  { id: "q_love_language", count: 5, rank: true }, { id: "q_attachment", count: 4 },
  { id: "q_kids_future", count: 4 }, { id: "q_kids_flexibility", count: 4, age: 38 },
  { id: "q_marriage", count: 4 }, { id: "q_living_together", count: 4 },
  { id: "q_friday_night", count: 4 }, { id: "q_religion", count: 4 }, { id: "q_travel", count: 4 },
  { id: "q_travel_frequency", count: 4 }, { id: "q_money", count: 4 },
  { id: "q_lifestyle_economic", count: 4 }, { id: "q_financial_independence", count: 4 },
  { id: "q_energy", count: 3 }, { id: "q_communication", count: 4 }, { id: "q_ambition", count: 4 },
  { id: "q_humor", count: 4 }, { id: "q_location", count: 3 }, { id: "q_kids_existing", count: 4 },
  { id: "q_age_gap", count: 4 }, { id: "q_past_relationship", count: 3 }, { id: "q_pets", count: 4 },
  { id: "q_step_parent", count: 4, chapter2: true },
  { id: "q_kids_involvement", count: 4, chapter2: true, parents: true },
  { id: "q_relationship_pace", count: 3, chapter2: true },
  { id: "q_smoking_status", count: 3 }, { id: "q_smoking_pref", count: 3 },
];
export function registrationWelcomeQuestions(profile: Pick<Single, "age" | "maritalStatus" | "hasKids">) {
  const chapter2 = profile.maritalStatus === "divorced" || profile.maritalStatus === "widowed";
  return REGISTRATION_WELCOME_QUESTIONS.filter(q => !(q.chapter2 && !chapter2)
    && !(q.parents && !profile.hasKids) && !(chapter2 && ["q_kids_future", "q_marriage"].includes(q.id))
    && !(q.age && profile.age < q.age));
}
export function hasCompleteWelcomeAnswers(profile: Single, json: string): boolean {
  try {
    const answers = JSON.parse(json);
    if (!Array.isArray(answers) || !answers.length) return false;
    const byId = new Map<string, any>();
    for (const answer of answers) {
      const q = REGISTRATION_WELCOME_QUESTIONS.find(q => q.id === answer?.qId);
      if (!q || byId.has(q.id) || ![0, 1, 2].includes(answer.importance)) return false;
      const valid = (n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) < q.count;
      if (q.rank ? !Array.isArray(answer.myAnswer) || answer.myAnswer.length < 1 || answer.myAnswer.length > 3 || new Set(answer.myAnswer).size !== answer.myAnswer.length || !answer.myAnswer.every(valid) : !valid(answer.myAnswer)) return false;
      byId.set(q.id, answer);
    }
    return registrationWelcomeQuestions(profile).every(q => byId.has(q.id));
  } catch { return false; }
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type RegistrationWelcomeInput = {
  singleId: number; email: string;
  /** Original durable completion evidence, NOT updatedAt or a CRM transition time. */
  completedAt: number;
};
export type RegistrationWelcomeState = "accepted" | "blocked" | "failed" | "unknown" | "skipped";
export type RegistrationWelcomeDependencies = {
  getDb: () => Promise<Db | null>;
  checkSmtpBlocked: (email: string) => Promise<boolean>;
  permanentlyBlocked: (email: string) => boolean;
  send: typeof sendEmail;
  now: () => number;
};
async function checkSmtpBlocked(email: string) {
  // Existing read-only SMTP reader. Marketing blacklisting is NOT an essential
  // service-email block, and this service never edits/unblocks a provider contact.
  const { readBrevoBlockedRecipientSet } = await import("./liveLaunchCampaign");
  return (await readBrevoBlockedRecipientSet()).has(normalize(email));
}
const defaults: RegistrationWelcomeDependencies = { getDb, checkSmtpBlocked, permanentlyBlocked: email => isPermanentlyBlockedEmail(email), send: input => sendEmail(input), now: () => Date.now() };

async function loadEligible(db: Db, input: RegistrationWelcomeInput, now: number) {
  const members = await db.select().from(singles)
    .where(sql`LOWER(TRIM(${singles.email})) = ${normalize(input.email)}`).limit(2);
  if (members.length !== 1) return null;
  const profile = members[0];
  if (profile.id !== input.singleId || normalize(profile.email || "") !== normalize(input.email)
    || !profile.questionnaireToken || profile.boostExcluded
    || profile.market !== "il" || (profile.country && profile.country !== "IL")
    || profile.questionnaireCompletedAt !== input.completedAt
    || input.completedAt < REGISTRATION_WELCOME_ACTIVATED_AT || input.completedAt > now
    || !hasRegularMatchingAccess(profile) || !isRegistrationCompletionReady(profile)) return null;
  const answers = await db.select().from(matchmakingAnswers).where(eq(matchmakingAnswers.singleId, profile.id)).limit(2);
  if (answers.length !== 1 || answers[0].completedAt !== input.completedAt || !hasCompleteWelcomeAnswers(profile, answers[0].answersJson)) return null;
  const [unsubscribed] = await db.select({ id: crmLeads.id }).from(crmLeads).where(and(
    sql`LOWER(TRIM(${crmLeads.email})) = ${normalize(input.email)}`, eq(crmLeads.emailUnsubscribed, true),
  )).limit(1);
  return { profile, includeSecondary: !!profile.consentEmailMarketing && !unsubscribed };
}

/** Only event-scoped invocations after durable native questionnaire completion
 * (or its relevant missing-field transition). No scanning, backfill, timers or
 * automatic retries. Both identities are permanently claimed, even on unknown
 * acceptance/crash; the generic pending-mail worker cannot see processing rows. */
export async function sendRegistrationWelcomeOnce(input: RegistrationWelcomeInput, dependencies: Partial<RegistrationWelcomeDependencies> = {}): Promise<{ state: RegistrationWelcomeState; reason?: string }> {
  const d = { ...defaults, ...dependencies };
  const now = d.now();
  if (!Number.isSafeInteger(input.singleId) || input.singleId <= 0 || !Number.isSafeInteger(input.completedAt)
    || input.completedAt < REGISTRATION_WELCOME_ACTIVATED_AT || now < REGISTRATION_WELCOME_ACTIVATED_AT
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) return { state: "skipped", reason: "outside_completion_cohort" };
  let db: Db | null;
  try { db = await d.getDb(); } catch { return { state: "failed", reason: "database_unavailable" }; }
  if (!db) return { state: "failed", reason: "database_unavailable" };
  let initial: Awaited<ReturnType<typeof loadEligible>>;
  try { initial = await loadEligible(db, input, now); } catch { return { state: "failed", reason: "eligibility_unavailable" }; }
  if (!initial) return { state: "skipped", reason: "ineligible_or_incomplete" };
  const keys = registrationWelcomeMessageKeys(input.singleId, initial.profile.email!);
  let logId: number;
  try {
    logId = await db.transaction(async tx => {
      for (const messageKey of keys) await tx.insert(lifecycleMessageKeys).values({ messageKey, createdAt: now });
      const inserted = await tx.insert(emailLog).values({ recipientEmail: initial!.profile.email!, recipientName: initial!.profile.firstName,
        journeyKey: REGISTRATION_WELCOME_KEY, emailIndex: 1, subject: REGISTRATION_WELCOME_SUBJECT,
        // No stale bearer/content before the post-claim fresh-state read.
        htmlBody: "", textBody: "", scheduledAt: now, status: "processing", sentAt: null,
        errorMessage: JSON.stringify({ state: "unknown", reason: "claimed_no_automatic_retry" }), createdAt: now });
      const id = Number((inserted as any)?.[0]?.insertId ?? (inserted as any)?.insertId ?? 0);
      if (!id) throw new Error("registration_welcome_log_missing");
      for (const messageKey of keys) await tx.update(lifecycleMessageKeys).set({ emailLogId: id }).where(eq(lifecycleMessageKeys.messageKey, messageKey));
      return id;
    });
  } catch (error) {
    return duplicate(error) ? { state: "skipped", reason: "permanent_claim_exists" } : { state: "failed", reason: "claim_not_committed" };
  }
  const finish = async (state: Exclude<RegistrationWelcomeState, "skipped">, reason: string, messageId?: string) => {
    try {
      const result = await db!.update(emailLog).set({ status: state === "accepted" ? "sent" : state === "blocked" ? "cancelled" : "failed",
        sentAt: state === "accepted" ? d.now() : null, errorMessage: JSON.stringify({ state, reason, ...(messageId ? { messageId } : {}) }),
      }).where(and(eq(emailLog.id, logId), eq(emailLog.status, "processing")));
      if (affected(result) !== 1) return { state: "unknown" as const, reason: "outcome_not_persisted" };
    } catch { return { state: "unknown" as const, reason: "outcome_not_persisted" }; }
    return { state, reason };
  };
  try {
    let fresh = await loadEligible(db, input, d.now());
    if (!fresh) return finish("blocked", "eligibility_changed");
    if (d.permanentlyBlocked(fresh.profile.email!)) return finish("blocked", "permanently_blocked");
    if (await d.checkSmtpBlocked(fresh.profile.email!)) return finish("blocked", "provider_smtp_blocked");
    // A read-only provider check may take time. Recheck ownership, consent and
    // persisted answers AFTER it, immediately before rendering the original link.
    fresh = await loadEligible(db, input, d.now());
    if (!fresh) return finish("blocked", "eligibility_changed");
    if (d.permanentlyBlocked(fresh.profile.email!)) return finish("blocked", "permanently_blocked");
    const content = buildRegistrationWelcomeEmail({ email: fresh.profile.email!, questionnaireToken: fresh.profile.questionnaireToken! }, fresh.includeSecondary);
    const saved = await db.update(emailLog).set({ htmlBody: content.htmlBody, textBody: content.textBody }).where(and(eq(emailLog.id, logId), eq(emailLog.status, "processing")));
    if (affected(saved) !== 1) return finish("unknown", "content_not_persisted");
    const response = await d.send({ to: { email: fresh.profile.email!, name: fresh.profile.firstName }, subject: content.subject, htmlContent: content.htmlBody, textContent: content.textBody });
    const id = typeof response?.messageId === "string" ? response.messageId.trim() : "";
    if (/^blocked$/i.test(id)) return finish("blocked", "provider_blocked");
    if (response?.success === true && id && !/\s/.test(id) && !/^(duplicate|unknown|pending|null|undefined|empty)$/i.test(id)) return finish("accepted", "provider_accepted", id);
    // Explicit provider rejection is failed; timeouts/transport exceptions and
    // success-without-ID are unknown. Never log raw errors containing a bearer.
    if (response?.success === false && response.error && !/timeout|timed out|fetch failed|network|socket|exception|ECONN|ENOTFOUND|abort|API_KEY/i.test(response.error)) return finish("failed", "provider_rejected");
    return finish("unknown", "provider_acceptance_unconfirmed");
  } catch { return finish("unknown", "delivery_or_check_unconfirmed"); }
}
