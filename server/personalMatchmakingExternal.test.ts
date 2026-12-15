import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("Live external effect forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { matchBoostRequests, matchDeliveryEvents, matches, personalMatchmakingAssignments, personalMatchmakingExternalProposals, personalMatchmakingPurchases, personalMatchmakingSavedCandidates, singles, type PersonalMatchmakingExternalProposal, type PersonalMatchmakingPurchase } from "../drizzle/schema";
import type { ExternalPersonalProposalInput } from "../shared/personalMatchmakingExternal";
import { externalPersonalProposalInputSchema, externalProposalCandidateKey, israelCalendarDate } from "./personalMatchmakingExternal";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { loadPersonalProposalProgress, personalProposalProgress } from "./personalMatchmakingProposals";

const now = Date.parse("2026-12-13T22:30:00+02:00");
const firstId = "12345678-1234-4234-8234-123456789001";
const secondId = "12345678-1234-4234-8234-123456789002";
const thirdId = "12345678-1234-4234-8234-123456789003";
const purchase = { id: 1, orderId: null, transactionId: "synthetic-transaction", processToken: "synthetic-process", email: "buyer@example.test", fullName: "Synthetic Buyer", phone: "0500000000", singleId: null, amountAgorot: 255000, baseAgorot: 255000, databaseCreditAgorot: 0, launchDiscountAgorot: 0, proposalTarget: 6, priorityMeeting: true, launchActive: true, status: "active", paidAt: now - 86400000 * 6, meetingAt: Date.parse("2026-12-10T11:00:00+02:00"), serviceEndsAt: now + 86400000 * 90, createdAt: now - 86400000 * 6, updatedAt: now } as PersonalMatchmakingPurchase;
const input: ExternalPersonalProposalInput = { purchaseId: 1, id: firstId, candidateName: "Synthetic Candidate", phone: "050-123-4567", matchDate: "2026-12-11", compatibilityNotes: "Manually assessed compatibility", outcome: "unknown", notes: "Staff-only notes", status: "proposed", followUpDate: "2026-12-20" };
const staff = { res: { setHeader: vi.fn() }, user: null, teamMember: { id: 8, role: "team", email: "staff@example.test", name: "Staff" } };
const admin = { user: { id: 9, role: "admin" }, teamMember: null };

/** Only the external DB transport is mocked. Real router, validation, services,
 * transactions, Drizzle SQL generation and result mapping are all exercised.
 * Unrecognized SQL fails instead of returning permissive canned rows. */
function harness(purchaseChange: Partial<PersonalMatchmakingPurchase> = {}, externalRows: PersonalMatchmakingExternalProposal[] = []) {
  const tables = [personalMatchmakingPurchases, personalMatchmakingExternalProposals, personalMatchmakingAssignments, matches, matchDeliveryEvents, matchBoostRequests, singles, personalMatchmakingSavedCandidates];
  const definitions = new Map<string, unknown>(tables.map(table => [getTableName(table), getTableColumns(table)]));
  const raw = (table: any, row: any) => Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]: any) => [column.name, row[key] ?? null]));
  const data = new Map<string, any[]>(tables.map(table => [getTableName(table), []]));
  data.set(getTableName(personalMatchmakingPurchases), [raw(personalMatchmakingPurchases, { ...purchase, ...purchaseChange })]);
  data.set(getTableName(personalMatchmakingExternalProposals), externalRows.map(row => raw(personalMatchmakingExternalProposals, row)));
  const queries: { sql: string; params: any[] }[] = [];
  const writes: { sql: string; values: any }[] = [];
  let snapshot: Map<string, any[]> | null = null;
  let lockedPurchase = false;
  let failUpdate = false;
  const predicate = (expression: string, params: any[], offset = 0) => {
    let index = offset;
    const clauses = expression.split(/\s+and\s+/i).map(clause => {
      const normalized = clause.trim().replace(/^\(+/, "").replace(/\)+$/, "");
      if (normalized === "1 = 1") return (_row: any) => true;
      if (normalized === "LOWER(TRIM(`singles`.`email`)) = ?") {
        const value = params[index++];
        return (row: any) => row.email?.trim().toLowerCase() === value;
      }
      const comparison = normalized.match(/^(?:`\w+`\.)?`(\w+)`\s*(=|<>|<)\s*\?$/);
      if (comparison) {
        const [, column, op] = comparison; const value = params[index++];
        return (row: any) => op === "=" ? row[column] === value : op === "<>" ? row[column] !== value : row[column] < value;
      }
      const inValues = normalized.match(/^(?:`\w+`\.)?`(\w+)`\s+in\s*\(([^)]*)$/i);
      if (inValues) {
        const count = inValues[2].split(",").length; const values = params.slice(index, index += count);
        return (row: any) => values.includes(row[inValues[1]]);
      }
      throw new Error(`Unsupported WHERE: ${expression}`);
    });
    return { filter: (row: any) => clauses.every(clause => clause(row)), used: index };
  };
  const client: any = { query: vi.fn(async (query: any, params: any[] = []) => {
    const sql: string = typeof query === "string" ? query : query.sql;
    queries.push({ sql, params: [...params] });
    if (sql === "begin") { expect(snapshot).toBeNull(); snapshot = structuredClone(data); lockedPurchase = false; return [{ affectedRows: 0 }, []]; }
    if (sql === "commit") { snapshot = null; return [{ affectedRows: 0 }, []]; }
    if (sql === "rollback") { for (const [table, rows] of snapshot || []) data.set(table, rows); snapshot = null; return [{ affectedRows: 0 }, []]; }
    const select = sql.match(/^select (.+) from `(\w+)`(?: where (.*?))?(?: order by (.*?))?(?: limit \?)?(?: for update)?$/);
    if (select) {
      const [, projection, table, where, order] = select;
      expect(definitions.has(table), `unknown table: ${sql}`).toBe(true);
      if (sql.endsWith("for update")) { expect(snapshot).not.toBeNull(); if (table === getTableName(personalMatchmakingPurchases)) lockedPurchase = true; else expect(lockedPurchase).toBe(true); }
      const condition = where ? predicate(where, params) : { filter: () => true, used: 0 };
      let rows = data.get(table)!.filter(condition.filter);
      if (order) { expect(order).toBe("`personal_matchmaking_purchases`.`id` desc"); rows = [...rows].sort((a, b) => b.id - a.id); }
      if (/limit \?/.test(sql)) rows = rows.slice(0, params[condition.used]);
      const columns = projection.split(",").map((column: string) => {
        const result = column.trim().match(/^(?:`\w+`\.)?`(\w+)`$/); if (!result) throw new Error(`Unknown projection: ${column}`); return result[1];
      });
      return [rows.map(row => columns.map(column => row[column])), []];
    }
    const insert = sql.match(/^insert into `(\w+)` \((.+)\) values \((.+)\)$/);
    const update = sql.match(/^update `(\w+)` set (.+) where (.+)$/);
    if (insert || update) {
      expect(snapshot).not.toBeNull(); expect(lockedPurchase).toBe(true);
      const table = (insert || update)![1]; expect(table).toBe(getTableName(personalMatchmakingExternalProposals));
      const rows = data.get(table)!;
      if (insert) {
        const columns = insert[2].split(",").map(value => value.trim().replace(/`/g, ""));
        expect(insert[3].split(",").every(value => value.trim() === "?")).toBe(true);
        const values = Object.fromEntries(columns.map((column, i) => [column, params[i]]));
        if (rows.some(row => row.id === values.id || (row.purchase_id === values.purchase_id && row.candidate_key === values.candidate_key))) throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
        rows.push(values); writes.push({ sql, values }); return [{ affectedRows: 1, insertId: 0 }, []];
      }
      const set = update![2].split(",").map(value => { const result = value.trim().match(/^`(\w+)` = \?$/); if (!result) throw new Error(`Unknown SET: ${value}`); return result[1]; });
      expect(update![3]).toContain("`revision` = ?"); expect(update![3]).toContain("`purchase_id` = ?");
      const condition = predicate(update![3], params, set.length);
      const values = Object.fromEntries(set.map((column, i) => [column, params[i]]));
      const selected = failUpdate ? [] : rows.filter(condition.filter);
      for (const row of selected) {
        if (rows.some(other => other.id !== row.id && other.purchase_id === row.purchase_id && other.candidate_key === values.candidate_key)) throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
        Object.assign(row, values);
      }
      if (selected.length) writes.push({ sql, values });
      return [{ affectedRows: selected.length }, []];
    }
    throw new Error(`Unsupported SQL: ${sql}`);
  }) };
  mocks.getDb.mockResolvedValue(drizzle(client));
  return { data, writes, queries, client, setFailUpdate: () => { failUpdate = true; }, addPurchase: (row: any) => data.get(getTableName(personalMatchmakingPurchases))!.push(raw(personalMatchmakingPurchases, row)),
    add: (table: any, row: any) => data.get(getTableName(table))!.push(raw(table, row)),
    records: () => data.get(getTableName(personalMatchmakingExternalProposals))!,
    caller: personalMatchmakingRouter.createCaller(staff as any) };
}
function externalRow(change: Partial<PersonalMatchmakingExternalProposal> = {}): PersonalMatchmakingExternalProposal {
  const base = { ...input, phone: "0501234567", revision: 1, createdAt: now, updatedAt: now, createdByActorType: "team", createdByActorId: 8, updatedByActorType: "team", updatedByActorId: 8, ...change };
  return { ...base, candidateKey: change.candidateKey ?? externalProposalCandidateKey(base) } as PersonalMatchmakingExternalProposal;
}
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("staff-only actual router / durable external recording", () => {
  it.each([{ user: null, teamMember: null, code: "UNAUTHORIZED" }, { user: { id: 4, role: "user" }, teamMember: null, code: "FORBIDDEN" }, { user: { id: 4, role: "user" }, teamMember: staff.teamMember, code: "FORBIDDEN" }])("rejects unauthorized context before getDb: $code", async ctx => {
    harness(); await expect(personalMatchmakingRouter.createCaller(ctx as any).saveExternalProposal(input)).rejects.toMatchObject({ code: ctx.code }); expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([staff, admin])("staff/admin creates real external record only, with audit", async ctx => {
    const h = harness(); const result = await personalMatchmakingRouter.createCaller(ctx as any).saveExternalProposal(input);
    expect(result).toEqual({ success: true, id: firstId, purchaseId: 1, revision: 1 });
    expect(h.records()).toHaveLength(1); expect(h.records()[0]).toMatchObject({ phone: "0501234567", candidate_name: input.candidateName, created_by_actor_id: ctx.user ? 9 : 8, created_by_actor_type: ctx.user ? "admin" : "team" });
    expect(h.writes).toHaveLength(1); expect(h.queries[1].sql).toMatch(/personal_matchmaking_purchases.*for update$/); expect(h.queries[2].sql).toMatch(/personal_matchmaking_external_proposals.*for update$/);
  });
  it("same UUID and normalized payload is idempotent, no revision/count change", async () => {
    const h = harness(); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, phone: "+972 (50) 123-4567", candidateName: " Synthetic   Candidate " })).resolves.toMatchObject({ revision: 1 });
    expect(h.writes).toHaveLength(1); expect((await loadPersonalProposalProgress([purchase])).get(1)).toMatchObject({ deliveredPersonalCount: 1, remainingPersonalCount: 5 });
  });
  it("edits only with current revision; keeps created audit and accepts idempotent stale retry", async () => {
    const h = harness(); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, notes: "Updated", expectedRevision: 1 })).resolves.toMatchObject({ revision: 2 });
    expect(h.records()[0]).toMatchObject({ notes: "Updated", revision: 2, created_at: now, created_by_actor_id: 8 });
    await expect(h.caller.saveExternalProposal({ ...input, notes: "Updated", expectedRevision: 1 })).resolves.toMatchObject({ revision: 2 }); expect(h.writes).toHaveLength(2);
  });
  it.each([undefined, 2])("changed payload with missing/stale revision %s conflicts", async expectedRevision => {
    const h = harness(); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, notes: "Changed", expectedRevision })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(1); expect(h.records()[0].revision).toBe(1);
  });
  it("new UUID with expectedRevision conflicts", async () => { const h = harness(); await expect(h.caller.saveExternalProposal({ ...input, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("affectedRows CAS failure rolls back without pretending success", async () => {
    const h = harness({}, [externalRow()]); h.setFailUpdate(); await expect(h.caller.saveExternalProposal({ ...input, notes: "Changed", expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.records()[0].revision).toBe(1); expect(h.queries.at(-1)?.sql).toBe("rollback");
  });
  it("UUID cannot be reused for another purchase and reveals no foreign details", async () => {
    const h = harness(); h.addPurchase({ ...purchase, id: 2 }); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, purchaseId: 2 })).rejects.toMatchObject({ code: "CONFLICT", message: "לא ניתן לשמור את הרשומה; יש לרענן ולנסות שוב" }); expect(h.writes).toHaveLength(1);
  });
  it("candidate key permits same person on other purchase, not same purchase", async () => {
    const h = harness(); h.addPurchase({ ...purchase, id: 2 }); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, phone: "+972501234567", candidateName: "Different spelling" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, purchaseId: 2 })).resolves.toMatchObject({ purchaseId: 2, revision: 1 }); expect(h.records()).toHaveLength(2);
  });
  it("no-phone names normalize whitespace/case and give update instruction", async () => {
    const h = harness(); await h.caller.saveExternalProposal({ ...input, phone: "" });
    await expect(h.caller.saveExternalProposal({ ...input, phone: "", candidateName: " synthetic   CANDIDATE ", id: secondId })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("יש לעדכן או לשחזר") });
  });
  it.each([["", "0501234567"], ["0501234567", ""]])("same name cannot create a second identity across absent/present phones %s/%s", async (firstPhone, nextPhone) => {
    const h = harness(); await h.caller.saveExternalProposal({ ...input, phone: firstPhone, status: "void" });
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, phone: nextPhone, candidateName: " synthetic   CANDIDATE " })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.records()).toHaveLength(1);
  });
  it("adding a phone to the existing no-phone record edits its identity without a duplicate", async () => {
    const h = harness(); await h.caller.saveExternalProposal({ ...input, phone: "" });
    await expect(h.caller.saveExternalProposal({ ...input, expectedRevision: 1 })).resolves.toMatchObject({ revision: 2 }); expect(h.records()).toHaveLength(1);
    expect(h.records()[0].candidate_key).toBe(externalProposalCandidateKey(input));
  });
  it("same-name people with distinct nonempty phones remain separate", async () => {
    const h = harness(); await h.caller.saveExternalProposal(input);
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, phone: "0509999999" })).resolves.toMatchObject({ revision: 1 }); expect(h.records()).toHaveLength(2);
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, phone: "", expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("void retains identity; restore prior instead of creating/recounting", async () => {
    const h = harness(); await h.caller.saveExternalProposal(input);
    await h.caller.saveExternalProposal({ ...input, expectedRevision: 1, status: "void" });
    expect((await loadPersonalProposalProgress([purchase])).get(1)?.deliveredPersonalCount).toBe(0);
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId })).rejects.toMatchObject({ code: "CONFLICT" });
    await h.caller.saveExternalProposal({ ...input, expectedRevision: 2 });
    expect(h.records()).toHaveLength(1); expect((await loadPersonalProposalProgress([purchase])).get(1)?.deliveredPersonalCount).toBe(1);
  });
  it("duplicate identity on edit conflicts without changing either record", async () => {
    const h = harness(); await h.caller.saveExternalProposal(input); await h.caller.saveExternalProposal({ ...input, id: secondId, phone: "0509999999" });
    await expect(h.caller.saveExternalProposal({ ...input, id: secondId, expectedRevision: 1 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.records()[1].phone).toBe("0509999999");
  });
  it.each(["draft", "void"] as const)("pending_profile without fake single/meeting can save future %s", async status => {
    const h = harness({ status: "pending_profile", singleId: null, meetingAt: null }); await expect(h.caller.saveExternalProposal({ ...input, status, matchDate: "2027-01-01", followUpDate: null })).resolves.toMatchObject({ success: true });
    expect(h.writes.every(write => write.sql.includes("external_proposals"))).toBe(true);
  });
  it.each(["proposed", "in_contact", "closed"] as const)("requires actual meeting for counted %s", async status => {
    const h = harness({ meetingAt: null, status: "pending_profile" }); await expect(h.caller.saveExternalProposal({ ...input, status })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0);
  });
  it("meeting in future is not actual evidence", async () => { const h = harness({ meetingAt: now + 1 }); await expect(h.caller.saveExternalProposal(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it.each(["2026-12-09", "2026-12-14"])("rejects pre-meeting/future offered date %s", async matchDate => { const h = harness(); await expect(h.caller.saveExternalProposal({ ...input, matchDate })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0); });
  it("Israel-local meeting/today boundaries accept same day", async () => { const h = harness({ meetingAt: Date.parse("2026-12-12T22:30:00Z") }); await expect(h.caller.saveExternalProposal({ ...input, matchDate: "2026-12-13" })).resolves.toMatchObject({ success: true }); expect(israelCalendarDate(Date.parse("2026-12-12T22:30:00Z"))).toBe("2026-12-13"); });
  it.each(["draft", "void", "proposed"] as const)("requires_review rejects all saves including %s", async status => { const h = harness({ status: "requires_review" }, [externalRow()]); await expect(h.caller.saveExternalProposal({ ...input, status })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it("completed service accepts extra proposal and edits, because target is minimum", async () => {
    const h = harness({ status: "completed" }); await h.caller.saveExternalProposal(input); await h.caller.saveExternalProposal({ ...input, id: secondId, phone: "0509999999" }); await expect(h.caller.saveExternalProposal({ ...input, expectedRevision: 1, outcome: "unsuccessful", status: "closed" })).resolves.toMatchObject({ revision: 2 }); expect(h.records()).toHaveLength(2);
  });
  it("missing purchase never writes", async () => { const h = harness(); await expect(h.caller.saveExternalProposal({ ...input, purchaseId: 999 })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.writes).toHaveLength(0); });
  it("database unavailable becomes generic service error", async () => { mocks.getDb.mockResolvedValue(null); await expect(personalMatchmakingRouter.createCaller(staff as any).saveExternalProposal(input)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" }); });
});

describe("strict schema via actual router before DB", () => {
  it.each([
    { matchDate: "2026-02-30" }, { matchDate: "2026-13-01" }, { matchDate: "2025-02-29" }, { matchDate: "2026-2-03" }, { matchDate: "0000-01-01" },
    { phone: "123456" }, { phone: "+972 hello 501234567" }, { phone: "0501234567 ext 5" }, { followUpDate: "2026-12-10" }, { followUpDate: "2026-02-30" },
    { purchaseId: 0 }, { purchaseId: -1 }, { id: "not-a-uuid" }, { expectedRevision: 0 }, { candidateName: " " }, { candidateName: "a".repeat(201) },
    { phone: "1".repeat(31) }, { compatibilityNotes: "a".repeat(2001) }, { notes: "a".repeat(4001) }, { unknownField: "not allowed" },
    { status: "sent" }, { outcome: "failure" }, { followUpDate: undefined },
  ])("rejects invalid input %j", async change => {
    harness(); await expect(personalMatchmakingRouter.createCaller(staff as any).saveExternalProposal({ ...input, ...change } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("accepts real leap date, optional empty phone and bounded notes", () => {
    expect(externalPersonalProposalInputSchema.parse({ ...input, matchDate: "2028-02-29", followUpDate: null, phone: "", candidateName: "a".repeat(200), compatibilityNotes: "a".repeat(2000), notes: "a".repeat(4000) }).phone).toBe("");
  });
});

describe("mixed minimum-target progress and staff DTO", () => {
  it.each([
    { status: "draft", outcome: "unknown", count: 0 }, { status: "proposed", outcome: "unknown", count: 1 },
    { status: "in_contact", outcome: "unknown", count: 1 }, { status: "closed", outcome: "unsuccessful", count: 1 },
    { status: "closed", outcome: "successful", count: 1 }, { status: "void", outcome: "successful", count: 0 },
  ] as const)("status/outcome $status/$outcome yields $count", ({ status, outcome, count }) => {
    const result = personalProposalProgress(purchase, [], [], [], new Set(), new Map(), [externalRow({ status, outcome })], { now });
    expect(result).toMatchObject({ deliveredPersonalCount: count, remainingPersonalCount: 6 - count, externalProposals: [{ countsTowardTarget: Boolean(count) }] });
  });
  it("counts distinct external keys for only matching purchase with post-meeting evidence", () => {
    const rows = [externalRow(), externalRow({ id: secondId }), externalRow({ id: thirdId, purchaseId: 2 }), externalRow({ candidateKey: "pre", matchDate: "2026-12-09" }), externalRow({ candidateKey: "future", matchDate: "2026-12-14" }), externalRow({ candidateKey: "invalid", matchDate: "2026-02-30" })];
    expect(personalProposalProgress(purchase, [], [], [], new Set(), new Map(), rows, { now })).toMatchObject({ deliveredPersonalCount: 1, remainingPersonalCount: 5 });
    expect(personalProposalProgress({ ...purchase, meetingAt: null }, [], [], [], new Set(), new Map(), rows, { now }).deliveredPersonalCount).toBe(0);
    expect(personalProposalProgress({ ...purchase, status: "requires_review" }, [], [], [], new Set(), new Map(), rows, { now }).deliveredPersonalCount).toBe(0);
  });
  it("adds distinct database delivered candidates without changing assignment semantics; clamps remaining", () => {
    const p = { ...purchase, singleId: 7 };
    const assignment: any = { id: 1, purchaseId: 1, singleId: 7, candidateSingleId: 8, matchId: 22, assignedAt: now - 10000 };
    const match: any = { id: 22, singleAId: 7, singleBId: 8, status: "proposed", ownerApprovedAt: now - 9000 };
    const event: any = { matchId: 22, singleId: 7, side: "A", status: "accepted", acceptedAt: now - 1000 };
    const rows = Array.from({ length: 6 }, (_, i) => externalRow({ candidateKey: `key-${i}`, id: `synthetic-${i}`, status: "closed", outcome: "unsuccessful" }));
    const result = personalProposalProgress(p, [assignment], [match], [event, event], new Set(), new Map(), rows, { now });
    expect(result).toMatchObject({ deliveredPersonalCount: 7, remainingPersonalCount: 0, assignedProposals: [{ id: 1, status: "delivered" }], proposalTrackingStatus: "explicit_assignment" });
  });
  it("actual listPurchases merges external details and minimum status without audit leakage", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => externalRow({ id: `synthetic-${i}`, candidateKey: `key-${i}`, status: "closed", outcome: "unsuccessful" }));
    const h = harness({}, rows); const result = await h.caller.listPurchases({ limit: 20 });
    expect(result.items[0]).toMatchObject({ deliveredPersonalCount: 6, remainingPersonalCount: 0, status: "completed", proposalTarget: 6 });
    for (const proposal of result.items[0].externalProposals) expect(proposal).toMatchObject({ revision: 1, countsTowardTarget: true });
    expect(staff.res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(result.items[0].externalProposals).toHaveLength(6); expect(result.items[0].externalProposals[0]).not.toHaveProperty("candidateKey"); expect(result.items[0].externalProposals[0]).not.toHaveProperty("createdByActorId"); expect(h.writes).toHaveLength(0);
  });
  it("loader defaults to staff details; public option keeps totals only", async () => {
    harness({}, [externalRow()]); const staffResult = (await loadPersonalProposalProgress([purchase])).get(1)!;
    const publicResult = (await loadPersonalProposalProgress([purchase], { includeExternalDetails: false })).get(1)!;
    expect(staffResult.externalProposals[0]).toMatchObject({ candidateName: input.candidateName, phone: "0501234567", notes: input.notes }); expect(publicResult).toMatchObject({ externalProposals: [], deliveredPersonalCount: 1, remainingPersonalCount: 5 });
  });
});
