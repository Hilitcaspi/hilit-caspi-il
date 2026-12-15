import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("Live effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { singles, personalMatchmakingPurchases, personalMatchmakingSavedCandidates, personalMatchmakingAssignments, personalMatchmakingExternalProposals, matches, matchDeliveryEvents, matchBoostRequests, type PersonalMatchmakingPurchase, type PersonalMatchmakingSavedCandidate } from "../drizzle/schema";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { personalProposalProgress, loadPersonalProposalProgress } from "./personalMatchmakingProposals";
import { externalProposalCandidateKey } from "./personalMatchmakingExternal";
import type { PersonalCandidateInput } from "../shared/personalMatchmakingCandidates";

const now = Date.parse("2026-12-13T22:30:00Z"); // December 14 in Israel
const id = "12345678-1234-4234-8234-123456789001";
const id2 = "12345678-1234-4234-8234-123456789002";
const owner = { id: 7, firstName: "Owner", lastName: "Private", age: 30, city: "Tel Aviv", photoUrl: null, isActive: true, isSeed: false, market: "il", country: "IL", isPersonalMatchmaking: true, isPaid: false, phone: "0500000000", questionnaireToken: "not-for-dto" };
const candidate = { ...owner, id: 8, firstName: "Synthetic", lastName: "Candidate", isActive: false, isPersonalMatchmaking: false, phone: "0501234567", email: "private@example.test" };
const purchase = { id: 1, singleId: 7, status: "active", proposalTarget: 6, meetingAt: Date.parse("2026-12-10T10:00:00Z"), paidAt: now - 86400000 * 6, serviceEndsAt: now + 86400000 * 90 } as PersonalMatchmakingPurchase;
const potential: PersonalCandidateInput = { id, singleId: 7, candidateSingleId: 8, status: "potential", purchaseId: null, matchDate: null, notes: "Private shortlist" };
const offered: PersonalCandidateInput = { ...potential, status: "offered", purchaseId: 1, matchDate: "2026-12-14" };
const staff = () => ({ res: { setHeader: vi.fn() }, user: null, teamMember: { id: 8, role: "team", email: "staff@example.test" } });

/** Real router, services, transactions and Drizzle SQL; only database transport
 * is mocked. Every unknown statement fails, writes outside saved table fail. */
function harness(options: { owners?: any[]; candidates?: any[]; purchases?: any[]; saved?: any[] } = {}) {
  const tables = [singles, personalMatchmakingPurchases, personalMatchmakingSavedCandidates, personalMatchmakingAssignments, personalMatchmakingExternalProposals, matches, matchDeliveryEvents, matchBoostRequests];
  const definitions = new Map(tables.map(table => [getTableName(table), getTableColumns(table)]));
  const raw = (table: any, row: any) => Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]: any) => [column.name, row[key] ?? null]));
  const data = new Map<string, any[]>(tables.map(table => [getTableName(table), []]));
  data.set("singles", [...(options.owners ?? [owner]), ...(options.candidates ?? [candidate])].map(row => raw(singles, row)));
  data.set("personal_matchmaking_purchases", (options.purchases ?? [purchase]).map(row => raw(personalMatchmakingPurchases, row)));
  data.set("personal_matchmaking_saved_candidates", (options.saved ?? []).map(row => raw(personalMatchmakingSavedCandidates, row)));
  const queries: { sql: string; params: any[] }[] = [];
  const writes: { sql: string; values: any }[] = [];
  let snapshot: Map<string, any[]> | null = null, lockedOwner = false, failUpdate = false;
  function unwrap(source: string): string {
    let text = source.trim();
    while (text.startsWith("(") && text.endsWith(")")) {
      let depth = 0, wraps = true;
      for (let i = 0; i < text.length - 1; i++) { if (text[i] === "(") depth++; if (text[i] === ")") depth--; if (depth === 0) { wraps = false; break; } }
      if (!wraps) break; text = text.slice(1, -1).trim();
    }
    return text;
  }
  function condition(source: string, params: any[], offset = 0) {
    let index = offset;
    const expression = source.replace(/\?/g, () => `@${index++}`);
    function parse(source: string): (row: any) => boolean {
      const text = unwrap(source);
      for (const operator of [" or ", " and "]) {
        let depth = 0;
        for (let i = 0; i < text.length; i++) {
          if (text[i] === "(") depth++; if (text[i] === ")") depth--;
          if (depth === 0 && text.slice(i, i + operator.length) === operator) {
            const a = parse(text.slice(0, i)), b = parse(text.slice(i + operator.length));
            return operator === " or " ? row => a(row) || b(row) : row => a(row) && b(row);
          }
        }
      }
      const comparison = text.match(/^(?:`\w+`\.)?`(\w+)`\s*(=|<>)\s*@(\d+)$/);
      if (comparison) { const [, column, op, at] = comparison; return row => op === "=" ? row[column] === params[Number(at)] : row[column] !== params[Number(at)]; }
      const nullCheck = text.match(/^(?:`\w+`\.)?`(\w+)` IS NULL$/);
      if (nullCheck) return row => row[nullCheck[1]] == null;
      const inCheck = text.match(/^(?:`\w+`\.)?`(\w+)` in \((.+)\)$/);
      if (inCheck) { const values = inCheck[2].split(",").map(token => params[Number(token.trim().slice(1))]); return row => values.includes(row[inCheck[1]]); }
      const locate = text.match(/^LOCATE\(@(\d+), CONCAT_WS\(' ', `singles`.`firstName`, `singles`.`lastName`\)\) > 0$/);
      if (locate) return row => [row.firstName, row.lastName].filter(Boolean).join(" ").toLowerCase().includes(params[Number(locate[1])].toLowerCase());
      throw new Error(`Unsupported WHERE: ${text}`);
    }
    return { filter: parse(expression), used: index };
  }
  const client: any = { query: vi.fn(async (query: any, params: any[] = []) => {
    const sql: string = typeof query === "string" ? query : query.sql;
    queries.push({ sql, params: [...params] });
    if (sql === "begin") { expect(snapshot).toBeNull(); snapshot = structuredClone(data); lockedOwner = false; return [{ affectedRows: 0 }, []]; }
    if (sql === "commit") { snapshot = null; return [{ affectedRows: 0 }, []]; }
    if (sql === "rollback") { for (const [table, rows] of Array.from(snapshot || [])) data.set(table, rows); snapshot = null; return [{ affectedRows: 0 }, []]; }
    const select = sql.match(/^select (.+) from `(\w+)`(?: where (.*?))?(?: order by (.*?))?(?: limit \?)?(?: for update)?$/);
    if (select) {
      const [, projection, table, where, order] = select;
      expect(definitions.has(table), `Unknown table: ${sql}`).toBe(true);
      if (sql.endsWith("for update")) { expect(snapshot).not.toBeNull(); if (table === "singles") lockedOwner = true; else expect(lockedOwner).toBe(true); }
      const predicate = where ? condition(where, params) : { filter: () => true, used: 0 };
      let rows = data.get(table)!.filter(predicate.filter);
      if (order) {
        const orderParts = order.split(",").map(part => {
          const match = part.trim().match(/^`\w+`.`(\w+)`(?: (desc))?$/); if (!match) throw new Error(`Unknown order: ${part}`); return { key: match[1], sign: match[2] ? -1 : 1 };
        });
        rows = [...rows].sort((a, b) => { for (const { key, sign } of orderParts) { if (a[key] < b[key]) return -sign; if (a[key] > b[key]) return sign; } return 0; });
      }
      if (/limit \?/.test(sql)) rows = rows.slice(0, params[predicate.used]);
      const columns = projection.split(",").map(column => { const match = column.trim().match(/^(?:`\w+`\.)?`(\w+)`$/); if (!match) throw new Error(`Unknown projection: ${column}`); return match[1]; });
      return [rows.map(row => columns.map(column => row[column])), []];
    }
    const insert = sql.match(/^insert into `(\w+)` \((.+)\) values \((.+)\)$/);
    const update = sql.match(/^update `(\w+)` set (.+) where (.+)$/);
    if (insert || update) {
      expect(snapshot).not.toBeNull(); expect(lockedOwner).toBe(true);
      const table = (insert || update)![1]; expect(table).toBe("personal_matchmaking_saved_candidates");
      const rows = data.get(table)!;
      if (insert) {
        const columns = insert[2].split(",").map(value => value.trim().replace(/`/g, ""));
        const tokens = insert[3].split(",").map(value => value.trim()); let at = 0;
        const values = Object.fromEntries(columns.map((column, i) => [column, tokens[i] === "?" ? params[at++] : tokens[i] === "default" ? null : (() => { throw new Error("Unknown value"); })()]));
        if (rows.some(row => row.id === values.id || row.owner_single_id === values.owner_single_id && row.candidate_single_id === values.candidate_single_id)) throw Object.assign(new Error("duplicate private details"), { code: "ER_DUP_ENTRY" });
        rows.push(values); writes.push({ sql, values }); return [{ affectedRows: 1 }, []];
      }
      const set = update![2].split(",").map(value => { const match = value.trim().match(/^`(\w+)` = \?$/); if (!match) throw new Error(`Unknown SET: ${value}`); return match[1]; });
      expect(update![3]).toContain("`revision` = ?"); expect(update![3]).toContain("`owner_single_id` = ?"); expect(update![3]).toContain("`candidate_single_id` = ?");
      const predicate = condition(update![3], params, set.length);
      const selected = failUpdate ? [] : rows.filter(predicate.filter);
      const values = Object.fromEntries(set.map((column, i) => [column, params[i]]));
      for (const row of selected) Object.assign(row, values);
      if (selected.length) writes.push({ sql, values }); return [{ affectedRows: selected.length }, []];
    }
    throw new Error(`Unsupported SQL: ${sql}`);
  }) };
  mocks.getDb.mockResolvedValue(drizzle(client));
  const ctx = staff();
  return { queries, writes, data, ctx, caller: personalMatchmakingRouter.createCaller(ctx as any),
    add: (table: any, row: any) => data.get(getTableName(table))!.push(raw(table, row)),
    records: () => data.get("personal_matchmaking_saved_candidates")!, failUpdate: () => { failUpdate = true; } };
}
const saved = (changes: Partial<PersonalMatchmakingSavedCandidate> = {}): PersonalMatchmakingSavedCandidate => ({ id, ownerSingleId: 7, candidateSingleId: 8, status: "offered", purchaseId: 1, matchDate: "2026-12-14", notes: "Private shortlist", revision: 1, createdAt: now, updatedAt: now, createdByActorType: "team", createdByActorId: 8, updatedByActorType: "team", updatedByActorId: 8, ...changes });
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("staff-only real router", () => {
  it.each(["candidates", "searchCandidates", "saveCandidate"] as const)("%s rejects anonymous and nonadmin before database", async method => {
    harness();
    for (const ctx of [{ user: null, teamMember: null, code: "UNAUTHORIZED" }, { user: { id: 4, role: "user" }, teamMember: null, code: "FORBIDDEN" }, { user: { id: 4, role: "user" }, teamMember: staff().teamMember, code: "FORBIDDEN" }]) {
      const res = { setHeader: vi.fn() };
      const caller = personalMatchmakingRouter.createCaller({ ...ctx, res } as any);
      await expect((caller[method] as any)(method === "saveCandidate" ? potential : { singleId: 7, ...(method === "searchCandidates" ? { query: "Synthetic" } : {}) })).rejects.toMatchObject({ code: ctx.code });
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
      expect(res.setHeader).toHaveBeenCalledWith("Pragma", "no-cache");
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([staff(), { ...staff(), user: { id: 9, role: "admin" }, teamMember: null }])("staff/admin records audit privately", async ctx => {
    const h = harness(); await expect(personalMatchmakingRouter.createCaller(ctx as any).saveCandidate(potential)).resolves.toEqual({ saved: true, id, revision: 1 });
    expect(h.records()[0]).toMatchObject({ created_by_actor_type: ctx.user ? "admin" : "team", created_by_actor_id: ctx.user ? 9 : 8 });
    expect(ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  });
  it("flagged owner without purchase saves inactive candidate already in another match, without dispatch or count", async () => {
    const h = harness({ purchases: [] }); h.add(matches, { id: 44, singleAId: 8, singleBId: 9, status: "proposed" });
    await h.caller.saveCandidate(potential); const result = await h.caller.candidates({ singleId: 7 });
    expect(result).toMatchObject({ purchases: [], items: [{ candidateSingleId: 8, isActive: false, status: "potential", countsTowardTarget: false }] });
    expect(h.writes).toHaveLength(1); expect(h.queries.some(query => /from `matches`/.test(query.sql))).toBe(false);
  });
  it("nonflagged owner cannot save or read even with verified linked purchase", async () => { const h = harness({ owners: [{ ...owner, isPersonalMatchmaking: false }] }); await expect(h.caller.saveCandidate(potential)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); await expect(h.caller.candidates({ singleId: 7 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it("nonflagged unpaid/review-only owner cannot save", async () => { const h = harness({ owners: [{ ...owner, isPersonalMatchmaking: false }], purchases: [{ ...purchase, status: "requires_review" }] }); await expect(h.caller.saveCandidate(potential)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it.each([{ isSeed: true }, { market: "us" }])("rejects isolated candidate %j", async changes => { const h = harness({ candidates: [{ ...candidate, ...changes }] }); await expect(h.caller.saveCandidate(potential)).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.writes).toHaveLength(0); });
  it.each([{ isSeed: true }, { market: "us" }])("rejects isolated owner %j", async changes => { const h = harness({ owners: [{ ...owner, ...changes }] }); await expect(h.caller.candidates({ singleId: 7 })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.writes).toHaveLength(0); });
  it("legacy null market and display country do not alter established eligibility", async () => { const h = harness({ owners: [{ ...owner, market: null, country: "Israel" }], candidates: [{ ...candidate, market: null, country: "Israel" }] }); await expect(h.caller.saveCandidate(potential)).resolves.toMatchObject({ saved: true }); });
});

describe("UUID identity, CAS and retained archive", () => {
  it("same payload retry normalizes whitespace/UUID with no new revision", async () => { const h = harness(); await h.caller.saveCandidate(potential); await expect(h.caller.saveCandidate({ ...potential, id: id.toUpperCase(), notes: "  Private shortlist  " })).resolves.toMatchObject({ revision: 1 }); expect(h.writes).toHaveLength(1); });
  it("edit uses CAS; stale identical retry succeeds but stale changed payload conflicts", async () => {
    const h = harness(); await h.caller.saveCandidate(potential); await expect(h.caller.saveCandidate({ ...potential, notes: "Updated", expectedRevision: 1 })).resolves.toMatchObject({ revision: 2 });
    await expect(h.caller.saveCandidate({ ...potential, notes: "Updated", expectedRevision: 1 })).resolves.toMatchObject({ revision: 2 });
    await expect(h.caller.saveCandidate({ ...potential, notes: "Conflicting", expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(2);
  });
  it.each([undefined, 2])("changed payload with invalid expected revision %s conflicts", async expectedRevision => { const h = harness({ saved: [saved({ status: "potential", purchaseId: null, matchDate: null })] }); await expect(h.caller.saveCandidate({ ...potential, notes: "Changed", expectedRevision })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("new UUID with expected revision is not an insert", async () => { const h = harness(); await expect(h.caller.saveCandidate({ ...potential, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("candidate identity cannot change on edit", async () => { const h = harness({ saved: [saved()] }); h.add(singles, { ...candidate, id: 9 }); await expect(h.caller.saveCandidate({ ...potential, candidateSingleId: 9, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("UUID cannot move between owners", async () => { const h = harness({ saved: [saved()] }); h.add(singles, { ...owner, id: 9 }); await expect(h.caller.saveCandidate({ ...potential, singleId: 9, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("owner/candidate unique survives archive and restores same row", async () => {
    const h = harness(); await h.caller.saveCandidate(offered); await h.caller.saveCandidate({ ...potential, status: "archived", expectedRevision: 1 });
    expect((await loadPersonalProposalProgress([purchase])).get(1)?.deliveredPersonalCount).toBe(0);
    await expect(h.caller.saveCandidate({ ...potential, id: id2 })).rejects.toMatchObject({ code: "CONFLICT" });
    await h.caller.saveCandidate({ ...offered, expectedRevision: 2 }); expect(h.records()).toHaveLength(1); expect((await loadPersonalProposalProgress([purchase])).get(1)?.deliveredPersonalCount).toBe(1);
  });
  it("different owners may save the same candidate", async () => { const h = harness(); h.add(singles, { ...owner, id: 9 }); await h.caller.saveCandidate(potential); await h.caller.saveCandidate({ ...potential, id: id2, singleId: 9 }); expect(h.records()).toHaveLength(2); });
  it("affectedRows zero is a conflict and rolls back", async () => { const h = harness({ saved: [saved()] }); h.failUpdate(); await expect(h.caller.saveCandidate({ ...offered, notes: "Changed", expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.records()[0].revision).toBe(1); expect(h.queries.at(-1)?.sql).toBe("rollback"); });
});

describe("manual offered evidence requirements", () => {
  it.each([{ meetingAt: null }, { meetingAt: now + 1 }, { status: "requires_review" }])("rejects unverified/pending meeting %j", async changes => { const h = harness({ purchases: [{ ...purchase, ...changes }] }); await expect(h.caller.saveCandidate(offered)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it("cannot use another owner's purchase", async () => { const h = harness({ purchases: [{ ...purchase, singleId: 99 }] }); await expect(h.caller.saveCandidate(offered)).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.writes).toHaveLength(0); });
  it.each(["2026-12-09", "2026-12-15"])("rejects premeeting/future date %s", async matchDate => { const h = harness(); await expect(h.caller.saveCandidate({ ...offered, matchDate })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0); });
  it("allows same Israel calendar day after actual meeting and service beyond original window", async () => { const h = harness({ purchases: [{ ...purchase, meetingAt: now - 1, serviceEndsAt: now - 1, status: "completed" }] }); await expect(h.caller.saveCandidate(offered)).resolves.toMatchObject({ saved: true }); });
  it("offered never creates assignment, approval, delivery or provider calls", async () => { const h = harness(); h.add(matchBoostRequests, { id: 5, matchId: 44 }); await h.caller.saveCandidate(offered); expect(h.writes.every(write => write.sql.includes("personal_matchmaking_saved_candidates"))).toBe(true); expect(h.queries.some(query => /from `(?:matches|match_delivery_events|match_boost_requests)`/.test(query.sql))).toBe(false); });
});

describe("strict bounded reads and DTO privacy", () => {
  it("read-only list returns owner-only purchases and count without actor/contact leak", async () => {
    const h = harness({ saved: [saved()], purchases: [purchase, { ...purchase, id: 2, singleId: 99 }] });
    const result = await h.caller.candidates({ singleId: 7 }); expect(result).toMatchObject({ hasMore: false, purchases: [{ id: 1, deliveredPersonalCount: 1, remainingPersonalCount: 5 }], items: [{ countsTowardTarget: true }] }); expect(result.purchases).toHaveLength(1);
    expect(Object.keys(result.items[0]).sort()).toEqual(["id", "singleId", "candidateSingleId", "candidateName", "age", "city", "photoUrl", "isActive", "status", "purchaseId", "matchDate", "notes", "revision", "createdAt", "updatedAt", "countsTowardTarget"].sort());
    expect(h.writes).toHaveLength(0); expect(h.queries.some(query => query.sql === "begin")).toBe(false); expect(h.ctx.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  });
  it("list caps both collections at 100 with hasMore and exact response contract", async () => { const h = harness({ candidates: [], saved: [], purchases: Array.from({ length: 101 }, (_, i) => ({ ...purchase, id: i + 1 })) }); for (let i = 0; i < 101; i++) { h.add(singles, { ...candidate, id: 1000 + i }); h.add(personalMatchmakingSavedCandidates, saved({ id: String(i), candidateSingleId: 1000 + i, status: "potential", purchaseId: null, matchDate: null })); } const result = await h.caller.candidates({ singleId: 7 }); expect(result.items).toHaveLength(100); expect(result.hasMore).toBe(true); expect(result.purchases).toHaveLength(100); expect(Object.keys(result).sort()).toEqual(["hasMore", "items", "purchases"]); });
  it("search excludes seed/US/self, not inactive or matched; returns minimal projection", async () => {
    const h = harness(); h.add(singles, { ...candidate, id: 9, isSeed: true }); h.add(singles, { ...candidate, id: 10, market: "us" }); h.add(matches, { id: 44, singleAId: 8, singleBId: 99, status: "proposed" });
    const result = await h.caller.searchCandidates({ singleId: 7, query: "Synthetic" }); expect(result.items).toHaveLength(1); expect(result.items[0]).toMatchObject({ id: 8, isActive: false }); expect(Object.keys(result.items[0]).sort()).toEqual(["id", "firstName", "lastName", "age", "city", "photoUrl", "isActive"].sort());
    expect((await h.caller.searchCandidates({ singleId: 7, query: "Owner" })).items).toEqual([]); expect(h.writes).toHaveLength(0);
  });
  it("search is capped at 25 with overflow and literal wildcard-safe matching", async () => { const h = harness(); for (let i = 0; i < 30; i++) h.add(singles, { ...candidate, id: 100 + i }); expect(await h.caller.searchCandidates({ singleId: 7, query: "Synthetic" })).toMatchObject({ hasMore: true, items: expect.any(Array) }); expect((await h.caller.searchCandidates({ singleId: 7, query: "Synthetic" })).items).toHaveLength(25); expect((await h.caller.searchCandidates({ singleId: 7, query: "%_" })).items).toEqual([]); });
  it.each([null, new Error("private password and token")])("sanitizes database failures %s", async failure => { if (failure) mocks.getDb.mockRejectedValue(failure); else mocks.getDb.mockResolvedValue(null); const caller = personalMatchmakingRouter.createCaller(staff() as any); await expect(caller.candidates({ singleId: 7 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לטעון כרגע את מועמדי קליק אישי" }); });
});

describe("input rejected before database", () => {
  it.each([{ candidateSingleId: 7 }, { id: "not-uuid" }, { expectedRevision: 0 }, { notes: "x".repeat(2001) }, { status: "sent" }, { unknownField: "no" }, { purchaseId: 1 }, { matchDate: "2026-12-11" }, { status: "offered" }, { status: "offered", purchaseId: 1, matchDate: "2026-02-30" }])("rejects invalid save %j", async change => { const caller = personalMatchmakingRouter.createCaller(staff() as any); await expect(caller.saveCandidate({ ...potential, ...change } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.getDb).not.toHaveBeenCalled(); });
  it.each(["", "a", "x".repeat(101)])("rejects invalid search query %s", async query => { await expect(personalMatchmakingRouter.createCaller(staff() as any).searchCandidates({ singleId: 7, query })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.getDb).not.toHaveBeenCalled(); });
});

describe("pure mixed-source counter union and regression", () => {
  const assignment: any = { id: 1, purchaseId: 1, singleId: 7, candidateSingleId: 8, matchId: 44, assignedAt: now - 10000 };
  const match: any = { id: 44, singleAId: 7, singleBId: 8, status: "proposed", ownerApprovedAt: now - 9000 };
  const event: any = { matchId: 44, singleId: 7, side: "A", status: "accepted", acceptedAt: now - 1000 };
  const external = (changes: any = {}) => { const row = { id: id2, purchaseId: 1, candidateName: "Synthetic Candidate", phone: "+972501234567", status: "closed", matchDate: "2026-12-14", ...changes }; return { ...row, candidateKey: externalProposalCandidateKey(row) } as any; };
  const progress = (changes: any = {}) => personalProposalProgress(purchase, [assignment], [match], [event, event], new Set(), new Map(), [], { now, savedCandidates: [saved()], ...changes });
  it("manual offered candidate plus future actual delivered assignment count once", () => expect(progress()).toMatchObject({ deliveredPersonalCount: 1, remainingPersonalCount: 5 }));
  it.each(["potential", "archived"] as const)("%s never counts without valid delivery", status => expect(personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [], { now, savedCandidates: [saved({ status, purchaseId: null, matchDate: null })] }).deliveredPersonalCount).toBe(0));
  it.each([{ ownerSingleId: 99 }, { purchaseId: 2 }, { matchDate: "2026-12-09" }, { matchDate: "2026-12-15" }, { matchDate: "2026-02-30" }])("invalid manual declaration does not count %j", change => expect(personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [], { now, savedCandidates: [saved(change)] }).deliveredPersonalCount).toBe(0));
  it("deduplicates external by normalized phone even with different spelling", () => { const result = personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [external({ candidateName: "Another spelling" })], { now, savedCandidates: [saved()], candidateIdentities: [{ id: 8, candidateName: "Synthetic Candidate", phone: "050-123-4567" }] }); expect(result.deliveredPersonalCount).toBe(1); });
  it.each([null, ""])("name fallback works when known phone is missing %s", phone => { const result = personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [external({ candidateName: " synthetic   CANDIDATE " })], { now, savedCandidates: [saved()], candidateIdentities: [{ id: 8, candidateName: "Synthetic Candidate", phone }] }); expect(result.deliveredPersonalCount).toBe(1); });
  it("different known phones never merge on same name", () => { const result = personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [external({ phone: "0509999999" })], { now, savedCandidates: [saved()], candidateIdentities: [{ id: 8, candidateName: "Synthetic Candidate", phone: "0501234567" }] }); expect(result.deliveredPersonalCount).toBe(2); });
  it("Boost delivery remains excluded, manual declaration independent, public details empty", () => { const result = personalProposalProgress(purchase, [assignment], [match], [event], new Set([44]), new Map(), [external()], { now, savedCandidates: [saved()], candidateIdentities: [{ id: 8, candidateName: "Synthetic Candidate", phone: "0501234567" }], includeExternalDetails: false }); expect(result).toMatchObject({ deliveredPersonalCount: 1, externalProposals: [], assignedProposals: [{ status: "assigned" }] }); });
});
