import { readFileSync } from "node:fs";
import ts from "typescript";
import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { singles, matches, dnaQuizResults, plusPilotMembers, matchmakingAnswers, type Match, type Single } from "../drizzle/schema";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { BOOST_CANDIDATE_NOTE_MARKER } from "../shared/boostScorePolicy";
import { visibleMatchSql, type AvailabilityMatchRow } from "./matchAvailabilityQueries";
import { loadPersonalDashboardMatches } from "./personalDashboardMatches";
import { computeFullScore } from "./compatibility";
import { IL_SERVICE_CHOICES_STARTED_AT } from "./regularMatchingEligibility";
import {
  REGULAR_REVIEW_WINDOW_MS, isInitialRegularReviewDraft, isPersonalDashboardReviewProfileEligible,
  loadPersonalDashboardReviewCandidates, selectPersonalDashboardReviewCandidates,
} from "./personalDashboardReviewCandidates";

const storage = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock("./regularReviewInterest", () => ({ readRegularReviewInterests: storage.read, saveRegularReviewInterest: storage.save }));
const NOW = 1_800_000_000_000;
const TOKEN = "synthetic-owner-token";
function person(id: number, changes: Partial<Single> = {}): Single {
  return { id, firstName: id === 10 ? "Synthetic owner" : "Private counterpart", lastName: "Private surname",
    email: id === 10 ? "owner@example.test" : `private-${id}@example.test`, phone: "0500000001",
    questionnaireToken: id === 10 ? TOKEN : "never-leak-token", age: 35, height: id === 10 ? 165 : 180,
    gender: id === 10 ? "female" : "male", seekingGender: id === 10 ? "male" : "female",
    city: "תל אביב", occupation: "QA", about: "Synthetic profile", partnerDescription: "Synthetic partner preference",
    dnaType: "anchor", religiosity: "secular", education: "bachelor", photoUrl: "/private-photo.jpg",
    isPaid: true, isActive: true, isSeed: false, market: "il", country: "IL", consentMatchmaking: true,
    consentDataSharing: true, questionnaireCompletedAt: NOW - 100, createdAt: NOW - 1000,
    hasKids: false, wantsKids: "open", hasPets: false, locationPreference: "anywhere", smokingStatus: "no",
    adminNotes: "Private staff note", isMatchingDifficult: true, matchingDifficultyNote: "Private difficulty",
    ...changes } as Single;
}
function row(id: number, changes: Partial<Match> = {}): Match {
  return { id, singleAId: 10, singleBId: 20, status: "pending", score: 0,
    createdAt: new Date(NOW - 1000), proposedAt: null, approvalExpiresAt: null,
    approvedByA: false, approvedByB: false, tokenAUsedAt: null, tokenBUsedAt: null,
    singleAConsent: false, singleBConsent: false, singleAConsentAt: null, singleBConsentAt: null,
    approvalTokenA: null, approvalTokenB: null, ownerApprovalToken: null, ownerApprovedAt: null,
    singleAToken: null, singleBToken: null, matchedAt: null, contactRevealedAt: null,
    emailAOpenedAt: null, emailBOpenedAt: null, emailRetriedAt: null, waSentAt: null,
    returnedToPoolAt: null, matchDetailStatus: null, notes: null, autoExplanation: null,
    ...changes } as Match;
}
const sent = (id: number, changes: Partial<Match> = {}) => row(id, {
  status: "proposed", approvalTokenA: "synthetic-delivery-proof", proposedAt: NOW - 100,
  approvalExpiresAt: NOW + 100, ...changes,
});
const answers: MatchAnswer[] = [
  { qId: "q_marriage", myAnswer: 1, importance: 1 },
  { qId: "q_kids_future", myAnswer: 1, importance: 1 },
  { qId: "q_commitment", myAnswer: 0, importance: 2 },
  { qId: "q_conflict_style", myAnswer: 0, importance: 2 },
  { qId: "q_love_language", myAnswer: [0, 1, 2], importance: 2 },
  { qId: "q_attachment", myAnswer: 0, importance: 2 },
  { qId: "q_living_together", myAnswer: 1, importance: 1 },
  { qId: "q_friday_night", myAnswer: 0, importance: 1 },
  { qId: "q_religion", myAnswer: 0, importance: 1 },
  { qId: "q_money", myAnswer: 0, importance: 1 },
  { qId: "q_energy", myAnswer: 1, importance: 1 },
  { qId: "q_communication", myAnswer: 0, importance: 2 },
  { qId: "q_ambition", myAnswer: 1, importance: 1 },
  { qId: "q_humor", myAnswer: 0, importance: 1 },
  { qId: "q_location", myAnswer: 2, importance: 1 },
];
const score80 = vi.fn(() => ({ total: 80 } as ReturnType<typeof computeFullScore>));
function select(rows = [row(1)], options: Partial<Parameters<typeof selectPersonalDashboardReviewCandidates>[0]> = {}) {
  return selectPersonalDashboardReviewCandidates({ profile: person(10), rows,
    profiles: new Map([20, 21, 22, 23].map(id => [id, person(id)])),
    answers: new Map([10, 20, 21, 22, 23].map(id => [id, answers])), blockers: rows as AvailabilityMatchRow[],
    now: NOW, score: score80, ...options });
}

// Execute the actual router procedures only, with injected DB/storage. Never import the app router/providers.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const procedures: Record<string, string> = {};
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && ["getDashboard", "markReviewInterest"].includes(node.name.getText(source))) {
    procedures[node.name.getText(source)] = node.initializer.getText(source);
  }
  ts.forEachChild(node, visit);
}
visit(source);
if (!procedures.getDashboard || !procedures.markReviewInterest) throw new Error("Actual review routes missing");
const t = initTRPC.create();
const getDb = vi.fn();
const dependencies = { router: t.router, publicProcedure: t.procedure, z, TRPCError, getDb,
  singles, matches, dnaQuizResults, plusPilotMembers, eq, and, or, sql, desc, visibleMatchSql,
  BOOST_CANDIDATE_NOTE_MARKER, loadPersonalDashboardMatches, wasMatchProposalSent,
  loadPersonalDashboardReviewCandidates, saveRegularReviewInterest: storage.save };
const compiled = ts.transpileModule(`const testRouter = router({ getDashboard: ${procedures.getDashboard}, markReviewInterest: ${procedures.markReviewInterest} });`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
const caller = () => testRouter.createCaller({});
const dialect = new MySqlDialect();
function harness(matchRows: Match[] = [], people = [person(10), person(20)], answerData = people.map(p => ({ singleId: p.id, answersJson: JSON.stringify(answers) }))) {
  const queries: Array<{ table: unknown; fields?: string[]; sql: string; params: unknown[]; limit?: number }> = [];
  const forbidden = vi.fn(() => { throw new Error("Database writes/provider operations forbidden"); });
  const ledger = new Map<string, number>();
  storage.read.mockImplementation(async (_db, pairs: Array<{ matchId: number; singleId: number }>) =>
    new Map(pairs.flatMap(pair => ledger.has(`${pair.matchId}:${pair.singleId}`) ? [[`${pair.matchId}:${pair.singleId}`, ledger.get(`${pair.matchId}:${pair.singleId}`)!]] : [])));
  storage.save.mockImplementation(async (_db, matchId: number, singleId: number) => {
    const key = `${matchId}:${singleId}`, alreadyInterested = ledger.has(key);
    if (!alreadyInterested) ledger.set(key, NOW);
    return { createdAt: ledger.get(key)!, alreadyInterested };
  });
  const db = {
    select: vi.fn((projection?: Record<string, any>) => {
      let table: unknown;
      let query: typeof queries[number];
      const result = () => {
        let rows: any[] = [];
        if (table === singles) {
          rows = typeof query.params[0] === "string" && query.sql.includes("LOWER")
            ? people.filter(p => p.email?.toLowerCase() === query.params[0])
            : people.filter(p => query.params.includes(p.id));
        } else if (table === matches) {
          rows = matchRows.filter(m => query.params.includes(m.singleAId) || query.params.includes(m.singleBId));
          if (query.sql.includes("NOT LIKE")) rows = rows.filter(m => !String(m.notes || "").includes(BOOST_CANDIDATE_NOTE_MARKER) || wasMatchProposalSent(m));
        } else if (table === matchmakingAnswers) rows = answerData.filter(a => query.params.includes(a.singleId));
        return rows.map(value => projection ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, value[column.name]])) : { ...value });
      };
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; },
        where: (value: SQL) => { query = { table, fields: projection ? Object.keys(projection) : undefined, ...dialect.sqlToQuery(value) }; queries.push(query); return chain; },
        orderBy: () => chain,
        limit: async (limit: number) => { if (table === matches) throw new Error("History/blockers may not be capped"); query.limit = limit; return result().slice(0, limit); },
        then: (resolve: (value: any[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    }),
    update: forbidden, insert: forbidden, delete: forbidden, transaction: forbidden, execute: forbidden,
  };
  getDb.mockResolvedValue(db);
  return { db, queries, forbidden, ledger };
}
const dashboard = () => caller().getDashboard({ email: "owner@example.test", token: TOKEN });
const mark = (matchId: number, extra = {}) => caller().markReviewInterest({ email: "owner@example.test", token: TOKEN, matchId, ...extra });

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  getDb.mockReset(); storage.read.mockReset(); storage.save.mockReset(); score80.mockClear();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe("pure anonymous regular review selection", () => {
  it("selects at most two with fresh score >=80, deterministic ties, only shown count, explicit privacy allowlist", () => {
    const result = select([row(1), row(2, { singleBId: 21 }), row(3, { singleBId: 22 }), row(4, { singleBId: 23, score: 100 })], {
      score: vi.fn((_a, b) => ({ total: b.id === 23 ? 79 : 80 } as ReturnType<typeof computeFullScore>)),
      interests: new Map([["3:10", NOW - 50], ["2:21", NOW - 1]]),
    });
    expect(result.reviewCandidates.map(c => c.matchId)).toEqual([3, 2]);
    expect(result.reviewState).toEqual({ reason: "available", availableCount: 2 });
    expect(result.reviewCandidates[0]).toEqual({ matchId: 3, kind: "initial", potentialLabel: "פוטנציאל לפי השאלונים", createdAt: NOW - 1000, interested: true, interestAt: NOW - 50 });
    expect(result.reviewCandidates[1].interested).toBe(false);
    for (const candidate of result.reviewCandidates) expect(Object.keys(candidate).sort()).toEqual(["matchId", "kind", "potentialLabel", "createdAt", "interested", "interestAt"].sort());
    expect(JSON.stringify(result)).not.toMatch(/Private|singleAId|singleBId|score|token|photo|block|reason.*age/);
  });

  it("never lowers the threshold or fabricates a second candidate from cached scores", () => {
    expect(select([row(1, { score: 100 })], { score: (() => ({ total: 79 })) as typeof computeFullScore })).toEqual({ reviewCandidates: [], reviewState: { reason: "none" } });
    expect(select().reviewCandidates).toHaveLength(1);
    expect(select().reviewState).toEqual({ reason: "available", availableCount: 1 });
    expect(select([row(1)], { score: (() => ({ total: NaN })) as typeof computeFullScore }).reviewCandidates).toEqual([]);
    expect(select([row(1)], { score: (() => ({ total: 101 })) as typeof computeFullScore }).reviewCandidates).toEqual([]);
    expect(select([row(1)], { answers: new Map([[10, []], [20, answers]]) }).reviewCandidates).toEqual([]);
    expect(select([row(1)], { answers: new Map([[10, answers], [20, []]]) }).reviewCandidates).toEqual([]);
  });

  it("includes the exact seven-day boundary and excludes just older, invalid, and future timestamps", () => {
    expect(select([row(1, { createdAt: new Date(NOW - REGULAR_REVIEW_WINDOW_MS) })]).reviewCandidates).toHaveLength(1);
    for (const createdAt of [new Date(NOW - REGULAR_REVIEW_WINDOW_MS - 1), new Date(NOW + 1), new Date(NaN), null]) {
      expect(select([row(1, { createdAt })]).reviewCandidates).toEqual([]);
    }
  });

  it.each([
    { status: "rejected" }, { status: "expired" }, { status: "proposed" }, { status: "matched" },
    { returnedToPoolAt: NOW }, { matchDetailStatus: "ended" }, { matchDetailStatus: "talking" },
    { ownerApprovedAt: NOW }, { ownerApprovalToken: "owner-token" }, { approvalTokenA: "a" }, { approvalTokenB: "b" },
    { singleAToken: "a" }, { singleBToken: "b" }, { tokenAUsedAt: NOW }, { tokenBUsedAt: NOW },
    { approvedByA: true }, { approvedByB: true }, { singleAConsent: true }, { singleBConsent: true },
    { singleAConsentAt: NOW }, { singleBConsentAt: NOW }, { matchedAt: NOW }, { contactRevealedAt: NOW },
    { emailAOpenedAt: NOW }, { emailBOpenedAt: NOW }, { emailRetriedAt: NOW }, { waSentAt: NOW },
    { notes: `${BOOST_CANDIDATE_NOTE_MARKER} private` }, { notes: "[BOOST_SENT] private" }, { autoExplanation: "[BOOST] private" },
    { notes: "נשלחה בעבר" }, { approvalExpiresAt: NOW }, { singleAId: 20, singleBId: 21 }, { singleAId: 10, singleBId: 10 },
    { id: 0 }, { id: -1 }, { id: 1.5 }, { singleBId: 0 }, { singleBId: 20.5 },
  ] as Partial<Match>[])("rejects non-initial lifecycle %# without changing it", changes => {
    const draft = row(1, changes), before = { ...draft };
    expect(isInitialRegularReviewDraft(draft, 10, NOW)).toBe(false);
    expect(select([draft]).reviewCandidates).toEqual([]);
    expect(draft).toEqual(before);
  });

  it.each([
    { isPaid: false }, { isActive: false }, { isSeed: true }, { market: "us" }, { country: "US" },
    { consentMatchmaking: false }, { consentDataSharing: false }, { questionnaireCompletedAt: null },
    { photoUrl: " " }, { age: 0 }, { height: null }, { about: "" }, { dnaType: null }, { occupation: null },
    { partnerDescription: null }, { education: null }, { religiosity: null }, { city: "" },
  ] as Partial<Single>[])("rejects ineligible own and opposite profile %#", changes => {
    expect(isPersonalDashboardReviewProfileEligible(person(10, changes))).toBe(false);
    expect(select([row(1)], { profile: person(10, changes) }).reviewCandidates).toEqual([]);
    expect(select([row(1)], { profiles: new Map([[20, person(20, changes)]]) }).reviewCandidates).toEqual([]);
  });

  it("preserves the canonical completed legacy IL registration exception, but not newer refusal or foreign/seed profiles", () => {
    const legacy = { createdAt: IL_SERVICE_CHOICES_STARTED_AT - 1, consentMatchmaking: false, consentDataSharing: false };
    expect(isPersonalDashboardReviewProfileEligible(person(10, legacy))).toBe(true);
    expect(select([row(1)], { profile: person(10, legacy), profiles: new Map([[20, person(20, legacy)]]) }).reviewCandidates).toHaveLength(1);
    expect(isPersonalDashboardReviewProfileEligible(person(10, { ...legacy, market: null, country: null }))).toBe(true);
    expect(select([row(1)], { profiles: new Map([[20, person(20, { market: null, country: null })]]) }).reviewCandidates).toHaveLength(1);
    for (const changes of [{ createdAt: IL_SERVICE_CHOICES_STARTED_AT }, { country: "US" }, { market: "us" }, { isSeed: true }, { subscriptionCancelledAt: NOW }]) {
      expect(isPersonalDashboardReviewProfileEligible(person(10, { ...legacy, ...changes } as Partial<Single>))).toBe(false);
    }
  });

  it("checks all blockers for both parties on the same exact expiry boundary; connection takes precedence", () => {
    const expired = sent(30, { singleAId: 20, singleBId: 50, approvalExpiresAt: NOW });
    expect(select([row(1)], { blockers: [expired] }).reviewCandidates).toHaveLength(1);
    const proposal = sent(31, { singleAId: 20, singleBId: 51 });
    expect(select([row(1)], { blockers: [expired, proposal] })).toEqual({ reviewCandidates: [], reviewState: { reason: "none" } });
    const ownProposal = sent(32, { singleBId: 50 });
    expect(select([row(1)], { blockers: [ownProposal] }).reviewState).toEqual({ reason: "active_proposal" });
    const connection = sent(33, { singleAId: 50, singleBId: 10, status: "matched", approvalExpiresAt: NOW - 1 });
    expect(select([row(1)], { blockers: [ownProposal, connection] })).toEqual({ reviewCandidates: [], reviewState: { reason: "active_connection" } });
    expect(select([row(1)], { blockers: [connection, ownProposal] }).reviewState.reason).toBe("active_connection");
    expect(select([row(1)], { blockers: [sent(34, { approvalExpiresAt: null, proposedAt: null })] }).reviewState.reason).toBe("active_proposal");
    expect(score80).toHaveBeenCalledTimes(1);
  });

  it("returned and ended connections do not permanently block, even with old mutual flags", () => {
    const ended = sent(30, { singleAId: 20, singleBId: 50, status: "matched", matchDetailStatus: "ended", approvedByA: true, approvedByB: true });
    const returned = sent(31, { status: "matched", returnedToPoolAt: NOW });
    expect(select([row(1)], { blockers: [ended, returned] }).reviewCandidates).toHaveLength(1);
  });

  it("uses the actual strict current score and mutual hard filters, not the cached row", () => {
    const currentAnswers = new Map([[10, answers], [20, answers]]);
    const fresh = vi.fn(computeFullScore);
    const result = select([row(1, { score: 0 })], { score: fresh, answers: currentAnswers });
    expect(computeFullScore(person(10), person(20), answers, answers).total).toBeGreaterThanOrEqual(80);
    expect(result.reviewCandidates).toHaveLength(1);
    expect(fresh).toHaveBeenCalledWith(person(10), person(20), answers, answers);
    expect(select([row(1, { score: 100 })], { profile: person(10, { maxAgePreference: 30 }) }).reviewCandidates).toEqual([]);
    expect(select([row(1, { score: 100 })], { profiles: new Map([[20, person(20, { maxAgePreference: 30 })]]) }).reviewCandidates).toEqual([]);
    const hardAnswers = new Map([[10, [{ qId: "q_marriage", myAnswer: 0, importance: 2 } as MatchAnswer]], [20, [{ qId: "q_marriage", myAnswer: 2, importance: 1 } as MatchAnswer]]]);
    expect(select([row(1, { score: 100 })], { score: computeFullScore, answers: hardAnswers }).reviewCandidates).toEqual([]);
    expect(select([row(1)], { answers: new Map([[10, answers]]) }).reviewCandidates).toEqual([]);
  });

  it("supports side B and deduplicates repeated match/partner records without leaking identity", () => {
    const reversed = row(1, { singleAId: 20, singleBId: 10 });
    expect(select([reversed]).reviewCandidates[0].matchId).toBe(1);
    expect(select([row(1), row(1), row(2)]).reviewCandidates).toHaveLength(1);
  });
});

describe("actual dashboard + interest procedures with only mocked DB/storage", () => {
  it("requires the exact same email and token proof before any candidate read or interest write", async () => {
    const h = harness([row(1)]);
    expect(await caller().getDashboard({ email: "owner@example.test", token: "wrong-token" })).toBeNull();
    for (const extra of [{ token: "synthetic-wrong-token" }, { email: "other@example.test" }]) {
      await expect(mark(1, extra)).rejects.toMatchObject({ code: "CONFLICT", message: "STALE" });
    }
    await expect(mark(1, { token: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.queries.every(q => q.table === singles && !q.fields)).toBe(true);
    expect(storage.read).not.toHaveBeenCalled(); expect(storage.save).not.toHaveBeenCalled();
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("refuses hypothetical empty persisted dashboard token and normalizes only the existing email proof", async () => {
    const h = harness([row(1)], [person(10, { questionnaireToken: "" }), person(20)]);
    expect(await caller().getDashboard({ email: "owner@example.test", token: "" })).toBeNull();
    expect(h.queries.every(q => q.table === singles && !q.fields)).toBe(true);
    const valid = harness([row(1)]);
    expect((await caller().getDashboard({ email: "OWNER@example.test", token: TOKEN })).profile.id).toBe(10);
    await expect(mark(1, { email: "OWNER@example.test" })).resolves.toMatchObject({ success: true });
    expect(valid.forbidden).not.toHaveBeenCalled();
  });

  it("keeps all sent history uncapped and projects no unsent identities, including rejected/expired draft disappearance", async () => {
    const drafts = Array.from({ length: 25 }, (_, index) => row(100 + index, { createdAt: new Date(NOW - 500 + index) }));
    const history = Array.from({ length: 15 }, (_, index) => sent(200 + index, { status: "expired", proposedAt: NOW - 2000 - index }));
    const latest = sent(1, { status: "rejected", createdAt: new Date(NOW - 10000), proposedAt: NOW - 1 });
    const h = harness([...drafts, ...history, latest, row(2, { status: "expired" }), row(3, { status: "rejected" })]);
    const result = await dashboard();
    expect(result.matches).toHaveLength(16);
    expect(result.matches[0].matchId).toBe(1);
    expect(result.matches.every((m: any) => m.proposalSent)).toBe(true);
    expect(result.reviewCandidates).toHaveLength(1);
    expect(result.reviewCandidates[0].matchId).toBe(124);
    expect(result.reviewState).toEqual({ reason: "available", availableCount: 1 });
    expect(result.profile).toMatchObject({ id: 10, firstName: "Synthetic owner", questionnaireCompletedAt: NOW - 100 });
    expect(result).toMatchObject({ hasCompletedQuestionnaire: true, questionnaireToken: TOKEN, dnaResult: null });
    expect(h.queries.filter(q => q.table === matches).every(q => q.limit === undefined)).toBe(true);
    expect(h.forbidden).not.toHaveBeenCalled(); expect(storage.save).not.toHaveBeenCalled();
  });

  it("batch loads opponents + answers + every blocker and reads only the visible own-interest pairs", async () => {
    const h = harness([row(1), row(2, { singleBId: 21 }), row(3, { singleBId: 22 })], [person(10), person(20), person(21), person(22)]);
    h.ledger.set("3:10", NOW - 20); h.ledger.set("2:21", NOW - 1);
    const result = await dashboard();
    expect(result.matches).toEqual([]);
    expect(result.reviewCandidates.map((c: any) => c.matchId)).toEqual([3, 2]);
    expect(result.reviewCandidates[0]).toMatchObject({ interested: true, interestAt: NOW - 20 });
    expect(result.reviewCandidates[1]).toMatchObject({ interested: false, interestAt: null });
    expect(h.queries.filter(q => q.table === singles)).toHaveLength(2); // owner + one batch
    expect(h.queries.filter(q => q.table === matchmakingAnswers)).toHaveLength(1);
    const blockerQueries = h.queries.filter(q => q.table === matches && q.fields);
    expect(blockerQueries).toHaveLength(1);
    expect(blockerQueries[0].params).toEqual(expect.arrayContaining([10, 20, 21, 22]));
    expect(storage.read).toHaveBeenCalledOnce();
    expect(storage.read).toHaveBeenCalledWith(h.db, [{ matchId: 3, singleId: 10 }, { matchId: 2, singleId: 10 }]);
    for (const c of result.reviewCandidates) expect(Object.keys(c).sort()).toEqual(["matchId", "kind", "potentialLabel", "createdAt", "interested", "interestAt"].sort());
    expect(JSON.stringify(result.reviewCandidates)).not.toMatch(/Private|private-|050000|photo|score|token|singleId|difficulty/);
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("saves only the separate interest signal, returns a stable timestamp on retry, and sends nothing", async () => {
    const h = harness([row(1)]);
    const first = await mark(1), repeated = await mark(1);
    expect(first).toEqual({ success: true, interested: true, interestAt: NOW, alreadyInterested: false });
    expect(repeated).toEqual({ ...first, alreadyInterested: true });
    expect(storage.save).toHaveBeenCalledWith(h.db, 1, 10);
    expect((await dashboard()).reviewCandidates[0]).toMatchObject({ interested: true, interestAt: NOW });
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("freshly validates selected visible two; third, nonexistent, unrelated and stale IDs all fail generically", async () => {
    const h = harness([row(1), row(2, { singleBId: 21 }), row(3, { singleBId: 22 }), row(99, { singleAId: 50, singleBId: 60 })], [person(10), person(20), person(21), person(22)]);
    for (const id of [1, 99, 500]) await expect(mark(id)).rejects.toMatchObject({ code: "CONFLICT", message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
    await expect(mark(3)).resolves.toMatchObject({ success: true });
  });

  it.each([
    { status: "rejected" }, { status: "expired" }, { ownerApprovedAt: NOW }, { approvalTokenB: "new-token" },
    { returnedToPoolAt: NOW }, { notes: BOOST_CANDIDATE_NOTE_MARKER }, { approvalExpiresAt: NOW },
  ] as Partial<Match>[])("revalidates changed lifecycle at click %# without modifying the match", async changes => {
    const draft = row(1), h = harness([draft]);
    expect((await dashboard()).reviewCandidates).toHaveLength(1);
    Object.assign(draft, changes);
    await expect(mark(1)).rejects.toMatchObject({ code: "CONFLICT", message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
  });

  it.each([{ isActive: false }, { isPaid: false }, { isSeed: true }, { country: "US" }, { market: "us" }, { photoUrl: null }, { consentDataSharing: false }, { maxAgePreference: 30 }] as Partial<Single>[])("revalidates opponent eligibility and current filters at click %#", async changes => {
    const opposite = person(20), h = harness([row(1)], [person(10), opposite]);
    expect((await dashboard()).reviewCandidates).toHaveLength(1);
    Object.assign(opposite, changes);
    await expect(mark(1)).rejects.toMatchObject({ code: "CONFLICT", message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("revalidates own eligibility and fresh scientific answers after a formerly eligible dashboard", async () => {
    const owner = person(10), people = [owner, person(20)];
    const answerData = people.map(p => ({ singleId: p.id, answersJson: JSON.stringify(answers) }));
    const h = harness([row(1)], people, answerData);
    expect((await dashboard()).reviewCandidates).toHaveLength(1);
    owner.consentMatchmaking = false;
    await expect(mark(1)).rejects.toMatchObject({ message: "STALE" });
    owner.consentMatchmaking = true;
    answerData[0].answersJson = JSON.stringify([{ qId: "q_marriage", myAnswer: 0, importance: 2 }]);
    answerData[1].answersJson = JSON.stringify([{ qId: "q_marriage", myAnswer: 2, importance: 1 }]);
    await expect(mark(1)).rejects.toMatchObject({ message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("finds an opponent's connection hidden behind newer expired rows and refuses interest without leaking the reason", async () => {
    const rows = [row(1)], h = harness(rows);
    expect((await dashboard()).reviewCandidates).toHaveLength(1);
    rows.push(sent(31, { singleAId: 20, singleBId: 50, approvalExpiresAt: NOW }), sent(30, { singleAId: 20, singleBId: 51, status: "matched", createdAt: new Date(NOW - 99999) }));
    expect((await dashboard()).reviewState).toEqual({ reason: "none" });
    await expect(mark(1)).rejects.toMatchObject({ code: "CONFLICT", message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("returns own active proposal/connection state while preserving sent privacy/contact projection", async () => {
    const rows = [row(1), sent(2)], h = harness(rows);
    expect((await dashboard()).reviewState).toEqual({ reason: "active_proposal" });
    rows.push(sent(3, { status: "matched", approvedByA: true, approvedByB: true }));
    const result = await dashboard();
    expect(result.reviewCandidates).toEqual([]); expect(result.reviewState).toEqual({ reason: "active_connection" });
    expect(result.matches).toHaveLength(2);
    expect(result.matches.find((m: any) => m.matchId === 2).other).not.toHaveProperty("phone");
    expect(result.matches.find((m: any) => m.matchId === 3).other).toMatchObject({ phone: "0500000001" });
    await expect(mark(1)).rejects.toMatchObject({ message: "STALE" });
    expect(h.forbidden).not.toHaveBeenCalled(); expect(storage.save).not.toHaveBeenCalled();
  });

  it("malformed/missing stored scientific answers fail closed with no provider or DB write", async () => {
    for (const answersJson of ["not-json", "{}", "[]", '[{"qId":"q_marriage","myAnswer":"1","importance":1}]']) {
      const h = harness([row(1)], [person(10), person(20)], [{ singleId: 10, answersJson: JSON.stringify(answers) }, { singleId: 20, answersJson }]);
      expect((await dashboard()).reviewCandidates).toEqual([]);
      await expect(mark(1)).rejects.toMatchObject({ message: "STALE" });
      expect(h.forbidden).not.toHaveBeenCalled(); expect(storage.save).not.toHaveBeenCalled();
    }
  });

  it("uses one captured clock per selection at click and does not rely on a cached dashboard response", async () => {
    const rows = [row(1, { createdAt: new Date(NOW - REGULAR_REVIEW_WINDOW_MS) })], h = harness(rows);
    expect((await dashboard()).reviewCandidates).toHaveLength(1);
    vi.setSystemTime(NOW + 1);
    await expect(mark(1)).rejects.toMatchObject({ message: "STALE" });
    expect(storage.save).not.toHaveBeenCalled(); expect(h.forbidden).not.toHaveBeenCalled();
  });
});
