import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { personalMatchmakingPurchases, personalMatchmakingSavedCandidates, singles, type PersonalMatchmakingPurchase, type PersonalMatchmakingSavedCandidate } from "../drizzle/schema";
import type { PersonalCandidateInput, PersonalCandidateView } from "../shared/personalMatchmakingCandidates";
import { getDb } from "./db";
import { israelCalendarDate, isValidExternalProposalDate, type ExternalProposalActor } from "./personalMatchmakingExternal";

export const personalCandidateOwnerInputSchema = z.object({ singleId: z.number().int().positive() }).strict();
export const personalCandidateSearchInputSchema = personalCandidateOwnerInputSchema.extend({ query: z.string().trim().min(2).max(100) }).strict();
export const personalCandidateInputSchema = z.object({
  id: z.string().uuid().transform(value => value.toLowerCase()),
  singleId: z.number().int().positive(),
  candidateSingleId: z.number().int().positive(),
  expectedRevision: z.number().int().positive().optional(),
  status: z.enum(["potential", "offered", "archived"]),
  purchaseId: z.number().int().positive().nullable(),
  matchDate: z.string().refine(isValidExternalProposalDate, "יש להזין תאריך תקין בפורמט YYYY-MM-DD").nullable(),
  notes: z.string().trim().max(2000),
}).strict().superRefine((input, ctx) => {
  if (input.singleId === input.candidateSingleId) ctx.addIssue({ code: "custom", path: ["candidateSingleId"], message: "לא ניתן לשמור את בעל הפרופיל כמועמד לעצמו" });
  if (input.status === "offered" ? input.purchaseId == null || input.matchDate == null : input.purchaseId != null || input.matchDate != null) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "רק הצעה שבוצעה בפועל חייבת להיות משויכת לרכישה ולתאריך; לפוטנציאל וארכיון יש להשאיר אותם ריקים" });
  }
});

const profileFields = { id: singles.id, firstName: singles.firstName, lastName: singles.lastName, age: singles.age, city: singles.city, photoUrl: singles.photoUrl, isActive: singles.isActive };
const eligibleProfileWhere = () => and(eq(singles.isSeed, false), or(eq(singles.market, "il"), sql`${singles.market} IS NULL`));
const conflict = () => new TRPCError({ code: "CONFLICT", message: "הרשומה השתנתה או שהמועמד כבר שמור. יש לרענן ולעדכן את הרשומה הקיימת" });
function sanitized(error: unknown, message: string): never {
  if (error instanceof TRPCError) throw error;
  const dbError = error as { code?: string; cause?: { code?: string } };
  if ((dbError?.code || dbError?.cause?.code) === "ER_DUP_ENTRY") throw conflict();
  throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message });
}

/** Reads only, including for a queue-marked owner without any paid purchase. */
async function requireOwner(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, singleId: number) {
  const [owner] = await db.select({ id: singles.id, isPersonalMatchmaking: singles.isPersonalMatchmaking }).from(singles)
    .where(and(eq(singles.id, singleId), eligibleProfileWhere())).limit(1);
  if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "פרופיל קליק אישי לא נמצא" });
  if (!owner.isPersonalMatchmaking) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הפרופיל אינו מסומן לקליק אישי" });
}

export function savedCandidateCountsTowardTarget(purchase: PersonalMatchmakingPurchase | undefined, row: PersonalMatchmakingSavedCandidate, now = Date.now()): boolean {
  return Boolean(purchase && row.status === "offered" && row.purchaseId === purchase.id && row.ownerSingleId === purchase.singleId &&
    row.candidateSingleId !== row.ownerSingleId && purchase.status !== "requires_review" &&
    purchase.meetingAt != null && Number.isFinite(purchase.meetingAt) && purchase.meetingAt <= now &&
    row.matchDate && isValidExternalProposalDate(row.matchDate) && row.matchDate >= israelCalendarDate(purchase.meetingAt) && row.matchDate <= israelCalendarDate(now));
}

export async function listPersonalCandidates(input: { singleId: number }) {
  try {
    const db = await getDb(); if (!db) throw new Error("database_unavailable");
    await requireOwner(db, input.singleId);
    const rows = await db.select().from(personalMatchmakingSavedCandidates).where(eq(personalMatchmakingSavedCandidates.ownerSingleId, input.singleId))
      .orderBy(desc(personalMatchmakingSavedCandidates.updatedAt), desc(personalMatchmakingSavedCandidates.id)).limit(101);
    const page = rows.slice(0, 100);
    const candidateIds = page.map(row => row.candidateSingleId);
    const profiles = candidateIds.length ? await db.select(profileFields).from(singles).where(and(inArray(singles.id, candidateIds), eligibleProfileWhere())) : [];
    const byId = new Map(profiles.map(row => [row.id, row]));
    const purchases = await db.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.singleId, input.singleId))
      .orderBy(desc(personalMatchmakingPurchases.id)).limit(101);
    const purchasePage = purchases.slice(0, 100);
    const { loadPersonalProposalProgress } = await import("./personalMatchmakingProposals");
    const progress = await loadPersonalProposalProgress(purchasePage, { includeExternalDetails: false });
    const now = Date.now();
    const items: PersonalCandidateView[] = page.flatMap(row => {
      const profile = byId.get(row.candidateSingleId); if (!profile) return [];
      return [{ id: row.id, singleId: row.ownerSingleId, candidateSingleId: row.candidateSingleId,
        candidateName: [profile.firstName, profile.lastName].filter(Boolean).join(" "), age: profile.age, city: profile.city,
        photoUrl: profile.photoUrl, isActive: profile.isActive, status: row.status, purchaseId: row.purchaseId,
        matchDate: row.matchDate, notes: row.notes, revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt,
        countsTowardTarget: savedCandidateCountsTowardTarget(purchasePage.find(p => p.id === row.purchaseId), row, now) }];
    });
    return { items, hasMore: rows.length > 100 || purchases.length > 100, purchases: purchasePage.map(purchase => {
      const counts = progress.get(purchase.id);
      const deliveredPersonalCount = counts?.deliveredPersonalCount ?? 0;
      const status = purchase.status !== "requires_review" && deliveredPersonalCount >= purchase.proposalTarget ? "completed" as const
        : purchase.status === "active" && purchase.serviceEndsAt != null && purchase.serviceEndsAt <= now ? "continuing" as const : purchase.status;
      return { id: purchase.id, meetingAt: purchase.meetingAt, status, proposalTarget: purchase.proposalTarget,
        deliveredPersonalCount, remainingPersonalCount: Math.max(0, purchase.proposalTarget - deliveredPersonalCount) };
    }) };
  } catch (error) { sanitized(error, "לא ניתן לטעון כרגע את מועמדי קליק אישי"); }
}

export async function searchPersonalCandidates(input: { singleId: number; query: string }) {
  const parsed = personalCandidateSearchInputSchema.safeParse(input);
  if (!parsed.success) throw new TRPCError({ code: "BAD_REQUEST", message: "יש להזין לפחות שני תווים לחיפוש" });
  try {
    const db = await getDb(); if (!db) throw new Error("database_unavailable");
    await requireOwner(db, parsed.data.singleId);
    // LOCATE is parameterized and treats %, _ and backslashes literally, not as wildcards.
    const items = await db.select(profileFields).from(singles).where(and(eligibleProfileWhere(), ne(singles.id, parsed.data.singleId),
      sql`LOCATE(${parsed.data.query}, CONCAT_WS(' ', ${singles.firstName}, ${singles.lastName})) > 0`))
      .orderBy(singles.firstName, singles.lastName, singles.id).limit(26);
    return { items: items.slice(0, 25), hasMore: items.length > 25 };
  } catch (error) { sanitized(error, "לא ניתן לחפש כרגע מועמדים"); }
}

const payloadFields = ["status", "purchaseId", "matchDate", "notes"] as const;
/** Explicit authorized staff declaration, NOT delivery evidence. No match/provider mutations. */
export async function savePersonalCandidate(raw: PersonalCandidateInput, actor: ExternalProposalActor) {
  const parsed = personalCandidateInputSchema.safeParse(raw);
  if (!parsed.success) throw new TRPCError({ code: "BAD_REQUEST", message: parsed.error.issues[0]?.message || "פרטי המועמד אינם תקינים" });
  const input = parsed.data;
  try {
    const db = await getDb(); if (!db) throw new Error("database_unavailable");
    return await db.transaction(async tx => {
      // Owner lock serializes duplicate shortlist edits even when there is no purchase.
      const [owner] = await tx.select({ id: singles.id, isPersonalMatchmaking: singles.isPersonalMatchmaking }).from(singles)
        .where(and(eq(singles.id, input.singleId), eligibleProfileWhere())).limit(1).for("update");
      if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "פרופיל קליק אישי לא נמצא" });
      if (!owner.isPersonalMatchmaking) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "הפרופיל אינו מסומן לקליק אישי" });
      const [candidate] = await tx.select({ id: singles.id }).from(singles)
        .where(and(eq(singles.id, input.candidateSingleId), eligibleProfileWhere())).limit(1);
      if (!candidate) throw new TRPCError({ code: "NOT_FOUND", message: "המועמד לא נמצא" });
      const [prior] = await tx.select().from(personalMatchmakingSavedCandidates).where(eq(personalMatchmakingSavedCandidates.id, input.id)).limit(1).for("update");
      if (prior && (prior.ownerSingleId !== input.singleId || prior.candidateSingleId !== input.candidateSingleId)) throw conflict();
      const now = Date.now();
      if (input.status === "offered") {
        const [purchase] = await tx.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.id, input.purchaseId!)).limit(1).for("update");
        if (!purchase || purchase.singleId !== input.singleId) throw new TRPCError({ code: "NOT_FOUND", message: "רכישה של בעל הפרופיל לא נמצאה" });
        if (purchase.status === "requires_review" || purchase.meetingAt == null || !Number.isFinite(purchase.meetingAt) || purchase.meetingAt > now) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש לבחור רכישה מאומתת ולתעד פגישה שהתקיימה בפועל לפני סימון הצעה" });
        }
        if (input.matchDate! < israelCalendarDate(purchase.meetingAt) || input.matchDate! > israelCalendarDate(now)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "תאריך ההצעה חייב להיות ממועד הפגישה בפועל ועד היום לפי שעון ישראל" });
        }
      }
      const result = (revision: number) => ({ saved: true as const, id: input.id, revision });
      if (prior && payloadFields.every(field => prior[field] === input[field])) return result(prior.revision);
      if (prior ? input.expectedRevision !== prior.revision : input.expectedRevision != null) throw conflict();
      const [duplicate] = await tx.select({ id: personalMatchmakingSavedCandidates.id }).from(personalMatchmakingSavedCandidates).where(and(
        eq(personalMatchmakingSavedCandidates.ownerSingleId, input.singleId), eq(personalMatchmakingSavedCandidates.candidateSingleId, input.candidateSingleId),
      )).limit(1).for("update");
      if (duplicate && duplicate.id !== input.id) throw conflict();
      const revision = prior ? prior.revision + 1 : 1;
      const payload = { status: input.status, purchaseId: input.purchaseId, matchDate: input.matchDate, notes: input.notes,
        revision, updatedAt: now, updatedByActorType: actor.type, updatedByActorId: actor.id };
      if (prior) {
        const updated = await tx.update(personalMatchmakingSavedCandidates).set(payload).where(and(eq(personalMatchmakingSavedCandidates.id, input.id),
          eq(personalMatchmakingSavedCandidates.ownerSingleId, input.singleId), eq(personalMatchmakingSavedCandidates.candidateSingleId, input.candidateSingleId),
          eq(personalMatchmakingSavedCandidates.revision, input.expectedRevision!)));
        if (updated[0].affectedRows !== 1) throw conflict();
      } else {
        await tx.insert(personalMatchmakingSavedCandidates).values({ id: input.id, ownerSingleId: input.singleId, candidateSingleId: input.candidateSingleId,
          ...payload, createdAt: now, createdByActorType: actor.type, createdByActorId: actor.id });
      }
      return result(revision);
    });
  } catch (error) { sanitized(error, "לא ניתן לשמור כרגע את מועמד קליק אישי"); }
}
