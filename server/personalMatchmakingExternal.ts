import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { personalMatchmakingExternalProposals, personalMatchmakingPurchases, type PersonalMatchmakingExternalProposal, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import type { ExternalPersonalProposalInput, ExternalPersonalProposalView } from "../shared/personalMatchmakingExternal";
import { getDb } from "./db";

/** Gregorian calendar date as used in Israel, with no JavaScript overflow. */
export function isValidExternalProposalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}
export function israelCalendarDate(at: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at);
  const value = (type: string) => parts.find(p => p.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}
function validPhone(value: string): boolean {
  return !value || (/^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length >= 7);
}
export function normalizeExternalProposalPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.startsWith("972") ? `0${digits.slice(3).replace(/^0/, "")}` : digits;
}
const calendarDate = z.string().refine(isValidExternalProposalDate, "יש להזין תאריך תקין בפורמט YYYY-MM-DD");
export const externalPersonalProposalInputSchema = z.object({
  purchaseId: z.number().int().positive(),
  id: z.string().uuid().transform(value => value.toLowerCase()),
  expectedRevision: z.number().int().positive().optional(),
  candidateName: z.string().trim().min(1, "יש להזין את שם האדם").max(200).transform(value => value.replace(/\s+/g, " ")),
  phone: z.string().max(30).trim().refine(validPhone, "יש להזין טלפון תקין עם לפחות 7 ספרות, או להשאיר ריק").transform(normalizeExternalProposalPhone),
  matchDate: calendarDate,
  compatibilityNotes: z.string().trim().max(2000),
  outcome: z.enum(["unknown", "successful", "unsuccessful"]),
  notes: z.string().trim().max(4000),
  status: z.enum(["draft", "proposed", "in_contact", "closed", "void"]),
  followUpDate: calendarDate.nullable(),
}).strict().superRefine((value, ctx) => {
  if (value.followUpDate && value.followUpDate < value.matchDate) {
    ctx.addIssue({ code: "custom", path: ["followUpDate"], message: "תאריך המעקב לא יכול להיות לפני תאריך ההצעה" });
  }
});

function normalizedCandidateName(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}
export function externalProposalCandidateKey(input: Pick<ExternalPersonalProposalInput, "candidateName" | "phone">): string {
  const phone = normalizeExternalProposalPhone(input.phone);
  const identity = phone ? `phone:${phone}` : `name:${normalizedCandidateName(input.candidateName)}`;
  return createHash("sha256").update(identity).digest("hex");
}
export function externalProposalCountsTowardTarget(purchase: PersonalMatchmakingPurchase, row: PersonalMatchmakingExternalProposal, now = Date.now()): boolean {
  return row.purchaseId === purchase.id && Boolean(row.candidateKey) && purchase.status !== "requires_review" &&
    ["proposed", "in_contact", "closed"].includes(row.status) &&
    purchase.meetingAt != null && Number.isFinite(purchase.meetingAt) && purchase.meetingAt <= now &&
    isValidExternalProposalDate(row.matchDate) && row.matchDate >= israelCalendarDate(purchase.meetingAt) && row.matchDate <= israelCalendarDate(now);
}
export function externalProposalView(purchase: PersonalMatchmakingPurchase, row: PersonalMatchmakingExternalProposal, now = Date.now()): ExternalPersonalProposalView {
  // Explicit whitelist: actor information and identity hashes are staff audit, not DTO fields.
  return {
    id: row.id, purchaseId: row.purchaseId, candidateName: row.candidateName, phone: row.phone,
    matchDate: row.matchDate, compatibilityNotes: row.compatibilityNotes, outcome: row.outcome,
    notes: row.notes, status: row.status, followUpDate: row.followUpDate,
    revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt,
    countsTowardTarget: externalProposalCountsTowardTarget(purchase, row, now),
  };
}
const payloadFields = ["candidateName", "phone", "matchDate", "compatibilityNotes", "outcome", "notes", "status", "followUpDate"] as const;
export type ExternalProposalActor = { type: "admin" | "team"; id: number };

/** Staff-only caller; durable manual tracking only, with no dispatch or profile creation. */
export async function saveExternalPersonalProposal(raw: ExternalPersonalProposalInput, actor?: ExternalProposalActor) {
  const parsed = externalPersonalProposalInputSchema.safeParse(raw);
  if (!parsed.success) throw new TRPCError({ code: "BAD_REQUEST", message: parsed.error.issues[0]?.message || "פרטי ההצעה אינם תקינים" });
  const input = parsed.data;
  try {
    const db = await getDb();
    if (!db) throw new Error("personal_external_database_unavailable");
    return await db.transaction(async tx => {
      // Every writer for this purchase takes the same lock, including assignments.
      const [purchase] = await tx.select().from(personalMatchmakingPurchases)
        .where(eq(personalMatchmakingPurchases.id, input.purchaseId)).limit(1).for("update");
      if (!purchase) throw new TRPCError({ code: "NOT_FOUND", message: "רכישה לא נמצאה" });
      if (purchase.status === "requires_review") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש להשלים בדיקת תשלום לפני עריכת הצעות" });
      const [prior] = await tx.select().from(personalMatchmakingExternalProposals)
        .where(eq(personalMatchmakingExternalProposals.id, input.id)).limit(1).for("update");
      if (prior && prior.purchaseId !== input.purchaseId) throw new TRPCError({ code: "CONFLICT", message: "לא ניתן לשמור את הרשומה; יש לרענן ולנסות שוב" });
      const now = Date.now();
      const countedStatus = ["proposed", "in_contact", "closed"].includes(input.status);
      if (countedStatus && (purchase.meetingAt == null || purchase.meetingAt > now)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "יש לתעד פגישה שהתקיימה בפועל לפני הצעה חיצונית; ניתן לשמור טיוטה" });
      }
      if (countedStatus && (input.matchDate < israelCalendarDate(purchase.meetingAt!) || input.matchDate > israelCalendarDate(now))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "תאריך ההצעה חייב להיות ממועד הפגישה בפועל ועד היום לפי שעון ישראל" });
      }
      const result = (revision: number) => ({ success: true as const, id: input.id, purchaseId: input.purchaseId, revision });
      // Same UUID and normalized payload is a no-op even after a lost response or a stale revision.
      if (prior && payloadFields.every(field => prior[field] === input[field])) return result(prior.revision);
      if (prior ? input.expectedRevision !== prior.revision : input.expectedRevision != null) {
        throw new TRPCError({ code: "CONFLICT", message: "הרשומה השתנתה. יש לרענן ולערוך את הרשומה הקיימת" });
      }
      const candidateKey = externalProposalCandidateKey(input);
      const [duplicate] = await tx.select().from(personalMatchmakingExternalProposals).where(and(
        eq(personalMatchmakingExternalProposals.purchaseId, purchase.id), eq(personalMatchmakingExternalProposals.candidateKey, candidateKey),
      )).limit(1).for("update");
      // A missing phone must not let the same person acquire a second identity
      // when a phone is later supplied. Different nonempty phones may share a name.
      const purchasePeople = await tx.select({ id: personalMatchmakingExternalProposals.id,
        candidateName: personalMatchmakingExternalProposals.candidateName, phone: personalMatchmakingExternalProposals.phone })
        .from(personalMatchmakingExternalProposals).where(eq(personalMatchmakingExternalProposals.purchaseId, purchase.id)).for("update");
      const ambiguousName = purchasePeople.some(row => row.id !== input.id && (!row.phone || !input.phone) &&
        normalizedCandidateName(row.candidateName) === normalizedCandidateName(input.candidateName));
      if ((duplicate && duplicate.id !== input.id) || ambiguousName) {
        throw new TRPCError({ code: "CONFLICT", message: "האדם כבר מתועד ברכישה זו, גם ברישום מבוטל. יש לעדכן או לשחזר את הרשומה הקיימת; ללא טלפון, שם זהה נחשב לאותו אדם" });
      }
      const payload = { candidateKey, candidateName: input.candidateName, phone: input.phone, matchDate: input.matchDate,
        compatibilityNotes: input.compatibilityNotes, outcome: input.outcome, notes: input.notes, status: input.status, followUpDate: input.followUpDate };
      const audit = { updatedByActorType: actor?.type ?? null, updatedByActorId: actor?.id ?? null };
      const revision = prior ? prior.revision + 1 : 1;
      if (prior) {
        const updated = await tx.update(personalMatchmakingExternalProposals).set({ ...payload, ...audit, revision, updatedAt: now }).where(and(
          eq(personalMatchmakingExternalProposals.id, input.id), eq(personalMatchmakingExternalProposals.purchaseId, purchase.id),
          eq(personalMatchmakingExternalProposals.revision, input.expectedRevision!),
        ));
        if (updated[0].affectedRows !== 1) throw new TRPCError({ code: "CONFLICT", message: "הרשומה השתנתה. יש לרענן ולנסות שוב" });
      } else {
        await tx.insert(personalMatchmakingExternalProposals).values({ id: input.id, purchaseId: purchase.id, ...payload, ...audit,
          revision, createdAt: now, updatedAt: now, createdByActorType: actor?.type ?? null, createdByActorId: actor?.id ?? null });
      }
      return result(revision);
    });
  } catch (error: any) {
    if (error instanceof TRPCError) throw error;
    if ((error?.code || error?.cause?.code) === "ER_DUP_ENTRY") throw new TRPCError({ code: "CONFLICT", message: "האדם או הרשומה כבר מתועדים. יש לעדכן או לשחזר את הרשומה הקיימת" });
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לשמור כרגע את ההצעה החיצונית" });
  }
}
