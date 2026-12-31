import { describe, expect, it } from "vitest";
import { selectWaitingQueueCategory, isWaitingQueueCategoryEligible, WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary } from "../shared/waitingQueueCategories";
import { buildLastAcceptedDeliveryBySingle } from "../shared/unmatchedQueuePresentation";
import { canSuggestNewMatch } from "./unmatchedQueue";

const day = 86400000;
const now = 1000 * day;
const profile = (id: number, ageDays = 20, extra = {}) => ({ id, firstName: "Test", lastName: "Profile", photoUrl: "https://example.test/photo.jpg", questionnaireCompletedAt: now - ageDays * day, ...extra });
const evidence = (extra = {}) => ({ lastAcceptedDeliveryBySingle: new Map<number, number>(), activeDeliveredConnectionIds: new Set<number>(), feedbackAttentionIds: new Set<number>(), blockingIds: new Set<number>(), ...extra });
const ids = (result: { items: Array<{ id: number }> }) => result.items.map(p => p.id);
const summaryKey = (category: typeof WAITING_QUEUE_CATEGORIES[number]) => category === "feedback" ? "fromFeedback" : category;

describe("waiting category policy (actual API helper, synthetic data only)", () => {
  it("isolates difficulty while retaining every non-difficulty overlap and counting each person once", () => {
    const profiles = [profile(1, 25, { photoUrl: " ", isMatchingDifficult: true, isPersonalMatchmaking: true, isVipWeekly: true }), profile(2, 1, { isMatchingDifficult: true }), profile(3, 25, { photoUrl: " ", isPersonalMatchmaking: true, isVipWeekly: true })];
    const facts = evidence({ feedbackAttentionIds: new Set([1, 2, 3]), blockingIds: new Set([1, 3]) });
    const expected = { over14: 1, neverDelivered: 1, fromFeedback: 1, missingPhoto: 1, blocked: 1, difficulty: 1, personalMatchmaking: 1, vipWeekly: 1 };
    for (const category of WAITING_QUEUE_CATEGORIES) {
      const result = selectWaitingQueueCategory(profiles, facts, { category, now });
      expect(result.summary).toEqual(expected);
      expect(ids(result)).toEqual(category === "difficulty" ? [2] : [3]);
    }
  });

  it.each([true, false, null, undefined])("shares the treatment-only marker predicate with nonresponse for marker %s", isMatchingDifficult => {
    const person = { isMatchingDifficult };
    for (const category of [...WAITING_QUEUE_CATEGORIES, "nonresponse"] as const) {
      expect(isWaitingQueueCategoryEligible(person, category)).toBe(isMatchingDifficult === true ? category === "difficulty" : category !== "difficulty");
    }
  });

  it("keeps personal matchmaking and VIP as independent overlapping categories", () => {
    const profiles = [profile(1, 20, { isPersonalMatchmaking: true, isVipWeekly: true }), profile(2, 20, { isVipWeekly: true })];
    const facts = evidence();
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now, category: "personalMatchmaking" }))).toEqual([1]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now, category: "vipWeekly" }))).toEqual([1, 2]);
    expect(selectWaitingQueueCategory(profiles, facts, { now }).summary).toMatchObject({ personalMatchmaking: 1, vipWeekly: 2 });
  });

  it("includes coaching and special-attention profiles in the VIP weekly view", () => {
    const profiles = [profile(1, 20, { isCoachingClient: true }), profile(2, 20, { isNotBasic: true }), profile(3, 20, { isVipWeekly: true }), profile(4, 20)];
    const result = selectWaitingQueueCategory(profiles, evidence(), { now, category: "vipWeekly" });
    expect(ids(result)).toEqual([1, 2, 3]);
    expect(result.summary.vipWeekly).toBe(3);
  });

  it("orders VIP profiles as coaching, special attention, then explicit VIP", () => {
    const profiles = [profile(1, 60, { isVipWeekly: true }), profile(2, 1, { isNotBasic: true }), profile(3, 30, { isCoachingClient: true }), profile(4, 90, { isCoachingClient: true })];
    expect(ids(selectWaitingQueueCategory(profiles, evidence(), { now, category: "vipWeekly" }))).toEqual([4, 3, 2, 1]);
  });

  it("neverDelivered includes new eligible profiles while overdue uses a strict 14-day cutoff", () => {
    const profiles = [profile(1, 1), profile(2, 14), profile(3, 14 + 1 / day)];
    expect(ids(selectWaitingQueueCategory(profiles, evidence(), { category: "neverDelivered", now }))).toEqual([3, 2, 1]);
    expect(ids(selectWaitingQueueCategory(profiles, evidence(), { now }))).toEqual([3]);
  });

  it("keeps fresh difficulty out of every regular group without erasing coaching, VIP or feedback data", () => {
    const profiles = [profile(1, 1, { isMatchingDifficult: true, isCoachingClient: true, isNotBasic: true }), profile(2, 20)];
    const facts = evidence({ feedbackAttentionIds: new Set([1]) });
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now }))).toEqual([2]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now, category: "feedback" }))).toEqual([]);
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" }).items[0]).toMatchObject({ id: 1, isCoachingClient: true, isNotBasic: true });
    expect(facts.feedbackAttentionIds.has(1)).toBe(true);
  });

  it("hides blocked marked profiles everywhere while preserving all unmarked operational policies", () => {
    const profiles = [profile(1, 40, { isMatchingDifficult: true, photoUrl: null }), profile(2, 40, { isMatchingDifficult: true }), profile(3, 40, { isMatchingDifficult: true }), profile(4, 40, { photoUrl: null }), profile(5, 40)];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, now - 30 * day], [2, now - 30 * day], [4, now - 30 * day]]), activeDeliveredConnectionIds: new Set([1, 4]), blockingIds: new Set([2, 3, 5]), feedbackAttentionIds: new Set([1, 4]) });
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now }))).toEqual([5]);
    expect(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0 } });
    for (const category of ["feedback", "missingPhoto"] as const) expect(ids(selectWaitingQueueCategory(profiles, facts, { category, now }))).toEqual([4]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { category: "blocked", now }))).toEqual([5]);
  });

  it.each([[now - 14 * day - 1, 1], [now - 14 * day, 0], [now - 14 * day + 1, 0], [now, 0]])("requires strictly more than 14 days since accepted delivery %s", (acceptedAt, total) => {
    const marked = Object.freeze(profile(1, 40, { isMatchingDifficult: true, matchingDifficultyNote: "Private reason" }));
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, acceptedAt]]) });
    expect(selectWaitingQueueCategory([marked], facts, { category: "difficulty", now })).toMatchObject({ total, summary: { difficulty: total } });
    expect(selectWaitingQueueCategory([marked], facts, { now }).total).toBe(0);
    expect(marked).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private reason" });
  });

  it("explicit unmark returns to all appropriate regular groups without deleting private notes or other markers", () => {
    const marked = Object.freeze(profile(1, 40, { isMatchingDifficult: true, matchingDifficultyNote: "Private reason", isPersonalMatchmaking: true, isCoachingClient: true, isNotBasic: true, isVipWeekly: true, photoUrl: null }));
    const facts = evidence({ feedbackAttentionIds: new Set([1]) });
    const unmarked = { ...marked, isMatchingDifficult: false };
    for (const category of WAITING_QUEUE_CATEGORIES) {
      expect(ids(selectWaitingQueueCategory([marked], facts, { category, now }))).toEqual(category === "difficulty" ? [1] : []);
      expect(ids(selectWaitingQueueCategory([unmarked], facts, { category, now }))).toEqual(category === "difficulty" || category === "blocked" ? [] : [1]);
    }
    expect(isWaitingQueueCategoryEligible(unmarked, "nonresponse")).toBe(true);
    expect(unmarked.matchingDifficultyNote).toBe("Private reason");
    expect(marked.isMatchingDifficult).toBe(true);
  });

  it("excludes marked profiles from feedback, missing-photo and blocked even when difficulty is temporarily unavailable", () => {
    const profiles = [profile(1, 40, { isMatchingDifficult: true, photoUrl: null })];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, now]]), activeDeliveredConnectionIds: new Set([1]), blockingIds: new Set([1]), feedbackAttentionIds: new Set([1]) });
    for (const category of WAITING_QUEUE_CATEGORIES) expect(selectWaitingQueueCategory(profiles, facts, { category, now }).total).toBe(0);
  });

  it("prioritizes never-received marked profiles then oldest actual receipt with deterministic ties, only in difficulty", () => {
    const profiles = [profile(9, 1, { isMatchingDifficult: true }), profile(7, 1, { isMatchingDifficult: true }), profile(5, 100, { isMatchingDifficult: true }), profile(4, 100, { isMatchingDifficult: true }), profile(3, 100, { isMatchingDifficult: true })];
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[5, now - 30 * day], [4, now - 30 * day], [3, now - 20 * day]]) });
    expect(ids(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now }))).toEqual([7, 9, 4, 5, 3]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now, sortOrder: "longest" }))).toEqual([7, 9, 4, 5, 3]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { category: "difficulty", now, sortOrder: "shortest" }))).toEqual([3, 4, 5, 7, 9]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now }))).toEqual([]);
  });

  it("uses latest accepted per-recipient delivery and ignores invalid timestamps", () => {
    const last = buildLastAcceptedDeliveryBySingle([{ matchId: 10, singleId: 1, acceptedAt: now - 30 * day }, { matchId: 11, singleId: 1, acceptedAt: now - day }, { matchId: 11, singleId: 2, acceptedAt: null }]);
    const profiles = [profile(1, 40), profile(2, 40)];
    const facts = evidence({ lastAcceptedDeliveryBySingle: last });
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now }))).toEqual([2]);
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now, category: "neverDelivered" }))).toEqual([2]);
  });

  it("filters category and name globally before sorting and paging; counts are page/category invariant", () => {
    const profiles = Array.from({ length: 120 }, (_, index) => profile(index + 1, 130 - index, { isMatchingDifficult: index >= 70, lastName: index >= 80 ? "Target" : "Other" }));
    const facts = evidence();
    const first = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", limit: 10 });
    expect(ids(first)).toEqual(Array.from({ length: 10 }, (_, i) => i + 71));
    expect(first.total).toBe(50);
    const last = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", sortOrder: "shortest", page: 2, limit: 10, search: "Target" });
    expect(ids(last)).toEqual(Array.from({ length: 10 }, (_, i) => 110 - i));
    expect(last.total).toBe(40);
    expect(last.summary).toEqual({ ...emptyWaitingQueueSummary(), difficulty: 40 });
    expect(last.summary).toEqual(selectWaitingQueueCategory(profiles, facts, { now, category: "feedback", page: 99, search: "Target" }).summary);
  });

  it.each([10, 17, 40, 100])("returns full non-difficulty pages and global name-filtered counts with mixed markers at limit %s", limit => {
    const profiles = Array.from({ length: 150 }, (_, index) => profile(150 - index, 160 - (150 - index), { isMatchingDifficult: (150 - index) % 2 === 0, lastName: (150 - index) % 5 === 0 ? "Other" : "Target", photoUrl: null, isPersonalMatchmaking: true, isVipWeekly: true }));
    const facts = evidence({ feedbackAttentionIds: new Set(profiles.map(p => p.id)), blockingIds: new Set(profiles.filter(p => !p.isMatchingDifficult).map(p => p.id)) });
    const regularIds = Array.from({ length: 150 }, (_, i) => i + 1).filter(id => id % 2 !== 0 && id % 5 !== 0);
    const difficultIds = Array.from({ length: 150 }, (_, i) => i + 1).filter(id => id % 2 === 0 && id % 5 !== 0);
    const expected = { over14: 58, neverDelivered: 60, fromFeedback: 60, missingPhoto: 60, blocked: 60, difficulty: 60, personalMatchmaking: 60, vipWeekly: 60 };
    for (const sortOrder of ["longest", "shortest"] as const) for (const category of WAITING_QUEUE_CATEGORIES) {
      let ordered = category === "difficulty" ? difficultIds : category === "over14" ? regularIds.filter(id => id < 146) : regularIds;
      if (sortOrder === "shortest") ordered = [...ordered].reverse();
      const collected: number[] = [];
      for (let page = 1; page <= Math.ceil(ordered.length / limit) + 1; page++) {
        const result = selectWaitingQueueCategory(profiles, facts, { now, category, search: "  target  ", sortOrder, page, limit });
        expect(result.summary).toEqual(expected);
        expect(result.total).toBe(expected[summaryKey(category)]);
        expect(ids(result)).toEqual(ordered.slice((page - 1) * limit, page * limit));
        collected.push(...ids(result));
      }
      expect(collected).toEqual(ordered);
      expect(new Set(collected).size).toBe(ordered.length);
    }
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
