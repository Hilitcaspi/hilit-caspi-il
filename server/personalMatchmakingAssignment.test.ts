import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import { matches, personalMatchmakingAssignments, personalMatchmakingPurchases, singles } from "../drizzle/schema";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { assignPersonalProposal } from "./personalMatchmakingProposals";
import { setPersonalMatchmakingMeeting } from "./personalMatchmakingService";
const now = Date.parse("2026-12-09T12:00:00+02:00");
function harness(overrides: any = {}) {
  const purchase = { id: 1, singleId: 7, status: "active", meetingAt: now - 10000, paidAt: now - 20000, proposalTarget: 5, ...overrides };
  const writes: any[] = [];
  const db: any = {
    select: vi.fn(() => {
      let table: unknown; const rows = () => table === personalMatchmakingPurchases ? [purchase] : table === matches ? [{ id: 22, singleAId: 7, singleBId: 9, status: "pending", autoExplanation: "personal explanation" }] : table === singles ? [{ id: 7, isPaid: true, isActive: true, isSeed: false, questionnaireCompletedAt: now, dnaType: "anchor", photoUrl: "synthetic-photo" }] : [];
      const chain: any = { from: (t: unknown) => { table = t; return chain; }, where: () => chain, limit: () => ({ then: (resolve: any) => Promise.resolve(rows()).then(resolve), for: async () => rows() }), then: (resolve: any) => Promise.resolve(rows()).then(resolve) }; return chain;
    }),
    insert: vi.fn((table: unknown) => ({ values: async (value: any) => { writes.push({ table, value }); } })),
    update: vi.fn((table: unknown) => ({ set: (value: any) => ({ where: async () => { writes.push({ table, value }); } }) })),
    transaction: vi.fn(async (callback: any) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db); return { db, writes, purchase };
}
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(now); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("CRM personal assignment and actual meeting", () => {
  it("assigns a new candidate without delivery/approval mutation or draft count cap", async () => {
    const h = harness(); expect(await assignPersonalProposal({ purchaseId: 1, matchId: 22 })).toEqual({ success: true, purchaseId: 1, matchId: 22 });
    expect(h.writes).toEqual([{ table: personalMatchmakingAssignments, value: { purchaseId: 1, singleId: 7, candidateSingleId: 9, matchId: 22, assignedAt: now } }]);
    expect(h.db.update).not.toHaveBeenCalled();
    // Existing failed/cancelled assignments to OTHER candidates do not create
    // any all-draft COUNT gate; replacements continue after five failed drafts.
    expect(h.db.select.mock.calls.every(([selection]: any[]) => !selection?.count)).toBe(true);
  });
  it("requires team/admin authentication before querying assignment DB", async () => {
    const h = harness();
    await expect(personalMatchmakingRouter.createCaller({ user: null, teamMember: null } as any).assignProposal({ purchaseId: 1, matchId: 22 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(h.db.select).not.toHaveBeenCalled();
  });
  it("records three calendar months from actual meeting, not purchase date", async () => {
    const h = harness({ status: "awaiting_meeting", meetingAt: null });
    const response = await setPersonalMatchmakingMeeting({ purchaseId: 1, meetingAt: now - 1000 });
    expect(response.serviceEndsAt).toBe(Date.parse("2027-03-09T11:59:59+02:00"));
    expect(h.writes[0].value.meetingAt).toBe(now - 1000);
  });
  it.each([now + 1, now - 30000])("rejects future or pre-purchase meeting %s", async meetingAt => {
    const h = harness(); await expect(setPersonalMatchmakingMeeting({ purchaseId: 1, meetingAt })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.db.update).not.toHaveBeenCalled();
  });
});
