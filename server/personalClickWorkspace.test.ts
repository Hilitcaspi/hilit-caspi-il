import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const effects = vi.hoisted(() => ({
  getDb: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("Workspace reads must not cause external effects"); }),
}));
vi.mock("./db", () => ({ getDb: effects.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: effects.forbidden }));
vi.mock("./personalMatchmakingReceipt", () => ({ getPersonalMatchmakingPaymentProof: effects.forbidden }));
vi.mock("./personalMatchmakingRegistration", () => ({
  ensurePersonalRegistration: effects.forbidden, personalRegistrationUrl: effects.forbidden,
}));
vi.mock("./personalMatchmakingEmail", () => ({ sendPersonalMatchmakingPaymentEmail: effects.forbidden }));

import {
  matchBoostRequests, matchDeliveryEvents, matches, personalMatchmakingAssignments,
  personalMatchmakingExternalProposals, personalMatchmakingPurchases,
  personalMatchmakingSavedCandidates, singles,
  type Match, type MatchDeliveryEvent, type PersonalMatchmakingExternalProposal,
  type PersonalMatchmakingPurchase,
} from "../drizzle/schema";
import { getClickServiceFrames } from "./personalClickWorkspace";

// Neither the exported workspace function nor its purchase/progress helpers is mocked.
const NOW = Date.parse("2026-12-20T12:00:00+02:00");
const OWNER = 71;
const dialect = new MySqlDialect();
type Query = ReturnType<typeof dialect.sqlToQuery>;
type SelectStep = {
  table: unknown;
  fields?: Record<string, unknown>;
  sql: string;
  params: unknown[];
  order?: string;
  limit?: number;
  rows: unknown[] | ((query: Query) => unknown[]);
};
const databases: ReturnType<typeof readOnlyDatabase>[] = [];

/** Only the exact production SELECT chain is supported. Unexpected reads,
 * reconciliation, locks, transactions, raw SQL or mutations fail immediately. */
function readOnlyDatabase(steps: SelectStep[]) {
  const pending = [...steps];
  const reads: { table: unknown; query: Query }[] = [];
  const noWrite = () => vi.fn(() => { throw new Error("Workspace database is SELECT-only"); });
  const db = {
    select: vi.fn((fields?: Record<string, unknown>) => {
      const step = pending.shift();
      if (!step) throw new Error("Unexpected workspace SELECT (including reconciliation)");
      expect(fields).toEqual(step.fields);
      return { from: (table: unknown) => {
        expect(table).toBe(step.table);
        return { where: (condition: Parameters<typeof dialect.sqlToQuery>[0]) => {
          const query = dialect.sqlToQuery(condition);
          expect(query.sql).toBe(step.sql);
          expect(query.params).toEqual(step.params);
          reads.push({ table, query });
          const resolveRows = () => Promise.resolve(typeof step.rows === "function" ? step.rows(query) : step.rows);
          if (step.order !== undefined) return { orderBy: (order: Parameters<typeof dialect.sqlToQuery>[0]) => {
            expect(dialect.sqlToQuery(order).sql).toBe(step.order);
            return { limit: (limit: number) => { expect(limit).toBe(step.limit); return resolveRows(); } };
          } };
          if (step.limit !== undefined) return { limit: (limit: number) => {
            expect(limit).toBe(step.limit); return resolveRows();
          } };
          return resolveRows();
        } };
      } };
    }),
    insert: noWrite(), update: noWrite(), delete: noWrite(), execute: noWrite(), transaction: noWrite(),
  };
  effects.getDb.mockResolvedValue(db);
  return { db, reads, assertExhausted: () => expect(pending).toHaveLength(0) };
}
function harness(steps: SelectStep[]) {
  const h = readOnlyDatabase(steps); databases.push(h); return h;
}
function ownerStep(rows: unknown[], id = OWNER): SelectStep {
  return { table: singles, fields: { id: singles.id, isPersonalMatchmaking: singles.isPersonalMatchmaking },
    sql: "`singles`.`id` = ?", params: [id], limit: 1, rows };
}
function purchaseStep(rows: SelectStep["rows"], id = OWNER): SelectStep {
  return { table: personalMatchmakingPurchases, sql: "`personal_matchmaking_purchases`.`single_id` = ?",
    params: [id], order: "`personal_matchmaking_purchases`.`id` desc", limit: 101, rows };
}
function inStep(table: unknown, tableName: string, column: string, ids: number[], rows: unknown[], fields?: SelectStep["fields"]): SelectStep {
  return { table, fields, sql: ids.length === 1 ? `\`${tableName}\`.\`${column}\` in (?)`
    : `\`${tableName}\`.\`${column}\` in (${ids.map(() => "?").join(", ")})`, params: ids, rows };
}
function progressSteps(ids: number[], externalRows: PersonalMatchmakingExternalProposal[] = []): SelectStep[] {
  return [
    inStep(personalMatchmakingAssignments, "personal_matchmaking_assignments", "purchase_id", ids, []),
    inStep(personalMatchmakingExternalProposals, "personal_matchmaking_external_proposals", "purchase_id", ids, externalRows),
    inStep(personalMatchmakingSavedCandidates, "personal_matchmaking_saved_candidates", "purchase_id", ids, []),
  ];
}
function purchase(id: number, change: Partial<PersonalMatchmakingPurchase> = {}): PersonalMatchmakingPurchase {
  return {
    id, orderId: `synthetic-order-${id}`, transactionId: `synthetic-transaction-${id}`,
    processToken: `synthetic-secret-process-${id}`, email: "synthetic.owner@example.test",
    fullName: "Synthetic Click Owner", phone: "0500000071", singleId: OWNER,
    amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510,
    proposalTarget: 6, priorityMeeting: true, launchActive: true, status: "active",
    paidAt: NOW - 20000, meetingAt: NOW - 10000, serviceEndsAt: NOW + 10000,
    createdAt: NOW - 20000, updatedAt: NOW - 10000, ...change,
  };
}
function external(purchaseId: number, index: number): PersonalMatchmakingExternalProposal {
  return {
    id: `synthetic-external-${purchaseId}-${index}`, purchaseId,
    candidateKey: `synthetic-private-key-${purchaseId}-${index}`, candidateName: `Synthetic External ${index}`,
    phone: `05000000${String(index).padStart(2, "0")}`, matchDate: "2026-12-20", compatibilityNotes: "Staff fit note",
    outcome: "unknown", notes: "Staff follow-up note", status: "proposed", followUpDate: null,
    revision: 1, createdAt: NOW - 1000, updatedAt: NOW - 1000,
    createdByActorType: "team", createdByActorId: 9, updatedByActorType: "team", updatedByActorId: 9,
  };
}

beforeEach(() => {
  vi.clearAllMocks(); databases.length = 0;
  effects.getDb.mockImplementation(() => { throw new Error("Unmocked database access forbidden"); });
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.stubGlobal("fetch", effects.forbidden);
  vi.stubEnv("DATABASE_URL", ""); vi.stubEnv("LEGACY_DATABASE_URL", "");
});
afterEach(() => {
  for (const h of databases) {
    h.assertExhausted();
    for (const method of [h.db.insert, h.db.update, h.db.delete, h.db.execute, h.db.transaction]) {
      expect(method).not.toHaveBeenCalled();
    }
  }
  expect(effects.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

describe("getClickServiceFrames: bounded owner-only SELECT projection", () => {
  it("fails closed when the database is unavailable", async () => {
    effects.getDb.mockResolvedValue(null);
    await expect(getClickServiceFrames(OWNER)).rejects.toThrow("click_workspace_database_unavailable");
    expect(effects.getDb).toHaveBeenCalledOnce();
  });

  it("rejects an absent exact owner and any non-boolean-true Click flag before reading purchases", async () => {
    for (const rows of [[], [{ id: OWNER, isPersonalMatchmaking: false }],
      [{ id: OWNER, isPersonalMatchmaking: null }], [{ id: OWNER, isPersonalMatchmaking: 1 }]]) {
      const h = harness([ownerStep(rows)]);
      await expect(getClickServiceFrames(OWNER)).rejects.toMatchObject({
        code: "NOT_FOUND", message: "לא נמצא פרופיל קליק מתאים",
      });
      expect(h.db.select).toHaveBeenCalledOnce(); h.assertExhausted();
    }
  });

  it("accepts an exact positive-ID Click owner with no cycles without linking or querying progress", async () => {
    const otherOwner = OWNER + 1;
    const h = harness([
      ownerStep([{ id: otherOwner, isPersonalMatchmaking: true }], otherOwner), purchaseStep([], otherOwner),
    ]);
    await expect(getClickServiceFrames(otherOwner)).resolves.toEqual({ items: [], hasMore: false });
    expect(h.db.select).toHaveBeenCalledTimes(2);
    expect(effects.getDb).toHaveBeenCalledOnce();
  });

  it("orders only the owner's cycles, caps at 100, and derives hasMore from the 101st owner row", async () => {
    for (const count of [100, 101]) {
      // Deliberately unsorted, interleaved member data, including a foreign newest row.
      const allRows = Array.from({ length: count }, (_, i) => purchase(i + 1)).flatMap(row => [
        purchase(row.id + 10000, { singleId: OWNER + 1, fullName: "FOREIGN_MEMBER_DATA" }), row,
      ]);
      const ids = Array.from({ length: 100 }, (_, i) => count - i);
      const h = harness([
        ownerStep([{ id: OWNER, isPersonalMatchmaking: true }]),
        purchaseStep(query => allRows.filter(row => row.singleId === query.params[0]).sort((a, b) => b.id - a.id).slice(0, 101)),
        ...progressSteps(ids),
      ]);
      const result = await getClickServiceFrames(OWNER);
      expect(result.hasMore).toBe(count === 101);
      expect(result.items).toHaveLength(100);
      expect(result.items.map(row => row.id)).toEqual(ids);
      expect(result.items.every(row => row.singleId === OWNER)).toBe(true);
      expect(JSON.stringify(result)).not.toContain("FOREIGN_MEMBER_DATA");
      // Progress SELECTs must receive just the returned page, not the overflow or other members.
      expect(h.reads.slice(2).map(read => read.query.params)).toEqual([ids, ids, ids]);
      expect(h.db.select).toHaveBeenCalledTimes(5); h.assertExhausted();
    }
  });

  it("uses real purchase/progress projections per cycle while preserving review, continuation and stored rows", async () => {
    const rows = [
      purchase(5, { status: "pending_profile", meetingAt: null, serviceEndsAt: null }),
      purchase(4, { serviceEndsAt: NOW - 1 }),
      purchase(3, { proposalTarget: 5 }),
      purchase(2, { proposalTarget: 5, status: "requires_review" }),
      purchase(1, { proposalTarget: 6 }),
    ];
    const externalRows = [3, 2, 1].flatMap(id => Array.from({ length: 6 }, (_, i) => external(id, i)));
    const assignment = { id: 201, purchaseId: 4, singleId: OWNER, candidateSingleId: 81, matchId: 301, assignedAt: NOW - 9000 };
    const match = { id: 301, singleAId: OWNER, singleBId: 81, status: "proposed",
      ownerApprovedAt: NOW - 8000, autoExplanation: "Personally selected", notes: "" } as Match;
    const event = { id: 401, matchId: 301, singleId: OWNER, side: "A", channel: "email", status: "accepted",
      attemptType: "initial", acceptedAt: NOW - 1000 } as MatchDeliveryEvent;
    const before = structuredClone({ rows, externalRows, assignment, match, event });
    const ids = rows.map(row => row.id);
    const steps = progressSteps(ids, externalRows);
    steps[0].rows = [assignment];
    const h = harness([
      ownerStep([{ id: OWNER, isPersonalMatchmaking: true }]), purchaseStep(rows), ...steps,
      inStep(matches, "matches", "id", [301], [match]),
      { table: matchDeliveryEvents, sql: "(`match_delivery_events`.`matchId` in (?) and `match_delivery_events`.`status` = ?)",
        params: [301, "accepted"], rows: [event] },
      inStep(matchBoostRequests, "match_boost_requests", "match_id", [301], [], { matchId: matchBoostRequests.matchId }),
      inStep(singles, "singles", "id", [81], [{ id: 81, firstName: "Synthetic", lastName: "Candidate", phone: null }],
        { id: singles.id, firstName: singles.firstName, lastName: singles.lastName, phone: singles.phone }),
    ]);
    const result = await getClickServiceFrames(OWNER);
    expect(result.hasMore).toBe(false);
    expect(result.items.map(row => ({ id: row.id, status: row.status, target: row.proposalTarget,
      delivered: row.deliveredPersonalCount, remaining: row.remainingPersonalCount }))).toEqual([
      { id: 5, status: "pending_profile", target: 6, delivered: 0, remaining: 6 },
      { id: 4, status: "continuing", target: 6, delivered: 1, remaining: 5 },
      { id: 3, status: "completed", target: 5, delivered: 6, remaining: 0 },
      { id: 2, status: "requires_review", target: 5, delivered: 0, remaining: 5 },
      { id: 1, status: "completed", target: 6, delivered: 6, remaining: 0 },
    ]);
    expect(result.items[0]).toMatchObject({ amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900,
      launchDiscountAgorot: 22510, priorityMeeting: true, launchActive: true, meetingAt: null,
      proposalTrackingStatus: "explicit_assignment", assignedProposals: [], externalProposals: [] });
    expect(result.items[1].assignedProposals).toEqual([
      { id: 201, matchId: 301, candidateName: "Synthetic Candidate", sentAt: NOW - 1000, status: "delivered" },
    ]);
    expect(result.items[1].externalProposals).toEqual([]);
    for (const item of result.items) {
      expect(item.externalProposals.every(proposal => proposal.purchaseId === item.id)).toBe(true);
      for (const key of ["orderId", "transactionId", "processToken", "createdAt", "updatedAt"]) expect(item).not.toHaveProperty(key);
    }
    expect(result.items[2].externalProposals[0]).toMatchObject({ candidateName: "Synthetic External 0", notes: "Staff follow-up note", countsTowardTarget: true });
    expect(result.items[3].externalProposals.every(row => row.countsTowardTarget === false)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-private-key|createdByActor|updatedByActor|synthetic-secret-process/);
    expect({ rows, externalRows, assignment, match, event }).toEqual(before);
    expect(h.db.select).toHaveBeenCalledTimes(9);
  });
});
