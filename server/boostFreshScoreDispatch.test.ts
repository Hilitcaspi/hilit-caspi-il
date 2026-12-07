import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  crmTeamTasks, matchBoostMemberships, matchBoostRequests, matchmakingAnswers,
  matches, plusPilotMembers, singles,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), computeFullScore: vi.fn(), passesHardFilters: vi.fn(),
  sendEmail: vi.fn(), sendInitialMatchSmsOnce: vi.fn(), buildMatchProposalEmail: vi.fn(),
  recordProposalEmailResults: vi.fn(), queuePostBoostPlusUpsell: vi.fn(), sendSMS: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./compatibility", () => ({ computeFullScore: mocks.computeFullScore, passesHardFilters: mocks.passesHardFilters }));
vi.mock("./matchmakingMetrics", () => ({ getMissingProfileFields: vi.fn(() => []) }));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("./vibrate", () => ({ sendSMS: mocks.sendSMS }));
vi.mock("./matchSms", () => ({ sendInitialMatchSmsOnce: mocks.sendInitialMatchSmsOnce }));
vi.mock("./emailTemplates", () => ({ buildMatchProposalEmail: mocks.buildMatchProposalEmail }));
vi.mock("./matchDeliveryLog", () => ({ recordProposalEmailResults: mocks.recordProposalEmailResults }));
vi.mock("./lifecycleEmailQueue", () => ({ queuePostBoostPlusUpsell: mocks.queuePostBoostPlusUpsell }));
// The real exclusion loader is safe: its SELECT is evaluated by the same mock.
import { BOOST_CONSENT_VERSION, fulfillPaidBoostPayment, matchBoostRouter } from "./matchBoostRouter";

const NOW = Date.parse("2026-12-01T12:00:00Z");
const BOOST_NOTE = "[BOOST_CANDIDATE] synthetic pending draft";
const TRANSACTION = "synthetic-fresh-score-payment";
const TOKEN = "synthetic-personal-token-123456789";
const dialect = new MySqlDialect();
type Row = Record<string, any>;
type Write = { table: unknown; patch: Row; sql: string; params: unknown[]; affectedRows: number };
const tables = [singles, matches, matchBoostRequests, matchBoostMemberships, matchmakingAnswers, plusPilotMembers, crmTeamTasks];

/**
 * Evaluate the actual compiled Drizzle WHERE, rather than returning canned rows
 * or accepting every write. Only the small SELECT/UPDATE predicate grammar used
 * by these routes is supported; an unknown table, column, or SQL token fails.
 * Object.is deliberately supports nonfinite synthetic legacy DTO scores without
 * claiming MySQL can persist NaN/Infinity in a FLOAT column.
 */
function predicate(condition: any): (row: Row) => boolean {
  if (!condition) throw new Error("Synthetic query requires WHERE");
  const compiled = dialect.sqlToQuery(condition);
  const tokens: Array<{ kind: string; value?: any }> = [];
  const pattern = /\s*(`[^`]+`\.`[^`]+`|<>|!=|=|[(),?]|and\b|or\b|is\b|not\b|null\b|in\b|lower\b|trim\b)/iy;
  let offset = 0;
  let parameter = 0;
  while (offset < compiled.sql.length) {
    pattern.lastIndex = offset;
    const found = pattern.exec(compiled.sql);
    if (!found) {
      if (!compiled.sql.slice(offset).trim()) break;
      throw new Error(`Unsupported synthetic WHERE: ${compiled.sql}`);
    }
    offset = pattern.lastIndex;
    const token = found[1];
    if (token === "?") tokens.push({ kind: "value", value: compiled.params[parameter++] });
    else if (token.startsWith("`")) {
      const [, tableName, columnName] = /^`([^`]+)`\.`([^`]+)`$/.exec(token)!;
      const table = tables.find(t => getTableName(t) === tableName);
      const entry = table && Object.entries(getTableColumns(table)).find(([, column]) => column.name === columnName);
      if (!entry) throw new Error(`Unknown synthetic column: ${token}`);
      tokens.push({ kind: "column", value: entry[0] });
    } else tokens.push({ kind: token.toLowerCase() });
  }
  if (parameter !== compiled.params.length) throw new Error("Unconsumed synthetic SQL parameter");
  let index = 0;
  const take = (kind: string) => {
    if (tokens[index]?.kind !== kind) throw new Error(`Expected ${kind} in synthetic WHERE: ${compiled.sql}`);
    index++;
  };
  const value = (): ((row: Row) => any) => {
    const token = tokens[index++];
    if (token?.kind === "column") return row => row[token.value];
    if (token?.kind === "value") return () => token.value;
    if (token?.kind === "null") return () => null;
    if (token?.kind === "lower" || token?.kind === "trim") {
      take("(");
      const inner = value();
      take(")");
      return row => token.kind === "lower" ? String(inner(row)).toLowerCase() : String(inner(row)).trim();
    }
    throw new Error(`Unsupported scalar in synthetic WHERE: ${compiled.sql}`);
  };
  const equal = (a: any, b: any) => Object.is(a, b) || (typeof a === "boolean" && Number(a) === b);
  const atom = (): ((row: Row) => boolean) => {
    if (tokens[index]?.kind === "(") {
      take("("); const inner = disjunction(); take(")"); return inner;
    }
    const left = value();
    const operator = tokens[index++]?.kind;
    if (operator === "is") {
      const negate = tokens[index]?.kind === "not";
      if (negate) take("not");
      take("null");
      return row => negate ? left(row) != null : left(row) == null;
    }
    if (operator === "in") {
      take("(");
      const options = [value()];
      while (tokens[index]?.kind === ",") { take(","); options.push(value()); }
      take(")");
      return row => options.some(option => equal(left(row), option(row)));
    }
    if (!["=", "!=", "<>"].includes(operator || "")) throw new Error(`Unsupported operator in ${compiled.sql}`);
    const right = value();
    return row => operator === "=" ? equal(left(row), right(row)) : !equal(left(row), right(row));
  };
  const conjunction = (): ((row: Row) => boolean) => {
    let result = atom();
    while (tokens[index]?.kind === "and") {
      take("and"); const left = result; const right = atom(); result = row => left(row) && right(row);
    }
    return result;
  };
  const disjunction = (): ((row: Row) => boolean) => {
    let result = conjunction();
    while (tokens[index]?.kind === "or") {
      take("or"); const left = result; const right = conjunction(); result = row => left(row) || right(row);
    }
    return result;
  };
  const result = disjunction();
  if (index !== tokens.length) throw new Error(`Unconsumed synthetic WHERE: ${compiled.sql}`);
  return result;
}

function fixture(storedScore: number = 80, requestStatus: "awaiting_payment" | "refunded" = "awaiting_payment") {
  const party = (id: number, gender: string): Row => ({
    id, firstName: `Synthetic ${id}`, lastName: "Fixture", email: `fixture-${id}@example.invalid`,
    phone: `synthetic-phone-${id}`, gender, age: 35, city: "Synthetic City", occupation: "QA",
    height: 175, dnaType: "anchor", isActive: true, isPaid: true, isSeed: false,
    boostExcluded: false, photoUrl: "/synthetic.jpg", questionnaireCompletedAt: NOW - 1000,
    questionnaireToken: TOKEN,
  });
  const partyA = party(101, "female");
  const partyB = party(202, "male");
  const match: Row = {
    id: 303, singleId: partyA.id, matchedSingleId: partyB.id, singleAId: partyA.id, singleBId: partyB.id,
    status: "pending", score: storedScore, notes: BOOST_NOTE, returnedToPoolAt: null,
    approvedByA: false, approvedByB: false, contactRevealedAt: null, ownerApprovedAt: null,
    approvalTokenA: null, approvalTokenB: null, tokenAUsedAt: null, tokenBUsedAt: null,
    singleAConsent: false, singleBConsent: false, waSentAt: null, createdAt: NOW - 5000,
  };
  const request: Row = {
    id: 404, singleId: partyA.id, matchId: match.id, source: "paid", status: requestStatus,
    amountAgorot: 1990, providerTransactionId: requestStatus === "refunded" ? TRANSACTION : null,
    paidAt: requestStatus === "refunded" ? NOW - 2000 : null, fulfilledAt: null,
    // An expired pending checkout does not hide an otherwise eligible status option.
    expiresAt: requestStatus === "refunded" ? null : NOW - 1000,
    requestedAt: NOW - 5000, decisionReason: requestStatus === "refunded" ? "boost_credit_available:synthetic" : "synthetic-checkout",
  };
  const memberships = [partyA, partyB].map(p => ({
    singleId: p.id, status: "active", consentVersion: BOOST_CONSENT_VERSION,
    algorithmicDisclosureAccepted: true, anonymousProfileAccepted: true, termsAccepted: true,
    consentedAt: NOW - 1000, lastActiveAt: NOW - 1000,
  }));
  const answersA = [{ questionId: "synthetic-a", value: 1 }];
  const answersB = [{ questionId: "synthetic-b", value: 2 }];
  const state = new Map<unknown, Row[]>([
    [singles, [partyA, partyB]], [matches, [match]], [matchBoostRequests, [request]],
    [matchBoostMemberships, memberships], [plusPilotMembers, []], [crmTeamTasks, []],
    [matchmakingAnswers, [
      { singleId: partyA.id, answersJson: JSON.stringify(answersA) },
      { singleId: partyB.id, answersJson: JSON.stringify(answersB) },
    ]],
  ]);
  const writes: Write[] = [];
  const reads: Array<{ table: unknown; sql: string; params: unknown[] }> = [];
  const hooks: {
    beforeProposalClaim?: () => void;
    beforeCreditClaim?: () => void | Promise<void>;
  } = {};
  const rowsFor = (table: unknown) => {
    const rows = state.get(table);
    if (!rows) throw new Error("Unexpected synthetic table");
    return rows;
  };
  const db: any = {
    select: vi.fn((selection?: Record<string, any>) => {
      let table: unknown;
      let condition: any;
      let order: any;
      const execute = (limit?: number) => {
        const compiled = dialect.sqlToQuery(condition);
        reads.push({ table, ...compiled });
        let rows = rowsFor(table).filter(predicate(condition));
        if (order) rows = [...rows].sort((a, b) => Number(b.requestedAt) - Number(a.requestedAt));
        if (limit !== undefined) rows = rows.slice(0, limit);
        return rows.map(row => selection
          ? Object.fromEntries(Object.entries(selection).map(([key, column]) => {
            const field = Object.entries(getTableColumns(table as typeof matches)).find(([, c]) => c === column)?.[0];
            if (!field) throw new Error("Unexpected synthetic projection");
            return [key, row[field]];
          })) : { ...row });
      };
      const query: any = {
        from: (input: unknown) => { table = input; return query; },
        where: (input: any) => { condition = input; return query; },
        orderBy: (input: any) => { order = input; return query; },
        limit: async (limit: number) => execute(limit),
        then: (resolve: (rows: Row[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve().then(() => execute()).then(resolve, reject),
      };
      return query;
    }),
    update: vi.fn((table: unknown) => {
      if (![matches, matchBoostRequests, crmTeamTasks].includes(table as any)) throw new Error("Customer/consent writes forbidden");
      return { set: (patch: Row) => ({ where: async (condition: any) => {
        if (table === matches && patch.status === "proposed") hooks.beforeProposalClaim?.();
        if (table === matchBoostRequests && patch.decisionReason === "boost_credit_redeemed") await hooks.beforeCreditClaim?.();
        const compiled = dialect.sqlToQuery(condition);
        const rows = rowsFor(table).filter(predicate(condition));
        rows.forEach(row => Object.assign(row, patch));
        writes.push({ table, patch: { ...patch }, ...compiled, affectedRows: rows.length });
        return [{ affectedRows: rows.length }];
      } }) };
    }),
    insert: vi.fn(() => { throw new Error("Unexpected synthetic insert"); }),
    delete: vi.fn(() => { throw new Error("Unexpected synthetic delete"); }),
    transaction: vi.fn(async (work: (tx: any) => any) => {
      const snapshot = [...state].flatMap(([, rows]) => rows.map(row => [row, { ...row }] as const));
      try { return await work(db); }
      catch (error) {
        for (const [row, saved] of snapshot) {
          for (const key of Object.keys(row)) delete row[key];
          Object.assign(row, saved);
        }
        throw error;
      }
    }),
  };
  mocks.getDb.mockResolvedValue(db);
  const ctx = { user: null, teamMember: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
  const caller = matchBoostRouter.createCaller(ctx);
  const identity = { email: partyA.email, token: TOKEN };
  return {
    db, state, writes, reads, hooks, partyA, partyB, match, request, memberships, answersA, answersB,
    status: () => caller.getMyStatus(identity),
    redeem: () => caller.redeemPaidCredit({ ...identity, matchId: match.id, entryChannel: "personal_area" }),
    callback: () => fulfillPaidBoostPayment({ email: partyA.email, transactionId: TRANSACTION, amountAgorot: 1990 }),
  };
}

function expectNoDelivery() {
  expect(mocks.sendEmail).not.toHaveBeenCalled();
  expect(mocks.sendInitialMatchSmsOnce).not.toHaveBeenCalled();
  expect(mocks.buildMatchProposalEmail).not.toHaveBeenCalled();
  expect(mocks.recordProposalEmailResults).not.toHaveBeenCalled();
  expect(mocks.queuePostBoostPlusUpsell).not.toHaveBeenCalled();
}
function expectCredit(f: ReturnType<typeof fixture>) {
  expect(f.request).toMatchObject({ status: "refunded", fulfilledAt: null });
  expect(f.request.decisionReason).toMatch(/^boost_credit_available/);
  expect(f.match).toMatchObject({ status: "pending", contactRevealedAt: null, approvedByA: false, approvedByB: false });
}
function expectDeliveredOnce(f: ReturnType<typeof fixture>, stored: number) {
  expect(f.request).toMatchObject({ status: "approved", fulfilledAt: NOW });
  expect(f.match).toMatchObject({
    status: "proposed", score: 78, approvedByA: false, approvedByB: false,
    tokenAUsedAt: null, tokenBUsedAt: null, singleAConsent: false, singleBConsent: false,
    contactRevealedAt: null, ownerApprovedAt: null,
  });
  expect(f.match.approvalTokenA).toEqual(expect.any(String));
  expect(f.match.approvalTokenB).toEqual(expect.any(String));
  expect(f.match.approvalTokenA).not.toBe(f.match.approvalTokenB);
  expect(JSON.parse(f.match.scoreBreakdown)).toMatchObject({ total: 78, source: "boost_on_demand" });
  const claim = f.writes.filter(w => w.table === matches && w.patch.status === "proposed");
  expect(claim).toHaveLength(1);
  expect(claim[0].affectedRows).toBe(1);
  // Inspect real compiled predicates, not implementation source text.
  for (const column of ["id", "status", "returnedToPoolAt", "score", "notes"]) expect(claim[0].sql).toContain(`\`matches\`.\`${column}\``);
  expect(claim[0].params).toEqual([f.match.id, "pending", stored, BOOST_NOTE]);
  expect(mocks.computeFullScore).toHaveBeenCalledWith(
    expect.objectContaining({ id: f.partyA.id }), expect.objectContaining({ id: f.partyB.id }), f.answersA, f.answersB,
  );
  expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
  expect(mocks.sendEmail.mock.calls.map(([input]) => input.to.email)).toEqual([f.partyA.email, f.partyB.email]);
  expect(mocks.buildMatchProposalEmail.mock.calls.map(([input]) => [input.compatibilityScore, input.proposalSource, input.boostRole]))
    .toEqual([[78, "boost", "sender"], [78, "boost", "recipient"]]);
  expect(mocks.sendInitialMatchSmsOnce).toHaveBeenCalledOnce();
  expect(mocks.sendInitialMatchSmsOnce).toHaveBeenCalledWith(f.db, expect.objectContaining({ matchId: f.match.id, score: 78, proposalSource: "boost" }));
  expect(mocks.recordProposalEmailResults).toHaveBeenCalledOnce();
  expect(mocks.queuePostBoostPlusUpsell).toHaveBeenCalledOnce();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.computeFullScore.mockReset().mockReturnValue({ total: 78, dna: 78, questionnaire: 78 });
  mocks.passesHardFilters.mockReset().mockReturnValue({ pass: true });
  mocks.sendEmail.mockReset().mockResolvedValue({ success: true, messageId: "synthetic-email-accepted" });
  mocks.sendInitialMatchSmsOnce.mockReset().mockResolvedValue({ sentA: true, sentB: true });
  mocks.buildMatchProposalEmail.mockReturnValue({ subject: "synthetic-proposal", htmlBody: "synthetic-anonymous-card" });
  mocks.recordProposalEmailResults.mockResolvedValue(undefined);
  mocks.queuePostBoostPlusUpsell.mockResolvedValue(undefined);
  mocks.sendSMS.mockImplementation(() => { throw new Error("Direct provider access forbidden"); });
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in synthetic Boost tests"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.sendSMS).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fresh-score Boost dispatch through actual status/payment/credit routes (synthetic only)", () => {
  it("offers stored 80/current 78 and fulfills a verified paid callback exactly once, including payment replay", async () => {
    const f = fixture(80);
    expect(await f.status()).toMatchObject({ eligible: true, topScore: 78, options: [{ matchId: f.match.id, card: { score: 78 } }] });
    expect(f.match.score).toBe(80);
    expect(f.writes).toEqual([]);
    expect(await f.callback()).toMatchObject({ success: true, delivered: true, creditAvailable: false, alreadyProcessed: false });
    expect(await f.callback()).toMatchObject({ delivered: true, alreadyProcessed: true });
    expectDeliveredOnce(f, 80);
  });

  it("offers stored 80/current 78 with a reusable paid credit and redeems once without a second claim or send", async () => {
    const f = fixture(80, "refunded");
    expect(await f.status()).toMatchObject({ eligible: true, creditAvailable: true, creditCount: 1, topScore: 78 });
    expect(await f.redeem()).toMatchObject({ success: true, status: "approved", alreadySent: false });
    await expect(f.redeem()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expectDeliveredOnce(f, 80);
    const claims = f.writes.filter(w => w.patch.decisionReason === "boost_credit_redeemed");
    expect(claims).toHaveLength(1);
    expect(claims[0].params).toEqual([f.request.id, "refunded"]);
  });

  it.each([59, 79.5, 81, NaN])("uses current 78, not synthetic legacy stored %s, for a Boost-lane paid dispatch", async stored => {
    const f = fixture(stored);
    expect(await f.status()).toMatchObject({ eligible: true, topScore: 78 });
    expect(await f.callback()).toMatchObject({ delivered: true, creditAvailable: false });
    expectDeliveredOnce(f, stored);
  });

  it("recalculates stored 78/current 80 before refusing delivery, repairs only the stale draft and preserves paid credit on replay", async () => {
    const f = fixture(78);
    mocks.computeFullScore.mockReturnValue({ total: 80 });
    expect(await f.status()).toMatchObject({ eligible: false, options: [] });
    expect(await f.callback()).toMatchObject({ delivered: false, creditAvailable: true });
    expect(mocks.computeFullScore).toHaveBeenCalledWith(expect.objectContaining({ id: 101 }), expect.objectContaining({ id: 202 }), f.answersA, f.answersB);
    expect(f.match).toMatchObject({ score: 80, notes: "[REGULAR_REVIEW] synthetic pending draft" });
    expectCredit(f);
    expect(await f.callback()).toMatchObject({ creditAvailable: true, alreadyProcessed: true });
    expect(f.db.transaction).not.toHaveBeenCalled();
    expectNoDelivery();
  });

  it("never converts a regular-review draft with current 78 into a Boost via callback or paid-credit redemption", async () => {
    const f = fixture(80);
    f.match.notes = "[REGULAR_REVIEW] synthetic owner-only draft";
    expect(await f.status()).toMatchObject({ eligible: false, options: [] });
    expect(await f.callback()).toMatchObject({ delivered: false, creditAvailable: true });
    await expect(f.redeem()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expectCredit(f);
    expect(f.match.notes).toBe("[REGULAR_REVIEW] synthetic owner-only draft");
    expect(f.writes.filter(w => w.table === matches)).toEqual([]);
    expectNoDelivery();
  });

  it("checks the saved score AND notes in proposal CAS; either concurrent change preserves credit without sending", async () => {
    for (const field of ["score", "notes"] as const) {
      const f = fixture(80, "refunded");
      f.hooks.beforeProposalClaim = () => { f.match[field] = field === "score" ? 81 : "[REGULAR_REVIEW] concurrent synthetic review"; };
      await expect(f.redeem()).rejects.toMatchObject({ code: "CONFLICT" });
      expectCredit(f);
      const claim = f.writes.find(w => w.table === matches && w.patch.status === "proposed")!;
      expect(claim, "The final proposal CAS must be attempted before reporting its conflict").toBeDefined();
      expect(claim.params).toEqual([f.match.id, "pending", 80, BOOST_NOTE]);
      expect(claim.affectedRows).toBe(0);
      expect(f.writes.some(w => w.patch.status === "reviewing")).toBe(false);
    }
    expectNoDelivery();
  });

  it("rechecks counterpart consent after an offered credit option and its claim, preserving credit when consent is withdrawn", async () => {
    const f = fixture(80, "refunded");
    expect(await f.status()).toMatchObject({ eligible: true });
    f.hooks.beforeCreditClaim = () => { f.memberships[1].anonymousProfileAccepted = false; };
    await expect(f.redeem()).rejects.toMatchObject({ code: "CONFLICT" });
    expectCredit(f);
    expect(f.reads.filter(read => read.table === matchBoostMemberships).map(read => read.params))
      .toContainEqual([f.partyA.id, f.partyB.id]); // final dispatch reloads BOTH consents
    expect(f.db.transaction).not.toHaveBeenCalled();
    expectNoDelivery();
  });

  it("blocks a paid callback when the counterpart has an active relationship despite a fresh in-range score", async () => {
    const f = fixture(80);
    f.state.get(matches)!.push({ id: 999, singleAId: f.partyB.id, singleBId: 888, status: "matched", matchDetailStatus: null, returnedToPoolAt: null });
    expect(await f.callback()).toMatchObject({ delivered: false, creditAvailable: true });
    expect(mocks.computeFullScore).toHaveBeenCalledOnce();
    expectCredit(f);
    expect(f.db.transaction).not.toHaveBeenCalled();
    expectNoDelivery();
  });

  it("requires the reverse mutual hard filter, not only requester eligibility, before a paid dispatch", async () => {
    const f = fixture(80);
    mocks.passesHardFilters.mockImplementation((a: Row) => ({ pass: a.id !== f.partyB.id }));
    expect(await f.callback()).toMatchObject({ delivered: false, creditAvailable: true });
    expect(mocks.passesHardFilters.mock.calls.map(([a, b]) => [a.id, b.id])).toEqual([[101, 202], [202, 101]]);
    expect(mocks.computeFullScore).not.toHaveBeenCalled();
    expectCredit(f);
    expectNoDelivery();
  });

  it("allows only one paid-credit claimant when both routes load the same available credit", async () => {
    const f = fixture(80, "refunded");
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let contenders = 0;
    f.hooks.beforeCreditClaim = async () => { if (++contenders === 2) release(); await barrier; };
    const outcomes = await Promise.allSettled([f.redeem(), f.redeem()]);
    expect(contenders).toBe(2);
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
    expect(f.writes.filter(w => w.patch.decisionReason === "boost_credit_redeemed").map(w => w.affectedRows).sort()).toEqual([0, 1]);
    expectDeliveredOnce(f, 80);
  });

  it("rolls back a failed recipient delivery, restores reusable credit, and succeeds exactly once on a later retry", async () => {
    const f = fixture(80, "refunded");
    mocks.sendEmail.mockImplementation(async (input: Row) => ({ success: input.to.email === f.partyA.email, error: "synthetic-recipient-failure" }));
    mocks.sendInitialMatchSmsOnce.mockResolvedValue({ sentA: true, sentB: false });
    await expect(f.redeem()).rejects.toThrow("boost_recipient_delivery_failed");
    expectCredit(f);
    expect(f.match).toMatchObject({ approvalTokenA: null, approvalTokenB: null, approvalExpiresAt: null, proposedAt: null, waSentAt: null });
    expect(f.match.notes).toMatch(/^\[BOOST_CANDIDATE\]/);
    expect(f.writes.find(w => w.table === matches && w.patch.status === "pending")).toMatchObject({ affectedRows: 1 });
    expect(mocks.queuePostBoostPlusUpsell).not.toHaveBeenCalled();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    mocks.sendEmail.mockResolvedValue({ success: true, messageId: "synthetic-retry-accepted" });
    mocks.sendInitialMatchSmsOnce.mockResolvedValue({ sentA: true, sentB: true });
    expect(await f.redeem()).toMatchObject({ status: "approved" });
    await expect(f.redeem()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.request).toMatchObject({ status: "approved", fulfilledAt: NOW });
    expect(f.match).toMatchObject({ status: "proposed", score: 78, contactRevealedAt: null, approvedByA: false, approvedByB: false });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(4); // one failed attempt, one successful retry, no replay
    expect(mocks.sendInitialMatchSmsOnce).toHaveBeenCalledTimes(2);
    expect(mocks.queuePostBoostPlusUpsell).toHaveBeenCalledOnce();
  });
});
