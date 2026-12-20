import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { clickGoldResponseId, confirmedClickGoldResponses, isClickGoldTimestamp, type ClickGoldAssignment, type ClickGoldResponseNotification } from "../shared/clickGoldTracking";
import type { getDb } from "./db";

type Db = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">;
export type ClickGoldMatchTracking = { clickGoldAssignments: ClickGoldAssignment[]; isClickGold: boolean; clickGoldResponses: ClickGoldResponseNotification[] };
export const emptyClickGoldTracking = (): ClickGoldMatchTracking => ({ clickGoldAssignments: [], isClickGold: false, clickGoldResponses: [] });
const readKey = (id: string) => `click-gold:response-read:v1:${id}`;
function rows(result: unknown): Record<string, any>[] {
  const data = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  if (!Array.isArray(data)) throw new Error("Invalid Click Gold tracking result");
  return data;
}
const timestamp = (value: unknown): number => {
  const number = typeof value === "number" ? value : typeof value === "string" || typeof value === "bigint" ? Number(value) : NaN;
  if (!isClickGoldTimestamp(number)) throw new Error("Invalid Click Gold timestamp");
  return number;
};
const storedBoolean = (value: unknown) => value === true || value === 1 || value === "1" ? true : value === false || value === 0 || value === "0" ? false : null;

/** One bounded bulk read: confirmed purchase + exact pair + actual recipient delivery.
 * No customer flag, saved potential candidate, private staff map, or bearer token is selected. */
export async function loadClickGoldMatchTracking(db: Db, matchIds: number[], now = Date.now()): Promise<Map<number, ClickGoldMatchTracking>> {
  const ids = Array.from(new Set(matchIds));
  if (!ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error("Invalid Click Gold match identifiers");
  const result = new Map<number, ClickGoldMatchTracking>();
  if (!ids.length) return result;
  const requested = new Set(ids);
  const data = rows(await db.execute(sql`
    SELECT a.purchase_id AS purchaseId, a.single_id AS singleId, a.candidate_single_id AS candidateSingleId,
      a.assigned_at AS assignedAt, m.id AS matchId, m.singleAId, m.singleBId,
      m.tokenAUsedAt, m.tokenBUsedAt, m.approvedByA, m.approvedByB
    FROM personal_matchmaking_assignments a
    INNER JOIN personal_matchmaking_purchases p ON p.id = a.purchase_id AND p.single_id = a.single_id
    INNER JOIN matches m ON m.id = a.match_id
    WHERE m.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})
      AND p.status IN ('active', 'continuing', 'completed')
      AND p.paid_at > 0 AND p.meeting_at >= p.paid_at AND p.meeting_at <= ${now}
      AND a.assigned_at > 0 AND a.assigned_at <= ${now}
      AND m.ownerApprovedAt > 0 AND m.ownerApprovedAt <= ${now}
      AND m.singleAId > 0 AND m.singleBId > 0 AND m.singleAId <> m.singleBId
      AND ((a.single_id = m.singleAId AND a.candidate_single_id = m.singleBId)
        OR (a.single_id = m.singleBId AND a.candidate_single_id = m.singleAId))
      AND COALESCE(m.autoExplanation, '') NOT LIKE '%[BOOST]%'
      AND COALESCE(m.notes, '') NOT LIKE '%[BOOST%'
      AND NOT EXISTS (SELECT 1 FROM match_boost_requests b WHERE b.match_id = m.id)
      AND EXISTS (SELECT 1 FROM match_delivery_events e
        WHERE e.matchId = m.id AND e.singleId = a.single_id
          AND e.side = CASE WHEN a.single_id = m.singleAId THEN 'A' ELSE 'B' END
          AND e.status = 'accepted' AND e.acceptedAt >= a.assigned_at
          AND e.acceptedAt >= p.meeting_at AND e.acceptedAt >= p.paid_at
          AND e.acceptedAt >= m.ownerApprovedAt AND e.acceptedAt <= ${now})
    ORDER BY m.id, a.purchase_id, a.single_id
  `));
  for (const row of data) {
    if (!requested.has(row.matchId)) throw new Error("Unexpected Click Gold match result");
    const tracking = result.get(row.matchId) ?? emptyClickGoldTracking();
    const assignment: ClickGoldAssignment = { purchaseId: row.purchaseId, singleId: row.singleId, candidateSingleId: row.candidateSingleId, assignedAt: timestamp(row.assignedAt) };
    if (!tracking.clickGoldAssignments.some(a => a.purchaseId === assignment.purchaseId && a.singleId === assignment.singleId && a.candidateSingleId === assignment.candidateSingleId)) tracking.clickGoldAssignments.push(assignment);
    tracking.isClickGold = true;
    tracking.clickGoldResponses = confirmedClickGoldResponses({ id: row.matchId, singleAId: row.singleAId, singleBId: row.singleBId,
      tokenAUsedAt: row.tokenAUsedAt == null ? null : timestamp(row.tokenAUsedAt), tokenBUsedAt: row.tokenBUsedAt == null ? null : timestamp(row.tokenBUsedAt),
      approvedByA: storedBoolean(row.approvedByA), approvedByB: storedBoolean(row.approvedByB) }, now);
    result.set(row.matchId, tracking);
  }
  const notifications = Array.from(result.values()).flatMap(value => value.clickGoldResponses);
  if (notifications.length) {
    const known = new Map(notifications.map(notification => [readKey(notification.id), notification]));
    const marks = rows(await db.execute(sql`SELECT message_key, created_at FROM lifecycle_message_keys
      WHERE message_key IN (${sql.join(Array.from(known.keys(), key => sql`${key}`), sql`, `)})`));
    for (const mark of marks) {
      const notification = known.get(mark.message_key);
      if (notification) notification.readAt = timestamp(mark.created_at);
    }
  }
  return result;
}

/** Router must use teamProcedure. Merely listing/opening history never marks read. */
export async function markClickGoldResponseRead(db: Db, input: { matchId: number; singleId: number; respondedAt: number; response: "yes" | "no" }, now = Date.now()) {
  let id: string;
  try { id = clickGoldResponseId(input.matchId, input.singleId, input.respondedAt, input.response); timestamp(now); }
  catch { throw new TRPCError({ code: "BAD_REQUEST", message: "מזהה תגובת קליק אינו תקין" }); }
  const tracking = await loadClickGoldMatchTracking(db, [input.matchId], now);
  const notification = tracking.get(input.matchId)?.clickGoldResponses.find(item => item.id === id);
  if (!notification) throw new TRPCError({ code: "NOT_FOUND", message: "לא נמצאה תגובת קליק מאומתת" });
  if (notification.readAt !== null) return { success: true as const, id, readAt: notification.readAt };
  await db.execute(sql`INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at) VALUES (${readKey(id)}, ${now})`);
  const [saved] = rows(await db.execute(sql`SELECT message_key, created_at FROM lifecycle_message_keys WHERE message_key = ${readKey(id)}`));
  if (saved?.message_key !== readKey(id)) throw new Error("Click Gold read action was not persisted");
  return { success: true as const, id, readAt: timestamp(saved.created_at) };
}

/** Team-only dashboard list. Both participants' real yes/no are actionable when
 * either recipient has a proved Gold assignment, including replies predating tagging. */
export async function listClickGoldResponses(db: Db, matchIds?: number[], now = Date.now()): Promise<ClickGoldResponseNotification[]> {
  const ids = matchIds ?? rows(await db.execute(sql`SELECT DISTINCT match_id AS matchId FROM personal_matchmaking_assignments`)).map(row => row.matchId);
  const tracking = await loadClickGoldMatchTracking(db, ids, now);
  return Array.from(tracking.values()).flatMap(value => value.clickGoldResponses)
    .sort((a, b) => b.respondedAt - a.respondedAt || b.matchId - a.matchId || b.singleId - a.singleId);
}

/** Bounded explicit team actions; no list/open operation writes read markers. */
export async function markClickGoldResponsesRead(db: Db, input: { responses: Array<{ matchId: number; singleId: number; respondedAt: number; response: "yes" | "no" }> }, now = Date.now()) {
  if (!input.responses.length || input.responses.length > 100) throw new TRPCError({ code: "BAD_REQUEST", message: "יש לבחור בין תגובה אחת למאה תגובות" });
  let unique: Map<string, typeof input.responses[number]>;
  try { unique = new Map(input.responses.map(response => [clickGoldResponseId(response.matchId, response.singleId, response.respondedAt, response.response), response])); }
  catch { throw new TRPCError({ code: "BAD_REQUEST", message: "מזהה תגובת קליק אינו תקין" }); }
  const tracking = await loadClickGoldMatchTracking(db, Array.from(unique.values(), response => response.matchId), now);
  const confirmed = new Set(Array.from(tracking.values()).flatMap(value => value.clickGoldResponses.map(response => response.id)));
  if (Array.from(unique.keys()).some(id => !confirmed.has(id))) throw new TRPCError({ code: "NOT_FOUND", message: "לא נמצאה תגובת קליק מאומתת" });
  const results = [];
  for (const response of Array.from(unique.values())) results.push(await markClickGoldResponseRead(db, response, now));
  return { success: true as const, responses: results };
}
