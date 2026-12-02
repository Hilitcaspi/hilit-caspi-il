import { and, asc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { crmLeads, crmTeamTasks, singles, type Single } from "../drizzle/schema";
import { getDb } from "./db";
import { notifyOwner } from "./_core/notification";
import { novemberBundleProfileRequirements } from "./novemberBundleFirstMatchQueue";

export const REGISTRATION_COMPLETION_TASK_SOURCE = "automation:registration_completion";
/** The owner-created watch expires after this interval; this helper never creates watches. */
export const REGISTRATION_COMPLETION_WATCH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REGISTRATION_COMPLETION_TITLE = "ההרשמה הושלמה — התאמה ממתינה לטיפול";

export function isRegistrationCompletionReady(profile: Single): boolean {
  if (!profile.isPaid || !profile.isActive || profile.isSeed || profile.market !== "il") return false;
  if (!profile.email?.trim()) return false;
  return novemberBundleProfileRequirements({
    first_name: profile.firstName,
    age: profile.age,
    city: profile.city,
    gender: profile.gender,
    seeking_gender: profile.seekingGender,
    height: profile.height,
    photo_url: profile.photoUrl,
    dna_type: profile.dnaType,
    occupation: profile.occupation,
    religiosity: profile.religiosity,
    about: profile.about,
    partner_description: profile.partnerDescription,
    min_age_preference: profile.minAgePreference,
    max_age_preference: profile.maxAgePreference,
    min_height_preference: profile.minHeightPreference,
    max_height_preference: profile.maxHeightPreference,
    religiosity_preference: profile.religiosityPreference,
    location_preference: profile.locationPreference,
    questionnaire_completed_at: profile.questionnaireCompletedAt,
  }).length === 0;
}

/**
 * Consume an explicitly armed owner watch only. No scanning, customer delivery,
 * match generation, approval, watch creation, or unattended retries occur here.
 * A todo -> in_progress compare-and-set prevents concurrent dispatch for one watch.
 */
export async function notifyRegistrationCompletionIfWatched(singleId: number) {
  const db = await getDb();
  if (!db) return { notified: false, reason: "db_unavailable" as const };

  // Only the CRM lead identified by the pre-existing watch may resolve its single.
  // Exact normalized email equality is intentional: no name/phone/fuzzy fallback.
  // Read profile fields only as part of that scoped watch, not every registration.
  const [watch] = await db.select({ task: crmTeamTasks, profile: singles }).from(crmTeamTasks)
    .innerJoin(singles, eq(singles.id, singleId))
    .innerJoin(crmLeads, eq(crmLeads.id, crmTeamTasks.crmLeadId))
    .where(and(
      eq(crmTeamTasks.createdBy, REGISTRATION_COMPLETION_TASK_SOURCE),
      eq(crmTeamTasks.taskType, "profile"),
      eq(crmTeamTasks.status, "todo"),
      gt(crmTeamTasks.dueAt, Date.now()),
      or(isNull(crmTeamTasks.singleId), eq(crmTeamTasks.singleId, singleId)),
      sql`LOWER(TRIM(${crmLeads.email})) = LOWER(TRIM(${singles.email}))`,
    )).orderBy(asc(crmTeamTasks.id)).limit(1);
  if (!watch) return { notified: false, reason: "no_watch" as const };
  const { profile } = watch;
  if (!isRegistrationCompletionReady(profile)) {
    return { notified: false, reason: "not_ready" as const };
  }

  const [claim] = await db.update(crmTeamTasks).set({
    status: "in_progress", singleId: profile.id, updatedAt: Date.now(),
  }).where(and(
    eq(crmTeamTasks.id, watch.task.id),
    eq(crmTeamTasks.createdBy, REGISTRATION_COMPLETION_TASK_SOURCE),
    eq(crmTeamTasks.taskType, "profile"),
    eq(crmTeamTasks.crmLeadId, watch.task.crmLeadId!),
    eq(crmTeamTasks.status, "todo"),
    gt(crmTeamTasks.dueAt, Date.now()),
    or(isNull(crmTeamTasks.singleId), eq(crmTeamTasks.singleId, profile.id)),
  ));
  if (claim.affectedRows !== 1) return { notified: false, reason: "not_claimed" as const };

  let accepted = false;
  try {
    const name = `${profile.firstName} ${profile.lastName || ""}`.trim();
    accepted = await notifyOwner({
      title: REGISTRATION_COMPLETION_TITLE,
      content: `ההרשמה של ${name} הושלמה: פרופיל, תמונה, DNA, שאלון והעדפות. הילית, יש לטפל בהצעת ההתאמה המגיעה במסגרת חבילת נובמבר. אין שליחה אוטומטית.`,
    });
  } catch {
    // An explicit service failure leaves the same watch available for a later
    // authenticated questionnaire retry; no polling or additional channel is used.
    accepted = false;
  }

  // Do not catch a failed acknowledgement write and reopen an already accepted
  // notification: an ambiguous in_progress watch requires manual owner review.
  const completedAt = accepted ? Date.now() : null;
  await db.update(crmTeamTasks).set({
    status: accepted ? "done" : "todo", completedAt, updatedAt: Date.now(),
  }).where(and(
    eq(crmTeamTasks.id, watch.task.id),
    eq(crmTeamTasks.createdBy, REGISTRATION_COMPLETION_TASK_SOURCE),
    eq(crmTeamTasks.status, "in_progress"),
    eq(crmTeamTasks.singleId, profile.id),
  ));
  return { notified: accepted, reason: accepted ? "accepted" as const : "notification_failed" as const, taskId: watch.task.id };
}
