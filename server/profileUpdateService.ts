import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { profileUpdateRequests, singles } from "../drizzle/schema";
import { profileUpdateApprovalData, profileUpdateChangesSchema, type ProfileUpdateChanges } from "../shared/profileUpdateInput";
import type { getDb } from "./db";

type ProfileUpdateDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const missingProfile = () => new TRPCError({ code: "NOT_FOUND", message: "פרופיל לא נמצא" });
const conflict = () => new TRPCError({ code: "CONFLICT", message: "בקשת העדכון השתנתה. יש לרענן את הבקשה לפני ניסיון נוסף" });
const persistenceFailure = () => new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "לא ניתן לשמור את בקשת העדכון כרגע. אפשר לנסות שוב" });

/** The single-row lock serializes submissions (including the first one) and reviews.
 * No delete: older approved/rejected requests remain intact; failures roll back.
 * Call only after profileUpdateInputSchema parses the public request.
 */
export async function submitProfileUpdateRequest(db: ProfileUpdateDb, token: string, rawChanges: ProfileUpdateChanges,
  expectedPending?: { id: number; createdAt: number } | null) {
  const parsed = profileUpdateChangesSchema.parse(rawChanges);
  const changes = Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined));
  if (Object.keys(changes).length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "יש להזין לפחות פרט אחד לעדכון" });
  try {
    return await db.transaction(async tx => {
      const owners = await tx.select({ id: singles.id, questionnaireToken: singles.questionnaireToken }).from(singles)
        .where(eq(singles.questionnaireToken, token)).limit(2).for("update");
      if (owners.length !== 1 || owners[0].questionnaireToken !== token) throw missingProfile();
      const single = owners[0];
      const pending = await tx.select().from(profileUpdateRequests)
        .where(and(eq(profileUpdateRequests.singleId, single.id), eq(profileUpdateRequests.status, "pending"))).for("update");
      if (pending.length > 1) throw conflict(); // Do not destroy older duplicate requests.
      const existing = pending[0];
      if (expectedPending && (!existing || existing.id !== expectedPending.id || existing.createdAt !== expectedPending.createdAt)) throw conflict();
      if (!expectedPending && existing) throw conflict(); // Never overwrite a pending draft the client did not observe.
      let previous: ProfileUpdateChanges = {};
      if (existing) {
        try { previous = profileUpdateChangesSchema.parse(JSON.parse(existing.changesJson)); }
        catch { throw conflict(); } // Preserve unrecognized/malformed old requests for staff review.
      }
      const { photoUrl, ...otherChanges } = changes;
      const combined = profileUpdateChangesSchema.parse({ ...previous, ...otherChanges });
      const values = {
        changesJson: JSON.stringify(combined),
        pendingPhotoUrl: typeof photoUrl === "string" ? photoUrl : existing?.pendingPhotoUrl ?? null,
        status: "pending" as const,
        createdAt: Math.max(Date.now(), (existing?.createdAt ?? 0) + 1),
        adminNote: null,
        reviewedAt: null,
      };
      if (existing) {
        await tx.update(profileUpdateRequests).set(values)
          .where(and(eq(profileUpdateRequests.id, existing.id), eq(profileUpdateRequests.singleId, single.id), eq(profileUpdateRequests.status, "pending")));
      } else {
        await tx.insert(profileUpdateRequests).values({ singleId: single.id, ...values });
      }
      const persisted = await tx.select().from(profileUpdateRequests)
        .where(and(eq(profileUpdateRequests.singleId, single.id), eq(profileUpdateRequests.status, "pending")));
      if (persisted.length !== 1 || persisted[0].changesJson !== values.changesJson
        || persisted[0].pendingPhotoUrl !== values.pendingPhotoUrl || persisted[0].createdAt !== values.createdAt) throw persistenceFailure();
      return { success: true as const, requestId: persisted[0].id, createdAt: persisted[0].createdAt };
    });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw persistenceFailure();
  }
}

/** Team authorization remains in the route. Only approval updates singles;
 * the approved profile and request status are committed together.
 */
export async function reviewProfileUpdateRequest(db: ProfileUpdateDb, input: {
  requestId: number; action: "approve" | "reject"; adminNote?: string;
}) {
  try {
    return await db.transaction(async tx => {
      const [reference] = await tx.select({ singleId: profileUpdateRequests.singleId }).from(profileUpdateRequests)
        .where(eq(profileUpdateRequests.id, input.requestId)).limit(1);
      if (!reference) throw new TRPCError({ code: "NOT_FOUND", message: "בקשת עדכון לא נמצאה" });
      // Same lock order as submit; never approve a request replaced concurrently.
      const [single] = await tx.select({ id: singles.id }).from(singles)
        .where(eq(singles.id, reference.singleId)).limit(1).for("update");
      if (!single) throw missingProfile();
      const [request] = await tx.select().from(profileUpdateRequests)
        .where(eq(profileUpdateRequests.id, input.requestId)).limit(1).for("update");
      if (!request || request.status !== "pending") throw conflict();
      if (input.action === "approve") {
        let updateData;
        try { updateData = profileUpdateApprovalData(JSON.parse(request.changesJson), request.pendingPhotoUrl); }
        catch { throw new TRPCError({ code: "BAD_REQUEST", message: "פרטי הבקשה אינם תקינים. יש לבדוק אותם לפני אישור" }); }
        if (Object.keys(updateData).length > 0) await tx.update(singles).set(updateData).where(eq(singles.id, request.singleId));
      }
      const status = input.action === "approve" ? "approved" : "rejected";
      await tx.update(profileUpdateRequests).set({ status, adminNote: input.adminNote ?? null, reviewedAt: Date.now() })
        .where(and(eq(profileUpdateRequests.id, request.id), eq(profileUpdateRequests.status, "pending")));
      const [persisted] = await tx.select().from(profileUpdateRequests).where(eq(profileUpdateRequests.id, request.id)).limit(1);
      if (!persisted || persisted.status !== status) throw persistenceFailure();
      return { success: true as const };
    });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw persistenceFailure();
  }
}
