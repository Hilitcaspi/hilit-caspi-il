import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, asc, eq, gt, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { completedPayments, feedbackFollowups, matchDeliveryEvents, matches, singles } from "../drizzle/schema";
import { router, teamProcedure } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { regularMatchingAccessSql } from "./regularMatchingEligibility";
import { blocksNewMatch, canSuggestNewMatch } from "./unmatchedQueue";
import { getMatchAvailability } from "../shared/matchAvailability";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import {
  buildLastAcceptedDeliveryBySingle,
  buildRecipientMatchHistory,
  getWaitingFrom,
  normalizeQueueEmail,
  UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
  type AcceptedDeliveryForQueue,
} from "../shared/unmatchedQueuePresentation";
import {
  emptyWaitingQueueSummary,
  selectWaitingQueueCategory,
  WAITING_QUEUE_CATEGORIES,
  type WaitingQueueCategory,
} from "../shared/waitingQueueCategories";

const day = 86_400_000;
const now = 1_800_000_000_000;
const cutoff = now - 14 * day;
const profile = (id: number, extra = {}) => ({
  id, firstName: "Synthetic", lastName: "Profile", email: null,
  photoUrl: "https://example.test/photo.jpg", createdAt: now - 40 * day,
  questionnaireCompletedAt: now - 40 * day,
  isMatchingDifficult: true, matchingDifficultyNote: `Private note ${id}`,
  isPersonalMatchmaking: false, isVipWeekly: false,
  isCoachingClient: false, isNotBasic: false, ...extra,
});
const evidence = (extra = {}) => ({
  lastAcceptedDeliveryBySingle: new Map<number, number>(),
  activeDeliveredConnectionIds: new Set<number>(),
  feedbackAttentionIds: new Set<number>(), blockingIds: new Set<number>(), ...extra,
});
const ids = (result: { items: Array<{ id: number }> }) => result.items.map(item => item.id);
const summaryKey = (category: WaitingQueueCategory) => category === "feedback" ? "fromFeedback" : category;

// Extract only the production queue procedure. Never import routers.ts, providers,
// schedulers or the real database; all reads below come from synthetic arrays.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let queueProcedure: string | undefined;
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === "getSinglesWithoutMatches") queueProcedure = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
if (!queueProcedure) throw new Error("Actual getSinglesWithoutMatches procedure missing");
const getDb = vi.fn();
const dependencies = {
  router, teamProcedure, z, TRPCError, getDb, singles, matches,
  matchDeliveryEvents, feedbackFollowups, completedPayments,
  and, asc, eq, gt, inArray, isNotNull, or, sql, regularMatchingAccessSql,
  blocksNewMatch, getMatchAvailability, wasMatchProposalSent,
  buildLastAcceptedDeliveryBySingle, buildRecipientMatchHistory, getWaitingFrom,
  normalizeQueueEmail, UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
  WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary, selectWaitingQueueCategory,
};
const compiled = ts.transpileModule(`const testRouter = router({ getSinglesWithoutMatches: ${queueProcedure} });`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
const dialect = new MySqlDialect();
const context = { user: { id: 1, role: "admin" }, teamMember: null, req: { headers: {} }, res: {} } as TrpcContext;

type DeliveryRow = AcceptedDeliveryForQueue & { status: "accepted" | "failed" | "pending" };
const delivery = (singleId: number, acceptedAt: number | null = now, matchId = 10): DeliveryRow => ({ matchId, singleId, acceptedAt, status: "accepted" });
const proposal = (extra = {}) => ({
  id: 10, singleAId: 1, singleBId: 2, status: "proposed",
  proposedAt: now - day, ownerApprovedAt: now - day,
  approvalExpiresAt: now + day, approvalTokenA: "synthetic-a", approvalTokenB: "synthetic-b",
  approvedByA: false, approvedByB: false, returnedToPoolAt: null, ...extra,
});
function apiHarness(initial = [profile(1), profile(2)], matchRows: ReturnType<typeof proposal>[] = [], deliveries: DeliveryRow[] = []) {
  const data = new Map<unknown, any[]>([
    [singles, initial], [matches, matchRows], [matchDeliveryEvents, deliveries],
    [feedbackFollowups, []], [completedPayments, []],
  ]);
  const update = vi.fn(() => { throw new Error("Queue reads must not write profiles or private notes"); });
  const db = {
    update,
    select: vi.fn((projection?: Record<string, any>) => {
      let table: unknown;
      let predicate: SQL | undefined;
      const result = () => {
        let rows = data.get(table) ?? [];
        if (predicate) {
          const query = dialect.sqlToQuery(predicate);
          if (table === matchDeliveryEvents) rows = rows.filter(row => row.status === query.params[0]);
          if (table === singles && query.sql.includes("`singles`.`id` in")) rows = rows.filter(row => query.params.includes(row.id));
        }
        return rows.map(row => projection
          ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[column?.name || key]]))
          : { ...row });
      };
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; },
        where: (value: SQL) => { predicate = value; return chain; },
        orderBy: () => chain,
        then: (resolve: (rows: any[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    }),
  };
  getDb.mockResolvedValue(db);
  vi.spyOn(Date, "now").mockReturnValue(now);
  const caller = testRouter.createCaller(context);
  return { update, read: (input?: Record<string, unknown>) => caller.getSinglesWithoutMatches(input) };
}

afterEach(() => { vi.restoreAllMocks(); getDb.mockReset(); });

describe("difficulty care queue after recipient delivery (actual selector)", () => {
  it("keeps marked never-delivered users even when newly registered, without making them over14", () => {
    const profiles = [profile(1, { createdAt: now, questionnaireCompletedAt: now }), profile(2, { isMatchingDifficult: false })];
    const result = selectWaitingQueueCategory(profiles, evidence(), { now, category: "difficulty" });
    expect(ids(result)).toEqual([1]);
    expect(result.summary).toMatchObject({ difficulty: 1, over14: 1, neverDelivered: 1 });
  });

  it.each([null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])("treats invalid provider acceptance %s as no valid delivery", acceptedAt => {
    const lastAcceptedDeliveryBySingle = buildLastAcceptedDeliveryBySingle([{ matchId: 10, singleId: 1, acceptedAt }]);
    expect(lastAcceptedDeliveryBySingle.size).toBe(0);
    const result = selectWaitingQueueCategory([profile(1, { questionnaireCompletedAt: now })], evidence({ lastAcceptedDeliveryBySingle }), { now, category: "difficulty" });
    expect(ids(result)).toEqual([1]);
    expect(result.summary).toMatchObject({ difficulty: 1, neverDelivered: 0, over14: 0 });
  });

  it.each([
    [cutoff - 1, 1], [cutoff, 0], [cutoff + 1, 0], [now, 0],
  ])("applies the strict 14-day delivery boundary only to difficulty for marked recipients for receipt %s", (acceptedAt, expectedTotal) => {
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, acceptedAt]]) });
    for (const category of ["difficulty", "over14"] as const) {
      const result = selectWaitingQueueCategory([profile(1)], facts, { now, category });
      expect(result.total).toBe(category === "difficulty" ? expectedTotal : 0);
      expect(result.summary.difficulty).toBe(expectedTotal);
      expect(result.summary.over14).toBe(0);
    }
  });

  it("excludes active delivered connections even with old delivery or missing date, without clearing staff markers", () => {
    const profiles = [profile(1), profile(2)];
    const facts = evidence({ activeDeliveredConnectionIds: new Set([1, 2]), lastAcceptedDeliveryBySingle: new Map([[1, now - 30 * day]]) });
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" })).toMatchObject({ items: [], total: 0, summary: { difficulty: 0 } });
    expect(selectWaitingQueueCategory(profiles, facts, { now }).total).toBe(0);
    expect(profiles.every(person => person.isMatchingDifficult)).toBe(true);
    expect(profiles.map(person => person.matchingDifficultyNote)).toEqual(["Private note 1", "Private note 2"]);
  });

  it("excludes active proposed blockers independently of delivery evidence, without clearing saved marks", () => {
    const profiles = [profile(1), profile(2), profile(3)];
    const facts = evidence({ blockingIds: new Set([1, 2]), lastAcceptedDeliveryBySingle: new Map([[2, now - 30 * day]]) });
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" })).toMatchObject({ total: 1, summary: { difficulty: 1, blocked: 0 } });
    expect(ids(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" }))).toEqual([3]);
    expect(profiles.map(person => person.isMatchingDifficult)).toEqual([true, true, true]);
    expect(profiles.map(person => person.matchingDifficultyNote)).toEqual(["Private note 1", "Private note 2", "Private note 3"]);
  });

  it("excludes marked recipients from regular monitoring without changing their saved flags or evidence", () => {
    const profiles = [profile(1, { isPersonalMatchmaking: true, isVipWeekly: true, isCoachingClient: true, isNotBasic: true, photoUrl: " " })];
    const before = evidence({ feedbackAttentionIds: new Set([1]), blockingIds: new Set([1]) });
    const after = evidence({ ...before, lastAcceptedDeliveryBySingle: new Map([[1, now]]), activeDeliveredConnectionIds: new Set([1]) });
    expect(selectWaitingQueueCategory(profiles, after, { now, category: "difficulty" }).total).toBe(0);
    for (const category of ["personalMatchmaking", "vipWeekly", "feedback", "missingPhoto", "blocked"] as const) {
      expect(ids(selectWaitingQueueCategory(profiles, after, { now, category }))).toEqual([]);
      expect(selectWaitingQueueCategory(profiles, after, { now, category }).summary[summaryKey(category)])
        .toBe(selectWaitingQueueCategory(profiles, before, { now, category }).summary[summaryKey(category)]);
    }
    expect(profiles[0]).toMatchObject({ isMatchingDifficult: true, isPersonalMatchmaking: true, isVipWeekly: true, isCoachingClient: true, isNotBasic: true, photoUrl: " " });
    expect(after.feedbackAttentionIds.has(1)).toBe(true);
    expect(after.blockingIds.has(1)).toBe(true);
  });

  it("counts all categories globally after name filtering and before pagination, with identical cross-tab summaries", () => {
    const profiles = Array.from({ length: 120 }, (_, index) => {
      const id = index + 1;
      return profile(id, { lastName: id > 80 ? "Target" : "Other", questionnaireCompletedAt: now - (200 - id) * day,
        isPersonalMatchmaking: id % 2 === 0, isVipWeekly: id % 3 === 0, photoUrl: id % 5 === 0 ? null : "photo" });
    });
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[85, now], [90, now], [95, now - 30 * day]]),
      activeDeliveredConnectionIds: new Set([95]), feedbackAttentionIds: new Set(profiles.filter(p => p.id % 4 === 0).map(p => p.id)), blockingIds: new Set([95]) });
    const expected = { ...emptyWaitingQueueSummary(), difficulty: 37 };
    for (const category of WAITING_QUEUE_CATEGORIES) {
      for (const page of [1, 2, 99]) {
        const result = selectWaitingQueueCategory(profiles, facts, { now, category, page, limit: 10, search: "  TARGET  ", sortOrder: "shortest" });
        expect(result.summary).toEqual(expected);
        expect(result.total).toBe(expected[summaryKey(category)]);
        expect(result.items.length).toBeLessThanOrEqual(10);
        expect(result.items.every(p => p.lastName === "Target")).toBe(true);
        if (page === 99) expect(result.items).toEqual([]);
      }
    }
    const global = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", limit: 10 });
    expect(global.total).toBe(117);
    expect(global.summary.difficulty).toBe(117);
    const first = selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty", limit: 10, search: "Target" });
    expect(ids(first)).toEqual([81, 82, 83, 84, 86, 87, 88, 89, 91, 92]);
  });

  it("never mutates input order, flags, private notes, accepted events, maps or sets", () => {
    const profiles = Object.freeze([Object.freeze(profile(3)), Object.freeze(profile(1)), Object.freeze(profile(2, { isVipWeekly: true }))]);
    const deliveries = Object.freeze([Object.freeze(delivery(1)), Object.freeze(delivery(2, now - 30 * day))]);
    const facts = evidence({ lastAcceptedDeliveryBySingle: buildLastAcceptedDeliveryBySingle(deliveries), activeDeliveredConnectionIds: new Set([2]), feedbackAttentionIds: new Set([1]), blockingIds: new Set([2]) });
    const snapshot = { profiles: JSON.stringify(profiles), deliveries: JSON.stringify(deliveries),
      last: [...facts.lastAcceptedDeliveryBySingle], active: [...facts.activeDeliveredConnectionIds], feedback: [...facts.feedbackAttentionIds], blocking: [...facts.blockingIds] };
    for (const category of WAITING_QUEUE_CATEGORIES) selectWaitingQueueCategory(profiles, facts, { category, now, sortOrder: "shortest" });
    expect(JSON.stringify(profiles)).toBe(snapshot.profiles);
    expect(JSON.stringify(deliveries)).toBe(snapshot.deliveries);
    expect([...facts.lastAcceptedDeliveryBySingle]).toEqual(snapshot.last);
    expect([...facts.activeDeliveredConnectionIds]).toEqual(snapshot.active);
    expect([...facts.feedbackAttentionIds]).toEqual(snapshot.feedback);
    expect([...facts.blockingIds]).toEqual(snapshot.blocking);
  });
});

describe("care queue delivery lifecycle (actual tRPC query, synthetic read-only DB)", () => {
  it("hides the two delivered recipients from all difficulty pages without clearing any of the 197 marks", async () => {
    const profiles = Array.from({ length: 197 }, (_, index) => profile(index + 1));
    const matchRows: ReturnType<typeof proposal>[] = [];
    const deliveries: DeliveryRow[] = [];
    const { read, update } = apiHarness(profiles, matchRows, deliveries);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 197, summary: { difficulty: 197 } });
    matchRows.push(proposal());
    deliveries.push(delivery(1), delivery(2));
    const after = await read({ category: "difficulty", limit: 100 });
    expect(after).toMatchObject({ total: 195, summary: { difficulty: 195, neverDelivered: 0, over14: 0, blocked: 0 } });
    expect(ids(after)).not.toContain(1);
    expect(ids(after)).not.toContain(2);
    const finalPage = await read({ category: "difficulty", page: 2, limit: 100 });
    expect(finalPage.items).toHaveLength(95);
    expect(ids(finalPage)).not.toContain(1);
    expect(ids(finalPage)).not.toContain(2);
    expect(ids(finalPage).slice(-2)).toEqual([196, 197]);
    const blocked = await read({ category: "blocked" });
    expect(ids(blocked)).toEqual([]);
    expect(blocksNewMatch(matchRows[0], now)).toBe(true);
    for (const category of WAITING_QUEUE_CATEGORIES) expect((await read({ category, page: 3, limit: 10 })).summary).toEqual(after.summary);
    expect(profiles[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 1" });
    expect(profiles[1]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 2" });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([1, 2])("hides delivered side %s and the active-proposal opposite side, then returns only eligible recipients", async successfulId => {
    const failedId = successfulId === 1 ? 2 : 1;
    const deliveries: DeliveryRow[] = [delivery(successfulId), { matchId: 10, singleId: failedId, status: "failed", acceptedAt: now }];
    const match = proposal();
    const profiles = [profile(1), profile(2)];
    const { read, update } = apiHarness(profiles, [match], deliveries);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, neverDelivered: 0, blocked: 0 } });
    match.returnedToPoolAt = now;
    const available = await read({ category: "difficulty" });
    expect(ids(available)).toEqual([failedId]);
    expect(available.summary).toMatchObject({ difficulty: 1, neverDelivered: 0, blocked: 0 });
    expect(available.items[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: `Private note ${failedId}`, lastMatchAt: null });
    vi.mocked(Date.now).mockReturnValue(now + 14 * day);
    expect(ids(await read({ category: "difficulty" }))).toEqual([failedId]);
    vi.mocked(Date.now).mockReturnValue(now + 14 * day + 1);
    const returned = await read({ category: "difficulty" });
    expect(ids(returned)).toEqual([failedId, successfulId]);
    expect(returned.items[1]).toMatchObject({ lastMatchAt: now, waitingFrom: now, isMatchingDifficult: true, matchingDifficultyNote: `Private note ${successfulId}` });
    expect(profiles.every(person => person.isMatchingDifficult)).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("does not infer delivery from creation, tokens or failed/pending attempts once the proposal is inactive", async () => {
    const { read } = apiHarness([profile(1), profile(2)], [proposal({ approvalExpiresAt: now - 1 })], [
      { matchId: 10, singleId: 1, status: "failed", acceptedAt: null },
      { matchId: 10, singleId: 2, status: "pending", acceptedAt: null },
    ]);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 2, summary: { difficulty: 2, neverDelivered: 0 } });
  });

  it("excludes active proposed recipients even when neither has an accepted delivery", async () => {
    const profiles = [profile(1), profile(2)];
    const match = proposal();
    const { read, update } = apiHarness(profiles, [match]);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, neverDelivered: 0, blocked: 0 } });
    expect(ids(await read({ category: "blocked" }))).toEqual([]);
    expect(blocksNewMatch(match, now)).toBe(true);
    match.approvalExpiresAt = now;
    expect(ids(await read({ category: "difficulty" }))).toEqual([1, 2]);
    expect(profiles.every(person => person.isMatchingDifficult)).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps successful retries idempotent while newly successful recipients remain hidden until available and overdue", async () => {
    const deliveries: DeliveryRow[] = [delivery(1)];
    const { read, update } = apiHarness([profile(1, { isVipWeekly: true }), profile(2, { isVipWeekly: true })], [proposal({ approvalExpiresAt: now - 1 })], deliveries);
    const first = await read({ category: "difficulty" });
    expect(ids(first)).toEqual([2]);
    deliveries.push(delivery(1), delivery(1, now - day), delivery(1));
    const retried = await read({ category: "difficulty" });
    expect(ids(retried)).toEqual(ids(first));
    expect(retried.summary).toEqual(first.summary);
    expect(ids(await read({ category: "vipWeekly" }))).toEqual([]);
    deliveries.push(delivery(2), delivery(2));
    const bothDelivered = await read({ category: "difficulty" });
    expect(bothDelivered).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, neverDelivered: 0 } });
    vi.mocked(Date.now).mockReturnValue(now + 14 * day + 1);
    const returned = await read({ category: "difficulty" });
    expect(ids(returned)).toEqual([1, 2]);
    const monitored = returned.items[0];
    expect(monitored).toMatchObject({ lastMatchAt: now, waitingFrom: now, waitingDays: 14, isMatchingDifficult: true, isVipWeekly: true, matchingDifficultyNote: "Private note 1" });
    // Earliest per-match history receipt differs from latest queue receipt.
    expect(monitored.matchHistory).toHaveLength(1);
    expect(monitored.matchHistory[0].sentAt).toBe(now - day);
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ["declined", { approvedByA: false, tokenAUsedAt: now - day }],
    ["expired", { approvalExpiresAt: now - 1 }],
    ["released", { status: "matched", approvedByA: true, approvedByB: true, returnedToPoolAt: now - 1 }],
    ["ended", { status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "ended" }],
  ])("a %s delivery returns to difficulty only strictly more than 14 days after acceptance", async (_label, closure) => {
    const acceptedAt = now - 3 * day;
    const { read } = apiHarness([profile(1), profile(2)], [proposal(closure)], [delivery(1, acceptedAt), delivery(2, acceptedAt)]);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 0 } });
    vi.mocked(Date.now).mockReturnValue(acceptedAt + 14 * day);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 0 } });
    vi.mocked(Date.now).mockReturnValue(acceptedAt + 14 * day + 1);
    const returned = await read({ category: "difficulty" });
    expect(ids(returned)).toEqual([1, 2]);
    expect(returned.summary).toMatchObject({ difficulty: 2, over14: 0 });
    expect(returned.items[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 1" });
  });

  it("excludes active old delivered connections until release; preserves saved VIP and personal markers", async () => {
    const match = proposal({ status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "dating", approvalExpiresAt: now - 29 * day });
    const profiles = [profile(1, { isPersonalMatchmaking: true, isVipWeekly: true }), profile(2)];
    const { read, update } = apiHarness(profiles, [match], [delivery(1, now - 30 * day), delivery(2, now - 30 * day)]);
    const active = await read({ category: "difficulty" });
    expect(active).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 0, blocked: 0 } });
    expect(ids(await read({ category: "blocked" }))).toEqual([]);
    expect(blocksNewMatch(match, now)).toBe(true);
    expect(ids(await read({ category: "personalMatchmaking" }))).toEqual([]);
    expect(ids(await read({ category: "vipWeekly" }))).toEqual([]);
    expect(profiles[0]).toMatchObject({ isPersonalMatchmaking: true, isVipWeekly: true });
    match.returnedToPoolAt = now;
    const released = await read({ category: "difficulty" });
    expect(ids(released)).toEqual([1, 2]);
    expect(released.summary).toMatchObject({ difficulty: 2, over14: 0, blocked: 0 });
    for (const recipient of released.items) expect(recipient).toMatchObject({ hasBlockingProposal: false, blockingMatchStatus: null });
    expect(profiles.every(person => person.isMatchingDifficult)).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("uses the latest actual accepted retry to measure waiting, never draft creation or an older send", async () => {
    const { read } = apiHarness([profile(1)], [proposal({ singleBId: 999, approvalExpiresAt: now - 1 })], [delivery(1, now - 30 * day), delivery(1, now - day, 11)]);
    const result = await read({ category: "difficulty" });
    expect(result).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 0 } });
    vi.mocked(Date.now).mockReturnValue(now + 13 * day);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 0 } });
    vi.mocked(Date.now).mockReturnValue(now + 13 * day + 1);
    const returned = await read({ category: "difficulty" });
    expect(returned).toMatchObject({ total: 1, summary: { difficulty: 1, over14: 0 } });
    expect(returned.items[0]).toMatchObject({ lastMatchAt: now - day, waitingFrom: now - day, waitingDays: 14, isMatchingDifficult: true, matchingDifficultyNote: "Private note 1" });
  });

  it("orders never-received first, then longest receipt wait with deterministic ties, before pagination", async () => {
    const profiles = [profile(8, { questionnaireCompletedAt: now }), profile(7, { questionnaireCompletedAt: now }), profile(6), profile(5), profile(4), profile(3)];
    const { read, update } = apiHarness(profiles, [proposal({ proposedAt: now - 30 * day, approvalExpiresAt: now - 1, singleAId: 3, singleBId: 4 })], [
      delivery(6, now - 30 * day, 16), delivery(5, now - 30 * day, 15),
      delivery(4, now - 20 * day, 14), delivery(3, now - 15 * day, 13),
    ]);
    const longest = await read({ category: "difficulty" });
    expect(ids(longest)).toEqual([7, 8, 5, 6, 4, 3]);
    expect(longest).toMatchObject({ total: 6, summary: { difficulty: 6, neverDelivered: 0, over14: 0 } });
    expect(longest.items.find((item: { id: number }) => item.id === 6)).toMatchObject({ lastMatchAt: now - 30 * day, waitingDays: 30 });
    expect(ids(await read({ category: "difficulty", sortOrder: "shortest" }))).toEqual([3, 4, 5, 6, 7, 8]);
    expect(await read({ category: "difficulty", page: 2, limit: 10 })).toMatchObject({ items: [], total: 6, summary: longest.summary });
    expect(ids(await read())).toEqual([]);
    expect(update).not.toHaveBeenCalled();
  });

  it("hides a recently delivered active connection without relaxing another-send gates", async () => {
    const marked = profile(1, { email: "a@example.test" });
    const candidate = profile(3, { email: "c@example.test", isMatchingDifficult: false });
    const { read, update } = apiHarness([marked, candidate], [proposal({ status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "dating" })], [delivery(1)]);
    const result = await read({ category: "difficulty" });
    expect(result).toMatchObject({ total: 0, items: [], summary: { difficulty: 0, over14: 1, blocked: 0 } });
    const blocked = await read({ category: "blocked" });
    expect(blocked.items).toEqual([]);
    // Visibility must never be used as sending authorization. The real policy
    // still blocks this connection independently of treatment categories.
    const active = proposal({ status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "dating" });
    expect(blocksNewMatch(active, now)).toBe(true);
    const blockers = new Set([active.singleAId, active.singleBId]);
    expect(canSuggestNewMatch(marked, candidate, blockers, new Set())).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
