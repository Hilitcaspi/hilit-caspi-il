import { readFileSync } from "node:fs";
import ts from "typescript";
import { initTRPC } from "@trpc/server";
import { z } from "zod";
import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { singles, matches, dnaQuizResults, plusPilotMembers, type Match } from "../drizzle/schema";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { BOOST_CANDIDATE_NOTE_MARKER } from "../shared/boostScorePolicy";
import { visibleMatchSql } from "./matchAvailabilityQueries";
import { getDashboardOwnResponse, loadPersonalDashboardMatches, sortDashboardMatches } from "./personalDashboardMatches";
import { loadPersonalDashboardReviewCandidates } from "./personalDashboardReviewCandidates";

// Execute only the actual dashboard procedure. No application/provider/DB imports.
const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let procedure = "";
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(source) === "getDashboard") procedure = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
if (!procedure) throw new Error("Dashboard procedure missing");
const t = initTRPC.create();
const getDb = vi.fn();
const dependencies = { router: t.router, publicProcedure: t.procedure, z, getDb, singles, matches, dnaQuizResults, plusPilotMembers, eq, and, or, sql, desc, visibleMatchSql, BOOST_CANDIDATE_NOTE_MARKER, loadPersonalDashboardMatches, wasMatchProposalSent, loadPersonalDashboardReviewCandidates };
const compiled = ts.transpileModule(`const testRouter = router({ getDashboard: ${procedure} });`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
const caller = () => testRouter.createCaller({}).getDashboard;
const NOW = 1_800_000_000_000;
const profile = { id: 10, firstName: "Synthetic owner", email: "owner@example.test", questionnaireToken: "synthetic-owner-token", questionnaireCompletedAt: NOW - 100 };
const partner = { id: 20, firstName: "Synthetic partner", age: 35, city: "QA", photoUrl: "/synthetic.jpg", dnaType: "anchor", phone: "0500000001", email: "partner@example.test", occupation: "QA", questionnaireToken: "must-not-leak", lastName: "Private", notes: "Private" };
function row(id: number, values: Partial<Match> = {}): Match {
  return { id, singleAId: 10, singleBId: 20, status: "pending", score: 80,
    proposedAt: null, createdAt: new Date(NOW - 1000), approvalExpiresAt: NOW + 1000,
    approvedByA: false, approvedByB: false, tokenAUsedAt: null, tokenBUsedAt: null,
    singleAConsent: false, singleBConsent: false, singleAConsentAt: null, singleBConsentAt: null,
    approvalTokenA: null, approvalTokenB: null, ownerApprovedAt: null,
    singleAToken: null, singleBToken: null, notes: null, autoExplanation: null,
    returnedToPoolAt: null, matchDetailStatus: null, ...values } as Match;
}
const sent = (id: number, values: Partial<Match> = {}) => row(id, { status: "proposed", approvalTokenA: "synthetic-proof", proposedAt: NOW - 100, ...values });
const dialect = new MySqlDialect();
function harness(matchRows: Match[] = [], people = [profile, partner]) {
  const queries: Array<{ table: unknown; fields?: string[]; sql: string; params: unknown[]; limit?: number }> = [];
  const forbidden = vi.fn(() => { throw new Error("Database writes forbidden"); });
  const db = {
    select: vi.fn((projection?: Record<string, any>) => {
      let table: unknown;
      let predicate: SQL;
      let query: typeof queries[number];
      const result = () => {
        let rows: any[] = [];
        if (table === singles) {
          rows = projection
            ? people.filter(person => query.params.includes(person.id))
            : people.filter(person => person.email?.toLowerCase() === query.params[0]);
        } else if (table === matches) {
          rows = matchRows.filter(match => query.params.includes(match.singleAId) || query.params.includes(match.singleBId));
          if (!projection) rows = rows.filter(match => !String(match.notes || "").includes(BOOST_CANDIDATE_NOTE_MARKER) || wasMatchProposalSent(match));
        }
        return rows.map(value => projection ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, value[column.name]])) : { ...value });
      };
      const chain: any = {
        from: (value: unknown) => { table = value; return chain; },
        where: (value: SQL) => {
          predicate = value;
          query = { table, fields: projection ? Object.keys(projection) : undefined, ...dialect.sqlToQuery(predicate) };
          queries.push(query);
          return chain;
        },
        orderBy: () => chain,
        limit: async (limit: number) => {
          if (table === matches) throw new Error("Dashboard history must not be capped before grouping");
          query.limit = limit;
          return result().slice(0, limit);
        },
        then: (resolve: (value: any[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    }),
    update: forbidden, insert: forbidden, delete: forbidden, transaction: forbidden,
  };
  getDb.mockResolvedValue(db);
  return { db, queries, forbidden };
}
async function dashboard() {
  return caller()({ email: profile.email, token: profile.questionnaireToken });
}
beforeEach(() => {
  getDb.mockReset();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("personal dashboard full history and privacy (isolated actual route)", () => {
  it("keeps an old-created latest sent proposal despite more than ten newer drafts, and returns all history", async () => {
    const drafts = Array.from({ length: 25 }, (_, index) => row(100 + index, { createdAt: new Date(NOW - 500 + index), proposedAt: NOW - 500 + index }));
    const history = Array.from({ length: 15 }, (_, index) => sent(200 + index, { status: "expired", proposedAt: NOW - 2000 - index }));
    const latest = sent(1, { createdAt: new Date(NOW - 10000), proposedAt: NOW - 1 });
    const h = harness([...drafts, ...history, latest]);
    const result = await dashboard();
    expect(result.matches).toHaveLength(16);
    expect(result.matches[0].matchId).toBe(1);
    expect(result.matches.filter((match: any) => match.status === "expired")).toHaveLength(15);
    const matchQuery = h.queries.find(query => query.table === matches)!;
    expect(matchQuery.sql).toContain("singleAId");
    expect(matchQuery.sql).toContain("singleBId");
    expect(matchQuery.sql).toContain(dialect.sqlToQuery(visibleMatchSql(BOOST_CANDIDATE_NOTE_MARKER)!).sql);
    expect(matchQuery.limit).toBeUndefined();
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it.each(["expired", "rejected"] as const)("retains public %s history and the member's saved affirmative response without contacts", async status => {
    const h = harness([sent(1, { status, tokenAUsedAt: NOW - 10, approvedByA: true, approvedByB: true })]);
    const result = (await dashboard()).matches[0];
    expect(result.other).toEqual({ firstName: partner.firstName, age: 35, city: "QA", photoUrl: "/synthetic.jpg", dnaType: "anchor" });
    expect(result).toMatchObject({ myResponse: "yes", myConsent: true, theirConsent: false, proposalSent: true, contactRevealed: false });
    expect(h.queries.filter(query => query.fields?.includes("phone"))).toHaveLength(0);
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("excludes all unsent drafts from route history while the unchanged helper still projects other:null", async () => {
    const h = harness([row(1), row(2, { status: "proposed", proposedAt: NOW }), row(3, { status: "expired", proposedAt: NOW }), row(4, { notes: `${BOOST_CANDIDATE_NOTE_MARKER} internal` })]);
    const result = await dashboard();
    expect(result.matches).toEqual([]);
    const unsent = await loadPersonalDashboardMatches(h.db, profile.id, [row(1), row(2, { status: "proposed", proposedAt: NOW }), row(3, { status: "expired", proposedAt: NOW })]);
    expect(unsent.map(match => match.matchId).sort()).toEqual([1, 2, 3]);
    expect(unsent.every(match => match.other === null && match.proposalSent === false)).toBe(true);
    expect(h.queries.filter(query => query.table === singles && query.fields)).toHaveLength(0);
  });

  it("preserves sent history even with a stale Boost candidate marker", async () => {
    harness([sent(1, { status: "expired", notes: `${BOOST_CANDIDATE_NOTE_MARKER} old`, autoExplanation: "[BOOST] synthetic" })]);
    expect((await dashboard()).matches[0]).toMatchObject({ proposalSource: "boost", proposalSent: true, other: { firstName: partner.firstName } });
  });

  it.each([
    { name: "not mutual", changes: { status: "matched", approvedByA: true, approvedByB: false } },
    { name: "mutual proposed", changes: { status: "proposed", approvedByA: true, approvedByB: true } },
    { name: "returned", changes: { status: "matched", approvedByA: true, approvedByB: true, returnedToPoolAt: NOW } },
    { name: "ended", changes: { status: "matched", approvedByA: true, approvedByB: true, matchDetailStatus: "ended" } },
  ])("blocks contacts for $name without changing match decisions", async ({ changes }) => {
    const h = harness([sent(1, changes as Partial<Match>)]);
    const result = (await dashboard()).matches[0];
    expect(result).toMatchObject({ contactRevealed: false, theirConsent: false });
    expect(result.other).not.toHaveProperty("phone");
    expect(result.other).not.toHaveProperty("email");
    expect(h.queries.some(query => query.fields?.includes("phone"))).toBe(false);
    expect(h.forbidden).not.toHaveBeenCalled();
  });

  it("loads public and contact fields at most once per category and emits an explicit allowlist", async () => {
    const h = harness([sent(1, { status: "matched", approvedByA: true, approvedByB: true }), sent(2), sent(3, { status: "expired" })]);
    const results = (await dashboard()).matches;
    const mutual = results.find((match: any) => match.matchId === 1);
    expect(mutual).toMatchObject({ contactRevealed: true, theirConsent: true, other: { phone: partner.phone, email: partner.email, occupation: partner.occupation } });
    expect(results.find((match: any) => match.matchId === 2).theirConsent).toBe(false);
    expect(h.queries.filter(query => query.fields?.includes("firstName"))).toHaveLength(1);
    expect(h.queries.filter(query => query.fields?.includes("phone"))).toHaveLength(1);
    expect(Object.keys(mutual).sort()).toEqual(["matchId", "status", "score", "proposedAt", "myConsent", "theirConsent", "myResponse", "approvalExpiresAt", "other", "contactRevealed", "returnedToPoolAt", "matchDetailStatus", "proposalSent", "proposalSource"].sort());
    for (const result of results) {
      for (const field of ["id", "singleAId", "singleBId", "approvalTokenA", "approvalTokenB", "questionnaireToken", "notes", "lastName"]) {
        expect(result).not.toHaveProperty(field);
        expect(result.other).not.toHaveProperty(field);
      }
    }
  });

  it("does not disclose the other side's affirmative decision before mutual assent", async () => {
    harness([sent(1, { approvedByB: true })]);
    expect((await dashboard()).matches[0]).toMatchObject({ myResponse: "pending", theirConsent: false });
  });

  it("authenticates existing email/token route before any match or counterpart lookup", async () => {
    const h = harness([sent(1)]);
    expect(await caller()({ email: profile.email, token: "wrong-token" })).toBeNull();
    expect(await caller()({ email: "other@example.test", token: profile.questionnaireToken })).toBeNull();
    expect(h.queries.every(query => query.table === singles && !query.fields)).toBe(true);
  });

  it("limits ownership to this member and supports the member on side B", async () => {
    const h = harness([sent(1, { singleAId: 20, singleBId: 10, approvedByB: true }), sent(2, { singleAId: 30, singleBId: 20 })]);
    const result = await dashboard();
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({ matchId: 1, myResponse: "yes", other: { firstName: partner.firstName } });
    expect(h.forbidden).not.toHaveBeenCalled();
  });
});

describe("own response and deterministic history ordering", () => {
  it("distinguishes untouched false defaults from explicit modern and legacy responses", () => {
    expect(getDashboardOwnResponse(row(1), true)).toBe("pending");
    expect(getDashboardOwnResponse(row(1, { tokenAUsedAt: NOW }), true)).toBe("no");
    expect(getDashboardOwnResponse(row(1, { approvedByA: true }), true)).toBe("yes");
    expect(getDashboardOwnResponse(row(1, { singleAConsentAt: NOW, singleAConsent: true }), true)).toBe("yes");
    expect(getDashboardOwnResponse(row(1, { singleAConsentAt: NOW }), true)).toBe("no");
    expect(getDashboardOwnResponse(row(1, { singleAConsent: true }), true)).toBe("pending");
    expect(getDashboardOwnResponse(row(1, { tokenBUsedAt: NOW }), false)).toBe("no");
  });
  it("sorts by proposal date, fallback creation date, then creation and id without mutating rows", () => {
    const rows = [row(1, { proposedAt: NOW, createdAt: new Date(NOW - 20) }), row(2, { proposedAt: NOW, createdAt: new Date(NOW - 10) }), row(3, { proposedAt: NOW, createdAt: new Date(NOW - 10) }), row(4, { proposedAt: null, createdAt: new Date(NOW + 1) })];
    expect(sortDashboardMatches(rows).map(match => match.id)).toEqual([4, 3, 2, 1]);
    expect(rows.map(match => match.id)).toEqual([1, 2, 3, 4]);
  });
});
