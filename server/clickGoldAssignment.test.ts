import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const forbidden = vi.hoisted(() => ({ getDb: vi.fn(), external: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: forbidden.getDb }));
vi.mock("mysql2/promise", () => ({ createPool: forbidden.external }));
vi.mock("./_core/notification", () => ({ notifyOwner: forbidden.external }));
vi.mock("./brevo", () => ({ sendEmail: forbidden.external }));
import { matchBoostRequests, matchDeliveryEvents, matches, personalMatchmakingAssignments, personalMatchmakingPurchases, singles } from "../drizzle/schema";
import { assignPersonalProposal, personalProposalProgress, tagSentPersonalProposalAsClickGold } from "./personalMatchmakingProposals";
import { retrospectiveClickGoldAssignedAt } from "../shared/clickGoldTracking";
const NOW = 1800000000000;
const purchase: any = { id: 1, singleId: 7, status: "active", paidAt: NOW - 3000, meetingAt: NOW - 2000, proposalTarget: 1 };
const match: any = { id: 22, singleAId: 7, singleBId: 9, status: "proposed", ownerApprovedAt: NOW - 1500, autoExplanation: null, notes: null };
const event: any = { id: 1, matchId: 22, singleId: 7, side: "A", status: "accepted", acceptedAt: NOW - 1000, channel: "email", attemptType: "initial" };
const input = { purchaseId: 1, matchId: 22, singleId: 7, candidateSingleId: 9 };
function harness(options: { purchase?: any; match?: any; events?: any[]; assignments?: any[]; cycles?: any[]; boost?: boolean; recipient?: any } = {}) {
  const p = { ...purchase, ...options.purchase }, m = { ...match, ...options.match };
  const writes: any[] = [], statements: any[] = [], locks: any[] = [];
  const dialect = new MySqlDialect();
  const db: any = {
    select: vi.fn(() => {
      let table: any, predicate: any, limit: number | undefined;
      const data = () => {
        const query = dialect.sqlToQuery(predicate); statements.push({ table, ...query });
        const all = table === personalMatchmakingPurchases ? query.sql.includes("`id`") ? [p] : options.cycles ?? [p]
          : table === matches ? [m] : table === matchDeliveryEvents ? options.events ?? [event]
          : table === matchBoostRequests ? options.boost ? [{ id: 8 }] : []
          : table === personalMatchmakingAssignments ? options.assignments ?? []
          : table === singles ? [{ id: 7, isPaid: true, isActive: true, isSeed: false, questionnaireCompletedAt: NOW - 4000, photoUrl: "synthetic", dnaType: "anchor", ...options.recipient }] : [];
        return limit === undefined ? all : all.slice(0, limit);
      };
      const chain: any = { from: (t: any) => { table = t; return chain; }, where: (p: any) => { predicate = p; return chain; },
        limit: (n: number) => { limit = n; return chain; }, for: async (mode: string) => { locks.push([table, mode]); return data(); },
        then: (resolve: any, reject: any) => Promise.resolve(data()).then(resolve, reject) };
      return chain;
    }),
    insert: vi.fn((table: any) => ({ values: async (value: any) => { writes.push({ table, value }); } })),
    update: forbidden.external, execute: forbidden.external,
    transaction: vi.fn(async (fn: any) => fn(db)),
  };
  forbidden.getDb.mockResolvedValue(db);
  return { db, writes, p, m, statements, locks };
}
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(NOW); vi.stubGlobal("fetch", forbidden.external); });
afterEach(() => { expect(forbidden.external).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("explicit retrospective Click Gold tagging", () => {
  it.each(["active", "continuing", "completed"])("tags a delivered %s service using original accepted time, never changing provider or match", async status => {
    const h = harness({ purchase: { status, serviceEndsAt: NOW - 1 } });
    expect(await tagSentPersonalProposalAsClickGold(input)).toEqual({ success: true, purchaseId: 1, matchId: 22 });
    expect(h.writes).toEqual([{ table: personalMatchmakingAssignments, value: { purchaseId: 1, singleId: 7, candidateSingleId: 9, matchId: 22, assignedAt: event.acceptedAt } }]);
    expect(h.locks).toEqual([[personalMatchmakingPurchases, "update"], [matches, "update"]]);
    expect(personalProposalProgress(h.p, [{ id: 1, ...h.writes[0].value }], [h.m], [event], new Set(), new Map(), [], { now: NOW })).toMatchObject({ deliveredPersonalCount: 1, remainingPersonalCount: 0 });
  });
  it("can safely tag a completed member now inactive without resending or requiring a current profile", async () => {
    const h = harness({ purchase: { status: "completed" }, recipient: { isActive: false, isPaid: false, photoUrl: null, questionnaireCompletedAt: null, dnaType: null } });
    await tagSentPersonalProposalAsClickGold(input); expect(h.writes).toHaveLength(1);
  });
  it("counts different actual candidates once while repeated channels and prior pair rows add no credit", () => {
    const one = { id: 1, ...input, assignedAt: event.acceptedAt };
    const two = { ...one, id: 2, matchId: 23, candidateSingleId: 10 };
    const otherMatch = { ...match, id: 23, singleBId: 10 };
    const otherEvent = { ...event, id: 2, matchId: 23 };
    const result = personalProposalProgress(purchase, [one, two] as any, [match, otherMatch], [event, { ...event, channel: "sms" }, otherEvent], new Set(), new Map(), [], { now: NOW });
    expect(result).toMatchObject({ deliveredPersonalCount: 2, remainingPersonalCount: 0 });
  });
  it("leaves the old pending API strictly pre-delivery", async () => {
    const h = harness(); await expect(assignPersonalProposal({ purchaseId: 1, matchId: 22 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toEqual([]);
  });
  it("supports exact B recipient and opposite counterpart without crediting A", async () => {
    const h = harness({ purchase: { singleId: 9 }, events: [{ ...event, singleId: 9, side: "B" }] });
    await tagSentPersonalProposalAsClickGold({ ...input, singleId: 9, candidateSingleId: 7 });
    expect(h.writes[0].value).toMatchObject({ singleId: 9, candidateSingleId: 7 });
  });
  it.each([{ singleId: 9 }, { candidateSingleId: 88 }, { purchaseId: 0 }, { matchId: -1 }])("rejects mismatched or invalid explicit selection %j", async change => {
    const h = harness(); await expect(tagSentPersonalProposalAsClickGold({ ...input, ...change })).rejects.toBeDefined(); expect(h.writes).toEqual([]);
  });
  it.each([
    { events: [] }, { events: [{ ...event, singleId: 9, side: "B" }] }, { events: [{ ...event, side: "B" }] },
    { events: [{ ...event, status: "failed" }] }, { events: [{ ...event, acceptedAt: null }] }, { events: [{ ...event, acceptedAt: NOW + 1 }] },
    { match: { ownerApprovedAt: null } }, { match: { ownerApprovedAt: NOW } }, { match: { autoExplanation: "[BOOST] generated" } },
    { match: { notes: "[BOOST_SENT]" } }, { boost: true }, { purchase: { meetingAt: null } }, { purchase: { meetingAt: NOW + 1 } },
    { purchase: { meetingAt: NOW - 3500 } }, { purchase: { status: "requires_review" } }, { purchase: { singleId: 88 } },
  ])("rejects missing or ineligible actual proof %j", async options => {
    const h = harness(options); await expect(tagSentPersonalProposalAsClickGold(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toEqual([]);
  });
  it("does not rebrand pre-meeting delivery via a later retry or another person's proof", async () => {
    const h = harness({ events: [{ ...event, acceptedAt: NOW - 2500 }, { ...event, id: 2, acceptedAt: NOW - 500 }] });
    await expect(tagSentPersonalProposalAsClickGold(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toEqual([]);
  });
  it("allows failed initial delivery followed by accepted retry and deduplicates channels", async () => {
    const h = harness({ events: [{ ...event, status: "failed", acceptedAt: null }, { ...event, attemptType: "manual_resend" }, { ...event, id: 3, channel: "sms", acceptedAt: NOW - 500 }] });
    await tagSentPersonalProposalAsClickGold(input); expect(h.writes[0].value.assignedAt).toBe(event.acceptedAt);
  });
  it("returns an exact replay without rewriting time even after completion", async () => {
    const prior = { id: 3, ...input, assignedAt: event.acceptedAt };
    const h = harness({ purchase: { status: "completed" }, assignments: [prior] });
    expect(await tagSentPersonalProposalAsClickGold(input)).toEqual({ success: true, purchaseId: 1, matchId: 22 }); expect(h.writes).toEqual([]);
  });
  it.each([{ purchaseId: 2, matchId: 22, singleId: 7, candidateSingleId: 9 }, { purchaseId: 1, matchId: 88, singleId: 7, candidateSingleId: 9 }])("rejects another cycle or already assigned real candidate %j", async prior => {
    const h = harness({ assignments: [{ id: 3, ...prior, assignedAt: event.acceptedAt }] });
    await expect(tagSentPersonalProposalAsClickGold(input)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toEqual([]);
  });
  it("prevents assigning a newer-purchase delivery to an old purchase even without old assignments", async () => {
    const h = harness({ cycles: [purchase, { ...purchase, id: 2, paidAt: NOW - 1200 }] });
    await expect(tagSentPersonalProposalAsClickGold(input)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toEqual([]);
  });
  it("does not block a valid historical delivery just because a later purchase exists now", async () => {
    const h = harness({ cycles: [purchase, { ...purchase, id: 2, paidAt: NOW - 500 }] });
    await tagSentPersonalProposalAsClickGold(input); expect(h.writes).toHaveLength(1);
  });
  it("another member's earlier acceptance does not invalidate recipient's first proper delivery", () => {
    expect(retrospectiveClickGoldAssignedAt(purchase, match, [{ ...event, singleId: 9, side: "B", acceptedAt: NOW - 3000 }, event], false, NOW)).toBe(event.acceptedAt);
  });
});
