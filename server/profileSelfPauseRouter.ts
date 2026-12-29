import { createHash, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { lifecycleRunClaims, singles } from "../drizzle/schema";
import type { ProfileSelfPauseState } from "../shared/profileSelfPause";
import { publicProcedure, router } from "./_core/trpc";
import { isPermanentlyBlockedEmail } from "./brevo";
import { getDb } from "./db";
import { normalizeEmail } from "./emailNormalization";

const credentialsSchema = z.object({
  email: z.string().trim().email().max(320),
  token: z.string().min(1).max(64),
});
const changeSchema = credentialsSchema.extend({
  action: z.enum(["pause", "resume"]),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  operationId: z.string().uuid(),
  confirmation: z.literal(true),
});
const markerSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("profile_self_pause"),
    ownerHash: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum(["paused", "resumed"]),
    profileFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    operationId: z.string().uuid(),
  })
  .strict();
const receiptSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("profile_self_pause_receipt"),
    ownerHash: z.string(),
    action: z.enum(["pause", "resume"]),
    profileFingerprint: z.string(),
    markerJson: z.string(),
  })
  .strict();
type Credentials = z.infer<typeof credentialsSchema>;
type Marker = z.infer<typeof markerSchema>;
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

const profileColumns = {
  id: singles.id,
  email: singles.email,
  questionnaireToken: singles.questionnaireToken,
  isActive: singles.isActive,
  isPaid: singles.isPaid,
  isSeed: singles.isSeed,
  questionnaireCompletedAt: singles.questionnaireCompletedAt,
  age: singles.age,
  city: singles.city,
  consentMatchmaking: singles.consentMatchmaking,
  consentDataSharing: singles.consentDataSharing,
  consentEmailMarketing: singles.consentEmailMarketing,
  subscriptionStatus: singles.subscriptionStatus,
  subscriptionCancelledAt: singles.subscriptionCancelledAt,
  market: singles.market,
  country: singles.country,
  updatedAt: singles.updatedAt,
};
type Profile = {
  [K in keyof typeof profileColumns]: (typeof singles.$inferSelect)[K];
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const markerKey = (id: number) => `profile-self-pause:v1:${id}`;
const receiptKey = (id: number, operationId: string) =>
  `profile-self-pause-op:v1:${id}:${operationId}`;
const fingerprint = (profile: Profile) => hash(JSON.stringify(profile));
const ownerHash = (input: Credentials) =>
  hash(JSON.stringify([normalizeEmail(input.email), input.token]));
function exactToken(left: string | null, right: string) {
  if (!left) return false;
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function parseMarker(
  row: { status: string; resultJson: string | null } | undefined
): Marker | null {
  if (row?.status !== "completed" || !row.resultJson) return null;
  try {
    return markerSchema.parse(JSON.parse(row.resultJson));
  } catch {
    return null;
  }
}
const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "מצב הפרופיל השתנה. יש לבדוק את המצב מחדש לפני פעולה נוספת.",
  });
const unavailable = () =>
  new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      "לא הצלחנו לאמת את השמירה כרגע. יש לבדוק את המצב מחדש; לא בוצעה פעולה חוזרת אוטומטית.",
  });
const unauthorized = () =>
  new TRPCError({
    code: "UNAUTHORIZED",
    message: "לא ניתן לאמת את הגישה. יש להיכנס דרך הקישור האישי התקין.",
  });
function changed(result: unknown) {
  const value = result as
    | { affectedRows?: number }
    | [{ affectedRows?: number }];
  return Number(
    Array.isArray(value) ? value[0]?.affectedRows : value?.affectedRows
  );
}

/** No identity or profile is returned. Changes by staff invalidate the self-pause proof.
 * A changed/incomplete/unpaid self-paused profile stays labelled paused, but cannot resume.
 */
function stateFor(
  profile: Profile,
  markerRow: { status: string; resultJson: string | null } | undefined,
  input: Credentials
): ProfileSelfPauseState {
  const marker = parseMarker(markerRow);
  const ownPause =
    marker?.ownerHash === ownerHash(input) && marker.state === "paused";
  const status = profile.isActive
    ? "active"
    : ownPause
      ? "self_paused"
      : "inactive";
  let reason: ProfileSelfPauseState["reason"] = null;
  if (
    isPermanentlyBlockedEmail(profile.email || "") ||
    profile.isSeed ||
    !profile.isPaid ||
    !profile.consentMatchmaking ||
    !profile.consentDataSharing ||
    profile.market !== "il" ||
    profile.country !== "IL" ||
    profile.subscriptionStatus === "cancelled" ||
    profile.subscriptionCancelledAt != null
  )
    reason = "not_eligible";
  else if (
    !profile.questionnaireCompletedAt ||
    profile.age < 18 ||
    !profile.city.trim()
  )
    reason = "incomplete";
  else if (!profile.isActive && !ownPause) reason = "not_self_paused";
  else if (ownPause && marker.profileFingerprint !== fingerprint(profile))
    reason = "state_changed";
  return {
    status,
    canPause: profile.isActive && reason === null,
    canResume: !profile.isActive && ownPause && reason === null,
    reason,
    revision: hash(
      JSON.stringify([
        fingerprint(profile),
        markerRow?.status ?? null,
        markerRow?.resultJson ?? null,
      ])
    ),
  };
}

async function readOwned(tx: Transaction, input: Credentials) {
  // SQL token equality may use a case-insensitive collation; exact comparison below is mandatory.
  // Lock the owner row before the namespaced marker: serializes concurrent first pauses too.
  const profiles = await tx
    .select(profileColumns)
    .from(singles)
    .where(
      and(
        sql`LOWER(TRIM(${singles.email})) = ${normalizeEmail(input.email)}`,
        eq(singles.questionnaireToken, input.token)
      )
    )
    .limit(2)
    .for("update");
  if (
    profiles.length !== 1 ||
    normalizeEmail(profiles[0].email || "") !== normalizeEmail(input.email) ||
    !exactToken(profiles[0].questionnaireToken, input.token)
  )
    throw unauthorized();
  const profile = profiles[0];
  const [marker] = await tx
    .select()
    .from(lifecycleRunClaims)
    .where(eq(lifecycleRunClaims.runKey, markerKey(profile.id)))
    .limit(1)
    .for("update");
  return { profile, marker };
}

/** Uses only singles + existing lifecycle_run_claims, never provider/generator/match/payment services.
 * Marker and immutable operation receipts are committed with the one permitted profile change.
 * Existing staff close clears the token/consents, while staff deactivate changes updatedAt;
 * either prevents this route from reopening the profile. Missing/corrupt markers fail closed.
 */
export function createProfileSelfPauseRouter(
  deps: { getDb?: () => Promise<Db | null>; now?: () => number } = {}
) {
  const loadDb = deps.getDb ?? getDb;
  const clock = deps.now ?? Date.now;
  async function run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      const db = await loadDb();
      if (!db) throw unavailable();
      // Await commit too: an in-transaction read is not proof that commit succeeded.
      return await db.transaction(work);
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      // Never send raw SQL/provider errors or credentials to the browser (or logs).
      throw unavailable();
    }
  }
  return router({
    getState: publicProcedure.input(credentialsSchema).query(({ input }) =>
      run(async tx => {
        const { profile, marker } = await readOwned(tx, input);
        return stateFor(profile, marker, input);
      })
    ),
    change: publicProcedure.input(changeSchema).mutation(({ input }) =>
      run(async tx => {
        const { profile, marker } = await readOwned(tx, input);
        const state = stateFor(profile, marker, input);
        const key = receiptKey(profile.id, input.operationId);
        const [prior] = await tx
          .select()
          .from(lifecycleRunClaims)
          .where(eq(lifecycleRunClaims.runKey, key))
          .limit(1)
          .for("update");
        if (prior) {
          let receipt: z.infer<typeof receiptSchema>;
          try {
            receipt = receiptSchema.parse(JSON.parse(prior.resultJson || ""));
          } catch {
            throw conflict();
          }
          // Idempotence never returns historical success after a later staff/owner change.
          if (
            prior.status !== "completed" ||
            receipt.ownerHash !== ownerHash(input) ||
            receipt.action !== input.action ||
            receipt.profileFingerprint !== fingerprint(profile) ||
            receipt.markerJson !== marker?.resultJson ||
            (input.action === "pause"
              ? state.status !== "self_paused"
              : state.status !== "active") ||
            state.reason !== null
          )
            throw conflict();
          return state;
        }
        if (state.revision !== input.expectedRevision) throw conflict();
        if (input.action === "pause" ? !state.canPause : !state.canResume) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "הפעולה אינה זמינה במצב הנוכחי. החזרה עצמאית אפשרית רק אחרי הקפאה עצמית מאומתת, בלי לעקוף שינוי צוות או תנאי חברות.",
          });
        }
        const time = clock();
        if (!Number.isSafeInteger(time) || time <= 0) throw unavailable();
        const updatedAt = Math.max(time, profile.updatedAt + 1);
        // Narrow CAS defends even an unexpected non-locking adapter; no other columns are changed.
        const result = await tx
          .update(singles)
          .set({ isActive: input.action === "resume", updatedAt })
          .where(
            and(
              eq(singles.id, profile.id),
              eq(singles.updatedAt, profile.updatedAt),
              eq(singles.isActive, profile.isActive),
              eq(singles.questionnaireToken, input.token)
            )
          );
        if (changed(result) !== 1) throw conflict();
        const [fresh] = await tx
          .select(profileColumns)
          .from(singles)
          .where(eq(singles.id, profile.id))
          .limit(1)
          .for("update");
        const expected = {
          ...profile,
          isActive: input.action === "resume",
          updatedAt,
        };
        if (!fresh || fingerprint(fresh) !== fingerprint(expected))
          throw unavailable();
        const next: Marker = {
          version: 1,
          kind: "profile_self_pause",
          ownerHash: ownerHash(input),
          state: input.action === "pause" ? "paused" : "resumed",
          profileFingerprint: fingerprint(fresh),
          operationId: input.operationId,
        };
        const markerJson = JSON.stringify(next);
        const persisted = {
          status: "completed" as const,
          completedAt: updatedAt,
          resultJson: markerJson,
        };
        if (marker)
          await tx
            .update(lifecycleRunClaims)
            .set(persisted)
            .where(
              and(
                eq(lifecycleRunClaims.runKey, markerKey(profile.id)),
                eq(lifecycleRunClaims.startedAt, marker.startedAt)
              )
            );
        else
          await tx.insert(lifecycleRunClaims).values({
            runKey: markerKey(profile.id),
            startedAt: updatedAt,
            ...persisted,
          });
        const receiptJson = JSON.stringify({
          version: 1,
          kind: "profile_self_pause_receipt",
          ownerHash: ownerHash(input),
          action: input.action,
          profileFingerprint: fingerprint(fresh),
          markerJson,
        });
        await tx.insert(lifecycleRunClaims).values({
          runKey: key,
          startedAt: updatedAt,
          status: "completed",
          completedAt: updatedAt,
          resultJson: receiptJson,
        });
        const [verifiedMarker] = await tx
          .select()
          .from(lifecycleRunClaims)
          .where(eq(lifecycleRunClaims.runKey, markerKey(profile.id)))
          .limit(1)
          .for("update");
        const [verifiedReceipt] = await tx
          .select()
          .from(lifecycleRunClaims)
          .where(eq(lifecycleRunClaims.runKey, key))
          .limit(1)
          .for("update");
        if (
          verifiedMarker?.status !== "completed" ||
          verifiedMarker.resultJson !== markerJson ||
          verifiedReceipt?.status !== "completed" ||
          verifiedReceipt.resultJson !== receiptJson
        )
          throw unavailable();
        return stateFor(fresh, verifiedMarker, input);
      })
    ),
  });
}

/** Staff deactivation must call this in the SAME transaction as its singles write,
 * after acquiring/writing the singles row. A staff no-op isActive=false write could
 * otherwise share the pause's millisecond timestamp and be indistinguishable.
 * Staff close also revokes token/consents, but may use this helper for explicit proof revocation.
 */
export async function invalidateProfileSelfPause(
  tx: Transaction,
  singleId: number
) {
  await tx
    .update(lifecycleRunClaims)
    .set({ status: "failed", resultJson: null })
    .where(eq(lifecycleRunClaims.runKey, markerKey(singleId)));
}

export const profileSelfPauseRouter = createProfileSelfPauseRouter();
