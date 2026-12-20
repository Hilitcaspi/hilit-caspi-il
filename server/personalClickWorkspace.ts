import { eq, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { personalMatchmakingPurchases, singles } from "../drizzle/schema";
import { getDb } from "./db";
import { personalPurchaseView } from "./personalMatchmakingService";
import { loadPersonalProposalProgress } from "./personalMatchmakingProposals";

/** Team-only per-member SELECT projection. Unlike listPurchases, never reconciles or links purchases. */
export async function getClickServiceFrames(singleId: number) {
  const db = await getDb();
  if (!db) throw new Error("click_workspace_database_unavailable");
  const [owner] = await db.select({ id: singles.id, isPersonalMatchmaking: singles.isPersonalMatchmaking }).from(singles).where(eq(singles.id, singleId)).limit(1);
  if (!owner || owner.isPersonalMatchmaking !== true) throw new TRPCError({ code: "NOT_FOUND", message: "לא נמצא פרופיל קליק מתאים" });
  const rows = await db.select().from(personalMatchmakingPurchases).where(eq(personalMatchmakingPurchases.singleId, singleId)).orderBy(desc(personalMatchmakingPurchases.id)).limit(101);
  const page = rows.slice(0, 100);
  const progress = await loadPersonalProposalProgress(page);
  return { items: page.map(row => {
    const view = personalPurchaseView(row);
    const counts = progress.get(row.id);
    const deliveredPersonalCount = counts?.deliveredPersonalCount ?? 0;
    return { ...view, deliveredPersonalCount, remainingPersonalCount: Math.max(0, view.proposalTarget - deliveredPersonalCount),
      status: view.status !== "requires_review" && deliveredPersonalCount >= view.proposalTarget ? "completed" as const : view.status,
      assignedProposals: counts?.assignedProposals ?? [], externalProposals: counts?.externalProposals ?? [] };
  }), hasMore: rows.length > 100 };
}
