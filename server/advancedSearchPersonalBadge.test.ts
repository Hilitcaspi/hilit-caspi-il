import { readFileSync } from "node:fs";
import ts from "typescript";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq, getTableColumns, inArray, isNotNull, or, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { singles, matches, matchmakingAnswers, matchBoostMemberships, plusPilotMembers, matchBoostRequests, type Match, type Single } from "../drizzle/schema";
import { publicProcedure, router, teamProcedure } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { buildCrmMatchRow, getCrmMatchDetails, getCrmMatchIndex } from "./crmMatchReadModel";
import { loadMatchScoreInputs, presentMatchScore, type MatchScoreInputs } from "./pendingMatchScore";
import { evaluateMatchPreview, previewScoreDimensions } from "./matchScorePreview";
import { previewRegularCandidates } from "./regularMatchingSuggestions";
import { loadPersonalDashboardMatches } from "./personalDashboardMatches";
import { visibleMatchSql, possibleBlockingMatchSql, matchAvailabilityColumns } from "./matchAvailabilityQueries";
import { unclaimedHighBoostReviewSql } from "./boostRegularReview";
import { parseMatchOutcomeNotes } from "./matchOutcome";
import { isInvalidMatchPlaceholder } from "./invalidMatchPlaceholder";
import { isBlockingMatch } from "../shared/matchAvailability";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));

// Execute only the actual DTO routes with real staff middleware, without loading
// the main application's providers, scheduler, payment handlers or database.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["listSingles", "checkCompatibility", "getCrmMatchIndex", "getCrmMatchDetails", "listPendingMatches", "getTopMatchesForSingle", "getMatches", "getByQuestionnaireToken"];
const procedures = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && names.includes(node.name.getText(source))) procedures.set(node.name.getText(source), node.initializer.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
if (procedures.size !== names.length) throw new Error("Personal badge DTO route missing");
const customerProjection = source.statements.find(statement => ts.isVariableStatement(statement) && statement.getText(source).includes("...customerSingleColumns"));
if (!customerProjection) throw new Error("Customer projection missing");
const compile = (text: string) => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const customerSingleColumns = new Function("getTableColumns", "singles", `${compile(customerProjection.getText(source))}\nreturn customerSingleColumns;`)(getTableColumns, singles);
const forbidden = vi.fn(() => { throw new Error("Writes, narrative and provider calls forbidden"); });
const dependencies = {
  router, publicProcedure, teamProcedure, z, TRPCError, getDb: mocks.getDb,
  singles, matches, matchmakingAnswers, matchBoostMemberships, plusPilotMembers, matchBoostRequests,
  and, desc, eq, inArray, isNotNull, or, sql, evaluateMatchPreview, previewScoreDimensions,
  getCrmMatchIndex, getCrmMatchDetails, loadMatchScoreInputs, presentMatchScore,
  visibleMatchSql, unclaimedHighBoostReviewSql, possibleBlockingMatchSql, matchAvailabilityColumns,
  parseMatchOutcomeNotes, isInvalidMatchPlaceholder, isBlockingMatch,
  BOOST_CANDIDATE_NOTE_MARKER: "[BOOST_CANDIDATE]", previewRegularCandidates,
  customerSingleColumns, buildMatchExplanation: forbidden, autoLinkDnaType: forbidden,
};
const compiled = compile(`const testRouter = router({${[...procedures].map(([name, procedure]) => `${name}: ${procedure}`).join(",")}});`);
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
function context(role: "admin" | "user" | "team" | null = "admin"): TrpcContext {
  return { user: role === "admin" || role === "user" ? { id: 1, role, openId: "synthetic-admin" } : null,
    teamMember: role === "team" ? { id: 2, name: "Synthetic staff", role: "admin" } : null,
    req: { headers: {} }, res: {} } as TrpcContext;
}
function person(id: number, flag?: boolean): Single {
  return { id, firstName: `Synthetic ${id}`, lastName: "Fixture", gender: id === 1 ? "male" : "female",
    seekingGender: id === 1 ? "female" : "male", age: 33, city: "תל אביב", height: id === 1 ? 181 : 168,
    dnaType: "anchor", education: "bachelor", religiosity: "secular", maritalStatus: "single",
    minAgePreference: 25, maxAgePreference: 45, isActive: true, isPaid: true, isSeed: false,
    consentMatchmaking: true, consentDataSharing: true, photoUrl: "/synthetic.jpg", questionnaireCompletedAt: 1000,
    questionnaireToken: "synthetic-owner-token", isPersonalMatchmaking: flag, personalMatchmakingStartedAt: 1000 } as Single;
}
function record(overrides: Partial<Match> = {}): Match {
  return { id: 10, singleAId: 1, singleBId: 2, status: "proposed", score: 81, proposedAt: 1000,
    createdAt: new Date(1000), approvedByA: false, approvedByB: false, approvalTokenA: "synthetic-proof",
    returnedToPoolAt: null, matchDetailStatus: null, notes: null, ...overrides } as Match;
}
function harness(rows: unknown[][]) {
  let cursor = 0;
  const db: any = { select: vi.fn((projection?: Record<string, any>) => {
    const values = rows[cursor++] || [];
    // Apply actual SQL column projections so tests catch a forgotten SELECT field,
    // rather than accidentally returning a complete fixture for compact reads.
    const data = values.map((value: any) => projection
      ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, value[column?.name || key]]))
      : { ...value });
    const query: any = { from: vi.fn(() => query), where: vi.fn(() => query), orderBy: vi.fn(() => query),
      limit: vi.fn(async (limit: number) => data.slice(0, limit)),
      then: (resolve: any, reject: any) => Promise.resolve(data).then(resolve, reject) };
    return query;
  }), execute: vi.fn(async () => [[], []]), insert: forbidden, update: forbidden, delete: forbidden, transaction: forbidden };
  mocks.getDb.mockResolvedValue(db);
  return db;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", forbidden);
});
afterEach(() => {
  expect(forbidden).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("personal badge staff DTOs", () => {
  it.each(["admin", "team"] as const)("preserves both true and false on advanced-search source list for %s", async role => {
    const db = harness([[person(1, true), person(2, false)], [], []]);
    const result = await testRouter.createCaller(context(role)).listSingles();
    expect(result.map((profile: any) => profile.isPersonalMatchmaking)).toEqual([true, false]);
    expect(db.select).toHaveBeenCalledTimes(3);
  });
  it.each([[true, false], [false, true], [true, true], [false, false]] as const)("preserves pair flags A=%s B=%s without changing score or approval", async (flagA, flagB) => {
    const a = person(1, flagA), b = person(2, flagB);
    const db = harness([[a, b], []]);
    const result = await testRouter.createCaller(context()).checkCompatibility({ idA: 1, idB: 2, includeNarrative: false });
    expect(result.personA.isPersonalMatchmaking).toBe(flagA);
    expect(result.personB.isPersonalMatchmaking).toBe(flagB);
    const preview = evaluateMatchPreview(a, b, [], []);
    expect(result.score).toBe(preview.score); expect(result.breakdown).toEqual(previewScoreDimensions(preview));
    expect(result.hasHardBlock).toBe(preview.hasHardBlock); expect(result.canOverrideCriteria).toBe(preview.canOverrideCriteria);
    expect(result.narrative).toBe(""); expect(db.select).toHaveBeenCalledTimes(2);
  });
  it.each([true, false])("carries A=%s and B opposite through compact index SELECT and detail", async flagA => {
    const a = person(1, flagA), b = person(2, !flagA), m = record();
    const db = harness([[m], [], [a, b], []]);
    const index = await testRouter.createCaller(context()).getCrmMatchIndex();
    expect(index[0]).toMatchObject({ singleAIsPersonalMatchmaking: flagA, singleBIsPersonalMatchmaking: !flagA, score: 81 });
    expect(db.select).toHaveBeenCalledTimes(4);
    const selection = db.select.mock.calls.find(([columns]: any[]) => columns?.firstName)?.[0];
    expect(selection.isPersonalMatchmaking).toBe(singles.isPersonalMatchmaking);
    expect(selection).not.toHaveProperty("personalMatchmakingStartedAt");
    const detailDb = harness([[m], [a, b], [], []]);
    const detail = await testRouter.createCaller(context()).getCrmMatchDetails({ matchId: 10 });
    expect(detail).toMatchObject({ singleAIsPersonalMatchmaking: flagA, singleBIsPersonalMatchmaking: !flagA, score: 81 });
    expect(detailDb.select).toHaveBeenCalledTimes(4);
  });
  it.each([false, true])("does not invent a badge when a participant is absent (compact=%s)", compact => {
    const inputs: MatchScoreInputs = { people: new Map([[1, person(1, false)]]), answers: new Map() };
    const result = buildCrmMatchRow(record(), inputs, null, compact);
    expect(result.singleAIsPersonalMatchmaking).toBe(false);
    expect(result.singleBIsPersonalMatchmaking).toBeUndefined();
  });
  it("keeps personal flags in the legacy staff proposal list", async () => {
    const db = harness([[record()], [person(1, false), person(2, true)], [], []]);
    const result = await testRouter.createCaller(context()).listPendingMatches();
    expect(result[0]).toMatchObject({ singleAIsPersonalMatchmaking: false, singleBIsPersonalMatchmaking: true, score: 81 });
    expect(db.select).toHaveBeenCalledTimes(4);
  });
  it.each([true, false])("carries opponent flag=%s through existing top-proposal SELECT and DTO", async flag => {
    const db = harness([[person(1, false)], [record({ status: "pending", approvalTokenA: null, proposedAt: null })], [person(2, flag)], [], []]);
    const result = await testRouter.createCaller(context()).getTopMatchesForSingle({ singleId: 1 });
    expect(result[0].opponent.isPersonalMatchmaking).toBe(flag);
    expect(db.select).toHaveBeenCalledTimes(5);
  });
  it.each([true, false])("preserves opponent flag=%s in read-only top-proposal fallback", async flag => {
    const db = harness([[person(1, false)], [], [person(2, flag)], [], []]);
    const result = await previewRegularCandidates(1);
    expect(result).toHaveLength(1); expect(result[0].opponent.isPersonalMatchmaking).toBe(flag);
    expect(result[0]).toMatchObject({ matchId: 0, status: "preview", approvedByA: false, approvedByB: false });
    expect(db.select).toHaveBeenCalledTimes(5);
  });
  it.each([null, "user"] as const)("denies all badge routes to %s before any data read", async role => {
    const caller = testRouter.createCaller(context(role));
    const operations = [() => caller.listSingles(), () => caller.checkCompatibility({ idA: 1, idB: 2, includeNarrative: false }),
      () => caller.getCrmMatchIndex(), () => caller.getCrmMatchDetails({ matchId: 10 }),
      () => caller.listPendingMatches(), () => caller.getTopMatchesForSingle({ singleId: 1 })];
    for (const operation of operations) await expect(operation()).rejects.toMatchObject({ code: role ? "FORBIDDEN" : "UNAUTHORIZED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});

describe("personal badge customer privacy", () => {
  it("excludes both personal-service fields from the existing customer profile projection", () => {
    expect(customerSingleColumns).not.toHaveProperty("isPersonalMatchmaking");
    expect(customerSingleColumns).not.toHaveProperty("personalMatchmakingStartedAt");
  });
  it("never returns personal-service metadata in public customer match responses", async () => {
    harness([[person(1, true)], [record()], [person(2, true)]]);
    const result = await testRouter.createCaller(context(null)).getMatches({ singleId: 1, token: "synthetic-owner-token" });
    expect(result).toHaveLength(1); expect(result[0].firstName).toBe("Synthetic 2");
    expect(result[0]).not.toHaveProperty("isPersonalMatchmaking");
    expect(result[0]).not.toHaveProperty("personalMatchmakingStartedAt");
  });
  it("never returns personal-service metadata from customer questionnaire profiles", async () => {
    harness([[person(1, true)]]);
    const result = await testRouter.createCaller(context(null)).getByQuestionnaireToken({ token: "synthetic-owner-token" });
    expect(result.id).toBe(1); expect(result).not.toHaveProperty("isPersonalMatchmaking");
    expect(result).not.toHaveProperty("personalMatchmakingStartedAt");
  });
  it("keeps the public dashboard partner allowlist free of personal-service flags", async () => {
    const db = harness([[person(2, true)]]);
    const result = await loadPersonalDashboardMatches(db, 1, [record()]);
    expect(result[0].other?.firstName).toBe("Synthetic 2");
    expect(JSON.stringify(result)).not.toContain("isPersonalMatchmaking");
    expect(JSON.stringify(result)).not.toContain("personalMatchmakingStartedAt");
    expect(db.select.mock.calls[0][0]).not.toHaveProperty("isPersonalMatchmaking");
  });
});
