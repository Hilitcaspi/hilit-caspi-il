import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, is, SQL, Column } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { crmLeads, emailLog, lifecycleMessageKeys, lifecycleRunClaims, matchBoostMemberships, matchBoostRequests, matches, matchmakingAnswers, plusPilotMembers, singles } from "../drizzle/schema";

const external = vi.hoisted(() => ({ getDb: vi.fn(), provider: vi.fn(() => { throw new Error("Provider forbidden in Boost invitation tests"); }) }));
vi.mock("./db", () => ({ getDb: external.getDb }));
vi.mock("mysql2/promise", () => ({ default: { createPool: () => { throw new Error("Live DB forbidden"); } }, createPool: () => { throw new Error("Live DB forbidden"); } }));
vi.mock("./brevo", () => ({ sendEmail: external.provider }));
vi.mock("./vibrate", () => ({ sendSMS: external.provider }));
vi.mock("./matchSms", () => ({ sendInitialMatchSmsOnce: external.provider }));
vi.mock("./matchProposalEmail", () => ({ sendMatchProposalEmail: external.provider }));

import { processBoostOpportunityEmails, refreshBoostOpportunityEmailForDelivery } from "./lifecycleEmailQueue";
import { BOOST_CONSENT_VERSION, getEligibleBoostOpportunityForSingle } from "./matchBoostRouter";
import { computeFullScore } from "./compatibility";

const NOW = Date.parse("2026-12-19T09:00:00Z");
const DAY = 86_400_000;
const dialect = new MySqlDialect();
const tables = [crmLeads, emailLog, lifecycleMessageKeys, lifecycleRunClaims, matchBoostMemberships, matchBoostRequests, matches, matchmakingAnswers, plusPilotMembers, singles];
type Row = Record<string, any>;
type Joined = Record<string, Row>;
const propertyNames = new Map<string, Record<string, string>>(tables.map(table => [getTableName(table), Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]) => [column.name, key]))]));
const propertyName = (table: string, column: string) => propertyNames.get(table)?.[column] ?? column;
const comparable = (value: any) => typeof value === "boolean" ? Number(value) : value;

function member(id = 10, overrides: Row = {}) {
  return { id, firstName: "Dana", lastName: "Synthetic", email: `member-${id}@example.com`, phone: "0500000000", gender: "female", seekingGender: "male", age: 35, city: "Tel Aviv", height: 168, occupation: "QA", religiosity: "secular", about: "Synthetic profile with enough detail for deterministic tests", partnerDescription: "Synthetic partner description", photoUrl: "/synthetic.jpg", dnaType: "anchor", questionnaireCompletedAt: NOW - 1000, createdAt: NOW - 90 * DAY, isActive: true, isPaid: true, isSeed: false, boostExcluded: false, consentMatchmaking: true, consentEmailMarketing: true, questionnaireToken: "synthetic-personal-token-123456", ...overrides };
}
function membership(singleId: number) {
  return { id: singleId, singleId, status: "active", consentVersion: BOOST_CONSENT_VERSION, algorithmicDisclosureAccepted: true, anonymousProfileAccepted: true, termsAccepted: true, consentedAt: NOW - 1000, lastActiveAt: NOW - 1000, eligibleAt: NOW - singleId };
}
function claimKey(email: string, matchId: number) {
  const hash = crypto.createHash("sha256").update(email.toLowerCase().trim()).digest("hex");
  return `one:${hash}:boost_opportunity_v1:${matchId}:1`;
}

/** Evaluate the real Drizzle predicates, not a scripted list of successful responses.
 * Unsupported SQL fails closed. No DB driver, external provider, or network is used. */
function predicate(expression: SQL | undefined): (row: Joined) => boolean {
  if (!expression) return () => true;
  const query = dialect.sqlToQuery(expression);
  const tokens = query.sql.match(/`[^`]+`\.`[^`]+`|\?|>=|<=|<>|!=|=|>|<|\(|\)|,|'[^']*'|[a-z_]+|\d+/gi) ?? [];
  let index = 0;
  let parameter = 0;
  const peek = () => tokens[index]?.toLowerCase();
  const take = () => tokens[index++];
  const expectToken = (token: string) => { if (take()?.toLowerCase() !== token) throw new Error(`Unsupported SQL: ${query.sql}`); };
  type Value = (row: Joined) => any;
  function value(): Value {
    const token = take();
    if (token === "?") { const result = query.params[parameter++]; return () => result; }
    if (/^`/.test(token)) {
      const [, table, column] = token.match(/^`([^`]+)`\.`([^`]+)`$/)!;
      return row => row[table]?.[propertyName(table, column)];
    }
    if (["lower", "trim"].includes(token?.toLowerCase())) {
      expectToken("("); const inner = value(); expectToken(")");
      return token.toLowerCase() === "lower" ? row => String(inner(row) ?? "").toLowerCase() : row => String(inner(row) ?? "").trim();
    }
    if (/^'/.test(token)) return () => token.slice(1, -1);
    if (/^\d+$/.test(token)) return () => Number(token);
    throw new Error(`Unsupported operand ${token}: ${query.sql}`);
  }
  function atom(): Value {
    if (peek() === "(") { take(); const inner = expressionOr(); expectToken(")"); return inner; }
    const left = value();
    const op = take()?.toLowerCase();
    if (op === "is") { expectToken("null"); return row => left(row) == null; }
    if (op === "in") {
      expectToken("("); const items = [value()];
      while (peek() === ",") { take(); items.push(value()); }
      expectToken(")"); return row => items.some(item => item(row) === left(row));
    }
    const right = value();
    if (op === "=") return row => comparable(left(row)) === comparable(right(row));
    if (op === "<>" || op === "!=") return row => left(row) != null && left(row) !== right(row);
    if (op === ">") return row => left(row) > right(row);
    if (op === "<") return row => left(row) < right(row);
    if (op === "like") return row => new RegExp(`^${String(right(row)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`).test(String(left(row) ?? ""));
    throw new Error(`Unsupported operator ${op}: ${query.sql}`);
  }
  function expressionAnd(): Value {
    let left = atom();
    while (peek() === "and") { take(); const a = left; const b = atom(); left = row => a(row) && b(row); }
    return left;
  }
  function expressionOr(): Value {
    let left = expressionAnd();
    while (peek() === "or") { take(); const a = left; const b = expressionAnd(); left = row => a(row) || b(row); }
    return left;
  }
  const result = expressionOr();
  if (index !== tokens.length || parameter !== query.params.length) throw new Error(`Incomplete SQL: ${query.sql}`);
  return result;
}

function memoryDb() {
  const data = new Map<any, Row[]>(tables.map(table => [table, []]));
  const state = { ensureUpdates: 0, availabilityReads: 0, globalAvailabilityReads: 0, lostClaim: false, failEmailInsert: false, beforeFreshAvailability: undefined as (() => void) | undefined, completed: [] as Row[], insertedMatches: [] as Row[] };
  const rows = (table: any) => { const result = data.get(table); if (!result) throw new Error("Unknown table"); return result; };
  const project = (selection: any, joined: Joined): Row => {
    if (is(selection, Column)) return joined[getTableName(selection.table)]?.[propertyName(getTableName(selection.table), selection.name)];
    if (tables.includes(selection)) return joined[getTableName(selection)];
    return Object.fromEntries(Object.entries(selection).map(([key, item]) => [key, project(item, joined)]));
  };
  const db: any = {
    select: (selection?: any) => {
      let table: any; let filter: SQL | undefined; let join: { table: any; on: SQL } | undefined; let limit = Infinity;
      const execute = () => {
        if (!table) throw new Error("Missing table");
        if (table === matches && selection?.approvalTokenA) {
          state.availabilityReads++;
          const params = filter ? dialect.sqlToQuery(filter).params : [];
          if (params.length === 2) state.globalAvailabilityReads++;
          else state.beforeFreshAvailability?.();
        }
        let result: Joined[] = rows(table).map(row => ({ [getTableName(table)]: row }));
        if (join) result = result.flatMap(row => rows(join!.table).map(other => ({ ...row, [getTableName(join!.table)]: other })).filter(predicate(join!.on)));
        return result.filter(predicate(filter)).slice(0, limit).map(row => selection ? project(selection, row) : { ...row[getTableName(table)] });
      };
      const chain: any = { from: (value: any) => { table = value; return chain; }, innerJoin: (value: any, on: SQL) => { join = { table: value, on }; return chain; }, where: (value: SQL) => { filter = value; return chain; }, orderBy: () => chain, limit: (value: number) => { limit = value; return chain; }, then: (resolve: any, reject: any) => Promise.resolve().then(execute).then(resolve, reject) };
      return chain;
    },
    execute: async (expression: SQL) => {
      const query = dialect.sqlToQuery(expression);
      if (/INSERT IGNORE INTO lifecycle_run_claims/.test(query.sql)) {
        const [runKey, startedAt] = query.params;
        if (rows(lifecycleRunClaims).some(row => row.runKey === runKey)) return [{ affectedRows: 0 }];
        rows(lifecycleRunClaims).push({ runKey, startedAt, status: "running" });
        return [{ affectedRows: 1 }];
      }
      if (/INSERT IGNORE INTO lifecycle_message_keys/.test(query.sql)) {
        const [messageKey, createdAt] = query.params;
        if (state.lostClaim) {
          if (!rows(lifecycleMessageKeys).some(row => row.messageKey === messageKey)) rows(lifecycleMessageKeys).push({ messageKey, createdAt, emailLogId: null });
          return [{ affectedRows: 0 }];
        }
        if (rows(lifecycleMessageKeys).some(row => row.messageKey === messageKey)) return [{ affectedRows: 0 }];
        rows(lifecycleMessageKeys).push({ messageKey, createdAt, emailLogId: null });
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected raw SQL: ${query.sql}`);
    },
    update: (table: any) => ({ set: (patch: Row) => ({ where: async (filter: SQL) => {
      if (table === matchBoostMemberships && patch.lastActiveAt) state.ensureUpdates++;
      if (![matchBoostMemberships, lifecycleMessageKeys, lifecycleRunClaims].includes(table)) throw new Error("Forbidden update in invitation test");
      for (const row of rows(table)) if (predicate(filter)({ [getTableName(table)]: row })) Object.assign(row, patch);
      if (table === lifecycleRunClaims) state.completed.push(patch);
      return [{ affectedRows: 1 }];
    } }) }),
    insert: (table: any) => ({ values: async (values: Row) => {
      if (![emailLog, matches].includes(table)) throw new Error("Forbidden insert");
      if (table === emailLog && state.failEmailInsert) throw new Error("Synthetic queue insert failure");
      const id = Math.max(0, ...rows(table).map(row => Number(row.id) || 0)) + 1;
      const row = { id, ...values };
      rows(table).push(row);
      if (table === matches) state.insertedMatches.push(row);
      return [{ insertId: id }];
    } }),
    delete: () => { throw new Error("Claims and other records must never be deleted in invitation tests"); },
    transaction: async (fn: (tx: any) => Promise<any>) => {
      const snapshot = new Map([...data].map(([table, values]) => [table, values.map(row => ({ ...row }))]));
      try { return await fn(db); } catch (error) { for (const [table, values] of snapshot) data.set(table, values); throw error; }
    },
  };
  function addMember(id = 10, overrides: Row = {}) {
    const single = member(id, overrides); rows(singles).push(single); rows(matchBoostMemberships).push(membership(id)); return single;
  }
  function addCard(owner: Row, id: number, overrides: Row = {}, candidateOverrides: Row = {}) {
    const candidate = addMember(100_000 + id, { gender: "male", seekingGender: "female", height: 180, ...candidateOverrides });
    const row: Row = { id, singleId: owner.id, singleAId: owner.id, singleBId: candidate.id, status: "pending", score: 65, notes: "[BOOST_CANDIDATE] synthetic", returnedToPoolAt: null, matchDetailStatus: null, ...overrides };
    rows(matches).push(row); return { row, candidate };
  }
  function addClaim(single: Row, matchId: number, status?: string, createdAt = NOW - 30 * DAY) {
    const log = status ? { id: rows(emailLog).length + 1, recipientEmail: single.email.toLowerCase().trim(), journeyKey: `boost_opportunity_v1:${matchId}`, status, createdAt } : undefined;
    if (log) rows(emailLog).push(log);
    rows(lifecycleMessageKeys).push({ messageKey: claimKey(single.email, matchId), emailLogId: log?.id ?? null, createdAt });
  }
  return { db, rows, state, addMember, addCard, addClaim };
}

beforeEach(() => {
  vi.clearAllMocks();
  external.getDb.mockReset().mockImplementation(() => { throw new Error("Explicit fake DB required"); });
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  vi.stubEnv("JWT_SECRET", "synthetic-invitation-secret");
  vi.stubEnv("DATABASE_URL", "mysql://forbidden.invalid/never-connect");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network socket forbidden"); });
  vi.spyOn(tls, "connect").mockImplementation(() => { throw new Error("TLS forbidden"); });
});
afterEach(() => {
  expect(external.provider).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers();
});
function use(harness: ReturnType<typeof memoryDb>) { external.getDb.mockResolvedValue(harness.db); }

describe("real Boost opportunity producer with isolated external dependencies", () => {
  it("chooses the next unclaimed owned visible card and avoids heavy ensure for existing options", async () => {
    const h = memoryDb(); const owner = h.addMember(10, { email: "  MEMBER-10@EXAMPLE.COM  " });
    h.addCard(owner, 101); h.addCard(owner, 102); h.addClaim(owner, 101, "sent"); use(h);
    const result = await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 });
    expect(result).toMatchObject({ scanned: 3, examined: 1, queued: 1, createdOptions: 0 });
    expect(h.rows(emailLog).at(-1)).toMatchObject({ journeyKey: "boost_opportunity_v1:102", recipientEmail: "member-10@example.com", status: "pending" });
    expect(h.rows(emailLog).at(-1)?.htmlBody).toContain("boostMatch=102");
    expect(h.rows(lifecycleMessageKeys).at(-1)?.messageKey).toBe(claimKey(owner.email, 102));
    expect(h.state.ensureUpdates).toBe(0); expect(h.state.globalAvailabilityReads).toBe(1);
    expect(JSON.parse(h.state.completed[0].resultJson)).toEqual(result);
  });

  it("skips permanent failed, cancelled, and orphan claims and never resends the same card on a later day", async () => {
    const h = memoryDb(); const owner = h.addMember();
    for (const id of [101, 102, 103, 104]) h.addCard(owner, id);
    h.addClaim(owner, 101, "failed"); h.addClaim(owner, 102, "cancelled"); h.addClaim(owner, 103); use(h);
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
    expect(h.rows(emailLog).at(-1)?.journeyKey).toBe("boost_opportunity_v1:104");
    h.rows(emailLog).at(-1)!.status = "failed";
    // Only the intended recipient participates in the second synthetic daily run.
    h.rows(matchBoostMemberships).splice(1);
    expect((await processBoostOpportunityEmails({ now: NOW + DAY, queueLimit: 1 })).queued).toBe(0);
    expect(h.rows(lifecycleMessageKeys)).toHaveLength(4);
    expect(h.rows(emailLog).filter(row => row.journeyKey === "boost_opportunity_v1:104")).toHaveLength(1);
  });

  it.each(["pending", "processing", "sent"])("retains %s cooldown strictly inside seven days, admits its exact boundary, and allows days 8–20", async status => {
    for (const [age, queued] of [[7 * DAY - 1, 0], [7 * DAY, 1], [8 * DAY, 1], [20 * DAY, 1]]) {
      const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 102);
      h.addClaim(owner, 101, status, NOW - age); use(h);
      const result = await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 });
      expect(result.queued, `${status} age=${age}`).toBe(queued);
      expect(result.reasonCounts.recent_journey).toBe(queued ? 0 : 1);
    }
  });

  it.each(["failed", "cancelled"])("does not make %s a cooldown blocker but still excludes its card permanently", async status => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101); h.addCard(owner, 102);
    h.addClaim(owner, 101, status, NOW - 1000); use(h);
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
    expect(h.rows(emailLog).at(-1)?.journeyKey).toBe("boost_opportunity_v1:102");
  });

  it.each([51, 1000, Infinity, 50.9])("hard clamps queueLimit=%s at 50 and keeps scanned as full pool size", async queueLimit => {
    const h = memoryDb();
    for (let id = 1; id <= 51; id++) h.addCard(h.addMember(id), id, {}, { questionnaireToken: null });
    use(h); const result = await processBoostOpportunityEmails({ now: NOW, queueLimit });
    expect(result).toMatchObject({ scanned: 102, examined: 99, queued: 50, createdOptions: 0 });
    expect(h.rows(emailLog)).toHaveLength(50); expect(h.state.globalAvailabilityReads).toBe(1);
  });

  it("invokes real ensure only when no existing fresh card exists, then rechecks with claims", async () => {
    const h = memoryDb(); const owner = h.addMember();
    h.addMember(20, { gender: "male", seekingGender: "female", height: 180 }); use(h);
    const result = await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 });
    expect(result).toMatchObject({ queued: 1, createdOptions: 1 });
    expect(h.state.ensureUpdates).toBe(1); expect(h.state.insertedMatches).toHaveLength(1);
    expect(h.state.insertedMatches[0].notes).toMatch(/^\[BOOST_CANDIDATE\]/);
    expect(h.rows(emailLog)[0].journeyKey).toBe(`boost_opportunity_v1:${h.state.insertedMatches[0].id}`);
    expect(computeFullScore(owner as any, h.rows(singles)[1] as any, [], []).total).toBe(65);
  });

  it("does not enqueue or delete claims when INSERT IGNORE loses a concurrent permanent claim", async () => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101); use(h); h.state.lostClaim = true;
    const result = await processBoostOpportunityEmails({ now: NOW });
    expect(result).toMatchObject({ queued: 0, reasonCounts: { duplicate_claim: 1 } });
    expect(h.rows(emailLog)).toEqual([]);
    expect(h.rows(lifecycleMessageKeys)).toEqual([{ messageKey: claimKey(owner.email, 101), createdAt: NOW, emailLogId: null }]);
  });

  it("fails the run without a per-recipient catch or claim release when a queue insert fails", async () => {
    const h = memoryDb(); h.addCard(h.addMember(), 101); use(h); h.state.failEmailInsert = true;
    await expect(processBoostOpportunityEmails({ now: NOW })).rejects.toThrow("Synthetic queue insert failure");
    expect(h.state.completed.at(-1)?.status).toBe("failed");
    expect(h.rows(emailLog)).toEqual([]); expect(h.rows(lifecycleMessageKeys)).toEqual([]);
    expect(h.rows(lifecycleRunClaims)).toHaveLength(1);
  });

  it("preserves normal and exact-card four-argument callers while optional exclusions apply only when supplied", async () => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101); h.addCard(owner, 102);
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, undefined, NOW)).toEqual({ id: 101, score: 65 });
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW)).toEqual({ id: 101, score: 65 });
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, undefined, NOW, { excludedMatchIds: new Set([101]) })).toEqual({ id: 102, score: 65 });
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 999, NOW)).toBeNull();
  });

  it("uses the real freshly recomputed eligible score rather than the stored score", async () => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101, { score: 91 }); use(h);
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW)).toEqual({ id: 101, score: 65 });
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
    expect(h.rows(emailLog)[0].subject).toContain("65%");
  });

  it.each([
    ["owner photo", "owner", { photoUrl: null }],
    ["owner questionnaire", "owner", { questionnaireCompletedAt: null }],
    ["owner inactive", "owner", { isActive: false }],
    ["owner unpaid", "owner", { isPaid: false }],
    ["owner excluded", "owner", { boostExcluded: true }],
    ["candidate photo", "candidate", { photoUrl: null }],
    ["candidate questionnaire", "candidate", { questionnaireCompletedAt: null }],
    ["candidate inactive", "candidate", { isActive: false }],
    ["candidate unpaid", "candidate", { isPaid: false }],
    ["candidate excluded", "candidate", { boostExcluded: true }],
    ["real mutual hard filter", "candidate", { gender: "female" }],
  ])("preserves %s gate using the actual service and real hard filters", async (_name, side, patch) => {
    const h = memoryDb(); const owner = h.addMember(); const { candidate } = h.addCard(owner, 101);
    Object.assign(side === "owner" ? owner : candidate, patch); use(h);
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW)).toBeNull();
    expect((await processBoostOpportunityEmails({ now: NOW })).queued).toBe(0);
  });

  it.each(["owner", "candidate"])("retains the current %s consent gate", async side => {
    const h = memoryDb(); const owner = h.addMember(); const { candidate } = h.addCard(owner, 101);
    h.rows(matchBoostMemberships).find(row => row.singleId === (side === "owner" ? owner.id : candidate.id))!.termsAccepted = false;
    use(h); expect((await processBoostOpportunityEmails({ now: NOW })).queued).toBe(0);
  });

  it("retains candidate 90-day activity and pending-card/in-flight guards", async () => {
    for (const gate of ["stale", "not_pending", "returned", "in_flight"]) {
      const h = memoryDb(); const owner = h.addMember(); const { row, candidate } = h.addCard(owner, 101);
      if (gate === "stale") Object.assign(h.rows(matchBoostMemberships).find(item => item.singleId === candidate.id)!, { lastActiveAt: NOW - 91 * DAY, consentedAt: NOW - 91 * DAY });
      if (gate === "not_pending") row.status = "rejected";
      if (gate === "returned") row.returnedToPoolAt = NOW - 1;
      if (gate === "in_flight") h.rows(matchBoostRequests).push({ singleId: owner.id, matchId: 101, status: "queued" });
      use(h); expect((await processBoostOpportunityEmails({ now: NOW })).queued, gate).toBe(0);
    }
  });

  it("does not pull an owned rank-7 card into the original visible top six", async () => {
    const h = memoryDb(); const owner = h.addMember();
    for (let id = 101; id <= 106; id++) h.addCard(owner, id, { singleId: 999 });
    h.addCard(owner, 107);
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, undefined, NOW)).toBeNull();
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 107, NOW, { excludedMatchIds: new Set([101]) })).toBeNull();
  });

  it("reports missing identity, suppression, cooldown, unavailable, and no-card reasons without changing scanned", async () => {
    const h = memoryDb(); h.addMember(1, { questionnaireToken: null }); h.addMember(2, { consentEmailMarketing: false });
    const recent = h.addMember(3); h.addClaim(recent, 100, "sent", NOW - 1000);
    h.addMember(4); h.rows(matches).push({ id: 999, singleAId: 4, singleBId: 900, status: "proposed", proposedAt: NOW - 1000, ownerApprovedAt: NOW - 1000 });
    h.addMember(5, { photoUrl: null }); use(h);
    const result = await processBoostOpportunityEmails({ now: NOW });
    expect(result).toMatchObject({ scanned: 5, examined: 5, queued: 0, reasonCounts: { missing_identity: 1, suppressed: 1, recent_journey: 1, unavailable: 1, no_fresh_visible_card: 1, duplicate_claim: 0 } });
  });

  it("retains the once-daily permanent run claim and handles missing fake DB safely", async () => {
    external.getDb.mockResolvedValue(null);
    expect(await processBoostOpportunityEmails({ now: NOW })).toMatchObject({ scanned: 0, examined: 0, skipped: "db_unavailable" });
    const h = memoryDb(); use(h);
    await processBoostOpportunityEmails({ now: NOW });
    expect(await processBoostOpportunityEmails({ now: NOW })).toMatchObject({ scanned: 0, examined: 0, skipped: "already_ran_today" });
    expect(h.rows(lifecycleRunClaims)).toHaveLength(1);
  });
});

describe("invitation-only shared current-proposal availability protection", () => {
  function proposal(singleAId: number, overrides: Row = {}) {
    return { id: 900, singleAId, singleBId: 999_999, status: "proposed", proposedAt: NOW - 1000, ownerApprovedAt: NOW - 1000, ...overrides };
  }
  it.each(["owner", "candidate"])("blocks current sent proposals for the %s without altering normal exact-card checks", async participant => {
    const h = memoryDb(); const owner = h.addMember(); const { candidate } = h.addCard(owner, 101);
    h.rows(matches).push(proposal(participant === "owner" ? owner.id : candidate.id)); use(h);
    expect(await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW)).toEqual({ id: 101, score: 65 });
    expect((await processBoostOpportunityEmails({ now: NOW })).queued).toBe(0);
    expect(h.state.insertedMatches).toEqual([]);
  });

  it.each([
    ["expired", { approvalExpiresAt: NOW }],
    ["unsent", { ownerApprovedAt: null }],
    ["returned", { returnedToPoolAt: NOW - 1 }],
    ["ended", { matchDetailStatus: "ended" }],
    ["declined", { tokenAUsedAt: NOW - 1, approvedByA: false }],
  ])("allows %s proposals according to the existing shared policy", async (_reason, overrides) => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101);
    h.rows(matches).push(proposal(owner.id, overrides as Row)); use(h);
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
  });

  it("chooses the next unclaimed visible candidate when the top candidate has a current proposal", async () => {
    const h = memoryDb(); const owner = h.addMember(); const { candidate } = h.addCard(owner, 101); h.addCard(owner, 102);
    h.rows(matches).push(proposal(candidate.id)); use(h);
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
    expect(h.rows(emailLog)[0].journeyKey).toBe("boost_opportunity_v1:102");
    expect(h.state.ensureUpdates).toBe(0);
  });

  it("rechecks fresh owner/candidate availability before taking a permanent message claim", async () => {
    for (const participant of ["owner", "candidate"]) {
      const h = memoryDb(); const owner = h.addMember(); const { candidate } = h.addCard(owner, 101); use(h);
      h.state.beforeFreshAvailability = () => {
        h.state.beforeFreshAvailability = undefined;
        h.rows(matches).push(proposal(participant === "owner" ? owner.id : candidate.id));
      };
      expect((await processBoostOpportunityEmails({ now: NOW })).queued).toBe(0);
      expect(h.rows(emailLog)).toEqual([]); expect(h.rows(lifecycleMessageKeys)).toEqual([]);
    }
  });

  it("does not create a parallel pending pair with a candidate blocked by a current proposal", async () => {
    const h = memoryDb(); const owner = h.addMember(); const candidate = h.addMember(20, { gender: "male", seekingGender: "female", height: 180 });
    h.rows(matches).push(proposal(candidate.id)); use(h);
    expect((await processBoostOpportunityEmails({ now: NOW })).queued).toBe(0);
    expect(h.state.insertedMatches).toEqual([]);
    expect(h.state.ensureUpdates).toBe(1); // Only the unblocked owner reaches ensure.
    expect(h.rows(matches).some(row => row.singleAId === owner.id && row.singleBId === candidate.id)).toBe(false);
  });
});

describe("real anonymous preview and read-only exact-card delivery refresh", () => {
  const deliveryEntry = { journeyKey: "boost_opportunity_v1:101", recipientEmail: "member-10@example.com" };
  const candidateFacts = { age: 38, city: "חיפה", occupation: "הנדסת תוכנה", education: "bachelor", height: 182, firstName: "PRIVATE_FIRST", lastName: "PRIVATE_LAST", email: "private-side@example.invalid", phone: "PRIVATE_PHONE", photoUrl: "/PRIVATE_PHOTO.jpg", about: "PRIVATE_ABOUT with sufficient details to complete profile", partnerDescription: "PRIVATE_PARTNER_DESCRIPTION with enough details" };
  function setup() {
    const h = memoryDb(); const owner = h.addMember();
    const card = h.addCard(owner, 101, { score: 91 }, candidateFacts);
    use(h); return { h, owner, ...card };
  }
  function assertPrivate(content: unknown) {
    expect(JSON.stringify(content)).not.toMatch(/PRIVATE_|private-side@example|100101/);
  }

  it("returns only allowlisted facts for the chosen candidate, preserving default exact API shape", async () => {
    const { h, owner } = setup();
    const normal = await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW);
    expect(Object.keys(normal!)).toEqual(["id", "score"]);
    const option = await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW, { includeEmailPreview: true });
    expect(option).toMatchObject({ id: 101, preview: { age: 38, region: "צפון הארץ", height: 182, education: "תואר ראשון" } });
    expect(Object.keys(option!.preview!).sort()).toEqual(["age", "education", "height", "occupation", "region"]);
    assertPrivate(option);
    expect(option!.preview).not.toHaveProperty("reasons");
  });

  it("places the same real candidate facts and freshly computed score into the produced email", async () => {
    const { h } = setup();
    expect((await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 })).queued).toBe(1);
    const message = h.rows(emailLog)[0];
    expect(message.journeyKey).toBe(deliveryEntry.journeyKey);
    for (const body of [message.htmlBody, message.textBody]) {
      expect(body).toContain("38"); expect(body).toContain("צפון הארץ");
      expect(body).toContain("182 ס״מ"); expect(body).toContain("תואר ראשון");
      expect(body).toContain("boostMatch=101"); expect(body).toContain("#boost-option-101");
    }
    expect(message.subject).not.toContain("91%");
    assertPrivate(message);
  });

  it("refreshes changed current facts instead of sending the stored snapshot and performs no writes", async () => {
    const { h, candidate } = setup();
    await processBoostOpportunityEmails({ now: NOW, queueLimit: 1 });
    const old = structuredClone(h.rows(emailLog)[0]);
    Object.assign(candidate, { age: 39, city: "תל אביב", height: 184 });
    const before = tables.map(table => structuredClone(h.rows(table)));
    const result = await refreshBoostOpportunityEmailForDelivery(h.db, deliveryEntry, NOW);
    expect(result && "content" in result).toBe(true);
    if (!result || !("content" in result)) throw new Error("Expected refreshed content");
    expect(result.content.textBody).toContain("גיל: 39");
    expect(result.content.textBody).toContain("אזור: מרכז הארץ");
    expect(result.content.textBody).toContain("גובה: 184 ס״מ");
    expect(result.content.textBody).not.toContain("גיל: 38");
    expect(result.content.textBody).not.toContain("צפון הארץ");
    expect(result.content.subject).toContain(`${Math.round(computeFullScore(h.rows(singles)[0] as any, candidate as any, [], []).total)}%`);
    const target = new URL(result.content.textBody.match(/https:\/\/hilitcaspi.com\/my-profile\?\S+/)![0]);
    expect(target.searchParams.get("boostMatch")).toBe("101");
    expect(target.hash).toBe("#boost-option-101");
    expect(target.searchParams.get("utm_campaign")).toBe("boost_opportunity");
    assertPrivate(result);
    expect(tables.map(table => h.rows(table))).toEqual(before);
    expect(h.rows(emailLog)[0]).toEqual(old);
    expect(h.state.insertedMatches).toEqual([]); expect(h.state.ensureUpdates).toBe(0);
  });

  it.each(["owner", "candidate"])("cancels a newly unavailable %s without substituting another available card", async side => {
    const { h, owner, candidate } = setup(); h.addCard(owner, 102);
    h.rows(matches).push({ id: 900, singleAId: side === "owner" ? owner.id : candidate.id, singleBId: 999999, status: "proposed", proposedAt: NOW - 1000, ownerApprovedAt: NOW - 1000 });
    const before = tables.map(table => structuredClone(h.rows(table)));
    expect(await refreshBoostOpportunityEmailForDelivery(h.db, deliveryEntry, NOW)).toEqual({ cancellationReason: "boost_option_or_eligibility_changed" });
    expect(tables.map(table => h.rows(table))).toEqual(before);
  });

  it.each(["rejected", "returned", "inactive", "consent"])("cancels the original card after %s change and never falls back", async reason => {
    const { h, owner, row, candidate } = setup(); h.addCard(owner, 102);
    if (reason === "rejected") row.status = "rejected";
    if (reason === "returned") row.returnedToPoolAt = NOW - 1;
    if (reason === "inactive") candidate.isActive = false;
    if (reason === "consent") h.rows(matchBoostMemberships).find(item => item.singleId === candidate.id)!.termsAccepted = false;
    expect(await refreshBoostOpportunityEmailForDelivery(h.db, deliveryEntry, NOW)).toEqual({ cancellationReason: "boost_option_or_eligibility_changed" });
    expect(h.rows(emailLog)).toEqual([]); expect(h.state.insertedMatches).toEqual([]);
  });

  it.each(["missing_token", "duplicate_email", "missing_member"])("fails closed for %s without returning content", async reason => {
    const { h, owner } = setup();
    if (reason === "missing_token") Object.assign(owner, { questionnaireToken: null });
    if (reason === "duplicate_email") h.addMember(99, { email: owner.email });
    if (reason === "missing_member") owner.email = "different@example.com";
    expect(await refreshBoostOpportunityEmailForDelivery(h.db, deliveryEntry, NOW)).toEqual({ cancellationReason: "boost_member_unavailable" });
  });

  it("omits unrecognized location and occupation rather than guessing a region or free-text occupation", async () => {
    const { h, owner, candidate } = setup();
    Object.assign(candidate, { city: "Unknown Synthetic Locality", occupation: "PRIVATE_FREE_TEXT" });
    const option = await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW, { includeEmailPreview: true });
    expect(option!.preview).toMatchObject({ region: null, occupation: null });
    assertPrivate(option);
  });

  it.each(["boost_opportunity_v1:0", "boost_opportunity_v1:101junk", "boost_opportunity_v1:101:other"])("rejects malformed journey %s", async journeyKey => {
    const { h } = setup();
    expect(await refreshBoostOpportunityEmailForDelivery(h.db, { ...deliveryEntry, journeyKey }, NOW)).toEqual({ cancellationReason: "boost_option_unavailable" });
  });

  it("leaves unrelated journeys untouched without even reading a DB", async () => {
    expect(await refreshBoostOpportunityEmailForDelivery({ select: () => { throw new Error("DB must not be read"); } }, { ...deliveryEntry, journeyKey: "boost_plus_upsell_v1:101" }, NOW)).toBeNull();
  });
});

describe("gender-neutral anonymous education labels", () => {
  it.each([["technician", "הכשרה הנדסאית"], ["student", "לימודים אקדמיים"]])("normalizes %s without exposing free text", async (education, expected) => {
    const h = memoryDb(); const owner = h.addMember(); h.addCard(owner, 101, {}, { education });
    const option = await getEligibleBoostOpportunityForSingle(h.db, owner, 101, NOW, { includeEmailPreview: true });
    expect(option?.preview?.education).toBe(expected);
    expect(option?.preview?.education).not.toContain("/");
  });
});
