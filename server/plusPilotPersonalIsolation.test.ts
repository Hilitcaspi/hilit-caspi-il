import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { PLUS_SERVICE_CYCLE_MS } from "../shared/plusServiceCycle";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: mocks.forbidden }));
vi.mock("./growPayment", () => ({ PLUS_CHECKOUT_PUBLICLY_AVAILABLE: false }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
vi.mock("./plusCancellationNotifications", () => ({ notifyPlusCancellation: mocks.forbidden }));
vi.mock("./plusCancellationQueue", () => ({
  loadPlusCancellationQueue: vi.fn(async () => []),
  isPlusCancellationPending: vi.fn(async () => false),
}));
vi.mock("./plusCancellationTracking", async importOriginal => ({
  ...await importOriginal<typeof import("./plusCancellationTracking")>(),
  loadPlusCancellationTrackingEvidence: vi.fn(async () => ({ requests: [], tasks: [] })),
  confirmPlusProviderStopped: mocks.forbidden,
}));

import { assessPlusEligibility, plusPilotRouter } from "./plusPilotRouter";

const now = Date.parse("2026-12-08T12:00:00.000Z");
const anchor = Date.parse("2026-11-01T12:00:00.000Z");
const cycleStart = anchor + PLUS_SERVICE_CYCLE_MS;
const profile = (id: number) => ({
  id, firstName: "Synthetic", lastName: "Member", email: `member${id}@example.test`, phone: "0500000000",
  gender: "female", age: 36, city: "Tel Aviv", height: 168, occupation: "Manager", religiosity: "secular",
  about: "Synthetic profile", partnerDescription: "Synthetic description", photoUrl: "https://example.test/photo.jpg",
  dnaType: "anchor", questionnaireCompletedAt: anchor, createdAt: anchor, isActive: true, isPaid: true,
});
const pilot = (singleId: number) => ({
  id: singleId, singleId, status: "active", billingStatus: "active", activatedAt: anchor, monthlyMatchTarget: 2,
});
const proposal = (id: number, proposedAt: number, extra: Record<string, unknown> = {}) => ({
  id, singleAId: 11, singleBId: 12, proposedAt, ownerApprovedAt: proposedAt,
  status: "proposed", matchDetailStatus: null, returnedToPoolAt: null, score: 85,
  ...extra,
});
const ctx = (admin = false) => ({
  user: admin ? { role: "admin" } : null, teamMember: null,
  req: { protocol: "https", headers: {} }, res: {},
}) as TrpcContext;

function fakeDb(results: unknown[][]) {
  let index = 0;
  const db = {
    select: vi.fn(() => {
      if (index >= results.length) throw new Error("Unexpected mocked SELECT");
      const rows = results[index++];
      const query: any = {};
      for (const method of ["from", "where", "innerJoin", "orderBy"]) query[method] = vi.fn(() => query);
      query.limit = vi.fn().mockResolvedValue(rows);
      query.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(rows).then(resolve, reject);
      return query;
    }),
    insert: mocks.forbidden, update: mocks.forbidden, delete: mocks.forbidden, execute: mocks.forbidden,
  };
  mocks.getDb.mockResolvedValue(db);
  return db;
}

async function overview(matches: unknown[], boosts: unknown[] = []) {
  const db = fakeDb([
    [11, 12].map(singleId => ({ pilot: pilot(singleId), single: profile(singleId) })),
    matches, boosts, [], [], [profile(11), profile(12)], [], [], [], [],
  ]);
  const result = await plusPilotRouter.createCaller(ctx(true)).adminOverview();
  expect(db.select).toHaveBeenCalledTimes(10);
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Plus admin service views isolate personal assignments per recipient", () => {
  it.each([
    ["A", 1], ["A", true], ["A", "1"],
    ["B", 1], ["B", true], ["B", "1"],
  ] as const)("excludes assigned side %s for flag %j but preserves the other participant", async (side, flag) => {
    const assignedId = side === "A" ? 11 : 12;
    const otherId = side === "A" ? 12 : 11;
    const assignment = { personalAssignedA: side === "A" ? flag : 0, personalAssignedB: side === "B" ? flag : 0 };
    const ordinary = proposal(1, cycleStart + 100);
    const personal = proposal(2, cycleStart + 200, assignment);
    const personalHistory = proposal(3, anchor + 100, assignment);
    const matches = [ordinary, personal, personalHistory];
    const snapshot = JSON.stringify(matches);
    const result = await overview(matches);
    const assigned = result.rows.find(row => row.single.id === assignedId)!;
    const other = result.rows.find(row => row.single.id === otherId)!;

    expect(assigned.lastManualProposalAt).toBe(ordinary.proposedAt);
    expect(assigned.cycleMatches.map(match => match.id)).toEqual([1]);
    expect(assigned.monthMatches.map(match => match.id)).toEqual([1]);
    expect(assigned.cycleMatchCount).toBe(1);
    expect(assigned.monthMatchCount).toBe(1);
    expect(assigned.cycleProgress).toMatchObject({ delivered: 1, target: 2, remaining: 1 });
    expect(assigned.serviceHistory.periods[0]).toMatchObject({ manualProposalCount: 0, manualProposals: [], target: 2 });

    expect(other.lastManualProposalAt).toBe(personal.proposedAt);
    expect(other.cycleMatches.map(match => match.id)).toEqual([2, 1]);
    expect(other.monthMatches.map(match => match.id)).toEqual([2, 1]);
    expect(other.cycleMatchCount).toBe(2);
    expect(other.monthMatchCount).toBe(2);
    expect(other.cycleProgress).toMatchObject({ delivered: 2, target: 2, remaining: 0 });
    expect(other.serviceHistory.periods[0]).toMatchObject({ manualProposalCount: 1, manualProposals: [{ id: 3 }] });
    expect(other.cycleMatches.every(match => match.source === "manual")).toBe(true);
    expect(JSON.stringify(matches)).toBe(snapshot);
  });

  it.each([undefined, null, 0, false, "0", "false"])("keeps the three derived views unchanged when assignment flag is %j", async flag => {
    const current = proposal(1, cycleStart + 100, { personalAssignedA: flag, personalAssignedB: flag });
    const historical = proposal(2, anchor + 100, { personalAssignedA: flag, personalAssignedB: flag });
    const result = await overview([current, historical]);
    for (const row of result.rows) {
      expect(row.lastManualProposalAt).toBe(current.proposedAt);
      expect(row.cycleMatches.map(match => match.id)).toEqual([1]);
      expect(row.monthMatches.map(match => match.id)).toEqual([1]);
      expect(row.cycleMatchCount).toBe(1);
      expect(row.monthMatchCount).toBe(1);
      expect(row.serviceHistory.periods[0].manualProposalCount).toBe(1);
    }
  });

  it("does not use personal-only delivery as the last Plus manual proposal", async () => {
    const result = await overview([proposal(1, cycleStart + 100, { personalAssignedA: 1 })]);
    expect(result.rows.find(row => row.single.id === 11)).toMatchObject({
      lastManualProposalAt: 0, cycleMatches: [], monthMatches: [], cycleMatchCount: 0, monthMatchCount: 0,
    });
    expect(result.rows.find(row => row.single.id === 12)?.lastManualProposalAt).toBe(cycleStart + 100);
  });

  it("keeps Boost delivery and benefits independent of personal-service filtering", async () => {
    const boost = proposal(1, cycleStart + 100);
    const personal = proposal(2, cycleStart + 200, { personalAssignedA: 1 });
    const request = { matchId: 1, singleId: 11, source: "plus_included", status: "approved", requestedAt: cycleStart + 50,
      fulfilledAt: boost.proposedAt, plusBillingCycleStartedAt: cycleStart };
    const result = await overview([boost, personal], [request]);
    const assigned = result.rows.find(row => row.single.id === 11)!;
    expect(assigned.cycleMatches.map(match => [match.id, match.source])).toEqual([[1, "boost"]]);
    expect(assigned.monthMatches.map(match => [match.id, match.source])).toEqual([[1, "boost"]]);
    expect(assigned).toMatchObject({ lastManualProposalAt: 0, cycleMatchCount: 0, monthMatchCount: 0 });
    expect(assigned.boostBenefit).toMatchObject({ used: true, usedAt: boost.proposedAt, available: false });
  });

  it.each([
    ["pending", null, false, false, 1],
    ["proposed", null, true, false, 0],
    ["matched", "together", true, true, 0],
  ] as const)("retains personally assigned %s matches for actual eligibility and availability", async (status, matchDetailStatus, activeMatch, positiveOutcome, potentialMatchesUnderReview) => {
    const single = profile(11);
    const match = proposal(1, cycleStart + 100, { status, matchDetailStatus, personalAssignedA: 1 });
    const db = fakeDb([[single], [pilot(11)], [match], []]);
    const result = await plusPilotRouter.createCaller(ctx()).getMyStatus({ email: single.email, token: "synthetic-personal-token-123456" });
    expect(result.eligibility).toEqual(assessPlusEligibility(single, [match], now));
    expect(result.eligibility).toMatchObject({ activeMatch, positiveOutcome, potentialMatchesUnderReview });
    expect(db.select).toHaveBeenCalledTimes(4);
  });
});
