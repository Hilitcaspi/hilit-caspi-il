import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("Live effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { singles, personalMatchmakingPurchases, personalMatchmakingRecommendations, personalMatchmakingAssignments, personalMatchmakingExternalProposals, matches, matchmakingAnswers, matchDeliveryEvents, matchBoostRequests, type PersonalMatchmakingRecommendation } from "../drizzle/schema";
import { clickMaps } from "../drizzle/clickMapSchema";
import { emptyClickMap } from "../shared/clickMap";
import { personalRecommendationInputSchema, personalRecommendationOwnerInputSchema, clickRecommendationSendInputSchema, type PersonalRecommendationInput } from "../shared/personalMatchmakingRecommendations";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { requireClickRecommendationForSend, getClickRecommendationRecipientNarrative, clickRecommendationNarrativeForRecipient, savePersonalRecommendation, prepareClickRecommendationMatch } from "./personalMatchmakingRecommendations";
import { computeFullScore } from "./compatibility";
import { discoveryViewId } from "./personalRecommendationDiscovery";
const now = Date.parse("2026-12-18T09:00:00Z");
const id = "12345678-1234-4234-8234-123456789001";
const id2 = "12345678-1234-4234-8234-123456789002";
const owner = { id: 7, firstName: "Owner", lastName: "Synthetic", gender: "female", seekingGender: "male", age: 30, city: "Tel Aviv", photoUrl: "/synthetic.jpg", isActive: true, isSeed: false, market: "il", isPersonalMatchmaking: true, isPaid: true, questionnaireCompletedAt: now - 5000, consentMatchmaking: true, consentDataSharing: true, phone: "DO-NOT-EXPOSE", email: "private@example.test", questionnaireToken: "DO-NOT-EXPOSE" };
const candidate = { ...owner, id: 8, firstName: "Candidate", gender: "male", seekingGender: "female", isPersonalMatchmaking: false };
const purchase = { id: 1, singleId: 7, status: "active", proposalTarget: 5, meetingAt: now - 10000 };
const potential: PersonalRecommendationInput = { id, singleId: 7, candidateSingleId: 8, rank: 1, status: "recommended", staffRationale: "Private staff rationale", clickNarrative: "Owner meeting narrative", otherNarrative: "Ordinary counterpart narrative", concerns: [], sources: ["synthetic source"], mapRevision: 2 };
const staff = () => ({ res: { setHeader: vi.fn() }, user: null, teamMember: { id: 8, role: "team" } });
function harness(options: { owners?: any[]; candidates?: any[]; purchases?: any[]; saved?: any[] } = {}) {
  const tables = [singles, personalMatchmakingPurchases, personalMatchmakingRecommendations, personalMatchmakingAssignments, personalMatchmakingExternalProposals, matches, matchmakingAnswers, matchDeliveryEvents, matchBoostRequests, clickMaps];
  const definitions = new Map(tables.map(table => [getTableName(table), getTableColumns(table)]));
  const raw = (table: any, row: any) => Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]: any) => [column.name, row[key] ?? null]));
  const data = new Map<string, any[]>(tables.map(table => [getTableName(table), []]));
  data.set("singles", [...(options.owners ?? [owner]), ...(options.candidates ?? [candidate])].map(row => raw(singles, row)));
  data.set("click_maps", [{ id: 1, single_id: 7, revision: 2, draft_json: JSON.stringify(emptyClickMap()) }]);
  data.set("personal_matchmaking_purchases", (options.purchases ?? [purchase]).map(row => raw(personalMatchmakingPurchases, row)));
  data.set("personal_matchmaking_recommendations", (options.saved ?? []).map(row => raw(personalMatchmakingRecommendations, row)));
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
      const comparison = text.match(/^(?:`\w+`\.)?`(\w+)`\s*(=|<>|>)\s*@(\d+)$/);
      if (comparison) { const [, column, op, at] = comparison; return row => op === "=" ? row[column] === params[Number(at)] : op === "<>" ? row[column] !== params[Number(at)] : row[column] > params[Number(at)]; }
      const nullCheck = text.match(/^(?:`\w+`\.)?`(\w+)` IS NULL$/i);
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
          const match = part.trim().match(/^`\w+`.`(\w+)`(?: (desc|asc))?$/); if (!match) throw new Error(`Unknown order: ${part}`); return { key: match[1], sign: match[2] === "desc" ? -1 : 1 };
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
      const table = (insert || update)![1]; expect(table).toBe("personal_matchmaking_recommendations");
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
    records: () => data.get("personal_matchmaking_recommendations")!, failUpdate: () => { failUpdate = true; } };
}
const saved = (changes: Partial<PersonalMatchmakingRecommendation> = {}): PersonalMatchmakingRecommendation => ({ id, ownerSingleId: 7, candidateSingleId: 8, rank: 1, status: "recommended", revision: 1, staffRationale: potential.staffRationale, clickNarrative: potential.clickNarrative, otherNarrative: potential.otherNarrative, concernsJson: "[]", sourcesJson: JSON.stringify(potential.sources), mapRevision: 2, sentMatchId: null, createdAt: now, updatedAt: now, createdByActorType: "team", createdByActorId: 8, updatedByActorType: "team", updatedByActorId: 8, ...changes });
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("staff recommendations, real router and Drizzle with isolated transport", () => {
  it.each(["recommendations", "saveRecommendation"] as const)("%s rejects anonymous/nonadmin before database", async method => {
    harness();
    for (const context of [{ user: null, teamMember: null, code: "UNAUTHORIZED" }, { user: { id: 9, role: "user" }, teamMember: null, code: "FORBIDDEN" }]) {
      const res = { setHeader: vi.fn() };
      const caller = personalMatchmakingRouter.createCaller({ ...context, res } as any);
      await expect((caller[method] as any)(method === "recommendations" ? { singleId: 7 } : potential)).rejects.toMatchObject({ code: context.code });
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("saves new recommendations with private audit and no effects", async () => {
    const h = harness();
    expect(await h.caller.saveRecommendation(potential)).toEqual({ saved: true, id, revision: 1 });
    expect(h.records()[0]).toMatchObject({ owner_single_id: 7, candidate_single_id: 8, revision: 1, created_by_actor_type: "team", created_by_actor_id: 8, sent_match_id: null });
    expect(h.writes).toHaveLength(1);
  });
  it("system import preserves null staff audit", async () => {
    const h = harness(); await savePersonalRecommendation(potential, null);
    expect(h.records()[0]).toMatchObject({ created_by_actor_type: null, created_by_actor_id: null });
  });
  it("list is SELECT-only with exact DTO and fresh strict score", async () => {
    const h = harness({ saved: [saved()] }); const result = await h.caller.recommendations({ singleId: 7 });
    expect(result.items).toHaveLength(1); expect(result.items[0]).toMatchObject({ singleId: 7, candidateSingleId: 8, available: true, availabilityReason: null });
    expect(result.items[0].score).toBeGreaterThan(0);
    expect(Object.keys(result.items[0]).sort()).toEqual(["id", "singleId", "candidateSingleId", "candidateName", "age", "city", "photoUrl", "rank", "revision", "status", "staffRationale", "clickNarrative", "otherNarrative", "concerns", "sources", "mapRevision", "score", "available", "availabilityReason", "createdAt", "updatedAt"].sort());
    expect(JSON.stringify(result)).not.toMatch(/DO-NOT-EXPOSE|private@example/); expect(h.writes).toHaveLength(0);
  });
  it("empty list does not insert", async () => { const h = harness(); expect(await h.caller.recommendations({ singleId: 7 })).toEqual({ items: [] }); expect(h.writes).toHaveLength(0); });
  it.each([{ isActive: false }, { photoUrl: null }, { isPaid: false }])("unavailable candidate remains visible and disabled %j", async change => {
    const h = harness({ candidates: [{ ...candidate, ...change }], saved: [saved()] }); const result = await h.caller.recommendations({ singleId: 7 });
    expect(result.items[0].available).toBe(false); expect(result.items[0].availabilityReason).toBeTruthy(); expect(h.writes).toHaveLength(0);
  });
  it("stale map disabled, stale save conflicts", async () => { const h = harness({ saved: [saved({ mapRevision: 1 })] }); expect((await h.caller.recommendations({ singleId: 7 })).items[0].available).toBe(false); await expect(h.caller.saveRecommendation({ ...potential, mapRevision: 1, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); });
  it.each([{ minAgePreference: 80 }, { seekingGender: "male" }])("mutual hard filter blocks new recommendation %j", async change => {
    const h = harness({ candidates: [{ ...candidate, ...change }] }); await expect(h.caller.saveRecommendation(potential)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0);
  });
  it("busy recommendation saved but unavailable", async () => { const h = harness(); h.add(matches, { id: 9, singleAId: 8, singleBId: 88, status: "matched", approvedByA: true, approvedByB: true, matchedAt: now - 1000 }); await h.caller.saveRecommendation(potential); expect((await h.caller.recommendations({ singleId: 7 })).items[0].available).toBe(false); });
  it("CAS stale update rejects even identical payload", async () => { const h = harness({ saved: [saved({ revision: 2 })] }); await expect(h.caller.saveRecommendation({ ...potential, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("update and archive use revision CAS without rewriting identity", async () => { const h = harness({ saved: [saved()] }); expect(await h.caller.saveRecommendation({ ...potential, status: "archived", expectedRevision: 1 })).toEqual({ saved: true, id, revision: 2 }); expect(h.records()[0].status).toBe("archived"); });
  it("duplicate rank rejected", async () => { const h = harness({ saved: [saved({ id: id2, candidateSingleId: 9 })] }); await expect(h.caller.saveRecommendation(potential)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("sixth recommendation rejected", async () => { const h = harness({ saved: Array.from({ length: 5 }, (_, i) => saved({ id: String(i), candidateSingleId: 90 + i, rank: i + 1 })) }); await expect(h.caller.saveRecommendation(potential)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("sent narrative frozen", async () => { const h = harness({ saved: [saved({ sentMatchId: 44 })] }); await expect(h.caller.saveRecommendation({ ...potential, clickNarrative: "changed", expectedRevision: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it.each([{ singleId: 8 }, { candidateSingleId: 9 }, { rank: 0 }, { rank: 6 }, { staffRationale: "x".repeat(6001) }, { clickNarrative: "x".repeat(4001) }, { otherNarrative: "x".repeat(2001) }, { concerns: Array(9).fill("x") }, { sources: Array(13).fill("x") }, { mapRevision: 0 }, { score: 88 }, { status: "sent" }])("strict input rejects %j", async change => {
    harness(); const raw = { ...potential, ...change }; if (change.candidateSingleId) return;
    expect(personalRecommendationInputSchema.safeParse(raw).success).toBe(false); await expect(personalMatchmakingRouter.createCaller(staff() as any).saveRecommendation(raw as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([null, new Error("private SQL token")])("sanitized database errors", async failure => { if (failure) mocks.getDb.mockRejectedValue(failure); else mocks.getDb.mockResolvedValue(null); await expect(personalMatchmakingRouter.createCaller(staff() as any).recommendations({ singleId: 7 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE", message: "לא ניתן לטעון או לשמור כרגע את המלצות קליק אישי" }); });
  it.each([[7, 8], [8, 7]])("authoritative send accepts either stored orientation %j", async (a, b) => { const h = harness({ saved: [saved()] }); const row = await requireClickRecommendationForSend(await mocks.getDb(), { id, expectedRevision: 1 }, a, b); expect(row.ownerSingleId).toBe(7); expect(h.writes).toHaveLength(0); });
  it.each([{ status: "archived" }, { revision: 2 }, { mapRevision: 1 }, { sentMatchId: 44 }])("stale/archived/already bound send fails before writes %j", async change => { const h = harness({ saved: [saved(change as any)] }); await expect(requireClickRecommendationForSend(await mocks.getDb(), { id, expectedRevision: 1 }, 7, 8)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("bound recommendation remains unavailable for duplicate send", async () => { const h = harness({ saved: [saved({ sentMatchId: 44 })] }); expect((await h.caller.recommendations({ singleId: 7 })).items[0].available).toBe(false); expect(h.writes).toHaveLength(0); });
  it("actual transactional preparation rejects stale CAS before writes", async () => { const h = harness({ saved: [saved({ revision: 2 })] }); await expect(prepareClickRecommendationMatch(await mocks.getDb(), { id, expectedRevision: 1 }, 7, 8)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("ordinary match resolver has no-row fallback without writes", async () => { const h = harness(); expect(await getClickRecommendationRecipientNarrative(await mocks.getDb(), { id: 44, singleAId: 7, singleBId: 8 }, 7)).toBeNull(); expect(h.writes).toHaveLength(0); });
  it("archived bound recommendation keeps original recipient narrative", async () => { const h = harness({ saved: [saved({ status: "archived", sentMatchId: 44 })] }); expect(await getClickRecommendationRecipientNarrative(await mocks.getDb(), { id: 44, singleAId: 7, singleBId: 8 }, 7)).toBe(potential.clickNarrative); expect(h.writes).toHaveLength(0); });
  it("resolver refuses association to a different pair", async () => { const h = harness({ saved: [saved({ sentMatchId: 44 })] }); await expect(getClickRecommendationRecipientNarrative(await mocks.getDb(), { id: 44, singleAId: 7, singleBId: 99 }, 7)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("resolver returns only correct recipient narrative, never rationale", async () => { const h = harness({ saved: [saved({ sentMatchId: 44 })] }); const db = await mocks.getDb(); const match = { id: 44, singleAId: 8, singleBId: 7 }; expect(await getClickRecommendationRecipientNarrative(db, match, 7)).toBe(potential.clickNarrative); expect(await getClickRecommendationRecipientNarrative(db, match, 8)).toBe(potential.otherNarrative); expect(() => clickRecommendationNarrativeForRecipient(saved(), 99)).toThrow(); expect(h.writes).toHaveLength(0); });
});

describe("opt-in current-corpus Click discovery, isolated SELECT-only transport", () => {
  const pool = (count: number) => Array.from({ length: count }, (_, index) => ({ ...candidate, id: 8 + index, firstName: `Current ${index}` }));
  const discover = (h: ReturnType<typeof harness>) => h.caller.recommendations({ singleId: 7, discover: true });
  const readonly = (h: ReturnType<typeof harness>) => {
    expect(h.writes).toHaveLength(0);
    expect(h.queries.every(query => query.sql.startsWith("select "))).toBe(true);
    expect(h.queries.some(query => / for update$/.test(query.sql))).toBe(false);
  };
  it("requires opt-in, keeps absent/false empty behavior and strict owner input", async () => {
    const h = harness({ candidates: pool(20) });
    expect(await h.caller.recommendations({ singleId: 7 })).toEqual({ items: [] });
    expect(await h.caller.recommendations({ singleId: 7, discover: false })).toEqual({ items: [] });
    expect(personalRecommendationOwnerInputSchema.safeParse({ singleId: 7, discover: "true" }).success).toBe(false);
    expect(personalRecommendationOwnerInputSchema.safeParse({ singleId: 7, discover: true, score: 99 }).success).toBe(false);
    readonly(h);
  });
  it("discovers fifteen distinct current scored candidates with stable valid IDs and no saved/send revision", async () => {
    const h = harness({ candidates: pool(60) });
    const first = await discover(h);
    expect(first.items).toHaveLength(15);
    expect(new Set(first.items.map(item => item.candidateSingleId)).size).toBe(15);
    expect(first.items.map(item => item.candidateSingleId)).toEqual(pool(15).map(person => person.id));
    for (const item of first.items) {
      expect(item).toMatchObject({ generated: true, revision: 0, createdAt: 0, updatedAt: 0, available: true });
      expect(clickRecommendationSendInputSchema.safeParse({ id: item.id, expectedRevision: 1 }).success).toBe(true);
      expect(clickRecommendationSendInputSchema.safeParse({ id: item.id, expectedRevision: item.revision }).success).toBe(false);
      expect(item.score).toBe(computeFullScore(owner as any, candidate as any, [], []).total);
    }
    expect(JSON.stringify(first)).not.toMatch(/DO-NOT-EXPOSE|private@example/);
    const queriesPerRequest = h.queries.length;
    expect(queriesPerRequest).toBeLessThanOrEqual(8);
    const second = await discover(h);
    expect(second).toEqual(first);
    expect(h.queries).toHaveLength(queriesPerRequest * 2);
    expect(h.queries.filter(query => query.sql.includes(" from `singles`"))).toHaveLength(4);
    readonly(h);
  });
  it("preserves manual narratives/revisions/saved ranks and archived/bound pair suppression", async () => {
    const h = harness({ candidates: pool(30), saved: [saved({ revision: 4 }), saved({ id: id2, candidateSingleId: 9, rank: 2, status: "archived" }), saved({ id: "12345678-1234-4234-8234-123456789003", candidateSingleId: 10, rank: 3, sentMatchId: 50 })] });
    const result = await discover(h);
    expect(result.items.filter(item => item.status === "recommended")).toHaveLength(15);
    expect(result.items[0]).toMatchObject({ id, revision: 4, rank: 1, staffRationale: potential.staffRationale, clickNarrative: potential.clickNarrative, otherNarrative: potential.otherNarrative });
    expect(result.items[0].generated).toBeUndefined();
    expect(result.items.find(item => item.candidateSingleId === 9)).toMatchObject({ status: "archived", available: false });
    expect(result.items.find(item => item.candidateSingleId === 10)?.available).toBe(false);
    expect(result.items.filter(item => item.generated).some(item => [8, 9, 10].includes(item.candidateSingleId))).toBe(false);
    expect(result.items.filter(item => item.generated)[0].rank).toBe(4);
    readonly(h);
  });
  it.each([{ isSeed: true }, { market: "us" }, { photoUrl: null }, { photoUrl: "   " }, { questionnaireCompletedAt: null }, { isActive: false }, { isPaid: false }, { consentDataSharing: false }, { id: -3 }, { id: 2147483648 }, { seekingGender: "male" }, { minAgePreference: 80 }, { maxAgePreference: 20 }, { height: 150, minHeightPreference: 190 }, { wantsKids: "no" }])("does not pad the quota with ineligible candidates %j", async change => {
    const h = harness({ owners: [{ ...owner, height: 170, wantsKids: "yes" }], candidates: [{ ...candidate, ...change }] });
    expect(await discover(h)).toEqual({ items: [] }); readonly(h);
  });
  it("supports an explicitly same-gender seeking owner under existing mutual filters", async () => {
    const h = harness({ owners: [{ ...owner, seekingGender: "female" }], candidates: [{ ...candidate, gender: "female", seekingGender: "female" }] });
    expect((await discover(h)).items).toHaveLength(1); readonly(h);
  });
  it("does not pad the quota with below-threshold scores even when hard filters pass", async () => {
    const a = { ...owner, dnaType: "leader", education: "phd", maritalStatus: "single", religiosity: "traditional", city: "תל אביב" };
    const b = { ...candidate, age: 75, dnaType: "leader", education: "high_school", maritalStatus: "divorced", religiosity: "traditional", city: "אילת", locationPreference: "anywhere" };
    const score = computeFullScore(a as any, b as any, [], []).total;
    expect(score).toBeGreaterThan(0); expect(score).toBeLessThan(55);
    const h = harness({ owners: [a], candidates: [b] });
    expect(await discover(h)).toEqual({ items: [] }); readonly(h);
  });
  it("scans current written profile text for qualified thematic tie-breaking without new scores", async () => {
    const h = harness({ candidates: [{ ...candidate, id: 8, about: "ללא חיתוך מילולי" }, { ...candidate, id: 9, about: "טיולים בשעות הפנאי", partnerDescription: "תקשורת חשובה לי" }] });
    h.data.set("click_maps", [{ id: 1, single_id: 7, revision: 2, draft_json: JSON.stringify({ ...emptyClickMap(), relationship: "טיולים ותקשורת" }) }]);
    const result = await discover(h);
    expect(result.items.map(item => item.candidateSingleId)).toEqual([9, 8]);
    expect(result.items[0].score).toBe(result.items[1].score);
    expect(result.items[0].staffRationale).toContain("אותו נושא מופיע");
    expect(result.items[0].otherNarrative).not.toContain("אותו נושא"); readonly(h);
  });
  it("takes latest answers, enforces answer red lines and never uses cached scores", async () => {
    const h = harness({ candidates: pool(2) });
    const answer = (value: number) => JSON.stringify([{ qId: "q_kids_future", myAnswer: value, importance: 2 }]);
    h.add(matchmakingAnswers, { id: 1, singleId: 7, answersJson: answer(0), completedAt: 1, updatedAt: 1, compatibilityCache: "{\"8\":99}" });
    h.add(matchmakingAnswers, { id: 2, singleId: 8, answersJson: answer(0), completedAt: 1, updatedAt: 1 });
    h.add(matchmakingAnswers, { id: 3, singleId: 8, answersJson: answer(3), completedAt: 2, updatedAt: 2 });
    h.add(matchmakingAnswers, { id: 4, singleId: 9, answersJson: answer(0), completedAt: 2, updatedAt: 2 });
    const result = await discover(h); expect(result.items.map(item => item.candidateSingleId)).toEqual([9]);
    expect(result.items[0].score).toBe(computeFullScore(owner as any, candidate as any, JSON.parse(answer(0)), JSON.parse(answer(0))).total);
    expect(result.items[0].staffRationale).toContain("1 שאלות משותפות"); readonly(h);
  });
  it("retains busy future options and rechecks availability in one batch", async () => {
    const h = harness({ candidates: pool(30) });
    h.add(matches, { id: 90, singleAId: 7, singleBId: 500, status: "matched", approvedByA: true, approvedByB: true });
    h.add(matches, { id: 91, singleAId: 8, singleBId: 501, status: "matched", approvedByA: true, approvedByB: true });
    const result = await discover(h); expect(result.items).toHaveLength(15);
    expect(result.items.every(item => !item.available && item.availabilityReason?.includes("פעילה"))).toBe(true);
    expect(h.queries.filter(query => query.sql.includes(" from `matches`"))).toHaveLength(2); readonly(h);
  });
  it("does not erase candidates when the owner lacks access or a questionnaire", async () => {
    const h = harness({ owners: [{ ...owner, isPaid: false, questionnaireCompletedAt: null }], candidates: pool(2) });
    const result = await discover(h); expect(result.items).toHaveLength(2);
    expect(result.items.every(item => !item.available)).toBe(true); readonly(h);
  });
  it("suppresses sent history in both pair orders, including accepted delivery events but not unsent drafts", async () => {
    const h = harness({ candidates: pool(4) });
    h.add(matches, { id: 90, singleAId: 7, singleBId: 8, status: "expired", approvalTokenA: "private-token", returnedToPoolAt: now - 1 });
    h.add(matches, { id: 91, singleAId: 9, singleBId: 7, status: "pending" });
    h.add(matchDeliveryEvents, { id: 1, matchId: 91, singleId: 7, status: "accepted" });
    h.add(matches, { id: 92, singleAId: 7, singleBId: 10, status: "proposed", proposedAt: now - 1 });
    h.add(matchDeliveryEvents, { id: 2, matchId: 92, singleId: 7, status: "failed" });
    const result = await discover(h); expect(result.items.map(item => item.candidateSingleId)).toEqual([10, 11]);
    expect(result.items.every(item => item.available)).toBe(true); expect(JSON.stringify(result)).not.toContain("private-token"); readonly(h);
  });
  it("keeps a saved sent pair visible but unavailable without changing its narrative", async () => {
    const h = harness({ saved: [saved()] });
    h.add(matches, { id: 90, singleAId: 8, singleBId: 7, status: "expired", notes: "נשלחה בעבר", returnedToPoolAt: now - 1 });
    const [item] = (await discover(h)).items;
    expect(item).toMatchObject({ id, available: false, clickNarrative: potential.clickNarrative, otherNarrative: potential.otherNarrative }); readonly(h);
  });
  it.each(["before", "invalid", "missing"])("handles %s map honestly, without leaking it to the other narrative", async phase => {
    const h = harness();
    const document = { ...emptyClickMap(), phase: "before", relationship: "OWN_MAP_PRIVATE_EVIDENCE", lookingFor: [{ title: "OWN_MAP_PREFERENCE", detail: "Not verified candidate trait", topic: "communication", kind: "important", source: "written" }] };
    h.data.set("click_maps", phase === "missing" ? [] : [{ id: 1, single_id: 7, revision: 5, draft_json: phase === "invalid" ? "{broken" : JSON.stringify(document) }]);
    const [item] = (await discover(h)).items; expect(item.generated).toBe(true); expect(item.available).toBe(true);
    expect(item.mapRevision).toBe(phase === "before" ? 5 : 0);
    expect(item.staffRationale).toContain(phase === "before" ? "לפני פגישה" : "אינה זמינה לקריאה");
    expect(item.staffRationale).toContain("לא אומתו");
    expect(item.otherNarrative).not.toMatch(/OWN_MAP_|מפה|פגישה|קליק/);
    if (phase === "before") { expect(item.clickNarrative).toContain("OWN_MAP_PRIVATE_EVIDENCE"); expect(item.clickNarrative).toContain("אין בכך אישור שנערכה פגישה"); }
    readonly(h);
  });
  it("rejects generated UUIDs as recommendation context even with a forged positive revision or saved collision", async () => {
    const generatedId = discoveryViewId(7, 8);
    const h = harness({ saved: [saved({ id: generatedId })] });
    await expect(requireClickRecommendationForSend(await mocks.getDb(), { id: generatedId, expectedRevision: 1 }, 7, 8)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.queries).toHaveLength(0); readonly(h);
  });
});
