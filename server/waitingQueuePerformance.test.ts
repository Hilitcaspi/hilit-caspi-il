import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, asc, eq, getTableColumns, getTableName, gt, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { completedPayments, feedbackFollowups, matchDeliveryEvents, matches, singles } from "../drizzle/schema";
import { router, teamProcedure } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { hasRegularMatchingAccess, regularMatchingAccessSql } from "./regularMatchingEligibility";
import { blocksNewMatch } from "./unmatchedQueue";
import { getMatchAvailability } from "../shared/matchAvailability";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import {
  buildLastAcceptedDeliveryBySingle, buildRecipientMatchHistory, getWaitingFrom,
  normalizeQueueEmail, UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
} from "../shared/unmatchedQueuePresentation";
import {
  WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary, selectWaitingQueueCategory,
} from "../shared/waitingQueueCategories";

// Vite 5 does not recognize node:sqlite yet; Node 22+ loads its native module.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

// Execute only the production procedure: never load routers.ts or real DB/providers.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let queueProcedure: string | undefined;
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === "getSinglesWithoutMatches") queueProcedure = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
if (!queueProcedure) throw new Error("Production queue procedure missing");
const getDb = vi.fn();
const availability = vi.fn(getMatchAvailability);
const history = vi.fn(buildRecipientMatchHistory);
const dependencies = {
  router, teamProcedure, z, TRPCError, getDb, singles, matches, matchDeliveryEvents,
  feedbackFollowups, completedPayments, and, asc, eq, gt, inArray, isNotNull, or, sql,
  regularMatchingAccessSql, blocksNewMatch, getMatchAvailability: availability,
  wasMatchProposalSent, buildLastAcceptedDeliveryBySingle, buildRecipientMatchHistory: history,
  getWaitingFrom, normalizeQueueEmail, UNMATCHED_QUEUE_HISTORY_DISCLAIMER,
  WAITING_QUEUE_CATEGORIES, emptyWaitingQueueSummary, selectWaitingQueueCategory,
};
const compiled = ts.transpileModule(`const testRouter = router({getSinglesWithoutMatches: ${queueProcedure}});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
const context = (role: "admin" | "team" | "user" | null = "admin") => ({
  user: role === "admin" || role === "user" ? { id: 1, role } : null,
  teamMember: role === "team" ? { id: 2, role: "admin" } : null,
  req: { headers: {} }, res: {},
}) as TrpcContext;
const day = 86_400_000;
const now = 1_800_000_000_000;
const dialect = new MySqlDialect();
type Row = Record<string, any>;
type Fixture = { profiles: Row[]; matchRows: Row[]; deliveries: Row[]; feedback: Row[]; payments: Row[] };
const person = (id: number, extra: Row = {}): Row => ({
  id, firstName: "Synthetic", lastName: "Target", email: `person${id}@example.test`,
  photoUrl: "synthetic-photo", createdAt: now - 40 * day, questionnaireCompletedAt: now - 40 * day,
  isActive: true, isPaid: true, isSeed: false, consentMatchmaking: true, consentDataSharing: true,
  isMatchingDifficult: false, matchingDifficultyNote: `Private synthetic note ${id}`,
  isPersonalMatchmaking: false, isVipWeekly: false, isCoachingClient: false, isNotBasic: false, ...extra,
});
const match = (id: number, a: number, b: number, extra: Row = {}): Row => ({
  id, singleAId: a, singleBId: b, status: "proposed", score: 80,
  proposedAt: now - day, approvalExpiresAt: now + day,
  ownerApprovedAt: now - day, approvedByA: false, approvedByB: false,
  // Deliberately large, unused field: projection must actually omit it.
  scoreBreakdown: "synthetic".repeat(2_000), ...extra,
});
const receipt = (matchId: number, singleId: number, acceptedAt: number | null, status = "accepted"): Row => ({ matchId, singleId, acceptedAt, status });
function fixture(): Fixture {
  const profiles = Array.from({ length: 93 }, (_, i) => person(i + 1, {
    isMatchingDifficult: i + 1 > 50 && i % 2 === 0,
    lastName: i % 4 === 0 ? "Other" : "Target", questionnaireCompletedAt: now - (90 - i % 70) * day,
    isPersonalMatchmaking: i % 2 === 0, isVipWeekly: i % 3 === 0,
    isCoachingClient: i % 7 === 0, isNotBasic: i % 9 === 0,
    photoUrl: i % 5 === 0 ? " " : "synthetic-photo",
  }));
  profiles.push(person(201, { isActive: false }), person(202, { isPaid: false }), person(203, { isSeed: true }),
    person(204, { questionnaireCompletedAt: null }), person(205, { consentDataSharing: false }));
  const matchRows = [
    match(1, 1, 2), match(2, 3, 4, { status: "matched", approvedByA: true, approvedByB: true }),
    match(3, 3, 5), // Last blocker wins, exactly as before.
    match(4, 6, 7, { returnedToPoolAt: now }),
    match(5, 8, 9, { matchDetailStatus: "ended", status: "matched" }),
    match(6, 10, 11, { approvalExpiresAt: now }),
    match(7, 12, 13, { tokenAUsedAt: now - day }),
    match(8, 14, 15, { ownerApprovedAt: null, proposedAt: null, approvalExpiresAt: null, singleAConsentAt: now - 5 * day }),
    match(9, 16, 17, { autoExplanation: "[BOOST] synthetic", approvalExpiresAt: now - 1 }),
    match(10, 18, 19, { notes: "[BOOST_SENT] synthetic", approvalExpiresAt: now - 1 }),
    match(11, 20, 21, { ownerApprovedAt: null, approvalExpiresAt: null, proposedAt: null, singleAToken: "synthetic-token" }),
    match(12, 22, 23, { ownerApprovedAt: null, matchedAt: now - 30 * day }),
    match(13, 24, 25, { ownerApprovedAt: null, contactRevealedAt: now - day }),
    match(14, 26, 27, { ownerApprovedAt: null, emailRetriedAt: now - day }),
    match(15, 28, 29, { ownerApprovedAt: null, waSentAt: now - day }),
    match(16, 30, 31, { ownerApprovedAt: null, notes: "נשלחה בעבר" }),
    match(17, 32, 999, { emailAOpenedAt: now - 25 * day, tokenBUsedAt: now - day, approvalExpiresAt: now - 1 }),
    match(18, 33, 998, { singleBConsentAt: now - 3 * day, approvalExpiresAt: now - 1 }),
    match(19, 34, 35, { approvalExpiresAt: now - 1, emailAOpenedAt: now - 22 * day, emailBOpenedAt: now - 23 * day,
      tokenAUsedAt: now - 24 * day, tokenBUsedAt: now - 25 * day, singleAConsentAt: now - 26 * day, singleBConsentAt: now - 27 * day }),
    match(20, 36, 37, { ownerApprovedAt: null, approvalTokenB: "synthetic-b" }),
    match(21, 38, 39, { ownerApprovedAt: null, singleBToken: "synthetic-b" }),
    match(22, 40, 41, { ownerApprovedAt: null, approvedByB: true }),
    match(23, 42, 43, { ownerApprovedAt: null, approvalTokenA: "synthetic-a" }),
  ];
  for (let i = 0; i < 200; i++) matchRows.push(match(1_000 + i, 2_000 + i, 3_000 + i));
  const deliveries = [
    receipt(1, 1, now - day), receipt(1, 2, now, "failed"), receipt(2, 3, now - 30 * day),
    receipt(4, 6, now - 14 * day), receipt(4, 7, now - 14 * day - 1), receipt(5, 8, now - 14 * day + 1),
    receipt(6, 10, now - 30 * day), receipt(6, 10, now - 20 * day), receipt(6, 10, now - 20 * day),
    receipt(9, 16, now - 30 * day), receipt(10, 18, now - 30 * day), receipt(11, 20, null),
    receipt(12, 22, now - 30 * day), receipt(17, 32, now - 20 * day),
    receipt(18, 33, now, "pending"), receipt(19, 34, 0), receipt(19, 35, now - 26 * day),
    receipt(7_777, 90, now - 5 * day), // Latest waiting evidence need not have a surviving match.
  ];
  const feedback = profiles.filter(p => p.id % 6 === 0).map(p => ({ singleId: p.id, needsMatchmakingAttention: true, status: "open" }));
  feedback.push({ singleId: 7, needsMatchmakingAttention: false, status: "open" }, { singleId: 9, needsMatchmakingAttention: true, status: "closed" });
  return { profiles, matchRows, deliveries, feedback, payments: [
    { email: " PERSON10@EXAMPLE.TEST ", paidAt: now - 90 * day, product: "database", amountSource: "grow", amountAgorot: 200 },
    { email: "person10@example.test", paidAt: now - 80 * day, product: "database", amountSource: "grow", amountAgorot: 200 },
    { email: "person10@example.test", paidAt: now - 100 * day, product: "database", amountSource: "external", amountAgorot: 200 },
  ] };
}

const syntheticDatabases: InstanceType<typeof DatabaseSync>[] = [];
function harness(data: Fixture, failTable?: unknown) {
  const queries: Array<{ table: unknown; projection?: Row; predicate?: SQL; ordering?: SQL[]; rowsRead?: number; bytesRead?: number }> = [];
  const writes = vi.fn(() => { throw new Error("Queue is read-only"); });
  const tables = new Map<unknown, Row[]>([[singles, data.profiles], [matches, data.matchRows], [matchDeliveryEvents, data.deliveries], [feedbackFollowups, data.feedback], [completedPayments, data.payments]]);
  // Execute the REAL Drizzle-generated predicates, including their grouping,
  // parameters and SQL null semantics. No table-specific predicate shortcuts or
  // shared eligibility/filter functions decide what the synthetic DB returns.
  // Only an in-memory fixture database is opened; no production DB is imported.
  const engine = new DatabaseSync(":memory:");
  syntheticDatabases.push(engine);
  const binding = (value: any) => value == null ? null : typeof value === "boolean" ? Number(value) : value;
  for (const [table, rows] of tables) {
    const name = getTableName(table as typeof singles);
    const columns = Object.entries(getTableColumns(table as typeof singles));
    engine.exec(`CREATE TABLE \`${name}\` (\`__fixtureRow\` INTEGER PRIMARY KEY, ${columns.map(([, column]) => `\`${column.name}\``).join(", ")})`);
    const insert = engine.prepare(`INSERT INTO \`${name}\` VALUES (${Array(columns.length + 1).fill("?").join(", ")})`);
    rows.forEach((row, index) => insert.run(index, ...columns.map(([property]) => binding(row[property]))));
  }
  const db = {
    update: writes, insert: writes, delete: writes,
    select: vi.fn((projection?: Row) => {
      const query: typeof queries[number] = { table: undefined, projection };
      const result = () => {
        if (query.table === failTable) throw new Error("Synthetic evidence read failure");
        const tableRows = tables.get(query.table);
        if (!tableRows) throw new Error("Unknown synthetic query table");
        const predicate = query.predicate ? dialect.sqlToQuery(query.predicate) : undefined;
        const order = query.ordering?.map(expression => dialect.sqlToQuery(expression));
        const statement = engine.prepare(`SELECT \`__fixtureRow\` FROM \`${getTableName(query.table as typeof singles)}\`${predicate ? ` WHERE ${predicate.sql}` : ""}${order?.length ? ` ORDER BY ${order.map(part => part.sql).join(", ")}` : ""}`);
        const selected = statement.all(...(predicate?.params ?? []).map(binding), ...(order?.flatMap(part => part.params) ?? []).map(binding));
        const rows = selected.map(row => tableRows[Number(row.__fixtureRow)]);
        const columns = getTableColumns(query.table as typeof singles);
        const projected = rows.map(row => projection ? Object.fromEntries(Object.entries(projection).map(([key, column]) => {
          const property = Object.entries(columns).find(([, value]) => value === column)?.[0];
          if (!property) throw new Error(`Unknown synthetic projection column ${key}`);
          return [key, row[property]];
        })) : { ...row });
        query.rowsRead = projected.length;
        query.bytesRead = Buffer.byteLength(JSON.stringify(projected));
        return projected;
      };
      const chain: any = {
        from: (table: unknown) => { query.table = table; queries.push(query); return chain; },
        where: (predicate: SQL) => { query.predicate = predicate; return chain; },
        orderBy: (...ordering: SQL[]) => { query.ordering = ordering; return chain; },
        then: (resolve: (rows: Row[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve().then(result).then(resolve, reject),
      };
      return chain;
    }),
  };
  getDb.mockResolvedValue(db);
  vi.spyOn(Date, "now").mockReturnValue(now);
  return { queries, writes, read: (input?: Row, role: Parameters<typeof context>[0] = "admin") => testRouter.createCaller(context(role)).getSinglesWithoutMatches(input) };
}

// Frozen pre-optimization data processing, preserving full-row scans/decorations.
// It uses the unchanged shared policies, but not the new route's fused loop.
function legacyResult(data: Fixture, input: Row = {}) {
  const allSingles = data.profiles.filter(p => hasRegularMatchingAccess(p) && p.questionnaireCompletedAt != null);
  const accepted = data.deliveries.filter(row => row.status === "accepted");
  const feedbackIds = new Set(data.feedback.filter(row => row.needsMatchmakingAttention && ["open", "in_progress", "waiting_customer"].includes(row.status) && row.singleId != null).map(row => Number(row.singleId)).filter(Boolean));
  const decorate = (m: Row): Row & { proposalSource: "boost" | "regular" } => ({ ...m, proposalSource: String(m.autoExplanation || "").startsWith("[BOOST]") || String(m.notes || "").startsWith("[BOOST_SENT]") ? "boost" : "regular" });
  const allHistory = data.matchRows.map(decorate);
  const sent = data.matchRows.filter(wasMatchProposalSent).map(decorate);
  const blockingIds = new Set<number>();
  const blockerStatus = new Map<number, string>();
  for (const m of data.matchRows) {
    if (!blocksNewMatch(m as any, now)) continue;
    blockingIds.add(m.singleAId); blockingIds.add(m.singleBId);
    const status = getMatchAvailability(m as any, now).reason === "active_connection" ? "matched" : "proposed";
    blockerStatus.set(m.singleAId, status); blockerStatus.set(m.singleBId, status);
  }
  const acceptedPairs = new Set(accepted.map(row => `${row.matchId}:${row.singleId}`));
  const last = buildLastAcceptedDeliveryBySingle(accepted as any);
  const activeDeliveredConnectionIds = new Set<number>();
  for (const m of sent) for (const id of [m.singleAId, m.singleBId]) {
    if (acceptedPairs.has(`${m.id}:${id}`) && blocksNewMatch(m as any, now)) activeDeliveredConnectionIds.add(id);
  }
  const page = input.page ?? 1;
  const limit = input.limit ?? 40;
  const queue = selectWaitingQueueCategory(allSingles as any, { lastAcceptedDeliveryBySingle: last, activeDeliveredConnectionIds, feedbackAttentionIds: feedbackIds, blockingIds }, { ...input, now, page, limit });
  const recipients = new Set<number>(queue.items.map((p: any) => p.id));
  const opponents = new Map(data.profiles.map(p => [Number(p.id), { id: Number(p.id), firstName: p.firstName, lastName: p.lastName, photoUrl: p.photoUrl }]));
  const histories = buildRecipientMatchHistory(allHistory as any, accepted as any, opponents, recipients);
  const purchased = new Map<string, number>();
  for (const payment of data.payments) {
    if (payment.product !== "database" || payment.amountSource !== "grow" || payment.amountAgorot <= 100) continue;
    const email = normalizeQueueEmail(payment.email);
    const paidAt = Number(payment.paidAt || 0);
    if (email && paidAt && (!purchased.get(email) || paidAt < purchased.get(email)!)) purchased.set(email, paidAt);
  }
  const fields = ["id", "firstName", "lastName", "gender", "age", "city", "dnaType", "photoUrl", "subscriptionStartedAt", "seekingGender", "questionnaireCompletedAt", "isCoachingClient", "isNotBasic", "isMatchingDifficult", "matchingDifficultyNote", "isPersonalMatchmaking", "personalMatchmakingStartedAt", "isVipWeekly", "vipWeeklyStartedAt", "createdAt"];
  const items = queue.items.map((s: any) => {
    const waitingFrom = getWaitingFrom(s, last, now);
    return {
      ...Object.fromEntries(fields.map(key => [key, s[key]])), subscriptionEnd: s.subscriptionRenewsAt,
      waitingFrom, waitingDays: Math.max(0, Math.floor((now - waitingFrom) / day)),
      lastMatchAt: last.get(s.id) ?? null, feedbackNeedsMatchmaking: feedbackIds.has(s.id),
      hasBlockingProposal: blockingIds.has(s.id), blockingMatchStatus: blockerStatus.get(s.id) ?? null,
      databasePurchasedAt: purchased.get(normalizeQueueEmail(s.email) || "") ?? null,
      matchHistory: histories.get(s.id) ?? [], suggestions: [],
    };
  });
  return { items, total: queue.total, page, limit, historyDisclaimer: UNMATCHED_QUEUE_HISTORY_DISCLAIMER, summary: queue.summary };
}

afterEach(() => { syntheticDatabases.splice(0).forEach(engine => engine.close()); vi.restoreAllMocks(); getDb.mockReset(); availability.mockClear(); history.mockClear(); });

describe("waiting queue performance: real route, strict synthetic Drizzle SQL", () => {
  it.each(WAITING_QUEUE_CATEGORIES)("is byte-for-byte result-equivalent for %s, both sort orders, search and every page", async category => {
    const data = fixture();
    const snapshot = structuredClone(data);
    const { read, writes } = harness(data);
    for (const search of [undefined, "  TARGET  ", "not present"]) for (const sortOrder of ["longest", "shortest"]) for (const page of [1, 2, 3, 10]) {
      const input = { category, search, sortOrder, page, limit: 10 };
      expect(await read(input)).toEqual(legacyResult(data, input));
    }
    expect(data).toEqual(snapshot);
    expect(writes).not.toHaveBeenCalled();
  });

  it.each([10, 17, 40, 100])("isolates marked IDs before counts/sort/all pages in the actual route at limit %s", async limit => {
    const profiles = Array.from({ length: 150 }, (_, index) => {
      const id = 150 - index;
      return person(id, { isMatchingDifficult: id % 2 === 0, lastName: id % 5 === 0 ? "Other" : "Target",
        questionnaireCompletedAt: now - (160 - id) * day, photoUrl: null, isPersonalMatchmaking: true, isVipWeekly: true });
    });
    const regularIds = Array.from({ length: 150 }, (_, i) => i + 1).filter(id => id % 2 !== 0 && id % 5 !== 0);
    const difficultIds = Array.from({ length: 150 }, (_, i) => i + 1).filter(id => id % 2 === 0 && id % 5 !== 0);
    const data: Fixture = { profiles,
      matchRows: profiles.filter(p => !p.isMatchingDifficult).map(p => match(p.id, p.id, 999)), deliveries: [],
      feedback: profiles.map(p => ({ singleId: p.id, needsMatchmakingAttention: true, status: "open" })), payments: [] };
    const snapshot = structuredClone(data);
    const { read, writes } = harness(data);
    const expected = { over14: 58, neverDelivered: 60, fromFeedback: 60, missingPhoto: 60, blocked: 60, difficulty: 60, personalMatchmaking: 60, vipWeekly: 60 };
    for (const sortOrder of ["longest", "shortest"]) for (const category of WAITING_QUEUE_CATEGORIES) {
      let ordered = category === "difficulty" ? difficultIds : category === "over14" ? regularIds.filter(id => id < 146) : regularIds;
      if (sortOrder === "shortest") ordered = [...ordered].reverse();
      const collected: number[] = [];
      for (let page = 1; page <= Math.ceil(ordered.length / limit) + 1; page++) {
        const result = await read({ category, search: "  TARGET  ", sortOrder, limit, page });
        expect(result.summary).toEqual(expected);
        expect(result.total).toBe(expected[category === "feedback" ? "fromFeedback" : category]);
        expect(result.items.map((p: Row) => p.id)).toEqual(ordered.slice((page - 1) * limit, page * limit));
        expect(result.items.every((p: Row) => p.lastName === "Target" && p.isMatchingDifficult === (category === "difficulty"))).toBe(true);
        collected.push(...result.items.map((p: Row) => p.id));
      }
      expect(collected).toEqual(ordered);
      expect(new Set(collected).size).toBe(ordered.length);
    }
    const global = await read({ category: "difficulty", limit: 100 });
    expect(global.summary).toEqual({ over14: 73, neverDelivered: 75, fromFeedback: 75, missingPhoto: 75, blocked: 75, difficulty: 75, personalMatchmaking: 75, vipWeekly: 75 });
    const noName = await read({ category: "difficulty", search: "not present", limit });
    expect(noName).toMatchObject({ total: 0, items: [], summary: emptyWaitingQueueSummary() });
    expect(data).toEqual(snapshot);
    expect(writes).not.toHaveBeenCalled();
  });

  it("projects every declared delivery/availability/history field and omits unrelated large/admin fields", async () => {
    const { read, queries } = harness(fixture());
    await read();
    const projection = queries.find(query => query.table === matches)?.projection;
    expect(projection).toBeDefined();
    const required = new Set<string>();
    for (const [file, aliases] of [
      ["../shared/matchDelivery.ts", ["MatchDeliveryEvidence"]],
      ["../shared/matchLifecycle.ts", ["MatchLifecycleLike"]],
      ["../shared/matchAvailability.ts", ["MatchAvailabilityMatch"]],
      ["../shared/unmatchedQueuePresentation.ts", ["QueueHistoryMatch"]],
    ] as const) {
      const source = ts.createSourceFile(file, readFileSync(new URL(file, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
      for (const statement of source.statements) if (ts.isTypeAliasDeclaration(statement) && (aliases as readonly string[]).includes(statement.name.text)) {
        const collect = (node: ts.Node) => {
          if (ts.isPropertySignature(node)) required.add(node.name.getText(source));
          ts.forEachChild(node, collect);
        };
        collect(statement.type);
      }
    }
    required.delete("proposalSource"); // Derived from the two source-marker fields.
    required.add("notes"); required.add("autoExplanation");
    for (const field of required) expect(projection, `required match field ${field}`).toHaveProperty(field, getTableColumns(matches)[field as keyof typeof matches.$inferSelect]);
    expect(Object.keys(projection!)).toHaveLength(required.size);
    for (const field of ["scoreBreakdown", "ownerApprovalToken", "createdAt", "updatedAt", "followUpSentAt", "singleAConsent", "singleBConsent"]) expect(projection).not.toHaveProperty(field);
    const query = queries.find(query => query.table === matches)!;
    const predicate = dialect.sqlToQuery(query.predicate!);
    expect(predicate.sql).toBe("(`matches`.`singleAId` in (" + Array(93).fill("?").join(", ") + ") or `matches`.`singleBId` in (" + Array(93).fill("?").join(", ") + "))");
    expect(predicate.params).toEqual([...Array.from({ length: 93 }, (_, i) => i + 1), ...Array.from({ length: 93 }, (_, i) => i + 1)]);
    expect(query.ordering).toBeUndefined(); // Retain the existing blocker iteration order.
  });

  it("evaluates availability only for eligible-pool history and decorates only current recipients", async () => {
    const data = fixture();
    const { read } = harness(data);
    const result = await read({ category: "neverDelivered", page: 2, limit: 10 });
    const eligibleIds = new Set(data.profiles.filter(p => hasRegularMatchingAccess(p) && p.questionnaireCompletedAt != null).map(p => p.id));
    expect(availability).toHaveBeenCalledTimes(data.matchRows.filter(m => eligibleIds.has(m.singleAId) || eligibleIds.has(m.singleBId)).length);
    const recipients = new Set(result.items.map((p: any) => p.id));
    const expected = data.matchRows.filter(m => recipients.has(m.singleAId) || recipients.has(m.singleBId));
    expect(history.mock.calls[0][0].map(m => m.id)).toEqual(expected.map(m => m.id));
    expect(expected.length).toBeLessThan(data.matchRows.length);
    expect(await read({ category: "neverDelivered", page: 99, limit: 10 })).toEqual(legacyResult(data, { category: "neverDelivered", page: 99, limit: 10 }));
    expect(history.mock.calls[1][0]).toEqual([]);
  });

  it("cuts unrelated rows and transferred bytes without changing even off-page category counts", async () => {
    const data = fixture();
    for (let i = 0; i < 1_000; i++) {
      data.matchRows.push(match(10_000 + i, 20_000 + i, 30_000 + i, { notes: "unrelated synthetic history ".repeat(200) }));
      data.deliveries.push(receipt(10_000 + i, 20_000 + i, now - day));
      data.feedback.push({ singleId: 20_000 + i, needsMatchmakingAttention: true, status: "open" });
    }
    const { read, queries } = harness(data);
    const input = { category: "over14", limit: 10, page: 3 };
    expect(await read(input)).toEqual(legacyResult(data, input));
    const matchRead = queries.find(q => q.table === matches)!;
    const deliveryRead = queries.find(q => q.table === matchDeliveryEvents)!;
    const feedbackRead = queries.find(q => q.table === feedbackFollowups)!;
    const projectedLegacy = data.matchRows.map(row => Object.fromEntries(Object.keys(matchRead.projection!).map(key => [key, row[key]])));
    const legacyBytes = Buffer.byteLength(JSON.stringify(projectedLegacy));
    const legacyAcceptedCount = data.deliveries.filter(row => row.status === "accepted").length;
    expect(matchRead.rowsRead).toBe(23);
    expect(availability).toHaveBeenCalledTimes(23);
    expect(matchRead.bytesRead! / legacyBytes).toBeLessThan(0.01);
    expect(deliveryRead.rowsRead! / legacyAcceptedCount).toBeLessThan(0.02);
    expect(feedbackRead.rowsRead).toBeLessThan(20);
    console.info("Synthetic care-queue SQL work (not production latency):", JSON.stringify({
      matchesBefore: data.matchRows.length, matchesAfter: matchRead.rowsRead,
      matchBytesBefore: legacyBytes, matchBytesAfter: matchRead.bytesRead,
      acceptedDeliveriesBefore: legacyAcceptedCount, acceptedDeliveriesAfter: deliveryRead.rowsRead,
    }));
  });

  it("retains either-side eligible history, including pending legacy evidence and inactive opponents", async () => {
    const data = fixture();
    data.matchRows.push(
      match(901, 201, 40, { status: "matched", matchedAt: now - 30 * day }),
      match(902, 202, 44, { status: "pending", ownerApprovedAt: null, singleBConsentAt: now - 24 * day, notes: "[BOOST_SENT] legacy" }),
      match(903, 201, 202, { status: "matched" }),
    );
    data.deliveries.push(receipt(901, 40, now - 30 * day), receipt(901, 201, now), receipt(903, 201, now));
    const { read } = harness(data);
    for (const category of WAITING_QUEUE_CATEGORIES) {
      const input = { category, limit: 100 };
      expect(await read(input)).toEqual(legacyResult(data, input));
    }
    const all = await read({ category: "over14", limit: 100 });
    expect(all.items.find((p: any) => p.id === 44).matchHistory).toContainEqual(expect.objectContaining({ matchId: 902, sentAt: now - 24 * day, sourceLabel: "התאמת Boost" }));
    const blocked = await read({ category: "blocked", limit: 100 });
    expect(blocked.items.find((p: any) => p.id === 40)).toMatchObject({ lastMatchAt: now - 30 * day, hasBlockingProposal: true, blockingMatchStatus: "matched", matchHistory: [expect.objectContaining({ matchId: 901, opponentName: "Synthetic Target" })] });
  });

  it("keeps orphan deliveries and accepted-without-date blockers strictly recipient-specific", async () => {
    const data: Fixture = { profiles: [person(1), person(2)], matchRows: [match(1, 1, 2)],
      deliveries: [receipt(1, 1, null), receipt(1, 2, now, "failed"), receipt(99_999, 2, now - 14 * day)], feedback: [], payments: [] };
    const { read, queries } = harness(data);
    const input = { category: "over14", limit: 10 };
    const result = await read(input);
    expect(result).toEqual(legacyResult(data, input));
    expect(result.summary).toMatchObject({ over14: 0, neverDelivered: 1, blocked: 2 });
    const deliveryQuery = dialect.sqlToQuery(queries.find(q => q.table === matchDeliveryEvents)!.predicate!);
    expect(deliveryQuery.sql).toBe("(`match_delivery_events`.`status` = ? and `match_delivery_events`.`singleId` in (?, ?))");
    expect(deliveryQuery.params).toEqual(["accepted", 1, 2]);
    expect(deliveryQuery.sql).not.toContain("matchId"); // Orphan receipts still control waiting dates.
    const blocked = await read({ category: "blocked", limit: 10 });
    expect(blocked.items.find((p: any) => p.id === 1)).toMatchObject({ lastMatchAt: null, matchHistory: [] });
    expect(blocked.items.find((p: any) => p.id === 2).lastMatchAt).toBe(now - 14 * day);
  });

  it("keeps the strict 14-day boundary in the actual route after SQL scoping", async () => {
    const data: Fixture = { profiles: [person(1), person(2), person(3), person(4, { isMatchingDifficult: true }), person(5, { isMatchingDifficult: true }), person(6, { isMatchingDifficult: true })], matchRows: [],
      deliveries: [receipt(901, 1, now - 14 * day - 1), receipt(902, 2, now - 14 * day), receipt(903, 3, now - 14 * day + 1), receipt(904, 4, now - 14 * day - 1), receipt(905, 5, now - 14 * day), receipt(906, 6, now - 14 * day + 1)], feedback: [], payments: [] };
    const { read } = harness(data);
    for (const category of ["over14", "difficulty"]) {
      const input = { category, limit: 10 };
      expect(await read(input)).toEqual(legacyResult(data, input));
      expect((await read(input)).items.map((p: any) => p.id)).toEqual(category === "difficulty" ? [4] : [1]);
    }
  });

  it("reads no history/delivery/feedback tables when the eligible base is empty", async () => {
    const data = fixture();
    data.profiles = data.profiles.filter(p => p.id > 200);
    const { read, queries, writes } = harness(data);
    const input = { category: "over14", page: 3, limit: 10 };
    expect(await read(input)).toEqual(legacyResult(data, input));
    expect(queries).toHaveLength(1);
    expect(queries[0].table).toBe(singles);
    expect(availability).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it.each([matches, matchDeliveryEvents, feedbackFollowups])("fails closed if an eligible-base evidence read fails (%s)", async table => {
    const { read, writes } = harness(fixture(), table);
    await expect(read()).rejects.toThrow("Synthetic evidence read failure");
    expect(writes).not.toHaveBeenCalled();
  });

  it("preserves partial delivery, legacy personal evidence, retry dates, source labels and last-blocker status", async () => {
    const data = fixture();
    const { read } = harness(data);
    const result = await read({ category: "personalMatchmaking", limit: 100 });
    expect(result).toEqual(legacyResult(data, { category: "personalMatchmaking", limit: 100 }));
    const item = (id: number) => result.items.find((p: any) => p.id === id);
    expect(item(3).blockingMatchStatus).toBe("proposed");
    expect(item(15).matchHistory).toEqual([]); // Opposite-side consent cannot imply receipt.
    expect(item(17).matchHistory).toEqual([]); // Opposite-side Boost receipt cannot imply receipt.
    expect(item(19).matchHistory).toEqual([]);
    const blocked = await read({ category: "blocked", limit: 100 });
    expect(blocked.items.find((p: any) => p.id === 2).lastMatchAt).toBeNull();
    const overdue = await read({ category: "over14", limit: 100 });
    const ten = overdue.items.find((p: any) => p.id === 10);
    expect(ten.lastMatchAt).toBe(now - 20 * day);
    expect(ten.matchHistory[0].sentAt).toBe(now - 30 * day);
    expect(ten.databasePurchasedAt).toBe(now - 90 * day);
    expect(overdue.items.find((p: any) => p.id === 14).matchHistory[0].sentAt).toBe(now - 5 * day);
    expect(overdue.items.find((p: any) => p.id === 16).matchHistory[0].sourceLabel).toBe("התאמת Boost");
    expect(overdue.items.find((p: any) => p.id === 18).matchHistory[0].sourceLabel).toBe("התאמת Boost");
    expect(overdue.items.find((p: any) => p.id === 32).matchHistory[0].opponentName).toBe("פרופיל לא זמין");
  });

  it.each(["admin", "team"] as const)("keeps %s read access", async role => {
    const data = fixture();
    const { read } = harness(data);
    expect(await read(undefined, role)).toEqual(legacyResult(data));
  });
  it.each(["user", null] as const)("rejects %s before DB access", async role => {
    const { read } = harness(fixture());
    await expect(read(undefined, role)).rejects.toMatchObject({ code: role === null ? "UNAUTHORIZED" : "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });
  it("preserves the empty DB response and paging", async () => {
    getDb.mockResolvedValue(null);
    expect(await testRouter.createCaller(context()).getSinglesWithoutMatches({ page: 3, limit: 10 })).toEqual({ items: [], total: 0, page: 3, limit: 10, summary: emptyWaitingQueueSummary() });
  });
  it("does not convert failed history reads into an empty or usable queue", async () => {
    getDb.mockResolvedValue({ select: () => ({ from: () => { throw new Error("Synthetic read failure"); } }) });
    await expect(testRouter.createCaller(context()).getSinglesWithoutMatches()).rejects.toThrow("Synthetic read failure");
  });
});
