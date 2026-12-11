import { describe, expect, it } from "vitest";
import { selectWaitingQueueCategory, WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary } from "../shared/waitingQueueCategories";
import { buildLastAcceptedDeliveryBySingle } from "../shared/unmatchedQueuePresentation";
import { canSuggestNewMatch } from "./unmatchedQueue";

const day = 86400000;
const now = 1000 * day;
const profile = (id: number, ageDays = 20, extra = {}) => ({ id, firstName: "Test", lastName: "Profile", photoUrl: "https://example.test/photo.jpg", questionnaireCompletedAt: now - ageDays * day, ...extra });
const evidence = (extra = {}) => ({ lastAcceptedDeliveryBySingle: new Map<number, number>(), activeDeliveredConnectionIds: new Set<number>(), feedbackAttentionIds: new Set<number>(), blockingIds: new Set<number>(), ...extra });

describe("waiting category policy (actual API helper, synthetic data only)", () => {
  it("uses independent overlapping categories and counts each person once per category", () => {
    const profiles = [profile(1, 25, { photoUrl: " ", isMatchingDifficult: true, isPersonalMatchmaking: true, isVipWeekly: true }), profile(2, 1, { isMatchingDifficult: true }), profile(3, 2)];
    const facts = evidence({ feedbackAttentionIds: new Set([1, 2]), blockingIds: new Set([1]) });
    const expected = { over14: 1, neverDelivered: 3, fromFeedback: 2, missingPhoto: 1, blocked: 1, difficulty: 1, personalMatchmaking: 1, vipWeekly: 1 };
    for (const category of WAITING_QUEUE_CATEGORIES) expect(selectWaitingQueueCategory(profiles, facts, { category, now }).summary).toEqual(expected);
    for (const category of WAITING_QUEUE_CATEGORIES) expect(selectWaitingQueueCategory(profiles, facts, { category, now }).items.some(p => p.id === 1)).toBe(category !== "difficulty");
  });

  it("keeps personal matchmaking and VIP as independent overlapping categories", () => {
    const profiles = [profile(1, 20, { isPersonalMatchmaking: true, isVipWeekly: true }), profile(2, 20, { isVipWeekly: true })];
    const facts = evidence();
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "personalMatchmaking" }).items.map(p => p.id)).toEqual([1]);
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "vipWeekly" }).items.map(p => p.id)).toEqual([1, 2]);
    expect(selectWaitingQueueCategory(profiles, facts, { now }).summary).toMatchObject({ personalMatchmaking: 1, vipWeekly: 2 });
  });

  it("includes coaching and special-attention profiles in the VIP weekly view", () => {
    const profiles = [
      profile(1, 20, { isCoachingClient: true }),
      profile(2, 20, { isNotBasic: true }),
      profile(3, 20, { isVipWeekly: true }),
      profile(4, 20),
    ];
    const result = selectWaitingQueueCategory(profiles, evidence(), { now, category: "vipWeekly" });
    expect(result.items.map(p => p.id)).toEqual([1, 2, 3]);
    expect(result.summary.vipWeekly).toBe(3);
  });

  it("orders VIP profiles as coaching, special attention, then explicit VIP", () => {
    const profiles = [
      profile(1, 60, { isVipWeekly: true }),
      profile(2, 1, { isNotBasic: true }),
      profile(3, 30, { isCoachingClient: true }),
      profile(4, 90, { isCoachingClient: true }),
    ];
    const result = selectWaitingQueueCategory(profiles, evidence(), { now, category: "vipWeekly" });
    expect(result.items.map(p => p.id)).toEqual([4, 3, 2, 1]);
  });

  it("neverDelivered includes new eligible profiles while overdue uses a strict 14-day cutoff", () => {
    const profiles = [profile(1, 1), profile(2, 14), profile(3, 14 + 1 / day)];
    expect(selectWaitingQueueCategory(profiles, evidence(), { category: "neverDelivered", now }).items.map(p => p.id)).toEqual([3, 2, 1]);
    expect(selectWaitingQueueCategory(profiles, evidence(), { now }).items.map(p => p.id)).toEqual([3]);
  });

  it("fresh feedback and difficulty never become default-overdue merely by being marked", () => {
    const profiles = [profile(1, 1, { isMatchingDifficult: true, isCoachingClient: true, isNotBasic: true }), profile(2, 20)];
    const facts = evidence({ feedbackAttentionIds: new Set([1]) });
    expect(selectWaitingQueueCategory(profiles, facts, { now }).items.map(p => p.id)).toEqual([2]);
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "feedback" }).items.map(p => p.id)).toEqual([1]);
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" }).items[0]).toMatchObject({ id: 1, isCoachingClient: true, isNotBasic: true });
  });

  it("difficulty excludes either active evidence source while other operational categories retain their policy", () => {
    const profiles = [profile(1, 40, { isMatchingDifficult: true, photoUrl: null }), profile(2, 40, { isMatchingDifficult: true }), profile(3, 40, { isMatchingDifficult: true })];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, now - 30 * day], [2, now - 30 * day]]), activeDeliveredConnectionIds: new Set([1]), blockingIds: new Set([2, 3]), feedbackAttentionIds: new Set([1]) });
    expect(selectWaitingQueueCategory(profiles, facts, { now }).items.map(p => p.id)).toEqual([3, 2]);
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0 } });
    for (const category of ["feedback", "missingPhoto"] as const) expect(selectWaitingQueueCategory(profiles, facts, { category, now }).items.some(p => p.id === 1)).toBe(true);
    expect(selectWaitingQueueCategory(profiles, facts, { category: "blocked", now }).items.map(p => p.id)).toEqual([3, 2]);
  });

  it.each([[now - 14 * day - 1, 1], [now - 14 * day, 0], [now - 14 * day + 1, 0], [now, 0]])("requires strictly more than 14 days since accepted delivery %s", (acceptedAt, total) => {
    const marked = Object.freeze(profile(1, 40, { isMatchingDifficult: true, matchingDifficultyNote: "Private reason" }));
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, acceptedAt]]) });
    expect(selectWaitingQueueCategory([marked], facts, { category: "difficulty", now })).toMatchObject({ total, summary: { difficulty: total } });
    expect(marked).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private reason" });
  });

  it("explicit unmark prevents return even after the delivery waiting period", () => {
    const marked = profile(1, 40, { isMatchingDifficult: true, matchingDifficultyNote: "Private reason" });
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, now - 30 * day]]) });
    expect(selectWaitingQueueCategory([marked], facts, { category: "difficulty", now }).total).toBe(1);
    expect(selectWaitingQueueCategory([{ ...marked, isMatchingDifficult: false }], facts, { category: "difficulty", now })).toMatchObject({ total: 0, summary: { difficulty: 0 } });
    expect(marked.matchingDifficultyNote).toBe("Private reason");
  });

  it("preserves feedback, missing-photo and blocked categories independently of difficulty availability", () => {
    const profiles = [profile(1, 40, { isMatchingDifficult: true, photoUrl: null })];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, now]]), activeDeliveredConnectionIds: new Set([1]), blockingIds: new Set([1]), feedbackAttentionIds: new Set([1]) });
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now }).total).toBe(0);
    for (const category of ["feedback", "missingPhoto", "blocked"] as const) expect(selectWaitingQueueCategory(profiles, facts, { category, now }).items.some(p => p.id === 1)).toBe(true);
  });

  it("prioritizes never-received marked profiles then oldest actual receipt with deterministic ties, only in difficulty", () => {
    const profiles = [profile(9, 1, { isMatchingDifficult: true }), profile(7, 1, { isMatchingDifficult: true }), profile(5, 100, { isMatchingDifficult: true }), profile(4, 100, { isMatchingDifficult: true }), profile(3, 100, { isMatchingDifficult: true })];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[5, now - 30 * day], [4, now - 30 * day], [3, now - 20 * day]]) });
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now }).items.map(p => p.id)).toEqual([7, 9, 4, 5, 3]);
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now, sortOrder: "longest" }).items.map(p => p.id)).toEqual([7, 9, 4, 5, 3]);
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now, sortOrder: "shortest" }).items.map(p => p.id)).toEqual([3, 4, 5, 7, 9]);
    expect(selectWaitingQueueCategory(profiles, facts, { now }).items.map(p => p.id)).toEqual([4, 5, 3]);
  });

  it("uses latest accepted per-recipient delivery and ignores invalid timestamps", () => {
    const last = buildLastAcceptedDeliveryBySingle([{ matchId: 10, singleId: 1, acceptedAt: now - 30 * day }, { matchId: 11, singleId: 1, acceptedAt: now - day }, { matchId: 11, singleId: 2, acceptedAt: null }]);
    const profiles = [profile(1, 40), profile(2, 40)];
    const facts = evidence({ lastAcceptedDeliveryBySingle: last });
    expect(selectWaitingQueueCategory(profiles, facts, { now }).items.map(p => p.id)).toEqual([2]);
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "neverDelivered" }).items.map(p => p.id)).toEqual([2]);
  });

  it("filters category and name globally before sorting and paging; counts are page/category invariant", () => {
    const profiles = Array.from({ length: 120 }, (_, index) => profile(index + 1, 130 - index, { isMatchingDifficult: index >= 70, lastName: index >= 80 ? "Target" : "Other" }));
    const facts = evidence();
    const first = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", limit: 10 });
    expect(first.items.map(p => p.id)).toEqual(Array.from({ length: 10 }, (_, i) => i + 71));
    expect(first.total).toBe(50);
    const last = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", sortOrder: "shortest", page: 2, limit: 10, search: "Target" });
    expect(last.items.map(p => p.id)).toEqual(Array.from({ length: 10 }, (_, i) => 110 - i));
    expect(last.total).toBe(40);
    expect(last.summary).toMatchObject({ neverDelivered: 40, difficulty: 40, over14: 36 });
    expect(last.summary).toEqual(selectWaitingQueueCategory(profiles, facts, { now, category: "feedback", page: 99, search: "Target" }).summary);
  });

  it("empty pools include difficulty zero and operational visibility cannot bypass send blockers", () => {
    expect(selectWaitingQueueCategory([], evidence(), { now }).summary).toEqual(emptyWaitingQueueSummary());
    const waiting = profile(1, 1, { isMatchingDifficult: true, email: "a@example.test" });
    const candidate = profile(2, 20, { email: "b@example.test" });
    expect(selectWaitingQueueCategory([waiting], evidence({ blockingIds: new Set([1]) }), { now, category: "difficulty" }).total).toBe(0);
    expect(selectWaitingQueueCategory([{ ...waiting, photoUrl: null }], evidence(), { now, category: "difficulty" }).total).toBe(1);
    expect(canSuggestNewMatch(waiting, candidate, new Set([1]), new Set())).toBe(false);
    expect(canSuggestNewMatch({ ...waiting, photoUrl: null }, candidate, new Set(), new Set())).toBe(false);
  });
});
