import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { readFileSync } from "node:fs";
const forbidden = vi.hoisted(() => ({ operation: vi.fn(() => { throw new Error("Live effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: forbidden.operation }));
vi.mock("mysql2/promise", () => ({ createPool: forbidden.operation }));
vi.mock("./_core/notification", () => ({ notifyOwner: forbidden.operation }));
vi.mock("./brevo", () => ({ sendEmail: forbidden.operation }));
import { clickGoldResponseId, confirmedClickGoldResponses } from "../shared/clickGoldTracking";
import { loadClickGoldMatchTracking, listClickGoldResponses, markClickGoldResponseRead, markClickGoldResponsesRead } from "./clickGoldTracking";
import { buildCrmMatchRow, getCrmMatchDetails, getCrmMatchIndex } from "./crmMatchReadModel";
import { matchBoostRequests } from "../drizzle/schema";
const NOW = 1800000000000;
const gold = { purchaseId: 1, singleId: 7, candidateSingleId: 9, assignedAt: NOW - 1000, matchId: 22, singleAId: 7, singleBId: 9,
  tokenAUsedAt: NOW - 500, tokenBUsedAt: NOW - 250, approvedByA: true, approvedByB: false };
const idA = clickGoldResponseId(22, 7, NOW - 500, "yes"), idB = clickGoldResponseId(22, 9, NOW - 250, "no");
const readKey = (id: string) => `click-gold:response-read:v1:${id}`;
const dialect = new MySqlDialect();
function ledgerDb(goldRows: any[] = [gold], initial: Array<[string, number]> = [], records: any[] = []) {
  const persisted = new Map(initial), statements: any[] = [];
  const db: any = {
    execute: vi.fn(async (statement: any) => {
      const query = dialect.sqlToQuery(statement); statements.push(query);
      if (/SELECT DISTINCT match_id AS matchId/.test(query.sql)) return [[...new Set(goldRows.map(row => row.matchId))].map(matchId => ({ matchId })), []];
      if (/FROM personal_matchmaking_assignments a/.test(query.sql)) return [goldRows, []];
      if (/SELECT message_key, created_at FROM lifecycle_message_keys/.test(query.sql)) return [query.params.filter((param: any) => persisted.has(param)).map((param: any) => ({ message_key: param, created_at: persisted.get(param) })), []];
      if (/INSERT IGNORE INTO lifecycle_message_keys/.test(query.sql)) {
        const [key, at] = query.params;
        if (typeof key !== "string" || typeof at !== "number") throw new Error("Invalid read marker SQL parameters");
        if (persisted.has(key)) return [{ affectedRows: 0 }];
        persisted.set(key, at); await Promise.resolve(); return [{ affectedRows: 1 }];
      }
      throw new Error("Unexpected SQL");
    }),
    select: vi.fn(() => {
      let table: any;
      const chain: any = { from: (t: any) => { table = t; return chain; }, where: () => chain, orderBy: () => chain,
        limit: async () => records, then: (resolve: any) => Promise.resolve(table?.[Symbol.for("drizzle:Name")] === "matches" ? records : []).then(resolve) };
      return chain;
    }),
    insert: forbidden.operation, update: forbidden.operation, delete: forbidden.operation, transaction: forbidden.operation,
  };
  return { db, persisted, statements };
}
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(NOW); vi.stubGlobal("fetch", forbidden.operation); });
afterEach(() => { expect(forbidden.operation).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Click Gold dashboard responses", () => {
  it("reads both persisted yes and no, deduplicating assignments and carrying compact pair-specific metadata only", async () => {
    const h = ledgerDb([gold, { ...gold, purchaseId: 2 }, gold]);
    const tracking = (await loadClickGoldMatchTracking(h.db, [22, 22], NOW)).get(22)!;
    expect(tracking.isClickGold).toBe(true);
    expect(tracking.clickGoldAssignments).toEqual([{ purchaseId: 1, singleId: 7, candidateSingleId: 9, assignedAt: NOW - 1000 }, { purchaseId: 2, singleId: 7, candidateSingleId: 9, assignedAt: NOW - 1000 }]);
    expect(tracking.clickGoldResponses.map(row => [row.id, row.response, row.readAt])).toEqual([[idA, "yes", null], [idB, "no", null]]);
    expect(h.persisted.size).toBe(0);
    const json = JSON.stringify(tracking); for (const privateField of ["approvalToken", "email", "phone", "notes", "isPersonalMatchmaking"]) expect(json).not.toContain(privateField);
    expect(await listClickGoldResponses(h.db)).toEqual([tracking.clickGoldResponses[1], tracking.clickGoldResponses[0]]);
  });
  it.each([{ tokenAUsedAt: null, approvedByA: false }, { tokenAUsedAt: null, approvedByA: true }, { tokenAUsedAt: NOW - 1, approvedByA: null }, { tokenAUsedAt: NOW + 1, approvedByA: true }])("never invents a decision from defaults, opens or invalid response %j", change => {
    const rows = confirmedClickGoldResponses({ id: 22, singleAId: 7, singleBId: 9, tokenBUsedAt: null, ...change }, NOW);
    expect(rows).toEqual([]);
  });
  it("only marks the exact stored response read on explicit team action and preserves first timestamp on replay/restart", async () => {
    const h = ledgerDb(); const input = { matchId: 22, singleId: 7, respondedAt: NOW - 500, response: "yes" as const };
    expect(await markClickGoldResponseRead(h.db, input, NOW)).toEqual({ success: true, id: idA, readAt: NOW });
    expect(h.persisted).toEqual(new Map([[readKey(idA), NOW]]));
    const restarted = ledgerDb([gold], Array.from(h.persisted));
    expect(await markClickGoldResponseRead(restarted.db, input, NOW + 500)).toEqual({ success: true, id: idA, readAt: NOW });
    expect(restarted.statements.every(q => !q.sql.includes("INSERT"))).toBe(true);
    const list = await listClickGoldResponses(restarted.db, [22], NOW + 500);
    expect(list.find(row => row.id === idB)?.readAt).toBeNull(); expect(list.find(row => row.id === idA)?.readAt).toBe(NOW);
  });
  it("concurrent retries retain one namespaced read key, with no owner/provider messages", async () => {
    const h = ledgerDb(); const input = { matchId: 22, singleId: 9, respondedAt: NOW - 250, response: "no" as const };
    const results = await Promise.all([markClickGoldResponseRead(h.db, input, NOW), markClickGoldResponseRead(h.db, input, NOW + 1)]);
    expect(h.persisted.size).toBe(1); expect(results[0].readAt).toBe(results[1].readAt);
  });
  it.each([{ singleId: 44 }, { response: "no" }, { respondedAt: NOW - 499 }])("rejects forged or stale mark-read identity %j", async change => {
    const h = ledgerDb(); await expect(markClickGoldResponseRead(h.db, { matchId: 22, singleId: 7, respondedAt: NOW - 500, response: "yes", ...change } as any, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.persisted.size).toBe(0);
  });
  it("does not list/read a regular match or unassigned/undelivered candidate", async () => {
    const h = ledgerDb([]); expect(await listClickGoldResponses(h.db, [22], NOW)).toEqual([]);
    await expect(markClickGoldResponseRead(h.db, { matchId: 22, singleId: 7, respondedAt: NOW - 500, response: "yes" }, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.persisted.size).toBe(0);
  });
  it("batch API deduplicates explicit read actions and rejects invalid/big inputs", async () => {
    const h = ledgerDb(); const input = { matchId: 22, singleId: 7, respondedAt: NOW - 500, response: "yes" as const };
    const result = await markClickGoldResponsesRead(h.db, { responses: [input, input] }, NOW); expect(result.responses).toHaveLength(1);
    await expect(markClickGoldResponsesRead(h.db, { responses: [] }, NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(markClickGoldResponsesRead(h.db, { responses: Array(101).fill(input) }, NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(markClickGoldResponsesRead(h.db, { responses: [{ ...input, matchId: 0 }] }, NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("propagates DB failure rather than manufacturing read state", async () => {
    const h = ledgerDb(); h.db.execute.mockRejectedValueOnce(new Error("offline")); await expect(listClickGoldResponses(h.db, [22], NOW)).rejects.toThrow("offline"); expect(h.persisted.size).toBe(0);
  });
  it("empty scoped reads do not query and unknown SQL result IDs fail closed", async () => {
    const h = ledgerDb(); expect(await loadClickGoldMatchTracking(h.db, [], NOW)).toEqual(new Map()); expect(h.statements).toEqual([]);
    await expect(loadClickGoldMatchTracking(h.db, [99], NOW)).rejects.toThrow("Unexpected Click Gold");
  });
});

describe("Click Gold CRM integration", () => {
  const match: any = { id: 22, singleAId: 7, singleBId: 9, status: "proposed", score: 70, ownerApprovedAt: NOW - 1500,
    createdAt: new Date(NOW - 2000), proposedAt: NOW - 1000, notes: null, autoExplanation: null, approvalTokenA: "private-customer-bearer", ownerApprovalToken: "private-owner-bearer" };
  it("does not infer Gold from person flags or send markers", () => {
    const result = buildCrmMatchRow(match, { people: new Map([[7, { id: 7, isPersonalMatchmaking: true } as any]]), answers: new Map() }, null, true);
    expect(result.isClickGold).toBe(false); expect(result.clickGoldAssignments).toEqual([]);
  });
  it("index/detail receive actual compact Gold assignments and unread replies through only reads", async () => {
    const indexDb = ledgerDb([gold], [], [match]);
    const index = await getCrmMatchIndex(indexDb.db);
    expect(index[0]).toMatchObject({ id: 22, isClickGold: true, clickGoldAssignments: [{ purchaseId: 1, singleId: 7, candidateSingleId: 9, assignedAt: NOW - 1000 }] });
    expect(index[0].clickGoldResponses).toHaveLength(2); expect(JSON.stringify(index)).not.toContain("private-customer-bearer"); expect(JSON.stringify(index)).not.toContain("private-owner-bearer");
    const detailDb = ledgerDb([gold], [], [match]); const detail = await getCrmMatchDetails(detailDb.db, 22);
    expect(detail?.isClickGold).toBe(true); expect(detail?.clickGoldAssignments).toEqual(index[0].clickGoldAssignments);
    expect(indexDb.persisted.size).toBe(0); expect(detailDb.persisted.size).toBe(0);
  });
  it("SQL ties confirmed purchases to exact member+counterpart+accepted-side evidence, excludes Boost and tokens", async () => {
    const h = ledgerDb([]); await loadClickGoldMatchTracking(h.db, [22], NOW); const query = h.statements[0];
    for (const required of ["p.single_id = a.single_id", "a.candidate_single_id = m.singleBId", "a.candidate_single_id = m.singleAId", "e.singleId = a.single_id", "e.side = CASE", "e.status = 'accepted'", "e.acceptedAt >= a.assigned_at", "e.acceptedAt >= p.meeting_at", "e.acceptedAt >= m.ownerApprovedAt", "NOT EXISTS (SELECT 1 FROM match_boost_requests"]) expect(query.sql).toContain(required);
    expect(query.params).toContain(22); expect(query.sql).not.toContain("approvalToken"); expect(query.sql).not.toContain("isPersonalMatchmaking"); expect(query.sql).not.toContain("saved_candidates");
  });
  it("uses the physical Boost match column from the schema, so a Gold read cannot break the CRM index", async () => {
    const h = ledgerDb([]);
    await loadClickGoldMatchTracking(h.db, [22], NOW);
    expect(h.statements[0].sql).toContain(`b.${matchBoostRequests.matchId.name} = m.id`);
    expect(h.statements[0].sql).not.toContain("b.matchId");
    expect(h.persisted.size).toBe(0);
  });
  it("server dashboard service has no external notify/email/scheduler path", () => {
    const source = readFileSync(new URL("./clickGoldTracking.ts", import.meta.url), "utf8"); expect(source).not.toMatch(/notifyOwner|sendEmail|sendSMS|fetch\(|scheduler|setInterval/);
  });
});
