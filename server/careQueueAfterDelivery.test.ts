import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, asc, eq, gt, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { completedPayments, feedbackFollowups, matchDeliveryEvents, matches, singles } from "../drizzle/schema";
import { router, teamProcedure } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { regularMatchingAccessSql } from "./regularMatchingEligibility";
import { blocksNewMatch } from "./unmatchedQueue";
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
  and, asc, eq, gt, inArray, isNotNull, sql, regularMatchingAccessSql,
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
    expect(result.summary).toMatchObject({ difficulty: 1, over14: 1, neverDelivered: 2 });
  });

  it.each([null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])("treats invalid provider acceptance %s as no valid delivery", acceptedAt => {
    const lastAcceptedDeliveryBySingle = buildLastAcceptedDeliveryBySingle([{ matchId: 10, singleId: 1, acceptedAt }]);
    expect(lastAcceptedDeliveryBySingle.size).toBe(0);
    const result = selectWaitingQueueCategory([profile(1, { questionnaireCompletedAt: now })], evidence({ lastAcceptedDeliveryBySingle }), { now, category: "difficulty" });
    expect(ids(result)).toEqual([1]);
    expect(result.summary).toMatchObject({ difficulty: 1, neverDelivered: 1, over14: 0 });
  });

  it.each([
    [cutoff - 1, 1], [cutoff, 0], [cutoff + 1, 0], [now, 0],
  ])("uses the same strict over14 boundary for accepted delivery %s", (acceptedAt, expectedTotal) => {
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[1, acceptedAt]]) });
    for (const category of ["difficulty", "over14"] as const) {
      const result = selectWaitingQueueCategory([profile(1)], facts, { now, category });
      expect(result.total).toBe(expectedTotal);
      expect(result.summary.difficulty).toBe(expectedTotal);
      expect(result.summary.over14).toBe(expectedTotal);
    }
  });

  it("excludes active delivered connections even with old delivery or missing date, without clearing staff markers", () => {
    const profiles = [profile(1), profile(2)];
    const facts = evidence({ activeDeliveredConnectionIds: new Set([1, 2]), lastAcceptedDeliveryBySingle: new Map([[1, now - 30 * day]]) });
    expect(selectWaitingQueueCategory(profiles, facts, { now, category: "difficulty" }).total).toBe(0);
    expect(profiles.every(person => person.isMatchingDifficult)).toBe(true);
    expect(profiles.map(person => person.matchingDifficultyNote)).toEqual(["Private note 1", "Private note 2"]);
  });

  it("retains VIP/personal monitoring, feedback, blockers and missing-photo flags after successful delivery", () => {
    const profiles = [profile(1, { isPersonalMatchmaking: true, isVipWeekly: true, isCoachingClient: true, isNotBasic: true, photoUrl: " " })];
    const before = evidence({ feedbackAttentionIds: new Set([1]), blockingIds: new Set([1]) });
    const after = evidence({ ...before, lastAcceptedDeliveryBySingle: new Map([[1, now]]), activeDeliveredConnectionIds: new Set([1]) });
    expect(selectWaitingQueueCategory(profiles, after, { now, category: "difficulty" }).total).toBe(0);
    for (const category of ["personalMatchmaking", "vipWeekly", "feedback", "missingPhoto", "blocked"] as const) {
      expect(ids(selectWaitingQueueCategory(profiles, after, { now, category }))).toEqual([1]);
      expect(selectWaitingQueueCategory(profiles, after, { now, category }).summary[summaryKey(category)])
        .toBe(selectWaitingQueueCategory(profiles, before, { now, category }).summary[summaryKey(category)]);
    }
  });

  it("counts all categories globally after name filtering and before pagination, with identical cross-tab summaries", () => {
    const profiles = Array.from({ length: 120 }, (_, index) => {
      const id = index + 1;
      return profile(id, { lastName: id > 80 ? "Target" : "Other", questionnaireCompletedAt: now - (200 - id) * day,
        isPersonalMatchmaking: id % 2 === 0, isVipWeekly: id % 3 === 0, photoUrl: id % 5 === 0 ? null : "photo" });
    });
    const facts = evidence({ lastAcceptedDeliveryBySingle: new Map([[85, now], [90, now], [95, now - 30 * day]]),
      activeDeliveredConnectionIds: new Set([95]), feedbackAttentionIds: new Set(profiles.filter(p => p.id % 4 === 0).map(p => p.id)), blockingIds: new Set([95]) });
    const expected = { over14: 37, neverDelivered: 37, fromFeedback: 10, difficulty: 37, personalMatchmaking: 20, vipWeekly: 14, missingPhoto: 8, blocked: 1 };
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
  it("reduces 197 marked profiles to 195 after a successful send to two recipients, without unmarking either", async () => {
    const profiles = Array.from({ length: 197 }, (_, index) => profile(index + 1));
    const deliveries: DeliveryRow[] = [];
    const { read, update } = apiHarness(profiles, [proposal()], deliveries);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 197, summary: { difficulty: 197 } });
    deliveries.push(delivery(1), delivery(2));
    const after = await read({ category: "difficulty", limit: 100 });
    expect(after).toMatchObject({ total: 195, summary: { difficulty: 195 } });
    expect(ids(after)).not.toContain(1);
    expect(ids(after)).not.toContain(2);
    for (const category of WAITING_QUEUE_CATEGORIES) expect((await read({ category, page: 3, limit: 10 })).summary).toEqual(after.summary);
    expect(profiles[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 1" });
    expect(profiles[1]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 2" });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([1, 2])("counts provider evidence per recipient: successful side %s leaves, failed opposite side remains", async successfulId => {
    const failedId = successfulId === 1 ? 2 : 1;
    const deliveries: DeliveryRow[] = [delivery(successfulId), { matchId: 10, singleId: failedId, status: "failed", acceptedAt: now }];
    const { read } = apiHarness([profile(1), profile(2)], [proposal()], deliveries);
    const result = await read({ category: "difficulty" });
    expect(ids(result)).toEqual([failedId]);
    expect(result.summary).toMatchObject({ difficulty: 1, neverDelivered: 1 });
    expect(result.items[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: `Private note ${failedId}`, lastMatchAt: null });
  });

  it("does not infer delivery from creation, tokens or failed/pending provider attempts", async () => {
    const { read } = apiHarness([profile(1), profile(2)], [proposal()], [
      { matchId: 10, singleId: 1, status: "failed", acceptedAt: null },
      { matchId: 10, singleId: 2, status: "pending", acceptedAt: null },
    ]);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 2, summary: { difficulty: 2, neverDelivered: 2 } });
  });

  it("keeps repeated successful sends/retries idempotent and removes only the newly successful recipient", async () => {
    const deliveries: DeliveryRow[] = [delivery(1)];
    const { read } = apiHarness([profile(1), profile(2)], [proposal()], deliveries);
    const first = await read({ category: "difficulty" });
    expect(ids(first)).toEqual([2]);
    deliveries.push(delivery(1), delivery(1, now - day), delivery(1));
    expect(await read({ category: "difficulty" })).toEqual(first);
    deliveries.push(delivery(2), delivery(2));
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, summary: { difficulty: 0, neverDelivered: 0 } });
  });

  it.each([
    ["declined", { approvedByA: false, tokenAUsedAt: now - day }],
    ["expired", { approvalExpiresAt: now - 1 }],
    ["released", { status: "matched", approvedByA: true, approvedByB: true, returnedToPoolAt: now - 1 }],
    ["ended", { status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "ended" }],
  ])("a %s delivery remains outside difficulty until strictly after 14 days", async (_label, closure) => {
    const acceptedAt = now - 3 * day;
    const { read } = apiHarness([profile(1), profile(2)], [proposal(closure)], [delivery(1, acceptedAt), delivery(2, acceptedAt)]);
    expect(await read({ category: "difficulty" })).toMatchObject({ total: 0, summary: { difficulty: 0, over14: 0 } });
    vi.mocked(Date.now).mockReturnValue(acceptedAt + 14 * day);
    expect((await read({ category: "difficulty" })).total).toBe(0);
    vi.mocked(Date.now).mockReturnValue(acceptedAt + 14 * day + 1);
    const returned = await read({ category: "difficulty" });
    expect(ids(returned)).toEqual([1, 2]);
    expect(returned.summary).toMatchObject({ difficulty: 2, over14: 2 });
    expect(returned.items[0]).toMatchObject({ isMatchingDifficult: true, matchingDifficultyNote: "Private note 1" });
  });

  it("keeps an active old delivered connection absent until release; preserves VIP and personal monitoring", async () => {
    const match = proposal({ status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "dating", approvalExpiresAt: now - 29 * day });
    const profiles = [profile(1, { isPersonalMatchmaking: true, isVipWeekly: true }), profile(2)];
    const { read } = apiHarness(profiles, [match], [delivery(1, now - 30 * day), delivery(2, now - 30 * day)]);
    expect((await read({ category: "difficulty" })).total).toBe(0);
    expect(ids(await read({ category: "personalMatchmaking" }))).toEqual([1]);
    expect(ids(await read({ category: "vipWeekly" }))).toEqual([1]);
    match.returnedToPoolAt = now;
    expect(ids(await read({ category: "difficulty" }))).toEqual([1, 2]);
  });

  it("uses the latest accepted retry rather than an older delivery to start the next 14-day wait", async () => {
    const { read } = apiHarness([profile(1)], [proposal({ singleBId: 999, approvalExpiresAt: now - 1 })], [delivery(1, now - 30 * day), delivery(1, now - day, 11)]);
    expect((await read({ category: "difficulty" })).total).toBe(0);
    vi.mocked(Date.now).mockReturnValue(now + 13 * day);
    expect((await read({ category: "difficulty" })).total).toBe(0);
    vi.mocked(Date.now).mockReturnValue(now + 13 * day + 1);
    expect(ids(await read({ category: "difficulty" }))).toEqual([1]);
  });
});
