import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), forbidden: vi.fn(() => { throw new Error("External effects forbidden"); }) }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.forbidden }));
import type { Match, MatchDeliveryEvent, PersonalMatchmakingAssignment, PersonalMatchmakingPurchase } from "../drizzle/schema";
import { canAssignPersonalProposal, personalProposalProgress } from "./personalMatchmakingProposals";
import { calculatePlusCycleProgress } from "./plusSubscription";
const now = Date.parse("2026-12-09T12:00:00+02:00");
const purchase = { id: 1, singleId: 7, proposalTarget: 6, status: "active", paidAt: now - 20000, meetingAt: now - 10000 } as PersonalMatchmakingPurchase;
const draft = { id: 10, singleAId: 7, singleBId: 8, status: "pending", ownerApprovedAt: null, autoExplanation: "personally selected explanation" } as Match;
const assignment = { id: 1, purchaseId: 1, singleId: 7, candidateSingleId: 8, matchId: 10, assignedAt: now - 9000 } as PersonalMatchmakingAssignment;
const event = { id: 1, matchId: 10, singleId: 7, side: "A", channel: "email", status: "accepted", attemptType: "initial", acceptedAt: now - 1000 } as MatchDeliveryEvent;
const approved = { ...draft, status: "proposed", ownerApprovedAt: now - 8000, proposedAt: now - 1000 } as Match;
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", mocks.forbidden); });
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); expect(mocks.getDb).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
describe("pre-delivery assignment safety", () => {
  it("allows only eligible personal draft after actual meeting", () => expect(canAssignPersonalProposal(purchase, draft, false, false, now)).toBe(true));
  it.each([{ singleId: null }, { meetingAt: null }, { meetingAt: now + 100 }, { status: "pending_profile" }, { status: "requires_review" }, { status: "completed" }])("rejects inactive service %j", change => expect(canAssignPersonalProposal({ ...purchase, ...change } as PersonalMatchmakingPurchase, draft, false, false, now)).toBe(false));
  it.each([{ status: "proposed" }, { ownerApprovedAt: now }, { approvalTokenA: "existing-proof" }, { singleAToken: "existing-proof" }, { waSentAt: now }, { emailAOpenedAt: now }, { notes: "נשלחה בעבר" }, { autoExplanation: "[BOOST]" }, { singleAId: 33 }])("rejects delivered, Boost or unrelated draft %j", change => expect(canAssignPersonalProposal(purchase, { ...draft, ...change } as Match, false, false, now)).toBe(false));
  it("rejects recipient delivery or any Boost request", () => { expect(canAssignPersonalProposal(purchase, draft, true, false, now)).toBe(false); expect(canAssignPersonalProposal(purchase, draft, false, true, now)).toBe(false); });
});
describe("explicit recipient delivery progress", () => {
  const progress = (events = [event], match = approved, assignments = [assignment], boost = new Set<number>()) => personalProposalProgress(purchase, assignments, [match], events, boost);
  it("counts accepted initial personally assigned proposal once", () => expect(progress()).toMatchObject({ deliveredPersonalCount: 1, remainingPersonalCount: 5, assignedProposals: [{ matchId: 10, sentAt: event.acceptedAt, status: "delivered" }] }));
  it("does not count unassigned matches or draft", () => { expect(progress([event], approved, []).deliveredPersonalCount).toBe(0); expect(progress([event], draft).deliveredPersonalCount).toBe(0); });
  it.each([{ status: "failed" }, { status: "skipped" }, { singleId: 8 }, { side: "B" }, { acceptedAt: now - 12000 }, { acceptedAt: null }])("does not count invalid recipient evidence %j", change => expect(progress([{ ...event, ...change } as MatchDeliveryEvent]).deliveredPersonalCount).toBe(0));
  it("counts first accepted retry after failed initial once, even across channels", () => {
    expect(progress([{ ...event, status: "failed", acceptedAt: null }, { ...event, id: 2, attemptType: "manual_resend" }, { ...event, id: 3, channel: "sms", attemptType: "followup" }]).deliveredPersonalCount).toBe(1);
  });
  it("rejects changed candidate and mismatched purchase recipient", () => {
    expect(progress([event], { ...approved, singleBId: 33 }).deliveredPersonalCount).toBe(0);
    expect(personalProposalProgress({ ...purchase, singleId: 33 }, [assignment], [approved], [event]).deliveredPersonalCount).toBe(0);
  });
  it("does not count Boost even if assigned historically", () => expect(progress([event], approved, [assignment], new Set([10])).deliveredPersonalCount).toBe(0));
  it("deduplicates resend and dual channel and candidate", () => {
    const secondAssignment = { ...assignment, id: 2, matchId: 11 };
    const secondMatch = { ...approved, id: 11 };
    const secondEvent = { ...event, id: 2, matchId: 11 };
    const result = personalProposalProgress(purchase, [assignment, secondAssignment], [approved, secondMatch], [event, { ...event, id: 3, channel: "sms" }, secondEvent]);
    expect(result.deliveredPersonalCount).toBe(1); expect(result.remainingPersonalCount).toBe(5);
  });
  it("does not assume delivery when provider did not accept", () => expect(progress([]).assignedProposals[0]).toMatchObject({ status: "assigned", sentAt: null }));
});
describe("Plus separation per recipient", () => {
  it("excludes personal proposal for assigned recipient only without changing target", () => {
    const match = { ...approved, personalAssignedA: 1, personalAssignedB: 0 };
    const member = { singleId: 7, monthlyMatchTarget: 2, billingCycleStartedAt: now - 10000, billingCycleEndsAt: now + 10000 };
    expect(calculatePlusCycleProgress(member, [match], now)).toMatchObject({ delivered: 0, target: 2, remaining: 2 });
    expect(calculatePlusCycleProgress({ ...member, singleId: 8 }, [match], now)).toMatchObject({ delivered: 1, target: 2, remaining: 1 });
  });
});
